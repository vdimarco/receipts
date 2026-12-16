// Read-only, opt-in X filtered stream. Installing the rules is a separate operator action.
// https://docs.x.com/x-api/posts/filtered-stream/introduction
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { postedFromId } from "./grade.ts";
import { validHandle, parseStatusUrl } from "./scores.ts";
import { SEARCH_FILTER, X_API } from "./x-import.ts";

export interface StreamPost {
  id: string;
  authorId: string;
  handle: string;
  text: string;
  postedAt: string;
  url: string;
}

interface StreamOptions {
  handles: string[];
  token: string;
  /** Counts all nonblank frames, even skipped posts and duplicates. Not a billing cap. */
  maxEvents: number;
  signal: AbortSignal;
  fetch?: typeof fetch;
  onEvent?: (kind: string) => void;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

type Rule = { value: string; tag: string };
const MAX_RULES = 1000, MAX_LENGTH = 1024;
const STREAM = X_API + "/tweets/search/stream";
const QUERY = new URLSearchParams({
  "tweet.fields": "id,text,author_id,created_at,referenced_tweets,note_tweet,edit_history_tweet_ids",
  expansions: "author_id", "user.fields": "id,username",
});

function watchlist(handles: string[]): string[] {
  const names = new Set<string>();
  for (const h of handles) {
    const name = h.trim().replace(/^@/, "").toLowerCase();
    if (!validHandle(name) || !parseStatusUrl(`https://x.com/${name}/status/10000`)) throw new Error("Invalid X handle");
    names.add(name);
  }
  if (!names.size) throw new Error("A nonempty X watchlist is required");
  return [...names].sort();
}

/** Keep the search importer's crypto scope and exclude replies and reposts at X. */
export function planStreamRules(handles: string[]): Rule[] {
  const rules: Rule[] = [];
  const add = (terms: string) => {
    if (rules.length >= MAX_RULES) throw new Error(`Watchlist exceeds ${MAX_RULES} X stream rules`);
    const value = `(${terms}) ${SEARCH_FILTER}`;
    rules.push({ value, tag: "receipts-v1-" + createHash("sha256").update(value).digest("hex").slice(0, 16) });
  };
  let group = "";
  for (const name of watchlist(handles)) {
    const term = "from:" + name;
    const next = group ? group + " OR " + term : term;
    if (next.length + 3 + SEARCH_FILTER.length > MAX_LENGTH) {
      add(group);
      group = term;
    } else group = next;
  }
  add(group);
  return rules;
}

class Disconnected extends Error {
  constructor(readonly status = 0, readonly waitMs = 0) {
    super(status ? `X API HTTP ${status}` : "X stream disconnected or timed out");
  }
}

async function get(url: string, opts: StreamOptions, signal: AbortSignal): Promise<Response> {
  const request = opts.fetch ?? fetch;
  let response: Response;
  try {
    response = await request(url, {
      method: "GET", redirect: "error", signal, headers: { authorization: `Bearer ${opts.token}` },
    });
  } catch { throw new Disconnected(); }
  if (response.status === 200 && response.body) return response;
  await response.body?.cancel().catch(() => {});
  const status = response.status;
  if (status === 429 || status >= 500) {
    const until = Number(response.headers.get("x-rate-limit-reset")) * 1000 - Date.now();
    const retry = response.headers.get("retry-after") ?? "0";
    const after = /^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
    throw new Disconnected(status, Math.max(0, until || 0, after || 0));
  }
  throw new Error(`X API refused the request (HTTP ${status})`);
}

// X returns every matching rule on this app. Do not open the stream on a shared
// or partially configured app. Recheck before each reconnect. Never POST rules.
async function preflight(opts: StreamOptions, plan: Rule[]): Promise<Map<string, string>> {
  const signal = AbortSignal.any([opts.signal, AbortSignal.timeout(20_000)]);
  const res = await get(`${STREAM}/rules?max_results=${MAX_RULES}`, opts, signal);
  let body: any;
  try { body = await res.json(); } catch { throw new Error("Unreadable X stream rules"); }
  const mismatch = new Error("X stream rules must exactly match the planned values and tags on a dedicated app");
  if (!Array.isArray(body?.data) || (body.errors != null && (!Array.isArray(body.errors) || body.errors.length)) || body.meta?.next_token ||
      body.data.length !== plan.length || (body.meta?.result_count != null && body.meta.result_count !== plan.length)) throw mismatch;
  const pending = new Map(plan.map(r => [r.tag, r.value]));
  const active = new Map<string, string>();
  for (const r of body.data) {
    if (typeof r?.id !== "string" || !r.id || active.has(r.id) || !pending.has(r.tag) || pending.get(r.tag) !== r.value) throw mismatch;
    pending.delete(r.tag);
    active.set(r.id, r.tag);
  }
  return active;
}

function parseFrame(line: string, names: Set<string>, active: Map<string, string>): StreamPost | undefined {
  let frame: any;
  try { frame = JSON.parse(line); } catch { return; }
  if (frame?.errors?.length || frame?.connection_issue || frame?.disconnect) {
    if (Array.isArray(frame.errors) && frame.errors.some((e: any) => e?.title === "operational-disconnect" || e?.disconnect_type)) throw new Disconnected();
    if (!frame.data) throw new Error("X stream returned an error frame");
    return;
  }
  if (frame?.matching_rules !== undefined && (!Array.isArray(frame.matching_rules) || !frame.matching_rules.length ||
      frame.matching_rules.some((r: any) => !active.has(r?.id) || active.get(r.id) !== r.tag))) {
    throw new Error("X stream rules changed during the run");
  }
  const post = frame?.data;
  const users = frame?.includes?.users;
  if (!Array.isArray(users) || typeof post?.id !== "string" || typeof post.author_id !== "string" ||
      !/^[1-9]\d{0,19}$/.test(post.author_id)) return;
  // Each edit can have a new status ID. Score only the original version.
  const edits = post.edit_history_tweet_ids;
  if (edits !== undefined && (!Array.isArray(edits) || edits.length !== 1 || edits[0] !== post.id)) return;
  const refs = post.referenced_tweets;
  if (refs != null && (!Array.isArray(refs) || refs.some(r => r?.type !== "quoted"))) return;
  const authors = users.filter(u => u?.id === post.author_id);
  const handle = authors[0]?.username;
  if (authors.length !== 1 || !validHandle(handle) || !names.has(handle.toLowerCase())) return;
  const text = post.note_tweet?.text ?? post.note_post?.text ?? post.text;
  if (typeof text !== "string" || !text.trim() || /^RT @/i.test(text)) return;
  const stamp = post.created_at;
  const inferred = postedFromId(post.id);
  if (!inferred || typeof stamp !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(stamp)) return;
  const time = Date.parse(stamp);
  if (!Number.isFinite(time) || Math.abs(time - Date.parse(inferred)) >= 1000 || time > Date.now()) return;
  if (new Date(time).toISOString().slice(0, 19) !== stamp.slice(0, 19)) return;
  return {
    id: post.id, authorId: post.author_id, handle, text, postedAt: new Date(time).toISOString(),
    url: `https://x.com/${handle}/status/${post.id}`,
  };
}

// CRLF heartbeats are normal. Bound a stalled read, not the time a consumer takes to handle a post.
async function* frames(opts: StreamOptions): AsyncGenerator<string> {
  const stop = new AbortController();
  const signal = AbortSignal.any([opts.signal, stop.signal]);
  let timer = setTimeout(() => stop.abort(), 20_000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const cancel = () => { void reader?.cancel().catch(() => {}); };
  try {
    const res = await get(STREAM + "?" + QUERY, opts, signal);
    reader = res.body!.getReader();
    signal.addEventListener("abort", cancel, { once: true });
    opts.onEvent?.("connected");
    const decoder = new TextDecoder();
    let pending = "";
    while (!signal.aborted) {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), 20_000);
      const chunk = await reader.read().catch(() => { throw new Disconnected(); });
      clearTimeout(timer);
      const text = pending + decoder.decode(chunk.value, { stream: !chunk.done });
      let start = 0;
      for (;;) {
        const end = text.indexOf("\n", start);
        if (end === -1) break;
        if (end - start > 1_000_000) throw new Error("Oversized X stream frame");
        const line = text.slice(start, end).trim();
        if (line) yield line;
        start = end + 1;
      }
      pending = text.slice(start);
      if (pending.length > 1_000_000) throw new Error("Oversized X stream frame");
      if (chunk.done) {
        if (pending.trim()) yield pending.trim();
        break;
      }
    }
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
    stop.abort();
    cancel();
    reader?.releaseLock();
  }
}

/** GET-only. Duplicates count toward the local cap and are deduplicated by the downstream store. */
export async function* streamPosts(opts: StreamOptions): AsyncGenerator<StreamPost> {
  if (!Number.isSafeInteger(opts.maxEvents) || opts.maxEvents < 1) throw new Error("maxEvents must be a positive integer");
  if (!opts.token?.trim() || /\s/.test(opts.token)) throw new Error("X bearer token required");
  const names = new Set(watchlist(opts.handles));
  const plan = planStreamRules([...names]);
  let count = 0;
  for (let attempt = 0; !opts.signal.aborted && count < opts.maxEvents; attempt++) {
    try {
      const active = await preflight(opts, plan);
      if (opts.signal.aborted) return;
      let finalPost: StreamPost | undefined;
      for await (const line of frames(opts)) {
        if (opts.signal.aborted) return;
        count++;
        opts.onEvent?.("event");
        const post = parseFrame(line, names, active);
        if (!post) opts.onEvent?.("skipped");
        // Close the paid connection before handing the last post to a slow consumer.
        if (count === opts.maxEvents) {
          finalPost = post;
          break;
        }
        if (post) yield post;
      }
      if (count === opts.maxEvents) {
        opts.onEvent?.("limit");
        if (finalPost) yield finalPost;
        return;
      }
      throw new Disconnected();
    } catch (e) {
      if (opts.signal.aborted) return;
      if (!(e instanceof Disconnected) || attempt >= 3 || count >= opts.maxEvents) throw e;
      const backoff = e.status === 429 ? 60_000 * 2 ** attempt : e.status ? 5000 * 2 ** attempt : 250 * (attempt + 1);
      const ms = Math.max(backoff, e.waitMs);
      if (ms > 900_000) throw e;
      opts.onEvent?.("reconnect");
      try {
        if (opts.sleep) await opts.sleep(ms, opts.signal);
        else await delay(ms, undefined, { signal: opts.signal });
      } catch (err) { if (!opts.signal.aborted) throw err; }
    }
  }
}

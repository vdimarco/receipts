import { check } from "./check.ts";
import { parseClaims } from "./claims.ts";
import { MAX_CONTRIBUTIONS, type ContributionInbox } from "./contributions.ts";
import type { Deps } from "./ledger.ts";
import { liveMarket } from "./live-market.ts";
import type { Evidence, LiveStore } from "./live-store.ts";
import { publicPost } from "./public-post.ts";
import { parseStatusUrl } from "./scores.ts";
import { replayStream } from "../scripts/live.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";

interface PublicRecord {
  id: string; handle: string; url: string; postedAt: string; checkedAt: string | null;
  held: number; off: number; unknown: number; opinion: number; evidence: (Evidence & { reviewed?: boolean; shorthand?: boolean })[];
}
type Mode = "public" | "claim" | "replay" | "archive";
interface Result { mode: Mode; record: PublicRecord }
type Options = {
  store: LiveStore;
  inbox?: ContributionInbox;
  reviewStatus?: () => Record<string, unknown>;
  state(): "standby" | "connecting" | "streaming" | "paused";
  watchlist: number;
  signal: AbortSignal;
  deps?: Deps;
  embedFetch?: typeof fetch;
};
const error = (message: string, status = 400) => Response.json({ error: message }, { status });
const publicOrigin = "https://receipts-blush.vercel.app";
const contributePath = "/api/contribute";
const batchPath = "/api/contribute/batch";

async function contributionInput(req: Request, batch: boolean): Promise<unknown[] | Response> {
  const limit = batch ? 4096 : 512;
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return error("Send a JSON object.", 415);
  if (Number(req.headers.get("content-length")) > limit) return error("Input too long.", 413);
  // Bun caps every request at 12 KiB. Check the actual size too, even for chunked uploads.
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength > limit) return error("Input too long.", 413);
  let input;
  try { input = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return error("Send a JSON object."); }
  if (!input || typeof input !== "object" || Object.keys(input).length !== 1 ||
      !Object.hasOwn(input, batch ? "urls" : "url")) return error("Send only public X post links.");
  if (!batch) return [input.url];
  if (!Array.isArray(input.urls) || !input.urls.length || input.urls.length > MAX_CONTRIBUTIONS) {
    return error(`Send 1 to ${MAX_CONTRIBUTIONS} distinct post links.`);
  }
  return input.urls;
}

// A recorded check can still be inspected when the original post or price feed
// is unavailable. Preserve the snapshot date and never add it to the live board.
function archivedPosts() {
  const saved = new Map<string, PublicRecord>();
  for (const a of leaderboardSnapshot().accounts) {
    for (const p of a.evidence) {
      if (!p.checks?.length || p.archiveKind || !p.postedAt) continue;
      saved.set(p.key, {
        id: p.key, handle: a.handle, url: "https://x.com/" + a.handle + "/status/" + p.key,
        postedAt: p.postedAt, checkedAt: null, held: p.held ?? 0, off: p.off ?? 0,
        unknown: p.unknown ?? 0, opinion: p.opinion ?? 0,
        evidence: p.checks.map(c => ({
          kind: c.kind, token: "$" + c.token.replace(/^\$/, ""), cmp: c.cmp, window: c.window as Evidence["window"],
          shorthand: c.shorthand, reviewed: c.reviewed,
          claim: c.value, observed: c.actual, observedAt: c.at, status: c.match ? "checks" : "off", sources: [],
        })),
      });
    }
  }
  return saved;
}

export async function liveService(opts: Options) {
  const saved = archivedPosts();
  const { record } = await replayStream();
  const { authorId: _fixture, ...replay } = record;
  saved.set(replay.id, replay);
  // An on-demand check has its own keyless request budget. A visitor can never
  // open an X connection, use the operator's paid API key, or affect a rank.
  const market = liveMarket({ maxCalls: Number.MAX_SAFE_INTEGER, perMinute: 24, signal: opts.signal, deps: opts.deps });
  let inFlight = 0, windowStart = 0, requests = 0;
  const attempts: number[] = [];
  let reading = 0;
  async function contribute(req: Request, batch: boolean) {
    if (!opts.inbox) return error("Contributions are temporarily unavailable.", 503);
    const limited = () => error("Please wait a minute before contributing more posts.", 429);
    const cutoff = Date.now() - 60_000;
    while (attempts.length && attempts[0] <= cutoff) attempts.shift();
    if (attempts.length + reading >= 30) return limited();
    reading++;
    let input;
    try { input = await contributionInput(req, batch); }
    finally { reading--; }
    // Both routes share a rolling 30-link budget. Reserve synchronously after
    // parsing, before writing, so simultaneous batches cannot overbook it.
    const cost = input instanceof Response ? 1 : input.length;
    if (attempts.length + cost > 30) return limited();
    attempts.push(...Array(cost).fill(Date.now()));
    if (input instanceof Response) return input;
    const result = opts.inbox.submitBatch(input);
    if (result === "invalid") return error("Use distinct public links in the form https://x.com/handle/status/ID.");
    if (result === "full") return error("The review inbox is full. Please try again later.", 503);
    // Do not disclose which links others have already submitted.
    return Response.json(batch ? { accepted: true, submitted: input.length } : { accepted: true }, { status: 202 });
  }

  async function checkInput(input: unknown, deadline: AbortSignal): Promise<Result | Response> {
    if (!input || typeof input !== "object" || Array.isArray(input)) return error("Provide a post URL or claim.");
    const data = input as Record<string, unknown>;
    if (Object.keys(data).length !== 1) return error("Use either a post URL or a claim.");
    let post: Awaited<ReturnType<typeof publicPost>> | undefined;
    if (typeof data.url === "string") {
      const ref = parseStatusUrl(data.url.trim());
      if (!ref) return error("Paste an X post link with a handle and status ID.");
      const known = saved.get(ref.id);
      if (known && ref.handle.toLowerCase() === known.handle.toLowerCase()) return { mode: "archive", record: known };
      try { post = await publicPost(data.url, (url, init) => (opts.embedFetch ?? fetch)(url, {
        ...init, signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
      })); }
      catch (e) { return error(e instanceof Error ? e.message : "Could not read the public post.", 422); }
    }
    const text = post?.text ?? (typeof data.text === "string" ? data.text.trim() : "");
    if (!text || text.length > 2000) return error("Enter a claim of up to 2,000 characters.");
    const claims = parseClaims(text);
    if (!claims.length || claims.every(c => c.kind === "vague")) {
      return error("No measurable claim found. Try a ticker and a number, such as $SOL at $150.", 422);
    }
    const tokens = new Set(claims.map(c => c.token?.ref).filter(Boolean));
    if (tokens.size > 3 || claims.length > 12) return error("Check up to three assets and twelve figures at a time.", 422);
    if (claims.some(c => c.kind === "holders" || c.kind === "liquidity")) {
      return error("Use the local Chrome extension for holder or liquidity checks.", 422);
    }
    const { result } = await check({ text, url: post?.url, postedAt: post?.postedAt },
      { cg: {}, deps: market.forRequest(deadline), includeObserved: true, atPublication: !!post });
    deadline.throwIfAborted();
    const checkedAt = market.deps.now().toISOString();
    const now = Date.parse(checkedAt);
    const evidence = result.verdicts.map((v, i): Evidence => {
      const c = claims[i];
      const sources = v.sources.flatMap(id => {
        const s = result.sources[id - 1];
        return s && !s.failed && s.status === 200 ? [{ id, fetchedAt: s.fetchedAt, responseSha256: s.responseSha256 }] : [];
      });
      const at = Date.parse(v.observedAt ?? "");
      const validTime = Number.isFinite(at) && (post ? at <= Date.parse(post.postedAt) : at <= now && now - at <= 300_000);
      const valid = !v.currentData && validTime && sources.length > 0 && sources.length === v.sources.length;
      return { kind: c.kind, token: v.token, claim: c.value, cmp: c.cmp, window: c.window, sources,
        status: valid || v.status === "vague" ? v.status : "unknown",
        observed: valid ? v.observed : undefined, observedAt: valid ? v.observedAt : undefined };
    });
    const count = (kind: string) => evidence.filter(e => e.status === kind).length;
    const held = count("checks"), off = count("off");
    if (!held && !off && result.sources.some(s => s.failed)) {
      return error("The market data provider could not verify this claim. Try again later or replay the saved example.", 503);
    }
    return { mode: post ? "public" : "claim", record: {
      url: post?.url ?? "", id: post?.id ?? "", handle: post?.handle ?? "",
      checkedAt, postedAt: post?.postedAt ?? checkedAt,
      held, off, unknown: count("unknown"), opinion: count("vague"), evidence,
    } };
  }

  async function route(req: Request) {
    const path = new URL(req.url).pathname;
    if (req.method === "OPTIONS") return new Response(null, { status: 204 });
    if (req.method === "GET" && path === "/api/health") return Response.json({ ok: true, state: opts.state() });
    if (req.method === "GET" && path === "/api/review-status") {
      return opts.reviewStatus ? Response.json(opts.reviewStatus()) : Response.json({ state: "offline" }, { status: 503 });
    }
    if (req.method === "GET" && path === "/api/replay") return Response.json({ mode: "replay", record: replay });
    if (req.method === "GET" && path === "/api/live") {
      const { store } = opts;
      const recent = store.recent(15).map(({ authorId, ...post }) => post);
      return Response.json({ state: opts.state(), watchlist: opts.watchlist, updatedAt: new Date().toISOString(),
        summary: store.summary(), recent, leaderboard: store.leaderboard(15).map(({ authorId, ...entry }) => entry) });
    }
    if (req.method === "POST" && (path === contributePath || path === batchPath)) return contribute(req, path === batchPath);
    if (req.method !== "POST" || path !== "/api/check") return error("Unknown route.", 404);
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return error("Send a JSON object.", 415);
    if (Number(req.headers.get("content-length")) > 12288) return error("Input too long.", 413);
    const now = Date.now();
    if (now - windowStart >= 60_000) { windowStart = now; requests = 0; }
    if (++requests > 60 || inFlight >= 4) return error("The checker is busy. Please try again in a minute.", 429);
    inFlight++;
    try {
      const input = await req.json().catch(() => null);
      const deadline = AbortSignal.any([opts.signal, req.signal, AbortSignal.timeout(25_000)]);
      const answer = await checkInput(input, deadline).catch(e => {
        if (deadline.aborted) return error("This check timed out. Try again in a minute.", 504);
        throw e;
      });
      return answer instanceof Response ? answer : Response.json(answer);
    } finally { inFlight--; }
  }
  return async (req: Request) => {
    const origin = req.headers.get("origin");
    const same = origin === new URL(req.url).origin;
    const local = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin ?? "");
    // Unpacked Chrome extension IDs vary by device. Allow private checks from
    // the extension, but keep the separate contribution action on the website.
    const extension = /^chrome-extension:\/\/[a-p]{32}$/.test(origin ?? "");
    if (origin && !same && !local && !extension && origin !== publicOrigin) return error("Use the Receipts website.", 403);
    const path = new URL(req.url).pathname;
    if ((path === contributePath || path === batchPath) && (!origin || extension)) return error("Use the Receipts website.", 403);
    const res = await route(req).catch(() => error("This check is temporarily unavailable. Try again in a minute.", 503));
    if (origin) res.headers.set("access-control-allow-origin", origin);
    res.headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
    res.headers.set("access-control-allow-headers", "content-type");
    res.headers.set("vary", "Origin");
    res.headers.set("cache-control", "no-store");
    return res;
  };
}

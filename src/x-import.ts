// Pulls recent posts from a list of X accounts through the official X API v2, for bulk grading.
//
//   X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl [--per-account 50] [--days 30] [--budget 10] [--start-at handle] [--mode search|timeline]
//   bun run src/grade.ts posts.jsonl --report grades.md
//
// Default mode "search" uses GET /2/tweets/search/all with from:<handle> and a crypto filter, so X returns (and bills)
// only posts that mention a cashtag or a coin. Mode "timeline" uses GET /2/users/by/username/{username} and
// GET /2/users/{id}/tweets, which returns every post. Replies and reposts are left out in both.
// Reading posts through the X API is billed by X on your developer account; this script prints how many
// requests it made. Only posts with something Receipts can check (a cashtag, a percent, a market cap...) are kept.
// It never posts, follows or reads anything but these public timelines.

import { readFileSync, writeFileSync } from "node:fs";
import type { PostInput } from "./grade.ts";

export const X_API = "https://api.x.com/2";
/** X pay-per-use read prices, per resource returned (docs.x.com/x-api/getting-started/pricing, read 14 Dec 2026). X can change them. */
export const PRICE = { user: 0.01, post: 0.005 };
/** Search filter: X returns only posts from the account that match it. The keyword list stays short to fit X's query length limit. */
export const SEARCH_FILTER =
  '-is:retweet -is:reply (has:cashtags OR bitcoin OR btc OR ethereum OR eth OR solana OR "market cap" OR mcap OR ath OR "all time high")';

/** The same test the extension uses to decide whether a post is worth checking. */
export const WORTH = /\$[A-Za-z]|\$\s*\d|\d\s*%|\d+(?:\.\d+)?x\b|market ?cap|mcap|\bfdv\b|\bATH\b|all[- ]time high|liquidity|volume|top \d+ holders/i;

export function readHandles(raw: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of raw.split(/\r?\n/)) {
    const h = line.split("|")[0].trim().replace(/^@/, "");
    if (!h || h.startsWith("#") || !/^[A-Za-z0-9_]{1,15}$/.test(h) || seen.has(h.toLowerCase())) continue;
    seen.add(h.toLowerCase());
    out.push(h);
  }
  return out;
}

export interface ImportOptions {
  token: string;
  perAccount?: number;
  days?: number;
  now?: Date;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  log?: (line: string) => void;
  /** Stop before X charges for this run could pass this many US dollars. Default 10. */
  budgetUsd?: number;
  /** "search" (default): full-archive search with SEARCH_FILTER. "timeline": every post on the account's timeline. */
  mode?: "search" | "timeline";
}

export interface ImportResult {
  posts: PostInput[];
  requests: number;
  accounts: { handle: string; found: boolean; read: number; kept: number; error?: string }[];
  /** What X charges for this run, at PRICE: users looked up and posts returned. */
  costUsd: number;
  /** True when the run stopped at the budget. */
  stoppedAtBudget: boolean;
  /** True when X answered HTTP 402: the developer account has no credits left. */
  outOfCredits: boolean;
  /** First unfinished account. --start-at restarts this account from its first page. */
  nextHandle?: string;
}

/** The most a run can cost: up to perAccount post reads each, plus one user read per account in timeline mode. */
export function maxCost(accounts: number, perAccount: number, mode: "search" | "timeline" = "search"): number {
  const minPage = mode === "timeline" ? 5 : 10;
  return (mode === "timeline" ? accounts * PRICE.user : 0) + accounts * Math.max(minPage, perAccount) * PRICE.post;
}

export async function importPosts(handles: string[], opts: ImportOptions): Promise<ImportResult> {
  const f = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? (() => {});
  const per = opts.perAccount ?? 100;
  if (!Number.isInteger(per) || per < 1 || per > 3200) throw new Error("per-account must be an integer from 1 to 3200");
  const start = new Date((opts.now ?? new Date()).getTime() - (opts.days ?? 30) * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const out: ImportResult = { posts: [], requests: 0, accounts: [], costUsd: 0, stoppedAtBudget: false, outOfCredits: false };
  const budget = opts.budgetUsd ?? 10;
  const mode = opts.mode ?? "search";
  if (!Number.isFinite(budget) || budget < 0) throw new Error("budget must be a finite, nonnegative amount");
  const minPage = mode === "search" ? 10 : 5;
  // Calculate in thousandths of a dollar. Reserve the entire page, even if
  // only one of the returned posts is useful or within --per-account.
  const funds = Math.floor(budget * 1000);
  const userCost = PRICE.user * 1000;
  const postCost = PRICE.post * 1000;
  let users = 0;
  let postsRead = 0;
  const remaining = () => funds - users * userCost - postsRead * postCost;
  function pageSize(read: number, max: number) {
    const room = Math.floor(remaining() / postCost);
    const wanted = Math.max(per, minPage) - read;
    // Leave room for the minimum size of the last page, without overbuying.
    const size = wanted > max ? Math.min(max, wanted - minPage) : wanted;
    return Math.min(room, size);
  }

  const get = async (url: string): Promise<{ status: number; body: any; failure?: string }> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      out.requests++;
      let res: Response;
      try {
        res = await f(url, { signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${opts.token}`, "user-agent": "receipts/0.2" } });
      } catch {
        return { status: 0, body: undefined, failure: "Request failed or timed out. The last request may have been billed." };
      }
      if (res.status === 429) {
        if (attempt === 2) break;
        // Wait for the window to reset, as X's x-rate-limit-reset header says (seconds since epoch), at most 15 minutes.
        const reset = Number(res.headers.get("x-rate-limit-reset")) * 1000;
        const wait = Number.isFinite(reset) && reset > 0 ? Math.min(15 * 60_000, Math.max(1000, reset - Date.now())) : 60_000;
        log(`  rate limited; waiting ${Math.round(wait / 1000)} s`);
        await sleep(wait);
        continue;
      }
      let body: any = undefined;
      try {
        body = await res.json();
      } catch {
        if (res.ok) return { status: res.status, body, failure: "Unreadable response. The last request may have been billed." };
      }
      if (res.status === 401 || res.status >= 500) return { status: res.status, body, failure: `X API error (HTTP ${res.status})` };
      return { status: res.status, body };
    }
    return { status: 429, body: undefined, failure: "Rate limit persisted after three attempts." };
  };

  accounts: for (const handle of handles) {
    if (remaining() < (mode === "timeline" ? userCost : 0) + minPage * postCost) {
      out.stoppedAtBudget = true;
      out.nextHandle = handle;
      log(`stopped at the $${budget} budget before @${handle}`);
      break;
    }
    const acct = { handle, found: false, read: 0, kept: 0 } as ImportResult["accounts"][number];
    out.accounts.push(acct);
    const stop = (reason: string) => {
      acct.error = reason;
      out.nextHandle = handle;
      log(`Stopped at @${handle}. ${reason}`);
    };
    const cursors = new Set<string>();
    function hasMore(body: any, next: unknown) {
      // A successful search with no matches can omit data and return result_count=0.
      if (!Array.isArray(body?.data) && body?.meta?.result_count !== 0) {
        stop("Missing post data. The last request may have been billed.");
        return false;
      }
      if (!next || acct.read >= per) return false;
      if (remaining() < minPage * postCost) {
        out.stoppedAtBudget = true;
        return false;
      }
      if (per - acct.read < minPage) return false;
      if (typeof next !== "string" || cursors.has(next) || !body.data?.length) {
        stop("Pagination stalled on a repeated cursor or empty page.");
        return false;
      }
      cursors.add(next);
      return true;
    }
    if (mode === "search") {
      let next: string | undefined;
      while (acct.read < per) {
        const room = pageSize(acct.read, 500);
        if (room < minPage) {
          out.stoppedAtBudget = true;
          break;
        }
        const q = new URLSearchParams({
          query: `from:${handle} ${SEARCH_FILTER}`,
          max_results: String(room),
          start_time: start,
          "post.fields": "created_at,note_post",
        });
        if (next) q.set("next_token", next);
        const r = await get(`${X_API}/tweets/search/all?${q}`);
        if (r.failure) {
          stop(r.failure);
          break accounts;
        }
        if (r.status === 402) {
          out.outOfCredits = true;
          break;
        }
        if (r.status !== 200) {
          acct.error = `search failed (HTTP ${r.status}${typeof r.body?.detail === "string" ? `: ${r.body.detail.slice(0, 120)}` : ""})`;
          break;
        }
        acct.found = true;
        for (const p of Array.isArray(r.body?.data) ? r.body.data : []) {
          acct.read++;
          postsRead++;
          if (acct.read > per) continue;
          const text = typeof p?.note_post?.text === "string" ? p.note_post.text : p?.text;
          if (typeof text !== "string" || typeof p?.id !== "string" || !WORTH.test(text)) continue;
          acct.kept++;
          out.posts.push({ url: `https://x.com/${handle}/status/${p.id}`, text: text.slice(0, 2000), postedAt: typeof p.created_at === "string" ? p.created_at : undefined });
        }
        next = r.body?.meta?.next_token;
        if (!hasMore(r.body, next)) break;
        await sleep(1100); // full-archive search allows about one request a second
      }
      if (out.nextHandle) break;
      if (out.outOfCredits) {
        if (!acct.read) out.accounts.pop();
        out.nextHandle = handle;
        log(`X API: out of credits (HTTP 402) at @${handle}. Add credits in the X Developer Console, then run again with --start-at ${handle}.`);
        break;
      }
      log(`@${handle}: ${acct.read} matching posts read, ${acct.kept} with numbers to check${acct.error ? `; ${acct.error}` : ""}`);
      if (out.stoppedAtBudget) {
        out.nextHandle = handle;
        break;
      }
      await sleep(1100);
      continue;
    }
    const u = await get(`${X_API}/users/by/username/${handle}`);
    if (u.failure) {
      stop(u.failure);
      break;
    }
    if (u.status === 402) {
      // Payment Required: the X developer account is out of credits, so every later call fails the same way.
      out.accounts.pop();
      out.outOfCredits = true;
      out.nextHandle = handle;
      log(`X API: out of credits (HTTP 402) before @${handle}. Add credits in the X Developer Console, then run again with --start-at ${handle}.`);
      break;
    }
    if (u.status !== 200 || typeof u.body?.data?.id !== "string") {
      acct.error = u.status === 401 || u.status === 403 ? `X API refused (HTTP ${u.status})` : `not found (HTTP ${u.status})`;
      log(`@${handle}: ${acct.error}`);
      continue;
    }
    acct.found = true;
    users++;
    const id = u.body.data.id;
    const name = typeof u.body.data.username === "string" ? u.body.data.username : handle;
    let next: string | undefined;
    while (acct.read < per) {
      // Ask only for as many posts as the budget still covers.
      const room = pageSize(acct.read, 100);
      if (room < minPage) {
        out.stoppedAtBudget = true;
        break;
      }
      const q = new URLSearchParams({
        max_results: String(room),
        exclude: "replies,retweets",
        start_time: start,
        "post.fields": "created_at,note_post",
      });
      if (next) q.set("pagination_token", next);
      const r = await get(`${X_API}/users/${id}/tweets?${q}`);
      if (r.failure) {
        stop(r.failure);
        break accounts;
      }
      if (r.status === 402) {
        out.outOfCredits = true;
        acct.error = "out of credits (HTTP 402) partway through";
        break;
      }
      if (r.status !== 200) {
        acct.error = `timeline not read (HTTP ${r.status})`;
        break;
      }
      for (const p of Array.isArray(r.body?.data) ? r.body.data : []) {
        acct.read++;
        postsRead++;
        if (acct.read > per) continue;
        const text = typeof p?.note_post?.text === "string" ? p.note_post.text : p?.text;
        if (typeof text !== "string" || typeof p?.id !== "string" || !WORTH.test(text)) continue;
        acct.kept++;
        out.posts.push({ url: `https://x.com/${name}/status/${p.id}`, text: text.slice(0, 2000), postedAt: typeof p.created_at === "string" ? p.created_at : undefined });
      }
      next = r.body?.meta?.next_token;
      if (!hasMore(r.body, next)) break;
    }
    if (out.nextHandle) break;
    log(`@${name}: ${acct.read} posts read, ${acct.kept} with numbers to check${acct.error ? `; ${acct.error}` : ""}`);
    if (out.outOfCredits) {
      // Read this account again on the next run, since its posts may be cut short.
      out.nextHandle = handle;
      log(`X API: out of credits (HTTP 402) during @${handle}. Add credits in the X Developer Console, then run again with --start-at ${handle}.`);
      break;
    }
    if (out.stoppedAtBudget) {
      out.nextHandle = handle;
      break;
    }
  }
  out.costUsd = (funds - remaining()) / 1000;
  return out;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (n: string) => {
    const i = args.indexOf(n);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const outPath = flag("--out") ?? "posts.jsonl";
  const per = Number(flag("--per-account") ?? 50);
  const days = Number(flag("--days") ?? 30);
  const budget = Number(flag("--budget") ?? 10);
  const mode = (flag("--mode") ?? "search") === "timeline" ? "timeline" : "search";
  const startAt = flag("--start-at")?.replace(/^@/, "").toLowerCase();
  const file = args[0];
  const token = process.env.X_BEARER_TOKEN;
  if (!file || !token) {
    console.error("usage: X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl [--per-account 100] [--days 30] [--budget 10] [--start-at handle] [--mode search|timeline]");
    process.exit(2);
  }
  const all = readHandles(readFileSync(file, "utf8"));
  const from = startAt ? all.findIndex((h) => h.toLowerCase() === startAt) : 0;
  if (from < 0) {
    console.error(`--start-at: @${startAt} is not in ${file}`);
    process.exit(2);
  }
  const handles = all.slice(from);
  console.log(`${handles.length} accounts, up to ${per} posts each from the last ${days} days.`);
  console.log(`At the configured price estimate this run (${mode} mode) costs at most $${maxCost(handles.length, per, mode).toFixed(2)}. It stops at your budget of $${budget.toFixed(2)} (change it with --budget).\n`);
  const r = await importPosts(handles, { token, perAccount: per, days, budgetUsd: budget, mode, log: (l) => console.log(l) });
  const interruptedEmpty = r.nextHandle && !r.posts.length;
  if (!interruptedEmpty) writeFileSync(outPath, r.posts.map((p) => JSON.stringify(p)).join("\n") + (r.posts.length ? "\n" : ""));
  const found = r.accounts.filter((a) => a.found).length;
  console.log(`\n${r.posts.length} posts with numbers from ${found} of ${handles.length} accounts. ${interruptedEmpty ? "No file written." : "Saved to " + outPath + "."} X API requests made: ${r.requests}. Estimated cost $${r.costUsd.toFixed(3)} for them${r.stoppedAtBudget ? " (stopped at the budget)" : ""}.`);
  if (r.nextHandle) {
    if (r.accounts.some((a) => a.handle === r.nextHandle && a.read > 0)) {
      console.log(`@${r.nextHandle} was partially read. Restarting reads its first page again and may repeat charges. Allow at least $${maxCost(1, per, mode).toFixed(3)} in the new budget to cover this account at the configured estimate.`);
    }
    console.log(`Continue with --start-at ${r.nextHandle} --out more-posts.jsonl using a fresh output file. The grader deduplicates status links across joined files.`);
  }
  if (!interruptedEmpty) console.log(`Next: bun run src/grade.ts ${outPath} --report grades.md`);
}

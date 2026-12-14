// Pulls recent posts from a list of X accounts through the official X API v2, for bulk grading.
//
//   X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl [--per-account 100] [--days 30] [--budget 10] [--start-at handle]
//   bun run src/grade.ts posts.jsonl --report grades.md
//
// Uses GET /2/users/by/username/{username} and GET /2/users/{id}/tweets (replies and reposts excluded).
// Reading posts through the X API is billed by X on your developer account; this script prints how many
// requests it made. Only posts with something Receipts can check (a cashtag, a percent, a market cap...) are kept.
// It never posts, follows or reads anything but these public timelines.

import { readFileSync, writeFileSync } from "node:fs";
import type { PostInput } from "./grade.ts";

export const X_API = "https://api.x.com/2";
/** X pay-per-use read prices, per resource returned (docs.x.com/x-api/getting-started/pricing, read 14 Dec 2026). X can change them. */
export const PRICE = { user: 0.01, post: 0.005 };
/** The same test the extension uses to decide whether a post is worth checking. */
export const WORTH = /\$[A-Za-z]|\d\s*%|\d+(?:\.\d+)?x\b|market ?cap|mcap|\bfdv\b|\bATH\b|all[- ]time high|liquidity|volume|top \d+ holders/i;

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
  /** The first account not read, to pass as --start-at on the next run. */
  nextHandle?: string;
}

/** The most a run can cost: one user read per account and up to perAccount post reads each. */
export function maxCost(accounts: number, perAccount: number): number {
  return accounts * PRICE.user + accounts * perAccount * PRICE.post;
}

export async function importPosts(handles: string[], opts: ImportOptions): Promise<ImportResult> {
  const f = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? (() => {});
  const per = Math.max(5, Math.min(opts.perAccount ?? 100, 3200));
  const start = new Date((opts.now ?? new Date()).getTime() - (opts.days ?? 30) * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const out: ImportResult = { posts: [], requests: 0, accounts: [], costUsd: 0, stoppedAtBudget: false, outOfCredits: false };
  const budget = opts.budgetUsd ?? 10;
  let users = 0;
  let postsRead = 0;
  const cost = () => users * PRICE.user + postsRead * PRICE.post;

  const get = async (url: string): Promise<{ status: number; body: any }> => {
    for (let attempt = 0; attempt < 3; attempt++) {
      out.requests++;
      const res = await f(url, { headers: { authorization: `Bearer ${opts.token}`, "user-agent": "receipts/0.2" } });
      if (res.status === 429) {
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
      } catch {}
      return { status: res.status, body };
    }
    return { status: 429, body: undefined };
  };

  for (const handle of handles) {
    if (cost() + PRICE.user + 5 * PRICE.post > budget) {
      out.stoppedAtBudget = true;
      out.nextHandle = handle;
      log(`stopped at the $${budget} budget before @${handle}`);
      break;
    }
    const acct = { handle, found: false, read: 0, kept: 0 } as ImportResult["accounts"][number];
    out.accounts.push(acct);
    const u = await get(`${X_API}/users/by/username/${handle}`);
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
      if (u.status === 401) break; // a bad token fails every account the same way
      continue;
    }
    acct.found = true;
    users++;
    const id = u.body.data.id;
    const name = typeof u.body.data.username === "string" ? u.body.data.username : handle;
    let next: string | undefined;
    while (acct.read < per) {
      // Ask only for as many posts as the budget still covers.
      const room = Math.floor((budget - cost()) / PRICE.post);
      if (room < 5) {
        out.stoppedAtBudget = true;
        break;
      }
      const q = new URLSearchParams({
        max_results: String(Math.min(100, room, Math.max(5, per - acct.read))),
        exclude: "replies,retweets",
        start_time: start,
        "post.fields": "created_at,note_post",
      });
      if (next) q.set("pagination_token", next);
      const r = await get(`${X_API}/users/${id}/tweets?${q}`);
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
        const text = typeof p?.note_post?.text === "string" ? p.note_post.text : p?.text;
        if (typeof text !== "string" || typeof p?.id !== "string" || !WORTH.test(text)) continue;
        acct.kept++;
        out.posts.push({ url: `https://x.com/${name}/status/${p.id}`, text: text.slice(0, 2000), postedAt: typeof p.created_at === "string" ? p.created_at : undefined });
      }
      next = r.body?.meta?.next_token;
      if (!next) break;
    }
    log(`@${name}: ${acct.read} posts read, ${acct.kept} with numbers to check${acct.error ? `; ${acct.error}` : ""}`);
    if (out.outOfCredits) {
      // Read this account again on the next run, since its posts may be cut short.
      out.nextHandle = handle;
      log(`X API: out of credits (HTTP 402) during @${handle}. Add credits in the X Developer Console, then run again with --start-at ${handle}.`);
      break;
    }
    if (out.stoppedAtBudget) break;
  }
  out.costUsd = Math.round(cost() * 1000) / 1000;
  return out;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (n: string) => {
    const i = args.indexOf(n);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const outPath = flag("--out") ?? "posts.jsonl";
  const per = Number(flag("--per-account") ?? 100);
  const days = Number(flag("--days") ?? 30);
  const budget = Number(flag("--budget") ?? 10);
  const file = args[0];
  const token = process.env.X_BEARER_TOKEN;
  if (!file || !token) {
    console.error("usage: X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl [--per-account 100] [--days 30] [--budget 10] [--start-at handle]");
    process.exit(2);
  }
  const all = readHandles(readFileSync(file, "utf8"));
  const startAt = flag("--start-at")?.replace(/^@/, "").toLowerCase();
  const from = startAt ? all.findIndex((h) => h.toLowerCase() === startAt) : 0;
  if (from < 0) {
    console.error(`--start-at: @${startAt} is not in ${file}`);
    process.exit(2);
  }
  const handles = all.slice(from);
  console.log(`${handles.length} accounts, up to ${per} posts each from the last ${days} days.`);
  console.log(`At X's listed prices this run costs at most $${maxCost(handles.length, per).toFixed(2)}. It stops at your budget of $${budget.toFixed(2)} (change it with --budget).\n`);
  const r = await importPosts(handles, { token, perAccount: per, days, budgetUsd: budget, log: (l) => console.log(l) });
  writeFileSync(outPath, r.posts.map((p) => JSON.stringify(p)).join("\n") + (r.posts.length ? "\n" : ""));
  const found = r.accounts.filter((a) => a.found).length;
  console.log(`\n${r.posts.length} posts with numbers from ${found} of ${handles.length} accounts, in ${outPath}. X API requests made: ${r.requests}. X charges about $${r.costUsd.toFixed(2)} for them${r.stoppedAtBudget ? " (stopped at the budget)" : ""}.`);
  if (r.nextHandle) console.log(`Stopped before @${r.nextHandle}. To read the rest, run again with --start-at ${r.nextHandle} --out another file, then join the files with cat.`);
  console.log(`Next: bun run src/grade.ts ${outPath} --report grades.md`);
}

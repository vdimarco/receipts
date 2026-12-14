// Pulls recent posts from a list of X accounts through the official X API v2, for bulk grading.
//
//   X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl [--per-account 100] [--days 30]
//   bun run src/grade.ts posts.jsonl --report grades.md
//
// Uses GET /2/users/by/username/{username} and GET /2/users/{id}/tweets (replies and reposts excluded).
// Reading posts through the X API is billed by X on your developer account; this script prints how many
// requests it made. Only posts with something Receipts can check (a cashtag, a percent, a market cap...) are kept.
// It never posts, follows or reads anything but these public timelines.

import { readFileSync, writeFileSync } from "node:fs";
import type { PostInput } from "./grade.ts";

export const X_API = "https://api.x.com/2";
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
}

export interface ImportResult {
  posts: PostInput[];
  requests: number;
  accounts: { handle: string; found: boolean; read: number; kept: number; error?: string }[];
}

export async function importPosts(handles: string[], opts: ImportOptions): Promise<ImportResult> {
  const f = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const log = opts.log ?? (() => {});
  const per = Math.max(5, Math.min(opts.perAccount ?? 100, 3200));
  const start = new Date((opts.now ?? new Date()).getTime() - (opts.days ?? 30) * 86400_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  const out: ImportResult = { posts: [], requests: 0, accounts: [] };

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
    const acct = { handle, found: false, read: 0, kept: 0 } as ImportResult["accounts"][number];
    out.accounts.push(acct);
    const u = await get(`${X_API}/users/by/username/${handle}`);
    if (u.status !== 200 || typeof u.body?.data?.id !== "string") {
      acct.error = u.status === 401 || u.status === 403 ? `X API refused (HTTP ${u.status})` : `not found (HTTP ${u.status})`;
      log(`@${handle}: ${acct.error}`);
      if (u.status === 401) break; // a bad token fails every account the same way
      continue;
    }
    acct.found = true;
    const id = u.body.data.id;
    const name = typeof u.body.data.username === "string" ? u.body.data.username : handle;
    let next: string | undefined;
    while (acct.read < per) {
      const q = new URLSearchParams({
        max_results: String(Math.min(100, Math.max(5, per - acct.read))),
        exclude: "replies,retweets",
        start_time: start,
        "post.fields": "created_at,note_post",
      });
      if (next) q.set("pagination_token", next);
      const r = await get(`${X_API}/users/${id}/tweets?${q}`);
      if (r.status !== 200) {
        acct.error = `timeline not read (HTTP ${r.status})`;
        break;
      }
      for (const p of Array.isArray(r.body?.data) ? r.body.data : []) {
        acct.read++;
        const text = typeof p?.note_post?.text === "string" ? p.note_post.text : p?.text;
        if (typeof text !== "string" || typeof p?.id !== "string" || !WORTH.test(text)) continue;
        acct.kept++;
        out.posts.push({ url: `https://x.com/${name}/status/${p.id}`, text: text.slice(0, 2000), postedAt: typeof p.created_at === "string" ? p.created_at : undefined });
      }
      next = r.body?.meta?.next_token;
      if (!next) break;
    }
    log(`@${name}: ${acct.read} posts read, ${acct.kept} with numbers to check${acct.error ? `; ${acct.error}` : ""}`);
  }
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
  const file = args[0];
  const token = process.env.X_BEARER_TOKEN;
  if (!file || !token) {
    console.error("usage: X_BEARER_TOKEN=... bun run src/x-import.ts accounts/crypto-kols.txt --out posts.jsonl [--per-account 100] [--days 30]");
    process.exit(2);
  }
  const handles = readHandles(readFileSync(file, "utf8"));
  console.log(`${handles.length} accounts, up to ${per} posts each from the last ${days} days.\n`);
  const r = await importPosts(handles, { token, perAccount: per, days, log: (l) => console.log(l) });
  writeFileSync(outPath, r.posts.map((p) => JSON.stringify(p)).join("\n") + (r.posts.length ? "\n" : ""));
  const found = r.accounts.filter((a) => a.found).length;
  console.log(`\n${r.posts.length} posts with numbers from ${found} of ${handles.length} accounts, in ${outPath}. X API requests made: ${r.requests}.`);
  console.log(`Next: bun run src/grade.ts ${outPath} --report grades.md`);
}

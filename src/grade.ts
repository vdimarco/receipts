// Grades many posts at once and ranks their accounts.
//
//   bun run src/grade.ts posts.txt [--receipts] [--delay 1500] [--data data/scores.json] [--report report.md]
//
// posts.txt is either JSON Lines ({"url": "https://x.com/<handle>/status/<id>", "text": "...", "postedAt": "..."})
// or plain text: a status link on its own line, then the post's text, then the next link. Each post is checked
// at the time it was posted (read from its status ID when postedAt is missing) and saved under its account.
// --receipts also writes a Solana receipt per post (needs SOLANA_KEYPAIR).

import { readFileSync, writeFileSync } from "node:fs";
import { parseClaims } from "./claims.ts";
import { check, configFromEnv, type CheckConfig } from "./check.ts";
import { scoreCounts } from "./verify.ts";
import { describe, emptyStore, loadStore, MIN_POSTS, rankPoints, parseStatusUrl, recordCheck, saveStore, scoreAccounts, type AccountScore, type Store } from "./scores.ts";

export interface PostInput {
  url: string;
  text: string;
  postedAt?: string;
}

/** X status IDs are snowflakes: the top bits are milliseconds since 2010-11-04T01:42:54.657Z. */
export function postedFromId(id: string): string | undefined {
  if (!/^\d{15,20}$/.test(id)) return undefined;
  return new Date(Number((BigInt(id) >> 22n) + 1288834974657n)).toISOString();
}

const STATUS_LINE = /^\s*(https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{5,25})(?:[/?#]\S*)?\s*$/;

/** Reads JSON Lines or the plain "link, then text" format. Posts without a status link are skipped. */
export function parsePosts(raw: string): { posts: PostInput[]; skipped: number } {
  const posts: PostInput[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  const add = (p: PostInput) => {
    const status = parseStatusUrl(p.url);
    if (!status || seen.has(status.id) || typeof p.text !== "string" || !p.text.trim()) {
      skipped++;
      return;
    }
    seen.add(status.id);
    posts.push({
      url: `https://x.com/${status.handle}/status/${status.id}`,
      text: p.text.slice(0, 2000),
      postedAt: typeof p.postedAt === "string" ? p.postedAt : undefined,
    });
  };
  const lines = raw.split(/\r?\n/);
  // A single malformed JSON line shouldn't discard every other post in the file.
  const first = lines.find(l => l.trimStart().startsWith("{") || STATUS_LINE.test(l));
  if (first?.trimStart().startsWith("{")) {
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        add(JSON.parse(line));
      } catch {
        skipped++;
      }
    }
    return { posts, skipped };
  }
  let cur: PostInput | undefined;
  const flush = () => {
    if (cur) add({ ...cur, text: cur.text.trim() });
  };
  for (const line of lines) {
    const m = line.match(STATUS_LINE);
    if (m) {
      flush();
      cur = { url: m[1], text: "" };
    } else if (cur) cur.text += `${line}\n`;
  }
  flush();
  return { posts, skipped };
}

export interface GradeLine {
  url: string;
  handle: string;
  held: number;
  off: number;
  olderData: number;
  unknown: number;
  opinion: number;
  receipt?: string;
  error?: string;
  /** An incomplete refresh can leave a previous score intact. */
  recorded?: boolean;
  /** True when the post had no claim Receipts can parse; it is not checked, scored or waited on. */
  nothingToCheck?: boolean;
}

/** Checks each post in turn and saves it to the store. */
export async function gradePosts(
  posts: PostInput[],
  store: Store,
  cfg: CheckConfig,
  opts: { delayMs?: number; sleep?: (ms: number) => Promise<void>; onPost?: (l: GradeLine, i: number) => void } = {},
): Promise<GradeLine[]> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const out: GradeLine[] = [];
  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const s = parseStatusUrl(p.url)!;
    const postedAt = p.postedAt ?? postedFromId(s.id);
    let line: GradeLine;
    // A post with nothing to check needs no CoinGecko call, so it is not scored and the grader doesn't wait after it.
    if (parseClaims(p.text).length === 0) {
      line = { url: p.url, handle: s.handle, held: 0, off: 0, olderData: 0, unknown: 0, opinion: 0, nothingToCheck: true };
      out.push(line);
      opts.onPost?.(line, i);
      continue;
    }
    try {
      const r = await check({ text: p.text, postedAt, url: p.url }, cfg);
      const saved = recordCheck(store, { url: p.url, result: r.result, hash: r.hash, receipt: r.receipt?.signature });
      line = {
        url: p.url,
        handle: s.handle,
        ...scoreCounts(r.result),
        receipt: r.receipt?.signature,
        recorded: !!saved,
        error: !saved ? "incomplete refresh, kept earlier score" : r.receipt?.error ? `receipt not written: ${r.receipt.error}` : undefined,
      };
    } catch (e) {
      line = { url: p.url, handle: s.handle, held: 0, off: 0, olderData: 0, unknown: 0, opinion: 0, error: String((e as Error).message ?? e) };
    }
    out.push(line);
    opts.onPost?.(line, i);
    if (i < posts.length - 1 && (opts.delayMs ?? 0) > 0) await sleep(opts.delayMs!);
  }
  return out;
}

/** Keep unrelated history and failed rechecks out of a single batch's report and ranks. */
export function batchScores(store: Store, lines: GradeLine[]): AccountScore[] {
  const batch = emptyStore();
  for (const line of lines) {
    if (!line.recorded) continue;
    const status = parseStatusUrl(line.url);
    if (!status) continue;
    const key = `${status.handle.toLowerCase()}/${status.id}`;
    if (!store.posts[key]) continue;
    batch.posts[key] = store.posts[key];
    if (store.votes[key]) batch.votes[key] = store.votes[key];
  }
  return scoreAccounts(batch);
}

const pct = (x?: number) => (x === undefined ? "–" : `${(x * 100).toFixed(0)}%`);

/** A Markdown leaderboard, with the method stated, so it can be shared as is. */
export function reportMarkdown(accounts: AccountScore[], lines: Pick<GradeLine, "url" | "error">[], when: Date): string {
  const rows = accounts.map(a =>
    `| ${a.rank ?? "–"} | [@${a.handle}](https://x.com/${a.handle}) | ${a.cleanPosts} of ${a.checkedPosts} | ${rankPoints(a)} | ${a.held} of ${a.numbers} | ${pct(a.accuracy)} | ${a.olderData} | ${a.unknown} | ${a.opinion} |`,
  );
  const failed = lines.filter((l) => l.error);
  return [
    `# Receipts account grades`,
    ``,
    `Graded ${when.toISOString().slice(0, 16).replace("T", " ")} UTC from ${lines.length} post${lines.length === 1 ? "" : "s"}. ${accounts.filter(a => a.ranked).length} of ${accounts.length} accounts qualified for a rank.`,
    ``,
    `| Rank | Account | Clean / checked posts | Score / 100 | Held / checked numbers | Accuracy | Older data | Unverified | Opinion |`,
    `|---|---|---|---|---|---|---|---|---|`,
    ...rows,
    ``,
    `A checked post has at least one checked number. A clean post has no misses among those numbers. Each post counts once. Accuracy is the share of checked numbers that held up. A miss that matches older data still counts as a miss. Unverified claims, opinions, Community Notes and votes have no effect on the score.`,
    ``,
    `Accounts need ${MIN_POSTS} checked posts for a rank. The score out of 100 uses the lower end of a 90% Wilson interval for the share of clean posts. Equal scores at one decimal place share a rank. Unranked accounts follow in order of checked post count. This sample covers only the posts in this batch.`,
    ...(failed.length ? [``, `${failed.length} post${failed.length === 1 ? "" : "s"} had a problem.`, ...failed.map(l => `- ${l.url} (${l.error})`)] : []),
    ``,
  ].join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const receipts = args.includes("--receipts");
  if (receipts) args.splice(args.indexOf("--receipts"), 1);
  const dataPath = flag("--data") ?? process.env.RECEIPTS_DATA ?? "data/scores.json";
  const reportPath = flag("--report");
  const delayArg = flag("--delay");
  const file = args[0];
  if (!file) {
    console.error("usage: bun run src/grade.ts posts.txt [--receipts] [--delay ms] [--data data/scores.json] [--report report.md]");
    process.exit(2);
  }
  const { posts, skipped } = parsePosts(readFileSync(file, "utf8"));
  const cfg = configFromEnv();
  if (!receipts) cfg.receipt = undefined;
  else if (!cfg.receipt) console.error("--receipts needs SOLANA_KEYPAIR in .env; grading without receipts.");
  cfg.outDir = undefined;
  // The public CoinGecko API allows a few dozen calls a minute; a post can take several.
  const delayMs = delayArg ? Number(delayArg) : cfg.cg.apiKey ? 500 : 8000;
  console.log(`${posts.length} post${posts.length === 1 ? "" : "s"} to grade${skipped ? ` (${skipped} skipped: no status link, no text or a duplicate)` : ""}, ${delayMs} ms apart${receipts && cfg.receipt ? ", with Solana receipts" : ""}.\n`);
  const store = loadStore(dataPath);
  const lines = await gradePosts(posts, store, cfg, {
    delayMs,
    onPost: (l, i) => {
      if (l.recorded) saveStore(dataPath, store);
      console.log(`${String(i + 1).padStart(4)}  @${l.handle.padEnd(16)} ✓${l.held} ✗${l.off}${l.olderData ? ` (${l.olderData} older data)` : ""} ?${l.unknown} ~${l.opinion}${l.nothingToCheck ? "  nothing to check" : ""}${l.error ? `  ${l.error}` : ""}`);
    },
  });
  const accounts = batchScores(store, lines);
  console.log("");
  for (const a of accounts) console.log(describe(a));
  if (reportPath) {
    writeFileSync(reportPath, reportMarkdown(accounts, lines, new Date()));
    console.log(`\nreport: ${reportPath}`);
  }
  console.log(`\nscores saved to ${dataPath}; see them all with: bun run src/leaderboard.ts`);
}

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
import { describe, loadStore, parseStatusUrl, recordCheck, saveStore, scoreAccounts, type AccountScore, type Store } from "./scores.ts";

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

const STATUS_LINE = /^\s*(https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/\d{5,25})\S*\s*$/;

/** Reads JSON Lines or the plain "link, then text" format. Posts without a status link are skipped. */
export function parsePosts(raw: string): { posts: PostInput[]; skipped: number } {
  const posts: PostInput[] = [];
  let skipped = 0;
  const lines = raw.split(/\r?\n/);
  const jsonish = lines.filter((l) => l.trim()).every((l) => l.trim().startsWith("{"));
  if (jsonish) {
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const o = JSON.parse(line);
        const s = parseStatusUrl(o?.url);
        if (!s || typeof o.text !== "string" || !o.text.trim()) {
          skipped++;
          continue;
        }
        posts.push({ url: o.url, text: o.text.slice(0, 2000), postedAt: typeof o.postedAt === "string" ? o.postedAt : undefined });
      } catch {
        skipped++;
      }
    }
    return { posts, skipped };
  }
  let cur: PostInput | undefined;
  const flush = () => {
    if (cur && cur.text.trim()) posts.push({ ...cur, text: cur.text.trim().slice(0, 2000) });
    else if (cur) skipped++;
  };
  for (const line of lines) {
    const m = line.match(STATUS_LINE);
    if (m) {
      flush();
      cur = { url: m[1], text: "" };
    } else if (cur) cur.text += `${line}\n`;
  }
  flush();
  // De-duplicate: the same post twice counts once.
  const seen = new Set<string>();
  const unique = posts.filter((p) => {
    const k = p.url.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { posts: unique, skipped: skipped + posts.length - unique.length };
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
      recordCheck(store, { url: p.url, result: r.result, hash: r.hash, receipt: r.receipt?.signature });
      line = {
        url: p.url,
        handle: s.handle,
        ...scoreCounts(r.result),
        receipt: r.receipt?.signature,
        error: r.receipt?.error ? `receipt not written: ${r.receipt.error}` : undefined,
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

const pct = (x?: number) => (x === undefined ? "–" : `${Math.round(x * 100)}%`);

/** A Markdown leaderboard, with the method stated, so it can be shared as is. */
export function reportMarkdown(accounts: AccountScore[], lines: GradeLine[], when: Date): string {
  const rows = accounts.map((a, i) => {
    const rank = a.ranked ? String(accounts.filter((x, j) => x.ranked && j <= i).length) : "–";
    return `| ${rank} | [@${a.handle}](https://x.com/${a.handle}) | ${a.held} of ${a.numbers} | ${pct(a.accuracy)} | ${pct(a.rankScore)} | ${a.olderData} | ${a.notes} | ${a.posts} |`;
  });
  const failed = lines.filter((l) => l.error);
  return [
    `# Receipts account grades`,
    ``,
    `Graded ${when.toISOString().slice(0, 16).replace("T", " ")} UTC from ${lines.length} post${lines.length === 1 ? "" : "s"}. Each number in each post was checked against CoinGecko data at the time the post went out.`,
    ``,
    `| Rank | Account | Numbers that held up | Accuracy | Rank score | Older data | Community Notes | Posts |`,
    `|---|---|---|---|---|---|---|---|`,
    ...rows,
    ``,
    `How to read this: every checked number counts. Accuracy counts a number that matched CoinGecko a few hours before the post as half a miss. Rank score is the low end of a 90% interval on accuracy, minus 0.05 per Community Note, so 2 of 2 ranks below 22 of 22. Forecasts, targets, history, moves from a reference point, stock posts and numbers Receipts can't tie to a coin and a time count as can't-check, never as a miss. The grade covers only the posts listed here, not everything the account has posted.`,
    ...(failed.length ? [``, `${failed.length} post${failed.length === 1 ? "" : "s"} had a problem: ${failed.map((l) => `${l.url} (${l.error})`).join("; ")}`] : []),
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
      saveStore(dataPath, store);
      console.log(`${String(i + 1).padStart(4)}  @${l.handle.padEnd(16)} ✓${l.held} ✗${l.off}${l.olderData ? ` (${l.olderData} older data)` : ""} ?${l.unknown} ~${l.opinion}${l.nothingToCheck ? "  nothing to check" : ""}${l.error ? `  ${l.error}` : ""}`);
    },
  });
  const graded = new Set(lines.map((l) => l.handle.toLowerCase()));
  const accounts = scoreAccounts(store).filter((a) => graded.has(a.handle.toLowerCase()));
  console.log("");
  for (const a of accounts) console.log(describe(a));
  if (reportPath) {
    writeFileSync(reportPath, reportMarkdown(accounts, lines, new Date()));
    console.log(`\nreport: ${reportPath}`);
  }
  console.log(`\nscores saved to ${dataPath}; see them all with: bun run src/leaderboard.ts`);
}

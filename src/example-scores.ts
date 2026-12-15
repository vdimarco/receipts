// Scores the accounts behind the live-run posts in examples/, from the saved results and the saved CoinGecko
// responses. No network: anyone can rerun it and get the same table.
//   bun run src/example-scores.ts            prints the table and updates both Markdown reports
import { readFileSync, writeFileSync } from "node:fs";
import type { CheckResult } from "./check.ts";
import { parseClaims } from "./claims.ts";
import { parseHistory } from "./coingecko.ts";
import { parsePosts, reportMarkdown, type GradeLine } from "./grade.ts";
import { describe, emptyStore, loadStore, recordCheck, scoreAccounts } from "./scores.ts";
import { findDataTime } from "./verify.ts";

export const EXAMPLES: Record<string, string> = {
  havochl: "https://x.com/Havochl_/status/2131680778711167218",
  dusts: "https://x.com/DustsCapital/status/2131777748506919223",
  scarlett: "https://x.com/ScarlettMetaX/status/2131798493178036552",
  pranay: "https://x.com/pranaycrypto/status/2131719150292640004",
};

const WINDOW: Record<string, string> = { "24 hours": "24h", "7 days": "7d", "30 days": "30d" };

/**
 * The saved results predate the older-data check. Re-run it on the saved price history: rebuild each token's
 * price and move claims from its verdicts, and mark the off marks whose figures CoinGecko matched earlier.
 */
export function markOlderData(result: CheckResult, calls: any[]): number {
  if (!result.postedAt) return 0;
  const postedAt = new Date(result.postedAt);
  let marked = 0;
  const tokens = [...new Set(result.verdicts.filter((v) => v.status === "off" && v.token).map((v) => v.token!))];
  for (const token of tokens) {
    const mine = result.verdicts.filter((v) => v.token === token && (v.kind === "price" || v.kind === "change"));
    const parts = [token];
    for (const v of mine) {
      if (v.kind === "price" && !/at or (above|below)/.test(v.text)) parts.push(v.anchor);
      const w = v.text.match(/over (24 hours|7 days|30 days)/)?.[1];
      if (v.kind === "change" && w) parts.push(`${WINDOW[w]} ${v.anchor}`);
    }
    const name = mine[0]?.text.match(/^(?:The post says .*?CoinGecko|([A-Z][\w .]+?) (?:was|moved))/)?.[1] ?? token;
    for (const rec of calls.filter((c) => /^history /.test(c.label) && c.status === 200)) {
      const h = parseHistory(rec.response, rec, postedAt);
      const dt = findDataTime(h, parseClaims(parts.join(" | ")), postedAt, name);
      if (!dt) continue;
      // The matching history belongs to this token only if its price at the post time is the one the verdicts quote.
      const quoted = mine.find((v) => v.kind === "price")?.text.match(/was \$([\d,.]+)/)?.[1];
      if (quoted && Math.abs(h!.price!.v - Number(quoted.replace(/,/g, ""))) / h!.price!.v > 0.001) continue;
      for (const v of result.verdicts) {
        if (v.token === token && v.status === "off" && (v.kind === "change" || v.kind === "price") && !v.olderData && dt.matched.some(c => c.anchor === v.anchor)) {
          v.olderData = true;
          marked++;
        }
      }
      break;
    }
  }
  return marked;
}

export function exampleStore(dir = "examples") {
  const store = emptyStore();
  const lines: GradeLine[] = [];
  for (const [name, url] of Object.entries(EXAMPLES)) {
    const result: CheckResult = JSON.parse(readFileSync(`${dir}/${name}.result.json`, "utf8"));
    const calls = JSON.parse(readFileSync(`${dir}/${name}.calls.json`, "utf8"));
    markOlderData(result, calls);
    const saved = recordCheck(store, { url, result, now: new Date(result.checkedAt) });
    if (!saved) throw new Error(`No saved result for ${name}`);
    const { handle, held, off, olderData, unknown, opinion } = saved;
    lines.push({ url, handle, held, off, olderData, unknown, opinion, recorded: true });
  }
  return { store, lines };
}

if (import.meta.main) {
  const { store, lines } = exampleStore();
  const accounts = scoreAccounts(store);
  for (const a of accounts) console.log(describe(a));
  const md = reportMarkdown(accounts, lines, new Date("2026-12-12T23:12:00Z"))
    .replace(/^Graded .*$/m, "Scored from the four live-run posts of 12 Dec 2026, one post per account, with the CoinGecko responses saved in this folder. Rerun with `bun run src/example-scores.ts`.");
  writeFileSync("examples/leaderboard.md", md);
  // The larger run kept per-post counts rather than raw responses. Preserve those counts.
  const kol = scoreAccounts(loadStore("examples/kol-results.json"));
  const { posts } = parsePosts(readFileSync("examples/kol-posts.jsonl", "utf8"));
  const report = reportMarkdown(kol, posts, new Date("2026-12-14T18:47:00Z"));
  const note = "This historical sample includes two known parser errors. A $SPY price and a one-year Bitcoin move were counted as matches. The table preserves the original [per-post counts](kol-results.json).";
  writeFileSync("examples/kol-grades.md", report.replace("\n| Rank", `\n${note}\n\n| Rank`));
  console.log("\nwrote examples/leaderboard.md and examples/kol-grades.md");
}

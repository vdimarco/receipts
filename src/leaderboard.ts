// Prints the account leaderboard.
//   bun run src/leaderboard.ts                       from this machine's saved checks (data/scores.json)
//   bun run src/leaderboard.ts --chain <wallet,...>  from Receipts memos on Solana devnet, checked by those wallets
import { readChain } from "./chain.ts";
import { loadStore, MIN_POSTS, rankPoints, scoreAccounts, type AccountScore } from "./scores.ts";

const args = process.argv.slice(2);
const i = args.indexOf("--chain");
let accounts: AccountScore[];
if (i >= 0) {
  const wallets = (args[i + 1] ?? process.env.RECEIPTS_WALLETS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!wallets.length) {
    console.error("usage: bun run src/leaderboard.ts --chain <wallet,wallet,...>");
    process.exit(2);
  }
  const read = await readChain(wallets, { rpcUrl: process.env.SOLANA_RECEIPT_RPC_URL || undefined });
  for (const w of read.wallets) console.log(`wallet ${w.address}: ${w.error ? `not read (${w.error})` : `${w.receipts} ${w.receipts === 1 ? "receipt" : "receipts"}`}`);
  accounts = scoreAccounts(read.store);
} else {
  accounts = scoreAccounts(loadStore(process.env.RECEIPTS_DATA || "data/scores.json"));
}

const pct = (x?: number) => (x === undefined ? "–" : `${(x * 100).toFixed(0)}%`);
console.log(`\nrank  account             clean/posts    score  held/checked  accuracy  older data  notes  readers agree  reasons`);
for (const a of accounts) {
  console.log([
    String(a.rank ?? "–").padStart(4),
    `@${a.handle.padEnd(16)}`,
    `${a.cleanPosts}/${a.checkedPosts}`.padStart(12),
    rankPoints(a).padStart(7),
    `${a.held}/${a.numbers}`.padStart(12),
    pct(a.accuracy).padStart(8),
    String(a.olderData).padStart(10),
    String(a.notes).padStart(5),
    a.communityAgree === undefined ? "–" : `${pct(a.communityAgree)} of ${a.agree + a.disagree}`,
    String(a.reasons),
  ].join("  "));
}
if (!accounts.length) console.log("  (no posts yet)");
console.log(`\nRanks begin at ${MIN_POSTS} checked posts. A post is clean when every checked number held up. Each post counts once.`);
console.log("The score out of 100 uses the lower end of a 90% Wilson interval on clean posts. Equal displayed scores share a rank.");
console.log("Accuracy is held / checked numbers. Older data still counts as a miss. Notes and reader feedback do not affect rank.");

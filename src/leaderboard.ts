// Prints the account leaderboard.
//   bun run src/leaderboard.ts                       from this machine's saved checks (data/scores.json)
//   bun run src/leaderboard.ts --chain <wallet,...>  from Receipts memos on Solana devnet, checked by those wallets
import { readChain } from "./chain.ts";
import { loadStore, MIN_NUMBERS, scoreAccounts, type AccountScore } from "./scores.ts";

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

const pct = (x?: number) => (x === undefined ? "  -  " : `${(x * 100).toFixed(0).padStart(3)}%`);
console.log(`\n rank  account            held/checked  accuracy  rank score  older data  notes  readers agree`);
let rank = 0;
for (const a of accounts) {
  const r = a.ranked ? String(++rank).padStart(4) : "   -";
  console.log(
    `${r}  @${a.handle.padEnd(16)}  ${`${a.held}/${a.numbers}`.padStart(12)}  ${pct(a.accuracy).padStart(8)}  ${pct(a.rankScore).padStart(10)}  ${String(a.olderData).padStart(10)}  ${String(a.notes).padStart(5)}  ${a.communityAgree === undefined ? "-" : `${pct(a.communityAgree)} of ${a.agree + a.disagree}`}`,
  );
}
if (!accounts.length) console.log("  (no checked posts yet)");
console.log(`\nRanked once an account has ${MIN_NUMBERS} checked numbers. Rank score is the low end of a 90% interval on accuracy, minus 0.05 per Community Note.`);

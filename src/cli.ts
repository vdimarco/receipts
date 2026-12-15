// bun run src/cli.ts "post text" [--posted-at 2026-12-12T10:00:00Z]
import { check, configFromEnv } from "./check.ts";

const args = process.argv.slice(2);
const i = args.indexOf("--posted-at");
const postedAt = i >= 0 ? args.splice(i, 2)[1] : undefined;
const text = args.join(" ");
if (!text) {
  console.error('usage: bun run src/cli.ts "post text" [--posted-at ISO-time]');
  process.exit(2);
}
const MARK = { checks: "✓ checks out ", off: "✗ off        ", unknown: "? can't check", vague: "~ opinion    " };
const { result, receipt, hash } = await check({ text, postedAt }, configFromEnv());
for (const v of result.verdicts) {
  console.log(`${MARK[v.status]}  "${v.anchor}"  ${v.text}${v.sources.length ? `  [calls ${v.sources.join(", ")}]` : ""}`);
}
for (const c of result.context) console.log(`  context  ${c.text}  [calls ${c.sources.join(", ")}]`);
console.log(`\nresult: out/${hash.slice(0, 16)}.result.json   calls: out/${hash.slice(0, 16)}.calls.json`);
if (receipt) console.log(receipt.signature ? `submitted to Solana ${receipt.cluster}: ${receipt.explorer ?? receipt.signature}` : `receipt not written: ${receipt.error}`);

import { readFileSync, writeFileSync } from "node:fs";
import { inboxPath } from "../src/contributions.ts";
import { proveReview } from "../src/review-proof.ts";
import { reservedIds } from "./release.ts";
import { loadMarkets } from "./review-markets.ts";

export { proveReview };

if (import.meta.main) {
  const [input, output, ...rest] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || !input || !output || rest.length) throw new Error("Usage: bun run review:proof export.jsonl proof.json");
  const rows = readFileSync(input, "utf8").split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
  const audit = proveReview(path, rows, loadMarkets(path), reservedIds());
  writeFileSync(output, JSON.stringify(audit,null,2)+"\n", { mode:0o600, flag:"wx" });
  console.log(JSON.stringify({ ...audit.totals, posts:audit.posts.length, duplicateDays:audit.sameAuthorDay.length }));
}

// Browser staging test only. The caller supplies a disposable empty directory.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ContributionInbox } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import { ReviewQueue } from "../src/review.ts";

if (import.meta.main) {
  const dir = Bun.argv[2];
  if (!dir || !dir.includes("/receipts-form-browser-")) throw new Error("Expected disposable directory");
  const path = join(dir, "contributions.sqlite");
  if (await Bun.file(path).exists()) throw new Error("Refusing existing database");
  const day = 86400000, now = Date.now() - 5000;
  let clock = now;
  const start = now - (now + 3 * day) % (7 * day) - 7 * day;
  const prices = [[start, 52210], [start + 3600000, 52210], [start + day, 61000]];
  const inbox = new ContributionInbox(path);
  const queue = new ReviewQueue({path, signal:new AbortController().signal, progress:new Map(), published:new Set(),
    deps:{now:()=>new Date(clock), sleep:async()=>{}, fetch:(async(_url:string)=>Response.json({prices})) as typeof fetch},
    read:async url=>{
      clock += 500;
      const id = url.split("/").pop()!;
      return { url, id, handle:"FixtureAuthor", postedAt:postedFromId(id)!, text:"Bitcoin below $52,000" };
    }});
  try {
    for (const [at] of prices) {
      const id = String(BigInt(at + 5000 - 1288834974657) << 22n);
      inbox.submit("https://x.com/FixtureAuthor/status/" + id, now);
    }
    if ((await queue.run())?.ready !== 3) throw new Error("Incomplete browser fixture");
    const rows = queue.results(now);
    writeFileSync(join(dir,"export.jsonl"), rows.map(r=>JSON.stringify(r)).join("\n"), {flag:"wx",mode:0o600});
  } finally { queue.close(); inbox.close(); }
}

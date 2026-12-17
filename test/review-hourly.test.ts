import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

test("a new hourly form includes earlier same-day reports without counting them twice", () => {
  const dir = mkdtempSync(join(tmpdir(),"receipts-form-browser-"));
  try {
    execFileSync(process.execPath, ["--no-env-file","test/review-browser-fixture.ts",dir]);
    const rows = readFileSync(join(dir,"export.jsonl"),"utf8").trim().split("\n").map(r=>JSON.parse(r));
    writeFileSync(join(dir,"state.json"),JSON.stringify({ lastChecked:rows[0].checkedAt, files:[] }));
    // Keep the real import, status, export, proof and form paths. Simulate
    // the timer after collection without any network access.
    const script = [
      "from scripts import hourly",
      "from pathlib import Path",
      "import sys, json",
      "hourly.hosted=lambda:dict(completedAt='fixture',awaitingReview=0,retrying=0)",
      "call=hourly.call",
      "hourly.call=lambda *args,queue: '' if args[:2]==('scripts/review.ts','run') else call(*args,queue=queue)",
      "base=Path(sys.argv[1])",
      "print(json.dumps([hourly.process(base,queue=base),hourly.process(base,queue=base)]))"
    ].join("\n");
    const [event, repeated] = JSON.parse(execFileSync("python3",["-B","-c",script,dir],{encoding:"utf8"}));
    expect(event).toMatchObject({localChanges:2,localAwaitingReview:2,reviewBatchPosts:3,priorSameDay:1});
    expect(event.marketReplay).toMatchObject({exact:3,posts:3,duplicateDays:1});
    expect(readFileSync(event.links,"utf8").trim().split("\n")).toEqual(rows.slice(1).map(r=>r.url));
    expect(readFileSync(event.reviewForm,"utf8")).toContain('"proof":"exact"');
    const proof=JSON.parse(readFileSync(event.proof,"utf8"));
    expect(proof.posts.map((r:{url:string})=>r.url)).toEqual(rows.map(r=>r.url));
    expect(readFileSync(join(dir,"metrics.jsonl"),"utf8")).not.toMatch(/https?:|FixtureAuthor|\.html|\.jsonl/);
    expect(repeated).toMatchObject({localChanges:0,report:null,reviewForm:null,proof:null});
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

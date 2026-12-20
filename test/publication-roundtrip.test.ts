// Real publication commands and a disposable, entirely synthetic inbox.
// No candidate, decision, manifest entry or generated asset leaves the temp tree.
import { expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { ContributionInbox } from "../src/contributions.ts";
import { ReviewQueue } from "../src/review.ts";
import { postedFromId } from "../src/grade.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { publicSummary } from "../scripts/publish-summary.ts";
import { decisionsHash } from "../src/qa-panel.ts";
import { reviewSheet } from "../src/release.ts";

test("two fixture releases cross ten posts, retain the miss and rebuild the public and extension snapshots", async () => {
  const dir = mkdtempSync(join(tmpdir(),"receipts-publication-fixture-"));
  try {
    const env = { PATH:process.env.PATH, HOME:process.env.HOME, RAILWAY_VOLUME_MOUNT_PATH:dir, BUN_CONFIG_NO_LOAD_ENV:"1" };
    const run = (...args: string[]) => execFileSync(process.execPath,["--no-env-file",...args], {cwd:dir, env});
    const read = (name: string) => readFileSync(join(dir,name),"utf8");
    const put = (name: string, value: string) => writeFileSync(join(dir,name),value);
    mkdirSync(join(dir,"site"));
    for (const key of ["examples","src","scripts","accounts","extension","site/index.html","site/leaderboard.html","README.md"])
      cpSync(key,join(dir,key),{recursive:true});
    const manifest = "examples/community-batches.json";
    const prior: string[] = JSON.parse(read(manifest));
    const initial = publicSummary(leaderboardSnapshot());
    const before = JSON.parse(readFileSync("site/coverage-data.js","utf8").split("const coverageData = ")[1].trim().slice(0,-1)).growth;
    const now = Date.now()-2000, day = 86400000;
    const first = Math.floor(now/day)*day - 12*day;
    const author = "FixtureSeries";
    const urls = Array.from({length:10},(_,i) =>
      "https://x.com/"+author+"/status/"+String(BigInt(first+i*day+60000-1288834974657)<<22n));
    const path = join(dir,"contributions.sqlite");
    const inbox = new ContributionInbox(path);
    const queue = new ReviewQueue({path, signal:new AbortController().signal, progress:new Map(), published:new Set(),
      read:async url => {
        const id = url.split("/").pop()!, i = urls.indexOf(url);
        if (i === -1) throw new Error("Unknown fixture");
        return {id, handle:author, url, postedAt:postedFromId(id)!, text:"BTC trades at $"+(i===0 ? 60000 : 50000+i)};
      },
      deps:{now:()=>new Date(now),sleep:async()=>{},fetch:(async(target:string)=>{
        const params = new URL(target).searchParams;
        const from = Number(params.get("from"))*1000, to = Number(params.get("to"))*1000;
        const prices = urls.map((_,i)=>[first+i*day,50000+i]).filter(([ms]) => ms >= from && ms <= to);
        return Response.json({prices});
      }) as typeof fetch}});
    try {
      expect(inbox.submitBatch(urls,now)).toBe("accepted");
      expect((await queue.run())?.ready).toBe(10);
      const rows = queue.results(now).sort((a,b)=>a.url.localeCompare(b.url));
      for (const [index, part] of [rows.slice(0,9),rows.slice(9)].entries()) {
        // Skip numbers already used by real batches in the manifest.
        const used = new Set(prior);
        let n = 1;
        while (used.has("community-20261218-"+String(n).padStart(2,"0"))) n++;
        const stem = "community-20261218-"+String(n).padStart(2,"0");
        const file = "examples/"+stem+"-counts.json";
        put("rows.jsonl",part.map(r=>JSON.stringify(r)).join("\n"));
        const decisions = reviewSheet(part,new Set()).map(d=>({...d,decision:"include",marketViewed:true,
          authorConfirmed:true,contextConfirmed:true,marketConfirmed:true}));
        const sheet = JSON.stringify(decisions);
        put("decisions.json",sheet);
        put("qa.json",JSON.stringify({models:["a","b"],decisionsSha256:decisionsHash(sheet),
          results:decisions.map(d=>({url:d.url,outcome:"pass",votes:{a:"include",b:"include"}}))}));
        run("scripts/release.ts","audit","rows.jsonl","decisions.json","qa.json",file+".html");
        const packet = JSON.parse(read(file+".html").match(/type="application\/json">(.+?)<\/script>/)![1]);
        expect(packet.decisions).toHaveLength(1);
        expect(packet.decisions[0].decision).toBe("pending");
        put("approval.json", JSON.stringify({type:"receipts-human-review-v1", batch:packet.audit.batch,
          approved:true, reviewer:"Synthetic", approvedAt:new Date().toISOString(),
          decisions:packet.decisions.map((d: typeof decisions[number]) => ({ ...d, decision:"include", marketViewed:true,
            authorConfirmed:true, contextConfirmed:true, marketConfirmed:true }))}));
        run("scripts/release.ts","stage","rows.jsonl","decisions.json","qa.json","approval.json",file);
        const staged = JSON.parse(read(file));
        expect(staged.approval.reviewedInclusions).toBe(1);
        expect(read(file)).not.toContain("Synthetic");
        if (!index) {
          run("scripts/build-leaderboard.ts");
          expect(read("site/posts.csv")).not.toContain(author);
        }
        prior.push(stem);
        put(manifest,JSON.stringify(prior));
        run("scripts/build-leaderboard.ts");
        run("scripts/build-radar-roster.ts");
        const fmt = (n:number) => n.toLocaleString("en-US");
        const checked = fmt(initial.checked+9+index), ranked = fmt(initial.ranked+index);
        const home = read("site/index.html");
        expect(home).toContain('data-stat="checked">'+checked+'</strong>');
        expect(home).toContain('data-stat="ranked">'+ranked+'</strong>');
        expect(home).toContain('data-stat="missed">'+fmt(initial.missed+1)+'</span>');
        expect(read("README.md")).toContain(checked+" checked · "+ranked+" ranked");
        expect(read("site/leaderboard.html")).toContain('data-stat="itemized">'+fmt(initial.itemized+9+index)+'</span>');
        const ledger = read("site/posts.csv").split("\n").filter(line=>line.includes("/"+author+"/status/"));
        expect(ledger).toHaveLength(9+index);
        expect(ledger.filter(r=>r.includes(",has_miss,"))).toHaveLength(1);
        expect(read("site/feeds-posts.csv")).toBe(readFileSync("site/feeds-posts.csv","utf8"));
        expect(read("site/coverage-data.js")).toContain('"checked":'+(initial.checked+9+index)+',"tracked":'+(initial.tracked+1));
        expect(read("extension/ranked.js").includes('"fixtureseries"')).toBe(index===1);
        const growth = JSON.parse(read("site/coverage-data.js").split("const coverageData = ")[1].trim().slice(0,-1)).growth;
        expect(growth.checked).toBe(before.checked+9+index);
        expect(growth.ranked).toBe(before.ranked+index);
        expect(growth.aiOnly).toBe(142);
        expect(read("site/archive-index.js")).toContain('["fixtureseries",'+(9+index)+']');
        expect(read("site/leaderboard-data.js")).not.toContain("authorConfirmed");
      }
      execFileSync("python3",["scripts/package-extension.py"],{cwd:dir,env});
      const ranks = execFileSync("python3",["-c","from zipfile import ZipFile; print(ZipFile('site/Receipts-Chrome.zip').read('extension/ranked.js').decode())"],{cwd:dir,env});
      expect(ranks.toString()).toContain('"fixtureseries"');
    } finally {queue.close();inbox.close();}
  } finally {rmSync(dir,{recursive:true,force:true});}
},20000);

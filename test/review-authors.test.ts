// All signatures and evidence below belong only to the temporary fixture.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readFileSync, statSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ContributionInbox } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import { ReviewQueue } from "../src/review.ts";
import { decisionsHash } from "../src/qa-panel.ts";
import { reviewSheet } from "../src/release.ts";
import { auditAuthors, authorGroups, stageAuthors } from "../scripts/review-authors.ts";

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(),"receipts-author-fixture-"));
  const file = (name:string) => join(dir,name);
  const read = (name:string) => readFileSync(file(name),"utf8");
  const put = (name:string, value:unknown) => writeFileSync(file(name),JSON.stringify(value));
  const path = file("contributions.sqlite");
  const inbox = new ContributionInbox(path);
  const day = 86400000, now = Date.now()-3000;
  const start = now - (now + 3*day) % (7*day) - 14*day;
  const points = [start,start+3600000,start+day,start+2*day].map(at => [at,50000]);
  const handles = ["FixtureOne","fixtureone","OtherFixture","FixtureOne"];
  const urls = points.map(([t],i) => "https://x.com/" + handles[i] + "/status/" + (BigInt(t+5000-1288834974657)<<22n));
  const queue = new ReviewQueue({path, signal:new AbortController().signal, progress:new Map(), published:new Set(),
    deps:{now:()=>new Date(now),sleep:async()=>{},fetch:(async(_url:string)=>Response.json({prices:points})) as typeof fetch},
    read:async url => {
      const id = url.split("/").pop()!;
      return {id, handle:url.split("/")[3], url, postedAt:postedFromId(id)!,
        text: urls.indexOf(url)===0 ? "BTC trades at $60,000" : "BTC trades at $50,000"};
    }});
  const close = () => { queue.close(); inbox.close(); rmSync(dir,{recursive:true,force:true}); };
  try {
    expect(inbox.submitBatch(urls,now)).toBe("accepted");
    expect((await queue.run())?.ready).toBe(4);
    const rows = queue.results(now);
    const manifest = [[3,1],[2,0]].map((indices,k) => {
      const part = indices.map(i=>rows.find(r=>r.url===urls[i])!);
      const sheet = reviewSheet(part,new Set()).map(d=>d.url===urls[1] ? {...d,decision:"duplicate"} :
        {...d,decision:"include",marketViewed:true,marketConfirmed:true,authorConfirmed:true,contextConfirmed:true});
      const entry = {export:k+".jsonl",decisions:k+"-sheet.json",panel:k+"-panel.json"};
      writeFileSync(file(entry.export),part.map(r=>JSON.stringify(r)).join("\n"));
      put(entry.decisions,sheet);
      put(entry.panel,{models:["model1","model2"],decisionsSha256:decisionsHash(read(entry.decisions)),
        results:sheet.filter(d=>d.decision==="include").map(d=>({url:d.url,outcome:"pass",votes:{model1:"include",model2:"include"}}))});
      return entry;
    });
    put("inputs.json",manifest);
    const source = file("inputs.json");
    const packet = (key:string) => JSON.parse(read("packets/review-"+key+".html")
      .match(/type="application\/json">(.+?)<\/script>/)![1]);
    const audit = () => auditAuthors(path,source,file("packets"));
    function fixtureVote(key:string) {
      const data=packet(key);
      const decisions=data.decisions.map((d:{url:string})=>d.url===urls[1] ? {...d,decision:"duplicate"} :
        {...d,decision:"include",authorConfirmed:true,contextConfirmed:true,marketViewed:true,marketConfirmed:true});
      put(key+".json",{type:"receipts-human-review-v1",approved:true,reviewer:"FixtureOnly",
        approvedAt:new Date().toISOString(),batch:data.audit.batch,decisions});
    }
    function publish(keys:string[],output="out.json") {
      put("receipts.json",keys.map(key=>key+".json"));
      return stageAuthors(path,source,file("receipts.json"),file(output));
    }
    return {source,urls,close,file,read,put,manifest,packet,audit,fixtureVote,publish,inbox};
  } catch(e) {close();throw e;}
}

test("author reviews combine parents, include same-day alternatives, retain misses and stage independent subsets",async()=>{
  const t=await fixture();
  try {
    expect(t.audit()).toEqual({authors:2,awaitingHumanReview:4,heldAuthors:0,published:false});
    expect(statSync(t.file("packets")).mode&0o777).toBe(0o700);
    expect(statSync(t.file("packets/review-fixtureone.html")).mode&0o777).toBe(0o600);
    const p=t.packet("fixtureone");
    expect(p.audit).toMatchObject({proposed:2,excluded:1,author:"fixtureone"});
    expect(p.decisions.map((d:{url:string})=>d.url)).toEqual([t.urls[0],t.urls[1],t.urls[3]]);
    expect(p.decisions.every((d:{decision:string})=>d.decision==="pending")).toBe(true);
    expect(t.read("packets/index.html")).not.toContain("60000");
    expect(()=>t.audit()).toThrow();
    t.fixtureVote("fixtureone");t.fixtureVote("otherfixture");
    expect(()=>t.publish(["fixtureone","fixtureone"])).toThrow("duplicate");
    expect(()=>t.publish([])).toThrow("nonempty");
    expect(t.publish(["fixtureone"])).toEqual({authors:1,approved:2,published:false});
    const first=JSON.parse(t.read("out.json"));
    expect(first.provenance.excluded).toBe(1);
    expect(first.accounts[0].posts.map((p:{off:number})=>p.off)).toEqual([1,0]);
    expect(first.approval.reviewedInclusions).toBe(2);
    expect(t.read("out.json")).not.toContain("FixtureOnly");
    expect(t.publish(["otherfixture","fixtureone"],"joint.json").approved).toBe(3);
    expect(JSON.parse(t.read("joint.json")).accounts).toHaveLength(2);
    expect(()=>t.publish(["otherfixture"])).toThrow();
  } finally { t.close(); }
});

test("omitting or changing a parent, a decision, or a vote cannot reuse a previous author declaration",async()=>{
  const t=await fixture();
  try {
    t.audit(); t.fixtureVote("fixtureone");
    const receipt=JSON.parse(t.read("fixtureone.json"));
    t.put("fixtureone.json",{...receipt,decisions:receipt.decisions.slice(1)});
    expect(()=>t.publish(["fixtureone"])).toThrow("stale");
    t.put("fixtureone.json",receipt);
    t.put("inputs.json",[t.manifest[1]]);
    expect(()=>t.publish(["fixtureone"])).toThrow("stale");
    t.put("inputs.json",[...t.manifest,t.manifest[1]]);
    expect(()=>authorGroups(t.source)).toThrow("Overlapping");
    t.put("inputs.json",t.manifest);
    const panel=JSON.parse(t.read("0-panel.json"));
    t.put("0-panel.json",{...panel,run:"different"});
    expect(()=>t.publish(["fixtureone"])).toThrow("stale");
    panel.results[0].votes.model1="hold";
    t.put("0-panel.json",panel);
    expect(()=>t.publish(["fixtureone"])).toThrow("did not clear");
    t.put("0-sheet.json",[]);
    expect(()=>t.publish(["fixtureone"])).toThrow("Incomplete");
    expect(existsSync(t.file("out.json"))).toBe(false);
  } finally { t.close(); }
});

test("a conflicting byline blocks just that author and an atomic submission containing it",async()=>{
  const t=await fixture();
  try {
    t.audit(); t.fixtureVote("fixtureone"); t.fixtureVote("otherfixture");
    t.inbox.submit(t.urls[0].replace("FixtureOne","Another"),Date.now());
    expect(()=>t.publish(["otherfixture","fixtureone"])).toThrow("Changed or expired");
    expect(existsSync(t.file("out.json"))).toBe(false);
    const retry = auditAuthors(t.file("contributions.sqlite"),t.source,t.file("retry"));
    expect(retry).toMatchObject({heldAuthors:1,authors:1,awaitingHumanReview:1});
    expect(existsSync(t.file("retry/review-fixtureone.html"))).toBe(false);
    expect(t.read("retry/review-otherfixture.html")).toBe(t.read("packets/review-otherfixture.html"));
    expect(t.publish(["otherfixture"]).approved).toBe(1);
  } finally { t.close(); }
});

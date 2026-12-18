import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox } from "../src/contributions.ts";
import type { CallRecord } from "../src/ledger.ts";
import { MarketLibrary } from "../src/market-library.ts";
import { ReviewQueue, archivedComparison, eligible } from "../src/review.ts";
import { proveReview, replayPins, verifiedStage } from "../src/review-proof.ts";
import { ReviewCache } from "../src/review-cache.ts";
import { reviewForm } from "../scripts/review-form.ts";
import { postedFromId } from "../src/grade.ts";
import { stage, reviewSheet } from "../src/release.ts";

const start = Date.parse("2026-10-01T00:00:00Z"), hour = 3600000, now = start + 7*24*hour;
function chart(offset = 0): CallRecord {
  const response = {prices:[[start,50000],[start+hour,47000],[start+2*hour,60000]]};
  return {id: 1, kind:"coingecko", label:"history", auth:"none", method:"GET", status:200, ok:true,
    url:"https://api.coingecko.com/api/v3/coins/bitcoin/market_chart/range?vs_currency=usd&from="+
      (start/1000-86400-offset)+"&to="+((now-hour)/1000), fetchedAt:new Date(now-hour).toISOString(),
    durationMs:200, responseSha256:createHash("sha256").update(JSON.stringify(response)).digest("hex"), response};
}
test("archived sources require an exact published request, response digest and fetch time", () => {
  const rec = chart();
  const archive = new MarketLibrary([rec],[rec],now);
  expect(archive.records.size).toBe(1);
  for (const altered of [{ response:{prices:[[start,52000]]} }, {auth:"coingecko-pro-key" as const},
    { url:rec.url+"&extra=1" }, {fetchedAt:new Date(now).toISOString()}, {status:429}]) {
    expect(() => new MarketLibrary([{...rec,...altered}],[rec],now)).toThrow();
  }
  expect(() => new MarketLibrary([rec,rec],[rec],now)).toThrow();
  expect(() => new MarketLibrary([rec],[],now)).toThrow();
  const [c] = eligible("Bitcoin at $50,000");
  expect(archivedComparison(archive,c,new Date(start+hour-1),now)?.actual).toBe(50000);
  expect(archivedComparison(archive,c,new Date(start+hour),now)?.actual).toBe(47000);
  expect(archivedComparison(archive,c,new Date(start+5*hour),now)).toBeUndefined();
  expect(archivedComparison(archive,c,new Date(start-1),now)).toBeUndefined();
  expect(archivedComparison(archive,c,new Date(start),now-hour-1)).toBeUndefined();
  expect(archivedComparison(archive,eligible("Ethereum at $50,000")[0],new Date(start),now)).toBeUndefined();
});
test("queue uses pinned charts without market traffic, keeps misses and identifies expired or changed proof", async () => {
  const dir=mkdtempSync(join(tmpdir(),"market-proof-")), path=join(dir,"inbox.sqlite");
  const inbox=new ContributionInbox(path), rec=chart();
  const library=new MarketLibrary([rec],[rec],now);
  const url=(n:number)=>"https://x.com/Reporter/status/"+((BigInt(start+hour*n+5000)-1288834974657n)<<22n);
  let requests=0;
  const queue=new ReviewQueue({path, progress:new Map(), published:new Set(), library,
    signal:new AbortController().signal,
    read:async url => {
      const id = url.split("/").pop()!;
      return {url,id,handle:"Reporter",postedAt:postedFromId(id)!,text:"Bitcoin at $50,000"};
    },
    deps:{now:()=>new Date(now),sleep:async()=>{},fetch:(async(_url:string)=>{requests++; return Response.json({})}) as typeof fetch}});
  try {
    inbox.submit(url(0),now); inbox.submit(url(1),now);
    expect(await queue.run()).toEqual({considered:2, ready:2, charts:0});
    expect(requests).toBe(0);
    expect(queue.passMetrics.cacheHits).toBe(2);
    const rows=queue.results(now), reserved = new Set<string>();
    expect(rows.map(r=>r.checks[0].match)).toEqual([true,false]);
    expect(rows[1].checks[0].source.url).toBe(rec.url);
    const approved = reviewSheet([rows[1]],reserved).map(r=>({...r,decision:"include",
      authorConfirmed:true,contextConfirmed:true,marketConfirmed:true}));
    expect(stage([rows[1]],approved,reserved,new Date(now)).accounts[0].posts[0].off).toBe(1);
    const audit=proveReview(path,rows,library,reserved,now);
    expect(audit.totals.exact).toBe(2);
    expect(audit.sameAuthorDay).toEqual([[1,2]]);
    expect(proveReview(path,rows,undefined,reserved,now).totals.missing).toBe(2);
    const alt=chart(3600), second=new MarketLibrary([alt],[alt],now);
    expect(proveReview(path,rows,second,reserved,now).totals.corroborated).toBe(2);
    expect(() => verifiedStage(path,[rows[1]],approved,library,reserved,now)).toThrow("earlier report");
    const focus = rows;
    const combined = [ {...reviewSheet(focus,reserved)[0],decision:"ambiguous",sourceExcluded:true}, approved[0] ];
    const stamp = new Date(now);
    expect(verifiedStage(path,focus,combined,library,reserved,+stamp).accounts[0].posts[0].off).toBe(1);
    expect(() => verifiedStage(path,focus,combined,undefined,reserved,now)).toThrow("market evidence");
    expect(() => verifiedStage(path,focus,combined,second,reserved,now)).toThrow("supporting chart");
    const altProof = proveReview(path,focus,second,reserved,now);
    const html = reviewForm(focus,reserved,altProof);
    const payload = JSON.parse(html.match(/type="application\/json">(.+?)<\/script>/)![1]);
    const [shown] = payload.readings[0];
    expect(shown.proof).toBe("corroborated");
    expect(shown.support.url).toBe(alt.url);
    expect(payload.decisions[0].replayPins).toEqual(replayPins(altProof.posts[0]));
    const corroborated = [combined[0],{...approved[0],replayPins:payload.decisions[1].replayPins}];
    const saved = verifiedStage(path,focus,corroborated,second,reserved,now);
    expect(saved.accounts[0].posts[0].checks[0]).toMatchObject({
      source:rec.url, corroboration:{ url:alt.url, fetchedAt:alt.fetchedAt, responseSha256:alt.responseSha256 }
    });
    expect(() => verifiedStage(path,focus,corroborated,library,reserved,now)).toThrow("supporting chart");
    const unavailable = proveReview(path,focus,undefined,reserved,now);
    const hold = reviewForm(focus,reserved,unavailable);
    expect(hold).toContain('"replayPins":[]');
    expect(hold).toContain('"proof":"hold"');
    expect(() => reviewForm([rows[1]],reserved,audit)).toThrow("proof length");
    expect(() => verifiedStage(path,focus,combined,library,reserved,now+31*24*hour)).toThrow("expired");
    const db = new Database(path);
    try {
      db.query("INSERT INTO review_charts(url,record,fetched) VALUES (?,?,?)")
        .run(rec.url, JSON.stringify(rec), now);
      expect(proveReview(path,rows,undefined,reserved,now).totals.exact).toBe(2);
      db.query("UPDATE review_charts SET record='not JSON'").run();
      const malformed=proveReview(path,rows,second,reserved,now);
      expect(malformed.totals.invalid).toBe(2);
      expect(malformed.totals.reproducedPosts).toBe(0);
      const edited=structuredClone(rows);
      edited[0].checks[0].actual++;
      expect(proveReview(path,edited,library,reserved,now).totals.changedPosts).toBe(1);
      db.query("UPDATE preflight SET evidence=? WHERE id=?").run(JSON.stringify(edited[0].checks), url(0).split("/").pop()!);
      expect(proveReview(path,edited,library,reserved,now).totals.mismatch).toBe(1);
    } finally { db.close(); }
    inbox.submit(url(1).replace("Reporter","Other"),now);
    expect(proveReview(path,rows,library,reserved,now).totals.changedPosts).toBe(2);
    expect(() => verifiedStage(path,focus,combined,library,reserved,now)).toThrow("Changed or expired");
    expect(() => reviewForm(focus,reserved,proveReview(path,focus,library,reserved,now))).toThrow("Submission changed");
    expect(proveReview(path,rows,library,reserved,now+31*24*hour).totals.changedPosts).toBe(2);
  } finally { queue.close(); inbox.close(); rmSync(dir, {recursive:true,force:true}); }
});


test("closed chart cache retains source key order, verifies the digest and strips extra request metadata", () => {
  const db = new Database(":memory:");
  try {
    const cache = new ReviewCache(db);
    const rec = chart();
    const response = { total_volumes:[[start,12]], prices:[[start,50321]], market_caps:[[start,3000000]] };
    const to = (now-hour)/1000;
    rec.url = rec.url.split("from=")[0] + "from=" + (to - 38*86400) + "&to=" + to;
    rec.response = response;
    rec.responseSha256 = createHash("sha256").update(JSON.stringify(response)).digest("hex");
    cache.put({...rec,request:"omit"},now);
    const copy = cache.get(rec.url,now)!;
    expect(JSON.stringify(copy.response)).toBe(JSON.stringify(response));
    expect(copy.request).toBeUndefined();
    db.query("UPDATE review_charts SET record=?").run(JSON.stringify({...copy,response:{...response,prices:[[start,70000]]}}));
    expect(cache.get(rec.url,now)).toBeUndefined();
    expect(db.query("SELECT * FROM review_charts").all()).toHaveLength(0);
  } finally { db.close(); }
});

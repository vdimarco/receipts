import { expect, test } from "bun:test";
import { coverage, goal } from "../src/growth.ts";
import { reviewSheet, stage } from "../src/release.ts";
import { chartUrl } from "../src/review.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { publicCsv } from "../scripts/publish-csv.ts";
import { reservedIds } from "../scripts/release.ts";
import { readFileSync } from "node:fs";

const now = new Date("2026-12-17T12:00:00.000Z");
function sample(d: number, h = "foo", actual = 49000) {
  const posted = new Date(Date.UTC(2026,11,d,10,23));
  const id = ((BigInt(+posted)-1288834974657n)<<22n).toString();
  const at = new Date(Date.UTC(2026,11,d,10)).toISOString();
  return {
    url: "https://x.com/" + h + "/status/" + id, checkedAt: now.toISOString(), outcome: "review",
    checks: [{ token:"BTC", kind:"price" as const, cmp:"eq" as const, value:50000, actual, at, match:actual===49000,
      source:{ url: chartUrl("bitcoin",+posted,+now)!, fetchedAt:now.toISOString(),responseSha256:"a".repeat(64) } }],
  };
}
function approve(rows: ReturnType<typeof sample>[]) {
  return reviewSheet(rows, new Set()).map(r => ({...r, decision:"include", authorConfirmed:true, contextConfirmed:true, marketConfirmed:true}));
}

test("staged community checks produce reproducible ranks, misses and source references only after review", () => {
  const rows = Array.from({ length:10 }, (_,i) => sample(i+1, i===9 ? "FOO" : "foo", i===9 ? 60000 : 49000));
  const original = reviewSheet(rows,new Set());
  expect(JSON.stringify(original)).not.toContain("actual");
  expect(JSON.stringify(original)).not.toContain("match");
  expect(() => stage(rows,original,new Set(),now)).toThrow("Unresolved");
  const decisions = approve(rows);
  const batch = stage(rows,decisions,new Set(),now);
  expect(batch.accounts).toHaveLength(1);
  const snap = leaderboardSnapshot(undefined,batch);
  const account = snap.accounts.find(a=>a.handle==="foo")!;
  expect(account.rank).toBeDefined();
  expect([account.checked,account.clean,account.off]).toEqual([10,9,1]);
  expect(publicCsv(snap).figures).toContain(rows[0].checks[0].source.url);
  decisions[0].decision="duplicate";
  expect(leaderboardSnapshot(undefined,stage(rows,decisions,new Set(),now)).accounts.find(a=>a.handle==="foo")!.rank).toBeUndefined();
  expect(() => stage(rows,decisions.slice(1),new Set(),now)).toThrow("Incomplete");
  const changed = structuredClone(rows);
  changed[0].checks[0].actual=33333;
  expect(() => stage(changed,decisions,new Set(),now)).toThrow("changed");
});

test("approval rejects unconfirmed claims, reused IDs, later quotes, bad sources and forged matches", () => {
  const r = sample(3);
  const decisions = approve([r]);
  decisions[0].contextConfirmed = false;
  expect(() => stage([r],decisions,new Set(),now)).toThrow("Unresolved");
  expect(() => reviewSheet([r,r],new Set())).toThrow("Duplicate");
  expect(() => reviewSheet([r],new Set([r.url.split("/").pop()!]))).toThrow("published");
  const ids=reservedIds();
  expect(ids.size).toBeGreaterThanOrEqual(1944+885);
  for (const field of [{ at: now.toISOString() },{match:false},{actual:0},{actual:-2},{token:"ETH"},
    {source:{...r.checks[0].source,url:r.checks[0].source.url+"&key=secret"}}]) {
    const row = structuredClone(r);
    Object.assign(row.checks[0],field);
    expect(() => stage([row],approve([row]),new Set(),now)).toThrow();
  }
});

test("published coverage and extension labels reproduce from one snapshot, historical sample excluded", () => {
  const {accounts}=leaderboardSnapshot();
  const data=coverage(accounts.map(a=>({ handle:a.handle,checked:a.checked,
    archive:a.evidence.filter(e=>e.archiveKind && (e.held || e.off)).length, followers:a.reach?.followers })));
  const packed = readFileSync("site/coverage-data.js","utf8");
  const { growth, candidates, ...published } = JSON.parse(packed.split("const coverageData = ")[1].trim().slice(0,-1));
  const { candidates: publicCandidates, ...summary } = data;
  expect(published).toEqual(summary);
  expect(publicCandidates.length + data.ranked).toBe(data.tracked);
  expect(growth.publicOriginals).toBe(data.checked - 1);
  expect(growth.aiOnly).toBe(142);
  expect(growth.checked).toBe(data.checked - 143);
  expect(growth.ranked + candidates.length).toBe(data.tracked);
  expect(growth.postsToGoal).toBe(116700 - growth.checked);
  const owner = accounts.find(a=>a.handle.toLowerCase()==="cryptosavingexp")!;
  const adjusted = owner.checked-2;
  if (adjusted < 10) expect(candidates.find((p:any)=>p.handle===owner.handle).checked).toBe(adjusted);
  expect(data.tracked).toEqual(accounts.length);
  expect(data.ranked).toEqual(accounts.filter(a=>a.rank).length);
  expect(data.ranked + data.candidates.length).toBe(data.tracked);
  expect(goal).toEqual({checked:116700,ranked:4400});
  const aggregate = coverage([{ handle:"a",checked:12,archive:3 },{ handle:"b",checked:9,archive:0 }]);
  expect(aggregate.milestones[0]).toEqual({target:100,additional:981,excludingHandleOnly:982,newAuthors:98});
});

import { shortlist, shortlistContext } from "../scripts/shortlist.ts";

test("offline discovery filters time, forecasts, repeats and conflicts before verification", async () => {
  const line = (d:number, handle="foo", text="Bitcoin trades at $50000") => JSON.stringify({
    url: sample(d,handle).url, text, postedAt: new Date(Date.UTC(2026,11,d,10,23)).toISOString(),
  });
  const data = [line(1), line(1), line(2), line(3,"alias"),line(3,"other"),line(4,"new","Bitcoin trades at $49000"),
    line(5,"new","Bitcoin will reach $55000"),line(6,"new","Bitcoin at $55000. Join now!"),
    line(7).replace("2026-12-07", "2025-11-07"), "null", "{", line(8,"other"), line(9,"other"), line(10,"new","Bitcoin hits $91000 and looks ready")];
  const result = await shortlist(data,new Map([["foo",9]]),new Set([sample(8).url.split("/").pop()!]),+now);
  expect(result.urls).toEqual([sample(1).url,sample(4,"new").url]);
  expect(result.stats).toMatchObject({newAuthors:1,repeatAuthors:1,potentialQualifiers:1,conflicted:1,invalid:3,reserved:1});
});

test("offline prioritization uses eligible originals while reserving public and previous dates", async () => {
  const prior = shortlistContext([sample(1,"Foo").url]);
  const {accounts} = leaderboardSnapshot();
  const owner = accounts.find(a => a.handle.toLowerCase() === "cryptosavingexp")!;
  expect(prior.progress.get("cryptosavingexp")).toBe(owner.checked-2);
  for (const account of accounts) for (const e of account.evidence) {
    if (e.date && (e.off || e.held)) expect(prior.days.has(account.handle.toLowerCase()+"/"+e.date)).toBe(true);
    for (const c of e.checks ?? []) if (c.kind === "price")
      expect(prior.levels.has(account.handle.toLowerCase()+"/"+c.token+"/"+c.value)).toBe(true);
  }
  const line = (d:number, price:number) => JSON.stringify({
    url: sample(d).url.replace(/\d+$/,id => String(BigInt(id)+7n)), text:"BTC trades at $"+price,
    archivedAt:new Date(Date.UTC(2026,11,d,10,23)).toISOString(),
  });
  prior.levels.add("foo/BTC/51000");
  const result = await shortlist([line(1,48000),line(2,51000),line(3,48000)],new Map([["foo",8]]),prior.reserved,+now,prior);
  expect(result.stats).toMatchObject({coveredDay:1,knownLevel:1,potentialQualifiers:0});
  expect(result.urls).toEqual([JSON.parse(line(3,48000)).url]);
});

test("conflicting source flags and timestamps veto an offline lead in either order", async () => {
  const row = {url:sample(3).url, text:"BTC trades at $46000", postedAt:"2026-12-03T10:23:00.000Z"};
  for (const extra of [{isQuote:true}, {isRepost:true}, {truncated:true}, {isReply:true}, {postedAt:"2026-12-04T10:23:00Z"}]) {
    const pair = [JSON.stringify(row),JSON.stringify({...row,...extra})];
    for (const rows of [pair,[...pair].reverse()]) {
      const result = await shortlist(rows,new Map(),new Set(),+now);
      expect(result.stats.conflicted).toBe(1);
      expect(result.urls).toEqual([]);
    }
  }
});

import { parseClaims } from "../src/claims.ts";
test("an explicit price moving past a level is directional and not a point price", () => {
  for (const text of ["Bitcoin surpasses $74,000", "Bitcoin breaks $78K", "Bitcoin surges past $78,000", "BTC just surpassed $78K",
    "JUST IN: Bitcoin reclaimed $92,000"]) {
    const c = parseClaims(text).find(q=>q.kind==="price");
    expect(c?.cmp,text).toBe("gte");
  }
  for (const text of ["Bitcoin reserves surpassed $78,000", "Bitcoin market cap surpassed $78,000",
    "If BTC surges past $78,000", "Bitcoin will surpass $78,000", "Bitcoin surpassed $78K last year",
    "Bitcoin holdings surged past $78,000"]) {
    expect(parseClaims(text).some(c=>c.kind==="price"),text).toBe(false);
  }
});

test("multiple releases cannot duplicate an author-day or shorten the market lookback", () => {
  const a = sample(1);
  const b = sample(1, "FOO");
  b.url = b.url.replace(/\d+$/,id=>String(BigInt(id)+1n));
  const batches = [a,b].map(r=>stage([r],approve([r]),new Set(),now));
  expect(() => leaderboardSnapshot(undefined,{batches,reach:{}})).toThrow("already selected");
  const c = sample(3);
  Object.assign(c.checks[0],{kind:"change",window:"30d",value:2,actual:2});
  c.checks[0].source.url = c.checks[0].source.url.replace(/from=\d+/,"from="+ (Date.parse(c.checks[0].at)/1000-1800));
  expect(() => stage([c],approve([c]),new Set(),now)).toThrow("Bad market source");
});

import { eligible } from "../src/review.ts";
test("the USD inbox abstains from non-USD spot reports", () => {
  for (const text of ["Bitcoin at $15,000 MXN", "Bitcoin surges past $50,000 CAD", "BTC $200,000 pesos", "BTC A$48000"]) {
    expect(eligible(text),text).toHaveLength(0);
  }
  expect(eligible("Bitcoin at $50,000 USD")).toHaveLength(1);
});

test("a later hit cannot replace a same-day miss after the earlier market reading was seen", () => {
  const early = sample(1,"Foo",60000), late = sample(1,"fOO");
  // Even if the two IDs share a millisecond and the upload order is reversed.
  late.url = late.url.replace(/\d+$/, id => String(BigInt(id)+1n));
  const rows = [late,early], ds = approve(rows);
  const attempt = () => stage(rows,ds,new Set(),now);
  const prior = ds[1];
  prior.marketConfirmed = false;
  for (const reason of ["outside_sample","duplicate","ambiguous","forecast","promotion","incomplete"]) {
    prior.decision = reason;
    expect(attempt).toThrow("earlier original");
  }
  prior.sourceExcluded = true;
  for (const reason of ["outside_sample","duplicate"]) {
    prior.decision = reason;
    expect(attempt).toThrow("earlier original");
  }
  prior.decision = "promotion";
  expect(attempt().accounts[0].posts[0].held).toBe(1);
  prior.marketViewed = true;
  expect(attempt).toThrow("earlier original");
  prior.sourceExcluded = false;
  prior.marketConfirmed = true;
  prior.decision = "include";
  ds[0].decision = "duplicate";
  expect(attempt().accounts[0].posts[0].off).toBe(1);
});

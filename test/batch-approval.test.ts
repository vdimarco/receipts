import { test, expect } from "bun:test";
import { approvalPlan } from "../src/batch-approval.ts";
import { reviewSheet } from "../src/release.ts";
import type { ReviewProof } from "../src/review-proof.ts";

const start = Date.parse("2026-05-01T00:00:00.000Z");
const chart = {url:"https://example.test/chart", fetchedAt:new Date(start).toISOString(), responseSha256:"a".repeat(64)};
const input = Array.from({length:41}, (_, i) => {
  const at = new Date(start+i*86400000).toISOString();
  const id = (BigInt(Date.parse(at)-1288834974657)<<22n).toString();
  return { url:"https://x.com/TestAccount/status/"+id, checkedAt:at, outcome:"review",
    checks:[{token:"BTC",kind:"price" as const,cmp:"gte" as const,value:61000,actual:61100,match:true,at,source:chart}] };
});

function plan(n: number, prior = 10, support = false, seen = true, report = "panel") {
  const rows = input.slice(0,n);
  const sheet = reviewSheet(rows,new Set()).map(d => ({...d,decision:"include",marketViewed:seen}));
  const posts = sheet.map(d => ({current:true, url:d.url, digest:d.digest, earlierOutsideSet:false,
    figures:[{status:support ? "corroborated" : "exact",replaySource:chart}]}));
  const fixture = {posts,sameAuthorDay:[]} as unknown as ReviewProof;
  return approvalPlan(rows,JSON.stringify(sheet),report,fixture,new Map([["testaccount",prior]]));
}

test("nonempty outcome-independent draw scales in groups of twenty and binds every panel rerun", () => {
  for (const n of [1, 19, 20, 21, 40, 41]) expect(plan(n).selected).toHaveLength(Math.ceil(n/20));
  expect(plan(41).selected).toEqual(plan(41,10,false,true,"new report").selected);
  expect(plan(41).audit.batch).not.toBe(plan(41,10,false,true,"new report").audit.batch);
  expect(() => plan(3,0,false,false)).toThrow("market review");
});

test("all corroborated figures and all additions crossing ten receive human review", () => {
  expect(plan(5,4).selected).toHaveLength(1);
  expect(plan(5,5).selected).toHaveLength(5);
  expect(plan(5,10,true).selected).toHaveLength(5);
});

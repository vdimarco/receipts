import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recoverChart } from "../scripts/review-recover.ts";
import { ContributionInbox } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import type { CallRecord, Deps } from "../src/ledger.ts";
import { MAX_PROOFS, ReviewCache } from "../src/review-cache.ts";
import { proveReview } from "../src/review-proof.ts";
import { ReviewQueue } from "../src/review.ts";

const hour = 3600000, now = Date.parse("2026-12-16T16:00:00Z");
const posted = [now - 7*hour, now - hour];
const response = { prices: [[posted[0], 50000], [posted[1], 43000]] };
const key = (time: number) => String(BigInt(time - 1288834974657) << 22n);
const urls = posted.map((t, i) => "https://x.com/Example_" + i + "/status/" + key(t));
const later = now + 2*hour;

async function fixture() {
  const dir = mkdtempSync(join(tmpdir(),"receipts-recovery-"));
  const path = join(dir, "test.sqlite"), inbox = new ContributionInbox(path);
  const queue = new ReviewQueue({ path, signal:new AbortController().signal, published:new Set(), progress:new Map(),
    deps:{ now:()=>new Date(now), sleep:async()=>{}, fetch:(async(_url:string)=>Response.json(response)) as typeof fetch },
    read:async url => {
      const [, , ,handle, ,id] = url.split("/");
      return {url, id, handle, postedAt:postedFromId(id)!, text:"BTC below $45,000"};
    },
  });
  const db = new Database(path);
  const close = () => { db.close(); queue.close(); inbox.close(); rmSync(dir, {recursive:true,force:true}); };
  try {
    for (const url of urls) inbox.submit(url,now);
    await queue.run();
    const rows = queue.results(now);
    const proof = () => proveReview(path,rows,undefined,new Set(),later);
    expect(proof().totals.exact).toBe(2);
    const stored = db.query<{record:string},[]>("SELECT record FROM review_proofs").get()!;
    const record: CallRecord = { ...JSON.parse(stored.record), fetchedAt:new Date(later).toISOString() };
    db.exec("DELETE FROM review_proofs");
    expect(proof().totals.missing).toBe(2);
    const requests: { url:string; init?:RequestInit }[] = [];
    const deps: Deps = { now:()=>new Date(later), sleep:async()=>{throw Error("Unexpected retry");},
      fetch:(async(url:string,init?:RequestInit)=>{ requests.push({ url,init }); return Response.json(response); }) as typeof fetch };
    const recover = (saved?:CallRecord) => recoverChart(path,rows,1,1,undefined,new Set(),saved,deps);
    return {db,rows,record,proof,deps,requests,recover,close};
  } catch (e) { close(); throw e; }
}

test("one keyless request supports two posts, keeps a miss and never changes their original pins", async () => {
  const t = await fixture();
  try {
    const before = JSON.stringify(t.rows);
    expect((await t.recover()).requests).toBe(1);
    expect(t.requests).toHaveLength(1);
    const { url,init } = t.requests[0];
    expect(url).toBe(t.record.url);
    expect(init).toMatchObject({ method:"GET", credentials:"omit", redirect:"error" });
    expect(Object.keys(init!.headers!).sort()).toEqual(["accept","user-agent"]);
    expect(t.proof().totals.corroborated).toBe(2);
    expect(t.proof().posts.map(p=>p.figures[0].match).sort()).toEqual([false,true]);
    expect(JSON.stringify(t.rows)).toBe(before);
    expect(new ReviewCache(t.db).get(url,later)).toBeUndefined();
    await expect(t.recover()).rejects.toThrow("missing chart");
    expect(t.requests).toHaveLength(1);
  } finally { t.close(); }
});

test("offline chart imports require a new timestamp and an identical URL and payload", async () => {
  const t = await fixture();
  try {
    for (const record of [{...t.record, fetchedAt:new Date(now).toISOString()},
      {...t.record, url:t.record.url.replace("bitcoin","ethereum")},
      {...t.record, response:{prices:[[posted[0],50001]]}}, {...t.record, auth:"coingecko-pro-key" as const}]) {
      await expect(t.recover(record)).rejects.toThrow("pinned chart");
    }
    expect(t.proof().totals.missing).toBe(2);
    expect((await t.recover(t.record)).requests).toBe(0);
    expect(t.proof().totals.corroborated).toBe(2);
    expect(t.requests).toHaveLength(0);
  } finally { t.close(); }
});

test("no recovery under throttle or at capacity, including across worker restarts", async () => {
  const t = await fixture();
  try {
    const insert = t.db.query("INSERT INTO review_proofs VALUES (?,?,?)");
    for (let i=0;i<MAX_PROOFS;i++) insert.run("proof-"+i,now,"{}");
    await expect(t.recover()).rejects.toThrow("No room");
    await expect(t.recover(t.record)).rejects.toThrow("No room");
    expect(t.db.query("SELECT source FROM review_proofs").all()).toHaveLength(MAX_PROOFS);
    t.db.exec("DELETE FROM review_proofs");
    new ReviewCache(t.db).throttle(later);
    await expect(t.recover()).rejects.toThrow("budget");
    expect(t.requests).toHaveLength(0);
  } finally { t.close(); }
});

test("a withdrawal during a request cancels the write", async () => {
  const t = await fixture();
  try {
    const request = t.deps.fetch;
    t.deps.fetch = (async (url:string,opts:RequestInit) => {
      t.db.exec("DELETE FROM suggestions");
      return request(url,opts);
    }) as typeof fetch;
    await expect(t.recover()).rejects.toThrow("current");
    expect(t.db.query("SELECT source FROM review_proofs").all()).toHaveLength(0);
  } finally { t.close(); }
});

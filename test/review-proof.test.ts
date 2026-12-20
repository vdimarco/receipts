import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import type { CallRecord } from "../src/ledger.ts";
import { keyOf, MarketLibrary } from "../src/market-library.ts";
import { reviewSheet } from "../src/release.ts";
import { ReviewQueue } from "../src/review.ts";
import { proveReview, replayPins, verifiedStage } from "../src/review-proof.ts";

const hour = 3600000, day = 24 * hour;
const now = Date.parse("2026-12-12T12:00:00Z");
const posted = now - 35 * day;
const id = (time: number) => String(BigInt(time - 1288834974657) << 22n);
const url = (time: number, handle = "REPORTER") => "https://x.com/" + handle + "/status/" + id(time);

async function fixture(at = posted, actual = 52000) {
  const dir = mkdtempSync(join(tmpdir(),"receipts-day-proof-"));
  const path = join(dir, "synthetic.sqlite");
  const inbox = new ContributionInbox(path);
  let clock = now;
  const queue = new ReviewQueue({ path, signal: new AbortController().signal, published:new Set(), progress:new Map(),
    deps:{ now:()=>new Date(clock), sleep:async()=>{},
      fetch:(async(_url:string)=>Response.json({prices:[[at,actual]]})) as typeof fetch },
    read:async link => {
      const [, , ,handle, , key] = link.split("/");
      if (key === id(at-1)) throw new Error("Retry later");
      return {url:link, id:key, handle, postedAt:postedFromId(key)!, text:key === id(at) ? "BTC is $52,000" : "No price here"};
    },
  });
  const close = () => { queue.close(); inbox.close(); rmSync(dir, {recursive:true,force:true}); };
  try {
    inbox.submit(url(at,"Reporter"), now);
    await queue.run();
    const rows = queue.results(now);
    const proof = (reserved = new Set<string>()) => proveReview(path, rows, undefined, reserved, clock).posts[0];
    expect(proof().figures[0].status).toBe("exact");
    return { path, inbox, rows, proof, close, run: async (time: number) => { clock=time; await queue.run(); } };
  } catch (error) { close(); throw error; }
}

async function lostChart(actual = 52000) {
  const t = await fixture(posted, actual);
  const db = new Database(t.path);
  const original: CallRecord = JSON.parse(db.query<{record:string},[]>("SELECT record FROM review_charts").get()!.record);
  db.exec("DELETE FROM review_charts");
  const copy = (when: number) => ({ ...original, fetchedAt:new Date(when).toISOString() });
  const save = (r: CallRecord, key = keyOf(r), at = Date.parse(r.fetchedAt)) =>
    db.query("INSERT OR REPLACE INTO review_proofs VALUES (?,?,?)").run(key,at,JSON.stringify(r));
  const replay = (library?: MarketLibrary) => proveReview(t.path,t.rows,library,new Set(),now+hour).posts[0];
  return { ...t, db, original, copy, save, replay, close: () => { db.close(); t.close(); } };
}

test("a byte-identical refetch keeps a miss, a separate supporting pin and the original source through staging", async () => {
  const { path, rows, original, copy, save, replay, db, close } = await lostChart(48000);
  try {
    const first = copy(now+1000), second = copy(now+2000);
    const reserved = new Set<string>();
    const decisions = reviewSheet(rows,reserved).map(d=>({...d, decision:"include",
      authorConfirmed:true, contextConfirmed:true, marketConfirmed:true}));
    expect(replay().figures[0].status).toBe("missing");
    save(second); save(first);
    const proof = replay();
    expect(proof.figures[0]).toMatchObject({status:"corroborated",match:false,actual:48000,
      replaySource:{fetchedAt:first.fetchedAt},originalSha256:original.responseSha256});
    expect(replayPins(proof)).toEqual([keyOf(first)]);
    expect(() => verifiedStage(path,rows,decisions,undefined,reserved,now+hour)).toThrow("supporting chart");
    const pinned = [{...decisions[0], replayPins:replayPins(proof)}];
    const stage = () => verifiedStage(path,rows,pinned,undefined,reserved,now+hour);
    expect(stage().accounts[0].posts[0]).toMatchObject({off:1,checks:[{
      fetchedAt:original.fetchedAt,source:original.url,responseSha256:original.responseSha256,
      corroboration:{fetchedAt:first.fetchedAt,url:first.url,responseSha256:first.responseSha256}
    }]});
    db.query("DELETE FROM review_proofs WHERE source=?").run(keyOf(first));
    expect(replayPins(replay())).toEqual([keyOf(second)]);
    expect(stage).toThrow("supporting chart");
    save(original);
    expect(replay().figures[0].status).toBe("exact");
  } finally { close(); }
});

test("corroboration requires the same URL and bytes, a valid source key and a later verified fetch", async () => {
  const { copy, save, replay, original, close } = await lostChart();
  try {
    const later = copy(now+1000);
    const response = {prices:[[posted,52000],[posted+hour,60000]]};
    save({...later,response,responseSha256:createHash("sha256").update(JSON.stringify(response)).digest("hex")});
    save({...later,url:later.url.replace("bitcoin","ethereum")});
    save({...later,response},keyOf(later));
    save(copy(now+2000),"wrong key");
    save(copy(now+3000),keyOf(copy(now+3000)),now+4000);
    save(copy(now+hour+1));
    save(copy(now-1));
    expect(replay().figures[0].status).toBe("missing");
    save(later);
    expect(replay().figures[0].status).toBe("corroborated");
    // A corrupt original must never be masked by a later matching copy.
    save(later,keyOf(original));
    expect(replay().figures[0].status).toBe("invalid");
    expect(replayPins(replay())).toBeUndefined();
  } finally { close(); }
});

test("a recovery cannot override conflicting chart evidence or extend the original source window", async () => {
  const { copy, save, rows, db, original, replay, close } = await lostChart();
  try {
    save(copy(now+1000));
    const response = {prices:[[posted,52001]]};
    const different = {...original,response,responseSha256:createHash("sha256").update(JSON.stringify(response)).digest("hex")};
    const library = new MarketLibrary([different],[different],now);
    expect(replay(library).figures[0].status).toBe("mismatch");
    db.query("INSERT INTO review_charts VALUES (?,?,?)").run(original.url,now,JSON.stringify(different));
    expect(replay().figures[0].status).toBe("invalid");
    db.exec("DELETE FROM review_charts");
    const c = rows[0].checks[0];
    const sync = () => db.query("UPDATE preflight SET evidence=?").run(JSON.stringify(rows[0].checks));
    c.actual++;
    sync();
    expect(replay().figures[0].status).toBe("mismatch");
    c.actual--;
    c.source.fetchedAt = new Date(posted).toISOString();
    sync();
    expect(replay().figures[0].status).toBe("invalid");
    expect(replayPins(replay())).toBeUndefined();
  } finally { close(); }
});

test("an earlier pending or retrying original holds an already reviewed later report before the next hourly read", async () => {
  const { path, inbox, rows, proof, run, close } = await fixture();
  try {
    const reserved = new Set<string>();
    const decisions = reviewSheet(rows,reserved).map(d=>({...d, decision:"include",
      authorConfirmed:true, contextConfirmed:true, marketConfirmed:true}));
    expect(replayPins(proof())).toHaveLength(1);
    // The earlier original arrives after the later review was prepared.
    inbox.submit(url(posted-1),now);
    for (let attempt=0; attempt<3; attempt++) {
      expect(proof().earlierOutsideSet).toBe(true);
      expect(replayPins(proof())).toBeUndefined();
      expect(() => verifiedStage(path,rows,decisions,undefined,reserved,now+attempt*hour)).toThrow("earlier report");
      expect(proof(new Set([id(posted-1)])).earlierOutsideSet).toBe(false);
      await run(now+attempt*hour);
    }
    // Exhausted after three attempts. It cannot become eligible from another pass.
    expect(proof().earlierOutsideSet).toBe(false);
    expect(replayPins(proof())).toHaveLength(1);
  } finally { close(); }
});

test("ignore unscored, expired and quarantined rows, later posts, other authors and other UTC dates", async () => {
  const { inbox, proof, run, close } = await fixture();
  try {
    inbox.submit(url(posted-2), now-30*day);
    expect(proof().earlierOutsideSet).toBe(false);
    inbox.submitBatch([url(posted+1),url(posted-3,"Other"),url(posted-day)],now);
    expect(proof().earlierOutsideSet).toBe(false);
    inbox.submit(url(posted-4),now);
    expect(proof().earlierOutsideSet).toBe(true);
    inbox.submit(url(posted-4,"Conflict"),now);
    expect(proof().earlierOutsideSet).toBe(false);
    inbox.submit(url(posted-5),now);
    expect(proof().earlierOutsideSet).toBe(true);
    await run(now);
    expect(proof().earlierOutsideSet).toBe(false);
  } finally { close(); }
});

test("the 364-day worker boundary cannot permanently hold a later report on the same day", async () => {
  const at = now-364*day;
  const { inbox, proof, close } = await fixture(at);
  try {
    inbox.submit(url(at-1),now);
    expect(proof().earlierOutsideSet).toBe(false);
    expect(replayPins(proof())).toHaveLength(1);
  } finally { close(); }
});

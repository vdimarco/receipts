import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import { reviewSheet } from "../src/release.ts";
import { ReviewQueue } from "../src/review.ts";
import { proveReview, replayPins, verifiedStage } from "../src/review-proof.ts";

const hour = 3600000, day = 24 * hour;
const now = Date.parse("2026-12-12T12:00:00Z");
const posted = now - 35 * day;
const id = (time: number) => String(BigInt(time - 1288834974657) << 22n);
const url = (time: number, handle = "REPORTER") => "https://x.com/" + handle + "/status/" + id(time);

async function fixture(at = posted) {
  const dir = mkdtempSync(join(tmpdir(),"receipts-day-proof-"));
  const path = join(dir, "synthetic.sqlite");
  const inbox = new ContributionInbox(path);
  let clock = now;
  const queue = new ReviewQueue({ path, signal: new AbortController().signal, published:new Set(), progress:new Map(),
    deps:{ now:()=>new Date(clock), sleep:async()=>{},
      fetch:(async(_url:string)=>Response.json({prices:[[at,52000]]})) as typeof fetch },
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

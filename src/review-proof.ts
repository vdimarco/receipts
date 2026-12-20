// Private, offline reconciliation. Never modify the source export, live
// decisions or the queue. A different chart can corroborate a value but
// cannot authenticate a missing original response.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { parseChecksum } from "./binance-archive.ts";
import { BinanceDays, isBinanceSource, reverifyBinanceCheck } from "./binance-review.ts";
import { postedFromId } from "./grade.ts";
import { PUBLIC_BASE } from "./coingecko.ts";
import type { CallRecord } from "./ledger.ts";
import { keyOf, MarketLibrary, validateChart } from "./market-library.ts";
import { reviewSheet, stage } from "./release.ts";
import { archivedComparison, coins, compare } from "./review.ts";

type Rows = Parameters<typeof reviewSheet>[0];
type Reading = Rows[number]["checks"][number];
type Current = { handle: string; checked: number; evidence: string };
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function proveReview(path: string, input: Rows, library: MarketLibrary | undefined,
                            reserved: Set<string>, now = Date.now()) {
  const rows = input.filter(r => r.outcome === "review");
  if (!rows.length) throw new Error("Empty review set");
  const sheet = reviewSheet(rows, reserved);
  const db = new Database(path, { readonly: true });
  try {
    // One consistent snapshot for this proof, including quarantines and expiry.
    db.exec("BEGIN");
    const query = db.query<Current, [string, number]>(`
      SELECT s.handle,p.checked,p.evidence FROM suggestions s JOIN preflight p
        ON s.id=p.id AND s.received=p.received
      WHERE s.id=? AND s.handle IS NOT NULL AND s.received>? AND p.outcome='review'`);
    const cache = db.query<{record: string},[string]>("SELECT record FROM review_charts WHERE url=?");
    // Exports from before this feature may lack a proof table.
    const evidence = db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='review_proofs'").get()
      ? db.query<{record:string},[string]>("SELECT record FROM review_proofs WHERE source=?") : null;
    const invalid = new Set<string>();
    const original = new Map<string, CallRecord | undefined>();
    const totals = { exact: 0, corroborated: 0, missing: 0, mismatch: 0, invalid: 0, changedPosts: 0, reproducedPosts: 0 };
    const days = new Map<string, number[]>();
    const authors = new Set<string>();
    for (const [i, d] of sheet.entries()) {
      const author = d.url.split("/")[3].toLowerCase();
      authors.add(author);
      const key = author + "/" + d.postedAt.slice(0,10);
      const entries = days.get(key) ?? [];
      entries.push(i+1);
      days.set(key, entries);
    }
    // Archive readings replay from the day files kept beside the inbox, read
    // only. A file that is gone or differs from its pin holds the post.
    const store = BinanceDays.besideInbox(path);
    function archived(c: Reading, date: Date) {
      let status: "exact" | "missing" | "invalid" | "mismatch" = "mismatch";
      let result: ReturnType<typeof reverifyBinanceCheck> | undefined;
      const pins = c.basis ? [c.source, c.basis] : [];
      const files = new Map(pins.map(pin => [pin.url, store.files(pin.url)] as const));
      if (pins.length && [...files.values()].some(f => !f)) status = "missing";
      else if (pins.some(pin => {
        const f = files.get(pin.url)!;
        const name = pin.url.slice(pin.url.lastIndexOf("/") + 1);
        try { return sha256(f.zip) !== pin.responseSha256 || parseChecksum(f.checksum, name) !== pin.responseSha256; }
        catch { return true; }
      })) status = "invalid";
      else if (pins.length) {
        try {
          result = reverifyBinanceCheck(c as Parameters<typeof reverifyBinanceCheck>[0], +date, url => files.get(url)!);
          status = "exact";
        } catch { /* a different reading from the same bytes */ }
      }
      totals[status]++;
      return { status, token:c.token, kind:c.kind, originalSha256:c.source.responseSha256,
        replaySource: result ? c.source : undefined, observedAt:result?.at, actual:result?.actual, match:result?.match };
    }
    function proof(c: Reading, date: Date) {
      if (isBinanceSource(c.source.url)) return archived(c, date);
      const key = keyOf(c.source);
      if (!original.has(key)) {
        let rec = library?.records.get(key);
        if (!rec) {
          const local = evidence?.get(key) ?? cache.get(c.source.url);
          if (local) {
            try {
              const stored = JSON.parse(local.record);
              // A later fetch of the same URL is a different source.
              if (keyOf(stored) === key) {
                rec = validateChart(stored, new Set([key]), now)?.record;
                if (!rec) invalid.add(key);
              }
            } catch { invalid.add(key); }
          }
        }
        original.set(key, rec);
      }
      const rec = original.get(key);
      const claim = { kind:c.kind, cmp:c.cmp, value:c.value, window:c.window, raw:"", anchor:"", index:0,
        token:{ ref:c.token, kind:"ticker" as const, index:0 } };
      const coin = coins.get(c.token);
      const usable = rec && coin && rec.url.startsWith(PUBLIC_BASE + "/coins/" + coin + "/") &&
        Date.parse(rec.fetchedAt) >= +date && +date <= Number(new URL(rec.url).searchParams.get("to"))*1000+999;
      const result = rec ? (usable ? compare(claim,rec,date) : undefined) :
        library && archivedComparison(library,claim,date,now);
      const status = invalid.has(key) ? "invalid" : !result ? (rec ? "mismatch" : "missing") :
        result.at !== c.at || result.actual !== c.actual || result.match !== c.match ? "mismatch" :
        rec ? "exact" : "corroborated";
      totals[status]++;
      return { status, token:c.token, kind:c.kind, originalSha256:c.source.responseSha256,
        replaySource:result?.source, observedAt:result?.at, actual:result?.actual, match:result?.match };
    }
    // One pass over the retained inbox, not one query per author/day. A
    // pending read or a retry still cooling down can change the first eligible
    // report. Mirror ReviewQueue.inspect's age and attempt limits for those
    // rows only. Completed reviews stay in scope until the inbox expires.
    const present = new Set(sheet.map(r => r.url.split("/")[5]));
    const earliest = new Map<string,bigint>();
    const others = db.query<{id:string; handle:string; outcome:string | null}, [number]>(`
      SELECT s.id,s.handle,p.outcome FROM suggestions s
      LEFT JOIN preflight p ON s.id=p.id AND s.received=p.received
      WHERE s.handle IS NOT NULL AND s.received>?
        AND (p.id IS NULL OR p.outcome='review' OR (p.outcome='retry' AND p.attempts<3))`);
    for (const {id,handle,outcome} of others.iterate(now - 30*86400000)) {
      const author = handle.toLowerCase();
      if (!authors.has(author) || present.has(id) || reserved.has(id)) continue;
      const posted = postedFromId(id);
      if (!posted || (outcome !== "review" && Date.parse(posted) < now - 364*86400000)) continue;
      const key = author + "/" + posted.slice(0,10);
      if (!days.has(key)) continue;
      const status = BigInt(id);
      if (!earliest.has(key) || status < earliest.get(key)!) earliest.set(key,status);
    }
    const posts = rows.map((row,i) => {
      const { digest, postedAt, url } = sheet[i];
      const [, , , handle, , id] = url.split("/");
      const entry = query.get(id, now - 30 * 86400000);
      const current = !!entry && entry.handle === handle && entry.checked === Date.parse(row.checkedAt) &&
        entry.checked <= now && entry.checked >= Date.parse(postedAt) &&
        entry.evidence === JSON.stringify(row.checks);
      const figures = current ? row.checks.map(c => proof(c,new Date(postedAt))) : [];
      if (!current) totals.changedPosts++;
      if (current && figures.every(f => f.status === "exact" || f.status === "corroborated")) totals.reproducedPosts++;
      const other = earliest.get(handle.toLowerCase() + "/" + postedAt.slice(0,10));
      const earlierOutsideSet = other !== undefined && other < BigInt(id);
      return { entry:i+1, url, digest, current, figures, earlierOutsideSet };
    });
    const sameAuthorDay = [...days.values()].filter(g => g.length > 1);
    return { asOf:new Date(now).toISOString(), posts, totals, sameAuthorDay, published:false };
  } finally { db.close(); }
}

export type ReviewProof = ReturnType<typeof proveReview>;

// The human's decision applies to this specific observation, including a
// separate supporting chart when the original payload is no longer available.
export function replayPins(post: ReviewProof["posts"][number]) {
  if (!post.current || post.earlierOutsideSet || !post.figures.length ||
      post.figures.some(f => !f.replaySource || (f.status !== "exact" && f.status !== "corroborated"))) return;
  return post.figures.map(f => keyOf(f.replaySource!));
}

// Never read a proof file supplied by an operator as authority. Reconcile with
// the live private inbox and market records again at the moment of staging.
export function verifiedReview(path: string, rows: Rows, decisions: ReturnType<typeof reviewSheet>,
                              library: MarketLibrary | undefined, reserved: Set<string>, now = Date.now()) {
  const batch = stage(rows, decisions, reserved, new Date(now));
  const selected = new Map(decisions.filter(d => d.decision === "include").map(d => [d.url, d]));
  const proof = proveReview(path, rows, library, reserved, now);
  const verified = new Map<string, ReviewProof["posts"][number]>();
  for (const post of proof.posts) {
    if (!post.current) throw new Error("Changed or expired submission. Repeat the review for " + post.url);
    const d = selected.get(post.url);
    if (!d) continue;
    if (post.earlierOutsideSet) throw new Error("Review the earlier report for this UTC date alongside " + post.url);
    const pins = replayPins(post);
    if (d.digest !== post.digest) throw new Error("Decision digest mismatch");
    if (!pins || pins.length !== d.claims.length)
      throw new Error("Missing or inconsistent market evidence for " + post.url);
    // Legacy exact matches have the identical chart already bound by digest.
    // A second source must always have been presented to the reviewer.
    if ("replayPins" in d || post.figures.some(f => f.status === "corroborated")) {
      if (JSON.stringify("replayPins" in d ? d.replayPins : undefined) !== JSON.stringify(pins))
        throw new Error("Review the current supporting chart before including " + post.url);
    }
    verified.set(post.url.split("/")[5], post);
  }
  for (const account of batch.accounts) for (const post of account.posts) {
    const audit = verified.get(post.key);
    if (!audit) throw new Error("No current market proof");
    for (const [i, check] of post.checks.entries()) {
      const f = audit.figures[i];
      if (f.status === "corroborated") {
        const { url, fetchedAt, responseSha256 } = f.replaySource!;
        Object.assign(check, { corroboration: { url, fetchedAt, responseSha256 } });
      }
    }
  }
  return { batch, proof };
}

export function verifiedStage(...args: Parameters<typeof verifiedReview>) {
  return verifiedReview(...args).batch;
}

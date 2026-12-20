import type { Database } from "bun:sqlite";
import type { CallRecord } from "./ledger.ts";
import { keyOf, validateChart } from "./market-library.ts";

export const MAX_READS = 60;
const maxCharts = 12;
export const MAX_PROOFS = 32;
const maxRecordBytes = 256 * 1024;
// Binance archive days come from a public CDN and each serves every post about
// that pair on that date. A separate budget keeps those downloads bounded.
export const MAX_ARCHIVE_DAYS = 120;
const limits = { read: MAX_READS, chart: maxCharts, archive: MAX_ARCHIVE_DAYS };
export type Budget = keyof typeof limits;
const hour = 3_600_000;

// A full request has 31 prior days plus the seven days of this ISO week.
// Keep the original key order so that the response hash still replays.
function closedWeek(chart: NonNullable<ReturnType<typeof validateChart>>) {
  return chart.to - chart.from === 38 * 86400 * 1000;
}

// The local import command and the hosted hourly timer use the same per-inbox
// implementation. Restarts and overlapping processes share a reservation log.
export class ReviewCache {
  private readonly reserve;
  constructor(private readonly db: Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS review_charts (
        url TEXT PRIMARY KEY, fetched INTEGER NOT NULL, record TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS review_proofs (
        source TEXT PRIMARY KEY, fetched INTEGER NOT NULL, record TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS review_requests (
        kind TEXT NOT NULL, started INTEGER NOT NULL
      );
    `);
    const count = db.query<{ n: number; oldest: number }, [string]>(
      "SELECT count(*) AS n,min(started) AS oldest FROM review_requests WHERE kind=?");
    const insert = db.query("INSERT INTO review_requests(kind,started) VALUES (?,?)");
    this.reserve = db.transaction((kind: Budget, now: number) => {
      db.query("DELETE FROM review_requests WHERE started<=?").run(now - hour);
      if (this.throttled(now)) return Infinity;
      const { n, oldest } = count.get(kind)!;
      if (n >= limits[kind]) return oldest + hour - now;
      insert.run(kind, now);
      return 0;
    });
  }

  // Zero reserves a slot. A positive delay means no slot was taken.
  reserveOrWait(kind: Budget, now: number) { return this.reserve.immediate(kind, now); }
  throttle(now: number) {
    this.db.query("INSERT INTO review_requests(kind,started) VALUES ('throttle',?)").run(now);
  }
  throttled(now: number) {
    return !!this.db.query("SELECT 1 FROM review_requests WHERE kind='throttle' AND started>?").get(now - hour);
  }
  expire(now: number) {
    this.db.query("DELETE FROM review_proofs WHERE fetched<=?").run(now - 30 * 24 * hour);
    this.db.query("DELETE FROM review_charts WHERE fetched<=?").run(now - 30 * 24 * hour);
    this.db.query("DELETE FROM review_requests WHERE started<=?").run(now - hour);
  }

  get(url: string, now: number): CallRecord | undefined {
    const found = this.db.query<{ record: string }, [string]>("SELECT record FROM review_charts WHERE url=?").get(url);
    if (!found) return;
    try {
      const rec: CallRecord = JSON.parse(found.record);
      const chart = validateChart(rec, new Set([keyOf(rec)]), now);
      if (rec.url === url && chart && closedWeek(chart)) return chart.record;
    } catch { /* Discard a corrupt cache entry and request a clean copy. */ }
    this.db.query("DELETE FROM review_charts WHERE url=?").run(url);
  }

  assertRecoverySpace() {
    const { n } = this.db.query<{ n:number },[]>("SELECT count(*) AS n FROM review_proofs").get()!;
    if (n >= MAX_PROOFS) throw new Error("No room for a recovered chart");
  }

  // Recovery may use a spare proof slot, never displace an active proof.
  // The caller holds an immediate transaction after verifying the live row.
  saveRecovery(rec: CallRecord) {
    this.assertRecoverySpace();
    const record = JSON.stringify(rec);
    if (Buffer.byteLength(record) > maxRecordBytes) throw new Error("Recovered chart too large");
    this.db.query("INSERT INTO review_proofs(source,fetched,record) VALUES (?,?,?)")
      .run(keyOf(rec), Date.parse(rec.fetchedAt), record);
  }

  put(rec: CallRecord, now: number) {
    const checked = validateChart(rec, new Set([keyOf(rec)]), now);
    if (!checked) return;
    const record = JSON.stringify(checked.record);
    if (Buffer.byteLength(record) > maxRecordBytes) return;
    if (!closedWeek(checked)) {
      // An open chart is evidence for the original reading only. Never read
      // this table for a new check. Keep at most 32 responses (8 MiB).
      this.db.query("INSERT OR IGNORE INTO review_proofs(source,fetched,record) VALUES (?,?,?)")
        .run(keyOf(rec), Date.parse(rec.fetchedAt), record);
      this.db.query(`DELETE FROM review_proofs WHERE rowid IN (
        SELECT rowid FROM review_proofs ORDER BY fetched DESC,rowid DESC LIMIT -1 OFFSET ?
      )`).run(MAX_PROOFS);
      return;
    }
    this.db.query("INSERT OR REPLACE INTO review_charts(url,fetched,record) VALUES (?,?,?)")
      .run(rec.url, Date.parse(rec.fetchedAt), record);
    // Bound storage to 128 charts (at most 32 MiB of payload).
    this.db.query(`DELETE FROM review_charts WHERE rowid IN (
      SELECT rowid FROM review_charts ORDER BY fetched DESC,rowid DESC LIMIT -1 OFFSET 128
    )`).run();
  }
}

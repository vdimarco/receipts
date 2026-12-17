import type { Database } from "bun:sqlite";
import type { CallRecord } from "./ledger.ts";
import { keyOf, validateChart } from "./market-library.ts";

export const MAX_READS = 60;
const maxCharts = 12;
const hour = 3_600_000;

// Public market data only. Persist completed weeks, never post excerpts,
// incomplete windows, or failed responses. Discard unexpected response fields.
function closedChart(rec: CallRecord, now: number) {
  if (!rec.ok || rec.status !== 200 || rec.kind !== "coingecko" || rec.auth !== "none") return;
  const params = new URL(rec.url).searchParams;
  const from = Number(params.get("from")), to = Number(params.get("to"));
  const fetched = Date.parse(rec.fetchedAt);
  // A full request has 31 prior days plus the seven days of this ISO week.
  if (to - from !== 38 * 86400 || !(to * 1000 <= fetched && fetched <= now)) return;
  const data = rec.response as Record<string, unknown> | null;
  if (!Array.isArray(data?.prices) || !data.prices.length) return;
  const { prices, market_caps, total_volumes } = data;
  for (const values of [prices, market_caps, total_volumes]) {
    if (values === undefined) continue;
    if (!Array.isArray(values) || !values.every(v => Array.isArray(v) && v.length === 2 &&
        Number.isFinite(v[0]) && (v[1] === null || Number.isFinite(v[1])))) return;
  }
  return { prices, market_caps, total_volumes };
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
    this.reserve = db.transaction((kind: "read" | "chart", now: number) => {
      db.query("DELETE FROM review_requests WHERE started<=?").run(now - hour);
      if (this.throttled(now)) return Infinity;
      const { n, oldest } = count.get(kind)!;
      if (n >= (kind === "read" ? MAX_READS : maxCharts)) return oldest + hour - now;
      insert.run(kind, now);
      return 0;
    });
  }

  // Zero reserves a slot. A positive delay means no slot was taken.
  reserveOrWait(kind: "read" | "chart", now: number) { return this.reserve.immediate(kind, now); }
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
      if (rec.url === url && closedChart(rec, now)) return rec;
    } catch { /* Discard a corrupt cache entry and request a clean copy. */ }
    this.db.query("DELETE FROM review_charts WHERE url=?").run(url);
  }

  put(rec: CallRecord, now: number) {
    const response = closedChart(rec, now);
    if (!response) {
      // An open chart is evidence for the original reading only. Never read
      // this table for a new check. Keep at most 32 responses (8 MiB).
      const checked = validateChart(rec, new Set([keyOf(rec)]), now);
      if (!checked) return;
      const body = JSON.stringify(checked.record);
      if (Buffer.byteLength(body) > 256 * 1024) return;
      this.db.query("INSERT OR IGNORE INTO review_proofs(source,fetched,record) VALUES (?,?,?)")
        .run(keyOf(rec), Date.parse(rec.fetchedAt), body);
      this.db.query(`DELETE FROM review_proofs WHERE rowid IN (
        SELECT rowid FROM review_proofs ORDER BY fetched DESC,rowid DESC LIMIT -1 OFFSET 32
      )`).run();
      return;
    }
    const record = JSON.stringify({ ...rec, response });
    if (Buffer.byteLength(record) > 256 * 1024) return;
    this.db.query("INSERT OR REPLACE INTO review_charts(url,fetched,record) VALUES (?,?,?)")
      .run(rec.url, Date.parse(rec.fetchedAt), record);
    // Bound storage to 128 charts (at most 32 MiB of payload).
    this.db.query(`DELETE FROM review_charts WHERE rowid IN (
      SELECT rowid FROM review_charts ORDER BY fetched DESC,rowid DESC LIMIT -1 OFFSET 128
    )`).run();
  }
}

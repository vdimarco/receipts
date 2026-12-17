// Reuse only public charts whose exact response hash, request URL and original
// fetch time have already been published. No private chart or post goes to Git.
import { createHash } from "node:crypto";
import { PUBLIC_BASE } from "./coingecko.ts";
import type { CallRecord } from "./ledger.ts";

export type MarketPin = Pick<CallRecord, "url" | "fetchedAt" | "responseSha256">;
const hour = 3600000;
export const keyOf = (s: MarketPin) => JSON.stringify([s.url, s.fetchedAt, s.responseSha256]);

// JSON number formatting can change when a provider response is parsed.
// If reserialization doesn't reproduce its digest, don't use the record.
export function validateChart(rec: CallRecord, pins: Set<string>, now: number) {
  if (!rec || !pins.has(keyOf(rec)) || rec.kind !== "coingecko" || !rec.ok || rec.status !== 200 ||
      rec.auth !== "none" || rec.method !== "GET" || !rec.url.startsWith(PUBLIC_BASE + "/coins/")) return;
  const m = /^([a-z0-9-]+)\/market_chart\/range\?vs_currency=usd&from=(\d{10})&to=(\d{10})$/
    .exec(rec.url.slice((PUBLIC_BASE + "/coins/").length));
  const fetched = Date.parse(rec.fetchedAt);
  if (!m || !Number.isFinite(fetched) || new Date(fetched).toISOString() !== rec.fetchedAt || fetched > now) return;
  const from = +m[2] * 1000, to = +m[3] * 1000;
  if (to <= from || to > fetched || to - from > 90 * 24 * hour) return;
  const data = rec.response as Record<string, unknown> | undefined;
  if (!data || !Array.isArray(data.prices) || !data.prices.length ||
      Object.keys(data).some(k => !["prices", "total_volumes", "market_caps"].includes(k))) return;
  for (const series of Object.values(data)) {
    if (!Array.isArray(series) || series.length > 3000 || !series.every((p, i) =>
      Array.isArray(p) && p.length === 2 && Number.isSafeInteger(p[0]) && p[0] >= from && p[0] <= to &&
      (!i || p[0] > series[i-1][0]) && (p[1] === null || (Number.isFinite(p[1]) && p[1] >= 0)))) return;
  }
  if (createHash("sha256").update(JSON.stringify(data)).digest("hex") !== rec.responseSha256) return;
  // No arbitrary headers, additional metadata or private request fields.
  const record: CallRecord = { id: 1, kind: "coingecko", method: "GET", auth: "none", ok: true, status: 200,
    label: "review", url: rec.url, fetchedAt: rec.fetchedAt, durationMs: 0,
    response: data, responseSha256: rec.responseSha256 };
  return { coin: m[1], from, to, record };
}

export class MarketLibrary {
  private readonly ranges = new Map<string, NonNullable<ReturnType<typeof validateChart>>[]>();
  readonly records = new Map<string, CallRecord>();

  constructor(records: CallRecord[], pins: MarketPin[], now = Date.now()) {
    const trusted = new Set(pins.map(keyOf));
    for (const rec of records) {
      const range = validateChart(rec, trusted, now);
      if (!range || this.records.has(keyOf(rec))) throw new Error("Invalid, unpinned or duplicate historical chart");
      this.records.set(keyOf(rec), range.record);
      const list = this.ranges.get(range.coin) ?? [];
      list.push(range);
      this.ranges.set(range.coin, list);
    }
    // Resolve overlapping windows deterministically before considering any verdict.
    for (const list of this.ranges.values()) list.sort((a,b) => b.from - a.from || a.to - b.to ||
      keyOf(a.record).localeCompare(keyOf(b.record)));
  }

  *covering(coin: string, posted: number, now: number, priorHours = 0) {
    for (const {from, to, record} of this.ranges.get(coin) ?? []) {
      if (posted <= to && posted - priorHours * hour >= from && Date.parse(record.fetchedAt) <= now) yield record;
    }
  }
}

// Binance's free public minute archive as a price source for review, under one
// stated rule. Binance quotes USDT, not USD, so a reading is accepted only when
//   1. the claim is a spot price for an asset with an unambiguous USDT pair,
//   2. the observation is the close of the last completed minute at or before
//      the post, no more than five minutes old (`observeAt`),
//   3. USDC/USDT closed within 0.5% of 1 in that same minute, so USDT was
//      measurably near its peg, and
//   4. the verdict is the same for every USD price within 2% of the USDT close.
// Anything else abstains and the post takes the normal CoinGecko path. A pin is
// the daily ZIP URL plus the SHA-256 that Binance publishes beside it, so
// anyone can download the same bytes and repeat the reading.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, utimesSync,
  writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ARCHIVE_BASE, archiveUrl, observeAt, readDay, type DayArchive } from "./binance-archive.ts";
import type { Claim } from "./claims.ts";
import type { History } from "./coingecko.ts";
import { fig } from "./fig.ts";
import { verify } from "./verify.ts";

// HYPE is left out on purpose: Binance spot listed it late in 2026 and the
// archive cannot show that its ticker names the same asset as CoinGecko's.
export const PAIRS: ReadonlyMap<string, string> = new Map([
  ["BTC", "BTCUSDT"], ["ETH", "ETHUSDT"], ["SOL", "SOLUSDT"], ["XRP", "XRPUSDT"], ["BNB", "BNBUSDT"],
  ["DOGE", "DOGEUSDT"], ["SUI", "SUIUSDT"], ["LINK", "LINKUSDT"], ["AVAX", "AVAXUSDT"],
]);
export const GUARD_PAIR = "USDCUSDT";
/** Assumed largest gap between a USDT close and the USD price, both basis and venue. */
export const USDT_BAND = 0.02;
/** Largest USDC/USDT distance from 1 at which the band above is trusted. */
export const GUARD_LIMIT = 0.005;
export const MAX_GAP_MINUTES = 5;
export const COLLECTION = "Opt-in public links, reviewed against CoinGecko";
export const COLLECTION_WITH_BINANCE = "Opt-in public links, reviewed against CoinGecko and the Binance minute archive";

const minute = 60_000;
const day = 86_400_000;

export type Pin = { url: string; fetchedAt: string; responseSha256: string };
export type Basis = Pin & { actual: number };
export type StoredDay = DayArchive & { fetchedAt: string };
type PriceClaim = Pick<Claim, "kind" | "cmp" | "value" | "window"> & { token: { ref: string } };

export const isBinanceSource = (url: unknown) => typeof url === "string" && url.startsWith(ARCHIVE_BASE + "/");

/** UTC date of the daily file that holds the candle closing at closeAt. */
export const candleDate = (closeAt: number) => new Date(closeAt - minute).toISOString().slice(0, 10);

/** The one daily file that holds the last minute to close at or before the post. */
export const dayFor = (posted: number) => candleDate(Math.floor(posted / minute) * minute);

function iso(s: unknown) {
  if (typeof s !== "string") return NaN;
  const n = Date.parse(s);
  return Number.isFinite(n) && new Date(n).toISOString() === s ? n : NaN;
}

// Verdict for one USD price, as the CoinGecko path computes it.
function verdictAt(c: PriceClaim, usd: number) {
  const history: History = { at: "", price: fig(c.token.ref, usd, []) };
  const claim: Claim = { kind: "price", cmp: c.cmp, value: c.value, token: { ref: c.token.ref, kind: "ticker", index: 0 },
    raw: "", anchor: "", index: 0 };
  return verify(claim, { ref: c.token.ref, id: c.token.ref, history }, true).status;
}

/**
 * True or false when the verdict is the same everywhere in close ± USDT_BAND,
 * undefined when it depends on where the USD price sat in that band. Every
 * tolerance is an interval, so agreeing ends and one side of the claim settle it.
 */
export function decisive(c: PriceClaim, close: number): boolean | undefined {
  if (c.kind !== "price" || c.window !== undefined || !Number.isFinite(close) || close <= 0 ||
      !Number.isFinite(c.value) || !(c.value! > 0) || !["eq", "gte", "lte"].includes(c.cmp ?? "eq")) return;
  const lo = close * (1 - USDT_BAND), hi = close * (1 + USDT_BAND);
  const ends = [verdictAt(c, lo), verdictAt(c, close), verdictAt(c, hi)];
  if (ends.some(s => s !== "checks" && s !== "off") || new Set(ends).size !== 1) return;
  if (ends[0] === "off" && Math.sign(lo - c.value!) !== Math.sign(hi - c.value!)) return;
  return ends[0] === "checks";
}

/** A reading from loaded day files, or undefined when the rule abstains. */
export function binanceReading(c: PriceClaim, days: StoredDay[], posted: number) {
  const pair = PAIRS.get(c.token.ref);
  if (!pair || c.kind !== "price") return;
  const obs = observeAt(days, pair, posted, MAX_GAP_MINUTES);
  const guard = observeAt(days, GUARD_PAIR, posted, MAX_GAP_MINUTES);
  if (!obs || !guard || guard.at !== obs.at || !(Math.abs(guard.value - 1) <= GUARD_LIMIT)) return;
  const match = decisive(c, obs.value);
  if (match === undefined) return;
  const pin = (url: string, sha: string): Pin | undefined => {
    const stored = days.find(d => d.source.url === url && d.source.sha256 === sha);
    // Bytes obtained before the post cannot be the record of a later minute.
    return stored && iso(stored.fetchedAt) >= posted ? { url, fetchedAt: stored.fetchedAt, responseSha256: sha } : undefined;
  };
  const source = pin(obs.source.url, obs.source.sha256), basis = pin(guard.source.url, guard.source.sha256);
  if (!source || !basis) return;
  return { token: c.token.ref, kind: "price" as const, cmp: c.cmp ?? "eq", window: undefined, value: c.value!,
    actual: obs.value, at: obs.at, match, source, basis: { ...basis, actual: guard.value } };
}

/**
 * Public replay without the bytes: the pins name the right files for the
 * minute, the minute fits the post, USDT was near its peg and the stated
 * verdict follows from the rule. Throws on anything else.
 */
export function replayBinanceCheck(c: {
  token: string; kind: string; cmp: string; window?: string; value: number; actual: number; at: string; match: boolean;
  source: Pin; basis?: Basis;
}, posted: number, checked: number) {
  const { token, kind, cmp, window, value, actual, at, match, source, basis } = c;
  const pair = PAIRS.get(token);
  const observed = iso(at);
  if (!pair || kind !== "price" || window !== undefined || !["eq", "gte", "lte"].includes(cmp) ||
      typeof match !== "boolean" || !Number.isFinite(observed) || observed % minute ||
      posted < observed || posted - observed > MAX_GAP_MINUTES * minute) throw new Error("Bad claim or observation");
  const date = candleDate(observed);
  const pinned = (p: unknown, url: string) => {
    if (!p || typeof p !== "object") return false;
    const { url: u, fetchedAt, responseSha256 } = p as Pin;
    const fetched = iso(fetchedAt);
    return u === url && typeof responseSha256 === "string" && /^[a-f0-9]{64}$/.test(responseSha256) &&
      fetched >= posted && fetched <= checked;
  };
  if (!pinned(source, archiveUrl(pair, date)) || !pinned(basis, archiveUrl(GUARD_PAIR, date)) ||
      typeof basis!.actual !== "number" || !(Math.abs(basis!.actual - 1) <= GUARD_LIMIT)) throw new Error("Bad market source");
  const verdict = decisive({ kind: "price", cmp: cmp as Claim["cmp"], value, token: { ref: token } }, actual);
  if (verdict === undefined || verdict !== match) throw new Error("Verdict mismatch");
  return { token, kind: "price" as const, cmp: cmp as "eq" | "gte" | "lte", window: undefined, value, actual, at, match,
    reviewed: true as const, source: source.url, fetchedAt: source.fetchedAt, responseSha256: source.responseSha256,
    basis: { url: basis!.url, fetchedAt: basis!.fetchedAt, responseSha256: basis!.responseSha256, actual: basis!.actual } };
}

/**
 * Full re-verification from the downloaded bytes. `files` returns the ZIP and
 * its CHECKSUM text for a pinned URL. Throws unless the bytes match both the
 * published checksum and the pin, and the rule reproduces the same reading.
 */
export function reverifyBinanceCheck(c: Parameters<typeof replayBinanceCheck>[0], posted: number,
                                     files: (url: string) => { zip: Uint8Array; checksum: string }) {
  const pair = PAIRS.get(c.token);
  if (!pair || !c.basis) throw new Error("Not a Binance reading");
  const date = candleDate(iso(c.at));
  const days = [[pair, c.source], [GUARD_PAIR, c.basis]].map(([p, pin]) => {
    const { url, fetchedAt, responseSha256 } = pin as Pin;
    const { zip, checksum } = files(url);
    const read = readDay(p as string, date, zip, checksum);
    if (read.source.url !== url || read.source.sha256 !== responseSha256) throw new Error("Archive bytes differ from the pin");
    return { ...read, fetchedAt };
  });
  const again = binanceReading({ kind: "price", cmp: c.cmp as Claim["cmp"], value: c.value, token: { ref: c.token } }, days, posted);
  if (!again || again.at !== c.at || again.actual !== c.actual || again.match !== c.match ||
      again.basis.actual !== c.basis.actual) throw new Error("Archive does not reproduce this reading");
  return again;
}

type Fetch = (url: string) => Promise<Response>;
const MAX_ZIP = 8 * 1024 * 1024;

async function body(res: Response, limit: number) {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) throw new Error("Archive file too large");
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > limit) throw new Error("Archive file too large");
  return bytes;
}

/**
 * Daily files kept beside the review inbox. Each day is three files: the ZIP,
 * Binance's CHECKSUM text verbatim and the time we downloaded it. Loading
 * re-checks the bytes against the checksum every time, so a damaged or edited
 * file is discarded rather than read.
 */
export class BinanceDays {
  static readonly maxFiles = 1024;
  static readonly retainMs = 30 * day;
  constructor(readonly dir: string) {}

  static besideInbox(path: string) { return new BinanceDays(join(dirname(path), "binance-archive")); }

  private paths(pair: string, date: string) {
    const name = archiveUrl(pair, date).split("/").pop()!;
    const zip = join(this.dir, name);
    return { zip, checksum: zip + ".CHECKSUM", fetched: zip + ".fetched" };
  }

  private remove(pair: string, date: string) {
    for (const p of Object.values(this.paths(pair, date))) { try { unlinkSync(p); } catch { /* already gone */ } }
  }

  /** The stored bytes for a pinned archive URL, unverified, without touching them. */
  files(url: string): { zip: Uint8Array; checksum: string } | undefined {
    const m = /^([A-Z0-9]{5,20})-1m-(\d{4}-\d{2}-\d{2})\.zip$/.exec(url.split("/").pop() ?? "");
    try {
      if (!m || archiveUrl(m[1], m[2]) !== url) return;
      const p = this.paths(m[1], m[2]);
      return { zip: readFileSync(p.zip), checksum: readFileSync(p.checksum, "utf8") };
    } catch { return; }
  }

  /** A verified day, or undefined. `touch` marks it used at that time for retention. */
  load(pair: string, date: string, touch?: number): StoredDay | undefined {
    const p = this.paths(pair, date);
    if (!existsSync(p.zip)) return;
    try {
      const fetchedAt = readFileSync(p.fetched, "utf8").trim();
      if (!Number.isFinite(iso(fetchedAt))) throw new Error("Bad download time");
      const read = readDay(pair, date, readFileSync(p.zip), readFileSync(p.checksum, "utf8"));
      if (touch !== undefined) utimesSync(p.zip, touch / 1000, touch / 1000);
      return { ...read, fetchedAt };
    } catch {
      // A partial write or a changed file. The archive is public; fetch it again.
      if (touch !== undefined) this.remove(pair, date);
      return;
    }
  }

  /** Download one day. "missing" when Binance has not published it (404). */
  async download(pair: string, date: string, get: Fetch, now: number): Promise<StoredDay | "missing" | "error"> {
    const url = archiveUrl(pair, date);
    try {
      const sumRes = await get(url + ".CHECKSUM");
      if (sumRes.status === 404) return "missing";
      if (sumRes.status !== 200) return "error";
      const checksum = new TextDecoder().decode(await body(sumRes, 1024));
      const zipRes = await get(url);
      if (zipRes.status === 404) return "missing";
      if (zipRes.status !== 200) return "error";
      const zip = await body(zipRes, MAX_ZIP);
      const read = readDay(pair, date, zip, checksum);
      const fetchedAt = new Date(now).toISOString();
      mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      const p = this.paths(pair, date);
      // The ZIP lands last so a reader never sees it without its checksum and time.
      for (const [path, data] of [[p.checksum, checksum], [p.fetched, fetchedAt + "\n"], [p.zip, zip]] as const) {
        const tmp = path + ".tmp";
        writeFileSync(tmp, data, { mode: 0o600 });
        renameSync(tmp, path);
      }
      utimesSync(p.zip, now / 1000, now / 1000);
      return { ...read, fetchedAt };
    } catch {
      return "error";
    }
  }

  /** Drop days unused for 30 days and keep at most maxFiles, most recently used first. */
  expire(now: number) {
    if (!existsSync(this.dir)) return;
    const days: { pair: string; date: string; used: number }[] = [];
    for (const name of readdirSync(this.dir)) {
      if (name.endsWith(".tmp")) { try { unlinkSync(join(this.dir, name)); } catch { /* raced */ } continue; }
      const m = /^([A-Z0-9]{5,20})-1m-(\d{4}-\d{2}-\d{2})\.zip$/.exec(name);
      if (!m) continue;
      try { days.push({ pair: m[1], date: m[2], used: statSync(join(this.dir, name)).mtimeMs }); } catch { /* raced */ }
    }
    days.sort((a, b) => b.used - a.used);
    for (const [i, d] of days.entries()) {
      if (i >= BinanceDays.maxFiles || d.used <= now - BinanceDays.retainMs) this.remove(d.pair, d.date);
    }
  }
}

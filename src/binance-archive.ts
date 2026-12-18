// Read Binance's free public kline archive (data.binance.vision) from local files.
// Each daily ZIP has an official .CHECKSUM file. A file is used only when its bytes
// match that checksum. One file covers every post about that pair on that UTC day,
// so bulk checks need no per-post chart request. This module makes no network
// requests. It is not yet an accepted evidence source for publication.
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const ARCHIVE_BASE = "https://data.binance.vision/data/spot/daily/klines";
const minute = 60_000;
const day = 86_400_000;

export type ArchiveSource = { url: string; sha256: string };
export type Candle = { open: number; close: number; low: number; high: number; closeAt: number };
export type DayArchive = { pair: string; date: string; source: ArchiveSource; candles: Candle[] };

export function archiveUrl(pair: string, date: string) {
  if (!/^[A-Z0-9]{5,20}$/.test(pair) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Invalid pair or date");
  return `${ARCHIVE_BASE}/${pair}/1m/${pair}-1m-${date}.zip`;
}

// The CHECKSUM file holds "<sha256>  <file name>".
export function parseChecksum(text: string, name: string) {
  const m = /^([0-9a-f]{64}) [ *]?(\S+)\s*$/.exec(text.trim());
  if (!m || m[2] !== name) throw new Error("Checksum does not name " + name);
  return m[1];
}

// Single-entry ZIP as Binance ships it: one stored or deflated CSV.
export function unzipSingle(zip: Uint8Array) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  if (zip.byteLength < 30 || view.getUint32(0, true) !== 0x04034b50) throw new Error("Not a ZIP file");
  const flags = view.getUint16(6, true), method = view.getUint16(8, true);
  let size = view.getUint32(18, true);
  const nameLen = view.getUint16(26, true), extraLen = view.getUint16(28, true);
  const start = 30 + nameLen + extraLen;
  if (flags & 0x08) {
    // Sizes live in the central directory when the data descriptor flag is set.
    const eocd = zip.byteLength - 22;
    if (eocd < 0 || view.getUint32(eocd, true) !== 0x06054b50) throw new Error("Unsupported ZIP layout");
    const central = view.getUint32(eocd + 16, true);
    if (view.getUint32(central, true) !== 0x02014b50) throw new Error("Unsupported ZIP layout");
    size = view.getUint32(central + 20, true);
  }
  const body = zip.subarray(start, start + size);
  if (method === 0) return new TextDecoder().decode(body);
  if (method === 8) return new TextDecoder().decode(inflateRawSync(body));
  throw new Error("Unsupported ZIP compression");
}

// Binance switched spot archives from millisecond to microsecond times in 2025.
const toMs = (n: number) => (n > 1e14 ? Math.floor(n / 1000) : n);

export function parseCandles(csv: string, date: string) {
  const startOfDay = Date.parse(date + "T00:00:00.000Z");
  const candles: Candle[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const f = line.split(",");
    if (!/^\d+$/.test(f[0])) continue; // optional header row
    if (f.length < 7) throw new Error("Malformed kline row");
    const openAt = toMs(Number(f[0]));
    const [open, high, low, close] = f.slice(1, 5).map(Number);
    if (![open, high, low, close].every(v => Number.isFinite(v) && v > 0) || low > high ||
        openAt % minute || openAt < startOfDay || openAt >= startOfDay + day ||
        (candles.length && openAt <= candles[candles.length - 1].closeAt - minute)) throw new Error("Invalid kline row");
    candles.push({ open, close, low, high, closeAt: openAt + minute });
  }
  if (!candles.length) throw new Error("Empty kline archive");
  return candles;
}

export function readDay(pair: string, date: string, zip: Uint8Array, checksumText: string): DayArchive {
  const url = archiveUrl(pair, date);
  const expected = parseChecksum(checksumText, url.slice(url.lastIndexOf("/") + 1));
  const sha256 = createHash("sha256").update(zip).digest("hex");
  if (sha256 !== expected) throw new Error("Archive does not match its published checksum");
  return { pair, date, source: { url, sha256 }, candles: parseCandles(unzipSingle(zip), date) };
}

// Last completed minute at or before the post, within maxGapMinutes.
// Returns the close plus that minute's range so a caller can see whether a
// stated level was inside it rather than only near the close.
export function observeAt(archives: DayArchive[], pair: string, posted: number, maxGapMinutes = 5) {
  let best: { candle: Candle; source: ArchiveSource } | undefined;
  for (const a of archives) {
    if (a.pair !== pair) continue;
    for (const candle of a.candles) {
      if (candle.closeAt > posted) break;
      if (!best || candle.closeAt > best.candle.closeAt) best = { candle, source: a.source };
    }
  }
  if (!best || posted - best.candle.closeAt > maxGapMinutes * minute) return undefined;
  const { candle, source } = best;
  return { value: candle.close, low: candle.low, high: candle.high,
           at: new Date(candle.closeAt).toISOString(), source };
}

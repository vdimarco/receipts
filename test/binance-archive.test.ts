import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { archiveUrl, observeAt, parseCandles, parseChecksum, readDay, unzipSingle } from "../src/binance-archive.ts";

const DATE = "2026-02-05";
const day = Date.parse(DATE + "T00:00:00.000Z");
const row = (i: number, close: number, micro = false) => {
  const t = day + i * 60_000;
  const ts = micro ? t * 1000 : t;
  return [ts, close - 5, close + 10, close - 10, close, 1, ts + 59_999, 1, 1, 1, 1, 0].join(",");
};

function zipOf(name: string, text: string, method: 0 | 8 = 8) {
  const raw = new TextEncoder().encode(text);
  const body = method === 8 ? deflateRawSync(raw) : raw;
  const head = new Uint8Array(30 + name.length);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(8, method, true);
  v.setUint32(18, body.length, true);
  v.setUint32(22, raw.length, true);
  v.setUint16(26, name.length, true);
  head.set(new TextEncoder().encode(name), 30);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

const NAME = `BTCUSDT-1m-${DATE}.zip`;
const CSV = [row(0, 64000), row(1, 64100), row(2, 64200), row(1200, 65000)].join("\n");
const ZIP = zipOf(`BTCUSDT-1m-${DATE}.csv`, CSV);
const SUM = createHash("sha256").update(ZIP).digest("hex") + "  " + NAME + "\n";

describe("Binance kline archive", () => {
  test("builds the public archive URL and rejects odd input", () => {
    expect(archiveUrl("BTCUSDT", DATE)).toBe(`https://data.binance.vision/data/spot/daily/klines/BTCUSDT/1m/${NAME}`);
    expect(() => archiveUrl("btc/../x", DATE)).toThrow();
    expect(() => archiveUrl("BTCUSDT", "2026-2-5")).toThrow();
  });

  test("checksum must name the exact file", () => {
    expect(parseChecksum(SUM, NAME)).toHaveLength(64);
    expect(() => parseChecksum(SUM, "ETHUSDT-1m-2026-02-05.zip")).toThrow();
  });

  test("reads stored and deflated entries", () => {
    expect(unzipSingle(ZIP)).toBe(CSV);
    expect(unzipSingle(zipOf("a.csv", CSV, 0))).toBe(CSV);
  });

  test("refuses bytes that do not match the published checksum", () => {
    const bad = ZIP.slice();
    bad[bad.length - 1] ^= 1;
    expect(() => readDay("BTCUSDT", DATE, bad, SUM)).toThrow("checksum");
  });

  test("accepts millisecond and microsecond times and an optional header", () => {
    const micro = parseCandles("open_time,open\n" + [row(0, 100, true), row(1, 200, true)].join("\n"), DATE);
    expect(micro.map(c => c.closeAt - day)).toEqual([60_000, 120_000]);
    expect(() => parseCandles(row(0, 100) + "\n" + row(0, 200), DATE)).toThrow();
    expect(() => parseCandles(row(-1, 100), DATE)).toThrow();
  });

  test("observes the last completed minute at or before the post", () => {
    const a = readDay("BTCUSDT", DATE, ZIP, SUM);
    // 00:02:30: minute 00:01 closed at 00:02, minute 00:02 is still open.
    const obs = observeAt([a], "BTCUSDT", day + 150_000)!;
    expect(obs.value).toBe(64100);
    expect(obs.at).toBe("2026-02-05T00:02:00.000Z");
    expect([obs.low, obs.high]).toEqual([64090, 64110]);
    expect(obs.source.sha256).toBe(SUM.slice(0, 64));
  });

  test("never uses a later minute or a stale one", () => {
    const a = readDay("BTCUSDT", DATE, ZIP, SUM);
    expect(observeAt([a], "BTCUSDT", day + 30_000)).toBeUndefined();
    expect(observeAt([a], "BTCUSDT", day + 600 * 60_000)).toBeUndefined();
    expect(observeAt([a], "ETHUSDT", day + 150_000)).toBeUndefined();
  });
});

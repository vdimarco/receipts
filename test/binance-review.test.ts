import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { validateCommunityBatch } from "../scripts/community-validation.ts";
import { reviewForm } from "../scripts/review-form.ts";
import { archiveUrl, readDay } from "../src/binance-archive.ts";
import { BinanceDays, binanceReading, COLLECTION, COLLECTION_WITH_BINANCE, decisive, GUARD_PAIR, replayBinanceCheck,
  reverifyBinanceCheck, type StoredDay } from "../src/binance-review.ts";
import { ContributionInbox } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import { replayCommunityCheck, reviewSheet } from "../src/release.ts";
import { proveReview, verifiedStage } from "../src/review-proof.ts";
import { ReviewQueue } from "../src/review.ts";

// Synthetic archive days only. No request leaves the process.
const minute = 60_000, hour = 3_600_000, day = 86_400_000;
const DATE = "2026-12-10";
const start = Date.parse(DATE + "T00:00:00.000Z");
const posted = start + 12 * hour + 30_000;          // 12:00:30, minute 11:59 closed at 12:00
const at = new Date(start + 12 * hour).toISOString();
const now = start + 2 * day;
const id = (ms: number) => ((BigInt(ms) - 1288834974657n) << 22n).toString();
const iso = (ms: number) => new Date(ms).toISOString();

function zipOf(name: string, text: string) {
  const raw = new TextEncoder().encode(text);
  const body = deflateRawSync(raw);
  const head = new Uint8Array(30 + name.length);
  const v = new DataView(head.buffer);
  v.setUint32(0, 0x04034b50, true);
  v.setUint16(8, 8, true);
  v.setUint32(18, body.length, true);
  v.setUint32(22, raw.length, true);
  v.setUint16(26, name.length, true);
  head.set(new TextEncoder().encode(name), 30);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

// Minutes 11:50 through 12:09 closing at `close`, except any skipped minute.
function archive(pair: string, close: number, date = DATE, skip: number[] = []) {
  const base = Date.parse(date + "T00:00:00.000Z");
  const rows = [];
  for (let m = 710; m < 730; m++) {
    if (skip.includes(m)) continue;
    const t = base + m * minute, c = close;
    rows.push([t, c, c * 1.0001, c * 0.9999, c, 1, t + 59_999, 1, 1, 1, 1, 0].join(","));
  }
  const name = `${pair}-1m-${date}`;
  const zip = zipOf(name + ".csv", rows.join("\n"));
  const checksum = createHash("sha256").update(zip).digest("hex") + "  " + name + ".zip\n";
  return { url: archiveUrl(pair, date), zip, checksum };
}

const stored = (a: ReturnType<typeof archive>, pair: string, fetchedAt = iso(now - hour), date = DATE): StoredDay =>
  ({ ...readDay(pair, date, a.zip, a.checksum), fetchedAt });
const btc = archive("BTCUSDT", 50000);
const usdc = archive(GUARD_PAIR, 1.0003);
const claim = (value: number, cmp: "eq" | "gte" | "lte" = "eq") => ({ kind: "price" as const, cmp, value, token: { ref: "BTC" } });

describe("the USDT band rule", () => {
  test("settles only verdicts that hold anywhere within 2% of the close", () => {
    expect(decisive(claim(50000), 50000)).toBe(true);
    expect(decisive(claim(51500), 50000)).toBe(true);     // 2.9% away, band stays inside 5%
    expect(decisive(claim(56000), 50000)).toBe(false);    // band 49000-51000 is outside 5% of 56000
    expect(decisive(claim(52400), 50000)).toBeUndefined(); // 4.6%: depends on the basis
    expect(decisive(claim(47800), 50000)).toBeUndefined();
    expect(decisive(claim(48000, "gte"), 50000)).toBe(true);
    expect(decisive(claim(50000, "gte"), 50000)).toBeUndefined();
    expect(decisive(claim(53000, "lte"), 50000)).toBe(true);
    expect(decisive(claim(48000, "lte"), 50000)).toBe(false);
    // A price five times off may be another asset. Never settled here.
    expect(decisive(claim(250000), 50000)).toBeUndefined();
    expect(decisive({ ...claim(50000), kind: "market_cap" } as never, 50000)).toBeUndefined();
  });

  test("needs the same minute, USDT near its peg, a fresh observation and bytes fetched after the post", () => {
    const days = [stored(btc, "BTCUSDT"), stored(usdc, GUARD_PAIR)];
    const reading = binanceReading(claim(50100), days, posted)!;
    expect(reading).toMatchObject({ token: "BTC", actual: 50000, at, match: true,
      source: { url: btc.url, responseSha256: btc.checksum.slice(0, 64) },
      basis: { url: usdc.url, actual: 1.0003, responseSha256: usdc.checksum.slice(0, 64) } });
    const depeg = archive(GUARD_PAIR, 0.993);
    expect(binanceReading(claim(50100), [days[0], stored(depeg, GUARD_PAIR)], posted)).toBeUndefined();
    // No USDC/USDT trade in the minute that closed at 12:00: the guard's last minute differs.
    const gap = archive(GUARD_PAIR, 1, DATE, [719]);
    expect(binanceReading(claim(50100), [days[0], stored(gap, GUARD_PAIR)], posted)).toBeUndefined();
    expect(binanceReading(claim(50100), [days[0]], posted)).toBeUndefined();
    expect(binanceReading(claim(50100), days, start + 12 * hour + 20 * minute)).toBeUndefined();
    expect(binanceReading(claim(50100), [stored(btc, "BTCUSDT", iso(posted - 1)), days[1]], posted)).toBeUndefined();
    expect(binanceReading({ ...claim(50100), token: { ref: "HYPE" } }, days, posted)).toBeUndefined();
  });
});

describe("public replay of a pinned archive reading", () => {
  const reading = () => binanceReading(claim(50100), [stored(btc, "BTCUSDT"), stored(usdc, GUARD_PAIR)], posted)!;
  const replay = (c: unknown) => replayBinanceCheck(c as never, posted, now);

  test("reproduces the published figure", () => {
    expect(replay(reading())).toMatchObject({ actual: 50000, at, match: true, reviewed: true, source: btc.url,
      basis: { url: usdc.url, actual: 1.0003 } });
    expect(replayCommunityCheck(reading() as never, posted, now)).toHaveProperty("basis");
  });

  test("rejects tampered minutes, files, pins, quotes and verdicts", () => {
    const other = archiveUrl("BTCUSDT", "2026-12-09");
    for (const alter of [
      (c: any) => c.at = iso(Date.parse(at) + minute),             // after the post
      (c: any) => c.at = iso(Date.parse(at) - 6 * minute),         // outside the five-minute window
      (c: any) => c.at = iso(Date.parse(at) + 1000),               // not a minute boundary
      (c: any) => c.source.url = other,                            // a different day's file
      (c: any) => c.source.url = archiveUrl("ETHUSDT", DATE),       // a different pair
      (c: any) => c.source.url = btc.url.replace("data.binance.vision", "data.binance.vision.invalid"),
      (c: any) => c.source.responseSha256 = "a",
      (c: any) => c.source.fetchedAt = iso(posted - 1),
      (c: any) => c.source.fetchedAt = iso(now + 1),
      (c: any) => c.basis.url = archiveUrl("FDUSDUSDT", DATE),
      (c: any) => c.basis.actual = 1.006,
      (c: any) => delete c.basis,
      (c: any) => c.match = false,
      (c: any) => c.value = 52400,                                 // not decisive
      (c: any) => Object.assign(c, { kind: "market_cap" }),
      (c: any) => Object.assign(c, { token: "HYPE" }),
    ]) {
      const c = reading();
      alter(c);
      expect(() => replay(c)).toThrow();
    }
  });

  test("full re-verification needs the published bytes and the same reading", () => {
    const files = (map: Record<string, ReturnType<typeof archive>>) => (url: string) => map[url];
    const good = { [btc.url]: btc, [usdc.url]: usdc };
    expect(reverifyBinanceCheck(reading(), posted, files(good)).actual).toBe(50000);
    const flipped = btc.zip.slice();
    flipped[flipped.length - 1] ^= 1;
    expect(() => reverifyBinanceCheck(reading(), posted, files({ ...good, [btc.url]: { ...btc, zip: flipped } }))).toThrow("checksum");
    const republished = archive("BTCUSDT", 50001);
    expect(() => reverifyBinanceCheck(reading(), posted, files({ ...good, [btc.url]: republished }))).toThrow("pin");
    expect(() => reverifyBinanceCheck({ ...reading(), actual: 50001 }, posted, files(good))).toThrow("reproduce");
    expect(() => reverifyBinanceCheck({ ...reading(), at: iso(Date.parse(at) - minute) }, posted, files(good))).toThrow();
  });
});

describe("day files beside the inbox", () => {
  test("downloads once, verifies every load and discards changed or partial files", async () => {
    const dir = mkdtempSync(join(tmpdir(), "receipts-binance-days-"));
    try {
      const store = new BinanceDays(join(dir, "binance-archive"));
      const served = new Map<string, BodyInit>([[btc.url, btc.zip], [btc.url + ".CHECKSUM", btc.checksum]]);
      const calls: string[] = [];
      const get = async (url: string) => {
        calls.push(url);
        const body = served.get(url);
        return body === undefined ? new Response("", { status: 404 }) : new Response(body);
      };
      expect(await store.download("ETHUSDT", DATE, get, now)).toBe("missing");
      const got = await store.download("BTCUSDT", DATE, get, now);
      expect(typeof got === "object" && got.fetchedAt).toBe(iso(now));
      expect(store.load("BTCUSDT", DATE)?.candles).toHaveLength(20);
      expect(readFileSync(join(store.dir, "BTCUSDT-1m-2026-12-10.zip.CHECKSUM"), "utf8")).toBe(btc.checksum);
      // A wrong published checksum is refused before anything is written.
      served.set(btc.url.replace(DATE, "2026-12-09") + ".CHECKSUM", "0".repeat(64) + "  BTCUSDT-1m-2026-12-09.zip\n");
      served.set(btc.url.replace(DATE, "2026-12-09"), btc.zip);
      expect(await store.download("BTCUSDT", "2026-12-09", get, now)).toBe("error");
      expect(existsSync(join(store.dir, "BTCUSDT-1m-2026-12-09.zip"))).toBe(false);
      // An edited file reads as absent, and a writable load removes it.
      const path = join(store.dir, "BTCUSDT-1m-2026-12-10.zip");
      const bytes = readFileSync(path);
      bytes[bytes.length - 1] ^= 1;
      writeFileSync(path, bytes);
      expect(store.load("BTCUSDT", DATE)).toBeUndefined();
      expect(existsSync(path)).toBe(true);
      expect(store.load("BTCUSDT", DATE, now)).toBeUndefined();
      expect(existsSync(path)).toBe(false);
      // Unused days expire after 30 days.
      await store.download("BTCUSDT", DATE, get, now);
      store.expire(now + 29 * day);
      expect(store.load("BTCUSDT", DATE)).toBeDefined();
      utimesSync(path, (now - 31 * day) / 1000, (now - 31 * day) / 1000);
      store.expire(now);
      expect(existsSync(path)).toBe(false);
      expect(store.files("https://data.binance.vision/data/spot/daily/klines/BTCUSDT/1m/../../x.zip")).toBeUndefined();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("review queue with the archive enabled", () => {
  function make(text: (key: string) => string, at = posted) {
    const dir = mkdtempSync(join(tmpdir(), "receipts-binance-queue-"));
    const path = join(dir, "inbox.sqlite");
    const inbox = new ContributionInbox(path);
    const calls: string[] = [];
    const served = new Map<string, BodyInit>();
    for (const a of [btc, usdc]) { served.set(a.url, a.zip); served.set(a.url + ".CHECKSUM", a.checksum); }
    const prices = [[at - 10 * minute, 50050]];
    let clock = now;
    const queue = new ReviewQueue({ path, binance: true, signal: new AbortController().signal, published: new Set(),
      progress: new Map(),
      deps: { now: () => new Date(clock), sleep: async () => {},
        fetch: (async (url: string, init: RequestInit) => {
          calls.push(url);
          expect(init.credentials).toBe("omit");
          if (url.startsWith("https://api.coingecko.com/")) return Response.json({ prices });
          const body = served.get(url);
          return body === undefined ? new Response("", { status: 404 }) : new Response(body);
        }) as typeof fetch },
      read: async link => {
        const [, , , handle, , key] = link.split("/");
        return { url: link, id: key, handle, postedAt: postedFromId(key)!, text: text(key) };
      },
    });
    const link = (ms: number, handle = "reporter") => "https://x.com/" + handle + "/status/" + id(ms);
    return { path, inbox, queue, calls, served, link, dir,
      set clock(v: number) { clock = v; },
      close() { queue.close(); inbox.close(); rmSync(dir, { recursive: true, force: true }); } };
  }

  test("a decisive archive reading reaches review without a chart request and stages as a public batch", async () => {
    const t = make(() => "$BTC at $50100");
    try {
      t.inbox.submit(t.link(posted), now);
      expect(await t.queue.run()).toEqual({ considered: 1, ready: 1, charts: 0 });
      expect(t.queue.passMetrics).toEqual({ cacheHits: 0, throttled: false, archiveReadings: 1 });
      expect(t.calls.every(u => u.startsWith("https://data.binance.vision/"))).toBe(true);
      expect(t.calls).toHaveLength(4);
      const rows = t.queue.results(now);
      expect(rows[0].checks[0]).toMatchObject({ actual: 50000, at, match: true, source: { url: btc.url } });

      const proof = proveReview(t.path, rows, undefined, new Set(), now);
      expect(proof.totals).toMatchObject({ exact: 1, missing: 0, invalid: 0, mismatch: 0, reproducedPosts: 1 });
      expect(reviewForm(rows, new Set(), proof)).toContain('"basis":{"actual":1.0003');

      const decisions = reviewSheet(rows, new Set()).map(d => ({ ...d, decision: "include",
        authorConfirmed: true, contextConfirmed: true, marketConfirmed: true }));
      const batch = verifiedStage(t.path, rows, decisions, undefined, new Set(), now);
      expect(batch.provenance.collection).toBe(COLLECTION_WITH_BINANCE);
      const published = JSON.parse(JSON.stringify(batch));
      const figure = validateCommunityBatch(published, new Set(), now).accounts[0].posts[0].checks[0];
      expect(figure).toMatchObject({ source: btc.url, responseSha256: btc.checksum.slice(0, 64),
        basis: { url: usdc.url, actual: 1.0003 } });

      // The label must match the sources, and archive figures carry no chart corroboration.
      for (const alter of [
        (b: any) => b.provenance.collection = COLLECTION,
        (b: any) => b.accounts[0].posts[0].checks[0].corroboration = { url: btc.url, fetchedAt: iso(now), responseSha256: "b".repeat(64) },
        (b: any) => b.accounts[0].posts[0].checks[0].basis.notes = "private",
        (b: any) => b.accounts[0].posts[0].checks[0].at = iso(Date.parse(at) - 6 * minute),
        (b: any) => b.accounts[0].posts[0].checks[0].source = archiveUrl("BTCUSDT", "2026-12-11"),
      ]) {
        const copy = JSON.parse(JSON.stringify(batch));
        alter(copy);
        expect(() => validateCommunityBatch(copy, new Set(), now)).toThrow();
      }
      // A second post on the same pair and day reuses the stored files.
      t.calls.length = 0;
      t.inbox.submit(t.link(posted + 2 * minute, "other"), now);
      expect(await t.queue.run()).toEqual({ considered: 1, ready: 1, charts: 0 });
      expect(t.calls).toEqual([]);
    } finally { t.close(); }
  });

  test("the proof holds a post whose stored day is gone or no longer matches its pin", async () => {
    const t = make(() => "$BTC at $50100");
    try {
      t.inbox.submit(t.link(posted), now);
      await t.queue.run();
      const rows = t.queue.results(now);
      const file = join(t.dir, "binance-archive", "USDCUSDT-1m-2026-12-10.zip");
      const original = readFileSync(file);
      writeFileSync(file, archive(GUARD_PAIR, 1.0004).zip);
      expect(proveReview(t.path, rows, undefined, new Set(), now).totals).toMatchObject({ invalid: 1, reproducedPosts: 0 });
      rmSync(file);
      expect(proveReview(t.path, rows, undefined, new Set(), now).totals).toMatchObject({ missing: 1, reproducedPosts: 0 });
      writeFileSync(file, original);
      const edited = rows.map(r => ({ ...r, checks: r.checks.map((c: object) => ({ ...c, actual: 50001 })) }));
      expect(() => verifiedStage(t.path, edited, reviewSheet(edited, new Set()).map(d => ({ ...d, decision: "include",
        authorConfirmed: true, contextConfirmed: true, marketConfirmed: true })), undefined, new Set(), now)).toThrow();
    } finally { t.close(); }
  });

  test("abstentions, other metrics, unpublished days and missing files fall back to CoinGecko", async () => {
    const texts = new Map([[id(posted), "$BTC at $52400"], [id(posted + minute), "$BTC market cap $1T"]]);
    const t = make(key => texts.get(key) ?? "$ETH at $3000");
    try {
      t.inbox.submitBatch([t.link(posted), t.link(posted + minute, "b"), t.link(posted + 2 * minute, "c")], now);
      expect(await t.queue.run()).toMatchObject({ considered: 3, charts: 2 });
      const sources = t.queue.results(now).flatMap(r => r.checks.map((c: { source: { url: string } }) => c.source.url));
      expect(sources.every(u => u.startsWith("https://api.coingecko.com/"))).toBe(true);
      // ETHUSDT is not served, so that post's day 404s and also takes the chart path.
      expect(t.calls.filter(u => u.includes("ETHUSDT"))).toHaveLength(1);
    } finally { t.close(); }
    // A post from the current UTC day: Binance has not published that file yet.
    const today = make(() => "$BTC at $50100", now + 5 * hour);
    try {
      today.clock = now + 6 * hour;
      today.inbox.submit(today.link(now + 5 * hour), now + 6 * hour);
      expect(await today.queue.run()).toMatchObject({ ready: 1, charts: 1 });
      expect(today.calls.map(u => u.slice(0, 26))).toEqual(["https://api.coingecko.com/"]);
    } finally { today.close(); }
  });
});

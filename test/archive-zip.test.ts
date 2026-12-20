import { expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import "../site/archive-model.js";
import "../site/archive-zip.js";

declare const ReceiptsZip: { postFiles(file: File): Promise<string[]>; crc32(data: Uint8Array): number };
type Screened = { stats: { total: number; excluded: number; repeated: number; unsuitable: number; chosen: number }; posts: { id: string }[] };
declare const ReceiptsArchive: {
  screen(source: string | string[], handle: string, now?: number, ids?: string[]): Screened;
  screenFile(file: File, handle: string, now: number, ids?: string[]): Promise<Screened>;
};

// Synthetic archives only. Never use a real export in a test.
type Entry = { name: string; text: string; store?: boolean; encrypted?: boolean; badCrc?: boolean };

function zip(entries: Entry[], zip64 = false): File {
  const enc = new TextEncoder(), chunks: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const raw = enc.encode(e.text), name = enc.encode(e.name);
    const data = e.store ? raw : new Uint8Array(deflateRawSync(raw));
    const crc = (ReceiptsZip.crc32(raw) ^ (e.badCrc ? 1 : 0)) >>> 0;
    const flags = e.encrypted ? 1 : 0, method = e.store ? 0 : 8;
    const local = new Uint8Array(30 + name.length), l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, flags, true); l.setUint16(8, method, true);
    l.setUint32(14, crc, true); l.setUint32(18, data.length, true); l.setUint32(22, raw.length, true);
    l.setUint16(26, name.length, true); local.set(name, 30);
    const extra = zip64 ? new Uint8Array(28) : new Uint8Array(0);
    if (zip64) {
      const x = new DataView(extra.buffer);
      x.setUint16(0, 1, true); x.setUint16(2, 24, true);
      x.setBigUint64(4, BigInt(raw.length), true); x.setBigUint64(12, BigInt(data.length), true); x.setBigUint64(20, BigInt(offset), true);
    }
    const c = new Uint8Array(46 + name.length + extra.length), v = new DataView(c.buffer);
    v.setUint32(0, 0x02014b50, true); v.setUint16(4, 45, true); v.setUint16(6, 20, true); v.setUint16(8, flags, true);
    v.setUint16(10, method, true); v.setUint32(16, crc, true);
    v.setUint32(20, zip64 ? 0xffffffff : data.length, true); v.setUint32(24, zip64 ? 0xffffffff : raw.length, true);
    v.setUint16(28, name.length, true); v.setUint16(30, extra.length, true);
    v.setUint32(42, zip64 ? 0xffffffff : offset, true);
    c.set(name, 46); c.set(extra, 46 + name.length);
    chunks.push(local, data); central.push(c);
    offset += local.length + data.length;
  }
  const dirSize = central.reduce((n, c) => n + c.length, 0), dirAt = offset;
  const tail: Uint8Array[] = [];
  if (zip64) {
    const rec = new Uint8Array(56), r = new DataView(rec.buffer);
    r.setUint32(0, 0x06064b50, true); r.setBigUint64(4, 44n, true);
    r.setBigUint64(24, BigInt(entries.length), true); r.setBigUint64(32, BigInt(entries.length), true);
    r.setBigUint64(40, BigInt(dirSize), true); r.setBigUint64(48, BigInt(dirAt), true);
    const loc = new Uint8Array(20), o = new DataView(loc.buffer);
    o.setUint32(0, 0x07064b50, true); o.setBigUint64(8, BigInt(dirAt + dirSize), true); o.setUint32(16, 1, true);
    tail.push(rec, loc);
  }
  const end = new Uint8Array(22), d = new DataView(end.buffer);
  d.setUint32(0, 0x06054b50, true);
  d.setUint16(8, zip64 ? 0xffff : entries.length, true); d.setUint16(10, zip64 ? 0xffff : entries.length, true);
  d.setUint32(12, zip64 ? 0xffffffff : dirSize, true); d.setUint32(16, zip64 ? 0xffffffff : dirAt, true);
  const parts = [...chunks, ...central, ...tail, end], out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return new File([out], "twitter-2026-12-18.zip", { type: "application/zip" });
}

const day = 86400000, now = Date.UTC(2026, 11, 18);
const post = (daysAgo: number, price: number, offset = 0) => {
  const t = now - daysAgo * day + offset, id = (BigInt(t - 1288834974657) << 22n).toString();
  return { tweet: { id_str: id, created_at: new Date(t).toISOString(), full_text: "Bitcoin above $" + price,
    entities: { urls: [], user_mentions: [], hashtags: [] } } };
};
const part = (n: number, rows: unknown[]) => "window.YTD.tweets.part" + n + " = " + JSON.stringify(rows);

test("one file scan keeps exclusions, conflicts and earliest eligible dates across parts", async () => {
  const early = post(2, 45000), late = post(2, 46000, 4000), conflict = post(3, 50000), known = post(5, 61000);
  const a = part(0, [late, conflict, post(4, 61000), post(6, 54000)]);
  const b = part(1, [early, {tweet:{...conflict.tweet, protected:true}}, known, early]);
  const file = zip([{name:"data/tweets-part1.js",text:b}, {name:"data/tweets.js",text:a}], true);
  const ids = [known.tweet.id_str];
  const result = await ReceiptsArchive.screenFile(file, "Fixture_1", now, ids);
  expect(result).toEqual(ReceiptsArchive.screen([a,b], "Fixture_1", now, ids));
  expect(result.posts.map(p=>p.id)).toEqual([post(6, 54000).tweet.id_str, early.tweet.id_str]);
  expect(result.stats).toEqual({total:8, excluded:1, repeated:3, unsuitable:2, chosen:2});
});

test("an invalid later part fails the entire scan and mismatched local names are refused", async () => {
  const text = part(0,[post(2,45000)]);
  const first = { name:"data/tweets.js", text };
  const invalid = zip([first, {name:"data/tweets-part1.js",text:"not an archive"}]);
  await expect(ReceiptsArchive.screenFile(invalid, "Fixture_1", now)).rejects.toThrow("Expected an X tweets");
  const corrupt = zip([first, {name:"data/tweets-part1.js",text,badCrc:true}]);
  await expect(ReceiptsArchive.screenFile(corrupt, "Fixture_1", now)).rejects.toThrow("damaged");
  const bytes = new Uint8Array(await zip([first]).arrayBuffer());
  bytes[30] = 0x78;
  await expect(ReceiptsArchive.screenFile(new File([bytes],"input.zip"), "Fixture_1", now)).rejects.toThrow("not an X archive");
});

test("reads every post file from a deflated archive in order and skips everything else", async () => {
  const file = zip([
    { name: "data/direct-messages.js", text: "PRIVATE_MESSAGES" },
    { name: "data/tweets-part1.js", text: part(1, [post(2, 61000)]) },
    { name: "data/tweets.js", text: part(0, [post(3, 60000)]) },
    { name: "data/tweets_media/1.jpg", text: "PRIVATE_MEDIA" },
    { name: "data/tweets-part10.js", text: part(10, [post(1, 62000)]) },
    { name: "data/tweets-part2.js", text: part(2, [post(4, 59000)]) },
  ]);
  const texts = await ReceiptsZip.postFiles(file);
  expect(texts.map(t => t.slice(0, 26))).toEqual(["window.YTD.tweets.part0 = ", "window.YTD.tweets.part1 = ",
    "window.YTD.tweets.part2 = ", "window.YTD.tweets.part10 ="]);
  expect(texts.join("")).not.toContain("PRIVATE");
});

test("reads stored entries under a top folder and ZIP64 records", async () => {
  const text = part(0, [post(2, 61000)]);
  expect(await ReceiptsZip.postFiles(zip([{ name: "twitter-archive/data/tweets.js", text, store: true }]))).toEqual([text]);
  expect(await ReceiptsZip.postFiles(zip([{ name: "data/tweets.js", text }], true))).toEqual([text]);
});

test("refuses damaged, protected, empty and foreign files with the page's own messages", async () => {
  const text = part(0, [post(2, 61000)]);
  await expect(ReceiptsZip.postFiles(zip([{ name: "data/tweets.js", text, badCrc: true }]))).rejects.toThrow("damaged");
  await expect(ReceiptsZip.postFiles(zip([{ name: "data/tweets.js", text, encrypted: true }]))).rejects.toThrow("password");
  await expect(ReceiptsZip.postFiles(zip([{ name: "data/like.js", text }]))).rejects.toThrow("No post file");
  await expect(ReceiptsZip.postFiles(zip([{ name: "../data/tweets.js", text }]))).rejects.toThrow("No post file");
  await expect(ReceiptsZip.postFiles(new File(["not a zip at all"], "x.zip"))).rejects.toThrow("not an X archive");
});

test("screening the parts together keeps one post per day across the whole archive", () => {
  const a = part(0, [post(2, 61000, 3600000)]), b = part(1, [post(2, 61500), post(1, 62000)]);
  const joint = ReceiptsArchive.screen([a, b], "Fixture_1", now);
  expect(joint.stats.total).toBe(3);
  expect(joint.posts.length).toBe(2);
  const separate = ReceiptsArchive.screen(a, "Fixture_1", now).posts.length + ReceiptsArchive.screen(b, "Fixture_1", now).posts.length;
  expect(separate).toBe(3);
});

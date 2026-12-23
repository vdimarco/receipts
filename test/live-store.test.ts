import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { check, type CheckResult } from "../src/check.ts";
import { LiveStore } from "../src/live-store.ts";
import { MIN_POSTS, wilsonLower } from "../src/scores.ts";
import type { StreamPost } from "../src/x-stream.ts";

let store: LiveStore;
let dir: string | undefined;
afterEach(() => {
  store?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function post(n: number, handle = "sample", authorId = "999999999999999999", text = "$SOL is at $250."): StreamPost {
  const id = String(100_000 + n);
  return { id, authorId, handle, text, postedAt: "2026-12-15T15:09:30Z", url: `https://x.com/${handle}/status/${id}` };
}

// Use the production parser and verdict path, substituting both provider calls.
async function run(p: StreamPost): Promise<CheckResult> {
  const sol = { id: "solana", name: "Solana", symbol: "sol", market_cap_rank: 5 };
  const { result } = await check({ url: p.url, text: p.text, postedAt: p.postedAt }, {
    cg: {},
    deps: {
      now: () => new Date("2026-12-15T15:10:00Z"),
      sleep: async () => {},
      fetch: (async (url: string) => Response.json(url.includes("/search")
        ? { coins: [sol] } : [{ ...sol, current_price: 250, market_cap: 14_250_000_000 }])) as typeof fetch,
    },
  });
  return result;
}

test("one post with multiple figures counts once, including across restarts and renamed handles", async () => {
  dir = mkdtempSync(join(tmpdir(), "receipts-live-"));
  const path = join(dir, "worker", "events.sqlite");
  store = new LiveStore(path);
  const item = post(1, "sample", "999999999999999999", "$SOL is at $250. $SOL mcap is $18B.");
  expect(store.has(item.id)).toBe(false);
  expect(store.record(item, await run(item))).toBe(true);
  expect(store.record(post(2))).toBe(true);
  store.close();
  store = new LiveStore(path);
  expect(store.has(item.id)).toBe(true);
  expect(store.record(post(1, "new_name", "1234"))).toBe(false);
  expect(store.summary()).toEqual({ scanned: 2, checked: 1, held: 1, off: 1, ranked: 0, accounts: 1 });
  expect(store.leaderboard()).toEqual([]);
  const [unscored, first] = store.recent();
  expect(unscored.checkedAt).toBeNull();
  expect(unscored.evidence).toEqual([]);
  expect(first.url).toBe(item.url);
  expect(first.authorId).toBe(item.authorId);
  expect(first.evidence.map(v => [v.token, v.kind, v.claim, v.status])).toEqual([
    ["$SOL", "price", 250, "checks"], ["$SOL", "market_cap", 18_000_000_000, "off"],
  ]);
  expect(first.evidence[0].sources[0].responseSha256).toMatch(/^[0-9a-f]{64}$/);
  expect(first.evidence[0].sources[0].fetchedAt).toBe("2026-12-15T15:10:00.000Z");
});

test("accounts aggregate by ID, use the latest handle and share ranks at equal displayed scores", async () => {
  store = new LiveStore(":memory:");
  const sample = await run(post(0));
  let n = 0;
  for (const [id, handle, count] of [["101", "A", 10], ["102", "B", 10], ["103", "C", 10], ["104", "D", 9]] as const) {
    for (let i = 0; i < count; i++) {
      const miss = id === "103" && i === 0;
      const item = post(n++, handle, id, miss ? "$SOL is at $250. $SOL mcap is $18B." : undefined);
      store.record(item, miss ? await run(item) : { ...sample, url: item.url });
    }
  }
  store.record({ ...post(n++, "Renamed", "102"), postedAt: "2026-12-15T15:10:00Z" });
  store.record(post(n++, "Older", "102"));
  store.record(post(n++, "B", "105"));
  expect(store.summary()).toEqual({ scanned: n, accounts: 5, checked: 39, held: 39, off: 1, ranked: 3 });
  const rows = store.leaderboard();
  expect(rows.map(r => [r.rank, r.handle, r.clean])).toEqual([[1, "A", 10], [1, "Renamed", 10], [3, "C", 9]]);
  expect(rows[2].score).toBe(Math.round(1000 * wilsonLower(9, MIN_POSTS)) / 1000);
  expect(store.leaderboard(1)).toEqual([rows[0]]);
  const more = post(n++, "Renamed", "102");
  store.record(more, { ...sample, url: more.url });
  expect(store.summary().ranked).toBe(3);
  expect(store.leaderboard(1)[0].checked).toBe(11);
});

test("untraceable figures and context-only responses remain unscored", async () => {
  store = new LiveStore(":memory:");
  const sample = await run(post(1));
  for (const [index, alter] of ([
    r => { r.verdicts[0].currentData = true; },
    r => { r.verdicts[0].sources = []; },
    r => { r.verdicts[0].sources = [2, 88]; },
    r => { r.sources[1].failed = true; },
    r => { r.sources[1].status = 503; },
    r => { r.sources[1].responseSha256 = ""; },
  ] as ((r: CheckResult) => void)[]).entries()) {
    const item = post(index);
    const r = structuredClone({ ...sample, url: item.url });
    alter(r);
    store.record(item, r);
  }
  expect(store.summary()).toEqual({ scanned: 6, accounts: 1, checked: 0, held: 0, off: 0, ranked: 0 });
  expect(store.recent().every(e => e.unknown === 1 && e.evidence[0].status === "unknown")).toBe(true);
});

test("a mismatched check never consumes a post ID", async () => {
  store = new LiveStore(":memory:");
  const item = post(1);
  const result = await run(item);
  expect(() => store.record({ ...item, handle: "other" })).toThrow();
  expect(() => store.record({ ...item, authorId: "not an ID" })).toThrow();
  expect(() => store.record(item, { ...result, url: post(2).url })).toThrow();
  expect(() => store.record({ ...item, text: "different" }, result)).toThrow();
  expect(() => store.record(item, { ...result, postedAt: "2025-01-01" })).toThrow();
  expect(() => store.record(item, { ...result, checkedAt: "2025-01-01" })).toThrow();
  expect(() => store.record(item, { ...result, counts: { ...result.counts, off: 3 } })).toThrow();
  expect(() => store.record(item, { ...result, verdicts: [] })).toThrow();
  expect(store.has(item.id)).toBe(false);
  expect(store.summary().scanned).toBe(0);
  expect(store.record(item, result)).toBe(true);
});

test("post text, quote excerpts, query parameters, credentials and provider prose stay out of the database", async () => {
  dir = mkdtempSync(join(tmpdir(), "receipts-live-"));
  store = new LiveStore(join(dir, "events.sqlite"));
  const marker = "private-marker-for-test";
  const item = post(1);
  item.text += " " + marker + " ".repeat(2000) + "unparsed tail";
  item.url += "?campaign=" + marker;
  const result = await run(item);
  result.sources[1].url += "?key=" + marker;
  result.sources[1].label = marker;
  result.verdicts[0].text = marker;
  store.record(item, result);
  expect(store.recent()[0].held).toBe(1);
  expect(store.recent()[0].url).toBe(post(1).url);
  expect(JSON.stringify(store.recent())).not.toContain(marker);
  for (const name of readdirSync(dir)) {
    const contents = readFileSync(join(dir, name));
    expect(contents.includes(marker)).toBe(false);
    expect(contents.includes("$SOL is at $250")).toBe(false);
  }
});

test("a failed aggregate update rolls back the entire post, and reads have a hard upper bound", () => {
  dir = mkdtempSync(join(tmpdir(), "receipts-live-"));
  const path = join(dir, "events.sqlite");
  store = new LiveStore(path);
  const fixture = new Database(path);
  try {
    fixture.exec("CREATE TRIGGER fail BEFORE UPDATE ON live_totals BEGIN SELECT RAISE(ABORT, 'injected'); END");
    expect(() => store.record(post(1))).toThrow("injected");
    expect(store.has(post(1).id)).toBe(false);
    expect(fixture.query("SELECT authorId FROM live_accounts").all()).toEqual([]);
    fixture.exec("DROP TRIGGER fail");
    for (let i = 1; i <= 101; i++) store.record(post(i));
    expect(store.summary().scanned).toBe(101);
    expect(store.recent(1000)).toHaveLength(100);
    expect(store.recent(1)[0].id).toBe(post(101).id);
    expect(store.recent(0)).toHaveLength(0);
    expect(() => store.leaderboard(-1)).toThrow();
  } finally {
    fixture.close();
  }
});

import { decemberSnapshot } from "./december-snapshot.ts";
import { expect, test } from "bun:test";
import { main, replayStream, roster } from "../scripts/live.ts";
import type { Deps } from "../src/ledger.ts";
import { auditStream } from "../src/live.ts";
import { LiveStore } from "../src/live-store.ts";
import { liveMarket } from "../src/live-market.ts";
import { planStreamRules, type StreamPost } from "../src/x-stream.ts";

const stamp = "2026-12-12T09:21:17.000Z";
function sample(n: number, text = "$SOL at $240"): StreamPost {
  const id = String(100000 + n);
  return { handle: "testhandle", authorId: "42", id, text, postedAt: stamp, url: "https://x.com/testhandle/status/" + id };
}
async function* feed(posts: StreamPost[]) {
  for (const p of posts) yield p;
}
function setup(limit = 30) {
  const store = new LiveStore(":memory:");
  const signal = new AbortController().signal;
  const sol = { symbol: "SOL", id: "solana", name: "Solana", market_cap_rank: 5, current_price: 240, last_updated: stamp };
  const state = { stop: 0, now: Date.parse(stamp) + 5000, requests: 0 };
  const deps: Deps = {
    now: () => new Date(state.now), sleep: async () => {},
    fetch: (async (url: string) => {
      state.requests++;
      if (url.includes("/search?")) return Response.json({ coins: [sol] });
      if (url.includes("/coins/markets?")) return Response.json([sol]);
      throw new Error("Unexpected provider call");
    }) as typeof fetch,
  };
  const market = liveMarket({ maxCalls: limit, perMinute: 60, signal, deps });
  return { opts: { store, signal, market, cg: {}, stopReading: () => { state.stop++; } }, state, deps, sol };
}

test("the offline stream uses archived observations and deduplicates an X frame", async () => {
  const demo = await replayStream();
  expect(demo.summary).toEqual({ scanned: 1, accounts: 1, checked: 1, ranked: 0, held: 1, off: 1 });
  expect(demo.run.duplicates).toBe(1);
  expect(demo.evidence[1].observedAt).toBe("2026-12-12T09:00:00.000Z");
  expect(demo.evidence.map(e => e.status)).toEqual(["checks", "off", "vague"]);
  expect(demo.evidence.map(e => e.observed === undefined ? null : +(e.observed / 1e9).toFixed(2))).toEqual([34.32, 14.25, null]);
});

test("the December snapshot is usable as a watchlist without a provider call", () => {
  const accounts = roster();
  const all = planStreamRules(accounts);
  const baseline = decemberSnapshot().accounts;
  expect(baseline).toHaveLength(538);
  const namesNow = new Set(accounts.map(h => h.toLowerCase()));
  expect(baseline.every(a => namesNow.has(a.handle.toLowerCase()))).toBe(true);
  expect(all.length).toBeGreaterThan(1);
  expect(all.every(r => r.value.length <= 1024)).toBeTrue();
  const names = all.flatMap(r => Array.from(r.value.matchAll(/from:(\w+)/g), m => m[1]));
  expect(names.sort()).toEqual(accounts.map(x => x.toLowerCase()).sort());
});

test("watch refuses missing paid consent, bounds or token before opening a database or network", async () => {
  await expect(main(["watch"], {})).rejects.toThrow("disabled");
  await expect(main(["watch", "--allow-paid-x"], {})).rejects.toThrow("max-events");
  const args = ["watch", "--allow-paid-x", "--max-events", "5", "--max-calls", "2", "--minutes", "1"];
  await expect(main(args, {})).rejects.toThrow("X_BEARER_TOKEN");
  await expect(main([...args, "--per-minute", "NaN"], {})).rejects.toThrow("per-minute");
});

test("concurrent stream reuses readings, deduplicates, includes misses and updates rank after ten", async () => {
  const { opts, state } = setup();
  try {
    const posts = Array.from({length: 10}, (_, i) => sample(i, i ? "$SOL at $240" : "$SOL at $175"));
    const emitted: string[] = [];
    const first = await auditStream(feed([posts[0], ...posts, sample(99, "Nothing to verify")]),
      { ...opts, onRecord: row => emitted.push(row.id) });
    expect(first.duplicates).toBe(1);
    expect(first.saved).toBe(11);
    expect(state.requests).toBe(2);
    expect(opts.market.stats.hits).toBe(18);
    expect(new Set(emitted).size).toBe(11);
    expect(opts.store.summary()).toEqual({ accounts: 1, scanned: 11, checked: 10, held: 9, off: 1, ranked: 1 });
    expect(opts.store.leaderboard()[0]).toMatchObject({ checked: 10, rank: 1, clean: 9 });
    expect((await auditStream(feed(posts), opts)).duplicates).toBe(10);
    expect(state.requests).toBe(2);
  } finally { opts.store.close(); }
});

test("spot data delayed by more than one minute does not affect scores", async () => {
  const { opts, state } = setup();
  try {
    state.now += 60_000;
    expect((await auditStream(feed([sample(1)]), opts)).stale).toBe(1);
    expect(state.requests).toBe(0);
    expect(opts.store.has(sample(1).id)).toBeFalse();
  } finally { opts.store.close(); }
});

test("an exhausted provider budget stops intake without grading missing evidence", async () => {
  const { opts, state } = setup(1);
  try {
    const run = await auditStream(feed([sample(1)]), opts);
    expect(run.stopped).toBe("provider_limit");
    expect(state.stop).toBe(1);
    expect(state.requests).toBe(1);
    expect(opts.store.summary().checked).toBe(0);
    expect(opts.store.has(sample(1).id)).toBeFalse();
  } finally { opts.store.close(); }
});

test("a burst stops the reader at capacity and drains accepted work in order with one worker", async () => {
  const { opts, state } = setup();
  try {
    const result = await auditStream(feed(Array.from({length: 100}, (_, i) => sample(i))), { ...opts, capacity: 4, workers: 1 });
    expect(result.stopped).toBe("queue_full");
    expect(result.highWater).toBe(4);
    expect(result.saved).toBe(4);
    expect(state.stop).toBe(1);
    expect(opts.store.recent().map(x => x.id)).toEqual(["100003", "100002", "100001", "100000"]);
  } finally { opts.store.close(); }
});

test("expired, missing and future market timestamps cannot earn a ranking", async () => {
  for (const timestamp of ["2025-01-01T00:00:00Z", "", "2027-01-01T00:00:00Z"]) {
    const { opts, sol } = setup();
    try {
      sol.last_updated = timestamp;
      expect((await auditStream(feed([sample(1)]), opts)).stale).toBe(1);
      expect(opts.store.summary().checked).toBe(0);
    } finally { opts.store.close(); }
  }
});

test("a delayed spot call cannot turn into a historical check after an hour", async () => {
  const { opts, deps, state } = setup();
  const read = deps.fetch;
  deps.fetch = (async (url: string, init?: RequestInit) => {
    if (url.includes("/coins/markets?")) state.now += 3_601_000;
    return read(url, init);
  }) as typeof fetch;
  try {
    expect((await auditStream(feed([sample(1)]), opts)).stale).toBe(1);
    expect(opts.store.summary().checked).toBe(0);
  } finally { opts.store.close(); }
});

// Real loopback HTTP requests. Market and chain responses are local fixtures.
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { readChain } from "../src/chain.ts";
import { emptyStore, loadStore, saveStore, type Store } from "../src/scores.ts";
import { resultHash } from "../src/receipt.ts";

let directory: string;
let server: ReturnType<typeof startServer>;
afterEach(async () => {
  await server?.stop(true);
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function setup(opts: { seed?: Store; wallets?: string[]; upstream?: (url: string, init?: RequestInit) => Response | Promise<Response> } = {}) {
  directory = mkdtempSync(join(tmpdir(), "receipts-test-"));
  const dataPath = join(directory, "scores.json");
  if (opts.seed) saveStore(dataPath, opts.seed);
  const calls: string[] = [];
  let time = Date.parse("2026-12-14T12:00:00Z");
  const fake = (async (input, init) => {
    const url = String(input);
    calls.push(url);
    if (opts.upstream) return opts.upstream(url, init);
    const sol = { symbol: "SOL", id: "solana", name: "Solana", market_cap_rank: 5, current_price: 240 };
    if (url.includes("/search?")) return Response.json({ coins: [sol] });
    if (url.includes("/coins/markets?")) return Response.json([sol]);
    return Response.json({}, { status: 404 });
  }) as typeof fetch;
  server = startServer({
    dataPath, wallets: opts.wallets,
    cfg: { cg: {}, deps: { now: () => new Date(time), fetch: fake, sleep: async () => {} } },
  });
  const request = (path: string, init?: RequestInit) => fetch(new URL(path, server.url), init);
  const post = (path: string, body: unknown) => request(path, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  const get = async (path: string) => (await request(path)).json() as Promise<any>;
  const check = async (body: unknown) => (await post("/check", body)).json() as Promise<any>;
  return { dataPath, calls, request, get, post, check, advance: (ms: number) => { time += ms; } };
}

const text = "$SOL at $240";
const url = "https://x.com/Example/status/100001";

test("concurrent checks share work only for the same post, and cache hits never rewrite scores", async () => {
  const { check, calls, dataPath, advance, get } = setup();
  const [a, b] = await Promise.all([check({ url, text }), check({ url, text })]);
  expect(a.account).toMatchObject({ checkedPosts: 1, held: 1 });
  expect(a.hash).toBe(b.hash);
  expect(calls).toHaveLength(2);
  const before = statSync(dataPath).ino;
  expect((await check({ url: url + "?s=20", text })).cached).toBe(true);
  expect(statSync(dataPath).ino).toBe(before);
  const other = await check({ url: "https://twitter.com/Other/status/100002", text });
  expect(other.result.url).toBe("https://x.com/Other/status/100002");
  expect(other.hash).toBe(resultHash(other.result));
  expect(other.hash).not.toBe(a.hash);
  expect(calls).toHaveLength(4);
  advance(601_000);
  expect((await check({ url, text })).cached).toBeUndefined();
  expect(calls).toHaveLength(6);
  expect((await get("/leaderboard")).summary).toEqual({ accounts: 2, checkedPosts: 2, ranked: 0, numbers: 2 });
});

test("cached current prices expire at the historical cutoff, and a link supplies the post time", async () => {
  const { check, advance, calls } = setup();
  const input = { url, text, postedAt: "2026-12-14T11:01:00Z" };
  await check(input);
  advance(61_000);
  expect((await check(input)).cached).toBeUndefined();
  expect(calls.some((u) => u.includes("market_chart/range"))).toBe(true);
  const id = (BigInt(Date.parse(input.postedAt) - 1288834974657) << 22n).toString();
  expect((await check({ text, url: `https://x.com/Example/status/${id}` })).result.postedAt).toBe("2026-12-14T11:01:00.000Z");
});

test("a post without claims creates no account and a provider outage preserves previous evidence", async () => {
  const seed = emptyStore();
  seed.posts["example/100001"] = {
    handle: "Example", key: "100001", checkedAt: "2026-12-14T11:50:00Z", held: 1, off: 0,
    olderData: 0, unknown: 0, opinion: 0, hash: "previous",
  };
  const { check, get, calls, dataPath } = setup({ seed, upstream: () => Response.json({}, { status: 503 }) });
  await check({ text: "Hello everyone", url: "https://x.com/Empty/status/100009" });
  expect((await get("/leaderboard")).total).toBe(1);
  const result = await check({ url, text });
  expect(result.previousKept).toBe(true);
  expect(result.account).toMatchObject({ held: 1, checkedPosts: 1 });
  expect(loadStore(dataPath).posts["example/100001"].hash).toBe("previous");
  await check({ url, text });
  expect(calls).toHaveLength(2); // A failed provider read is not a ten-minute cache entry.
});

test("the oldest cached result is evicted after 256 independent checks", async () => {
  const { check } = setup();
  for (let i = 0; i <= 256; i++) await check({ text: "message " + i });
  expect((await check({ text: "message 256" })).cached).toBe(true);
  expect((await check({ text: "message 0" })).cached).toBeUndefined();
});

test("distinct provider work is bounded and capacity returns after completion", async () => {
  const gate = Promise.withResolvers<void>();
  const busy = Promise.withResolvers<void>();
  let count = 0;
  const { post } = setup({
    upstream: async () => {
      if (++count === 8) busy.resolve();
      await gate.promise;
      return Response.json({ coins: [] });
    },
  });
  const pending = Array.from({ length: 8 }, (_, i) => post("/check", { text: text + " " + i }));
  try {
    await busy.promise;
    const refused = await post("/check", { text });
    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("2");
  } finally {
    gate.resolve();
    await Promise.all(pending);
  }
  expect((await post("/check", { text })).status).toBe(200);
});

test("search and pagination preserve global ranks and totals, evidence is bounded and opt-in", async () => {
  const seed = emptyStore();
  for (const [handle, count] of [["Alice", 12], ["Bert", 10], ["Abi", 1]] as const) {
    for (let i = 0; i < count; i++) {
      const key = String(100000 + i);
      seed.posts[`${handle.toLowerCase()}/${key}`] = {
        handle, key, checkedAt: new Date(i * 1000).toISOString(), held: 2, off: 0, olderData: 0, unknown: 0, opinion: 0,
      };
    }
  }
  const { get, post } = setup({ seed });
  const page = await get("/leaderboard?limit=1&offset=1");
  expect(page).toMatchObject({ minPosts: 10, offset: 1, total: 3, summary: { accounts: 3, checkedPosts: 23, numbers: 46, ranked: 2 } });
  expect(page.accounts).toHaveLength(1);
  const filtered = await get("/leaderboard?q=@beRT");
  expect(filtered.total).toBe(1);
  expect(filtered.summary).toEqual(page.summary);
  expect(filtered.accounts[0]).toMatchObject({ rank: 2, handle: "Bert" });
  expect((await get("/account?handle=Alice")).recent).toBeUndefined();
  const { recent } = await get("/account?handle=alice&posts=1");
  expect(recent).toHaveLength(10);
  expect(recent[0]).toMatchObject({ url: "https://x.com/Alice/status/100011", held: 2, off: 0 });
  const target = recent[0].url;
  await Promise.all([
    post("/note", { url: target }),
    post("/vote", { url: target, voter: "test-reader", vote: "agree" }),
  ]);
  expect((await get("/leaderboard")).accounts[0]).toMatchObject({ rank: 1, notes: 1, agree: 1 });
});

test("failed writes roll back the post and account index, and a retry persists normally", async () => {
  const { dataPath, post, get } = setup();
  await get("/leaderboard");
  mkdirSync(dataPath); // Force the atomic file replacement to fail.
  expect((await post("/check", { url, text })).status).toBe(500);
  expect((await get("/leaderboard")).total).toBe(0);
  rmSync(dataPath, { recursive: true });
  expect((await post("/check", { url, text })).status).toBe(200);
  expect(loadStore(dataPath).posts["example/100001"].held).toBe(1);
});

test("reasons persist across a restart, stay out of responses, and roll back with a failed write", async () => {
  const { dataPath, post, get } = setup();
  const voter = "test-reader";
  await post("/check", { url, text });
  expect((await post("/feedback", { url, voter, reason: "too early" })).status).toBe(400);
  await post("/vote", { url, voter, vote: "disagree" });
  const sent = await post("/feedback", { url, voter, reason: "Wrong day" });
  expect(sent.status).toBe(200);
  expect(await sent.text()).not.toContain("Wrong day");
  expect(loadStore(dataPath).reasons).toEqual({ "example/100001": { [voter]: "Wrong day" } });
  const board = await get("/leaderboard");
  expect(board.accounts[0].reasons).toBe(1);
  expect(JSON.stringify([board, await get("/account?handle=example&posts=1")])).not.toContain("Wrong day");
  rmSync(dataPath);
  mkdirSync(dataPath); // Force the atomic file replacement to fail.
  expect((await post("/vote", { url, voter, vote: "agree" })).status).toBe(500);
  expect((await get("/leaderboard")).accounts[0]).toMatchObject({ agree: 0, disagree: 1, reasons: 1 });
  rmSync(dataPath, { recursive: true });
  expect((await post("/vote", { url, voter, vote: "agree" })).status).toBe(200);
  expect((await get("/leaderboard")).accounts[0]).toMatchObject({ agree: 1, disagree: 0, reasons: 0 });
});

test("invalid requests fail before any provider work", async () => {
  const { request, calls, post } = setup();
  for (const path of ["/leaderboard?offset=-1", "/leaderboard?limit=101", "/leaderboard?source=unknown", "/account?handle="]) {
    expect((await request(path)).status).toBe(400);
  }
  for (const body of [{ text: "" }, { text, url: "invalid" }, { text, postedAt: 1 }, { text, postedAt: "2030-01-01" }]) {
    expect((await post("/check", body)).status).toBe(400);
  }
  expect((await post("/check", { text: "a".repeat(2001) })).status).toBe(413);
  expect((await request("/check", { method: "POST", body: "{}" })).status).toBe(415);
  expect(calls).toHaveLength(0);
});

test("a long provider retry is cut short and the in-flight slot released", async () => {
  const { post, calls } = setup({ upstream: () => Response.json({}, { status: 429, headers: { "Retry-After": "300" } }) });
  expect((await post("/check", { text })).status).toBe(504);
  expect((await post("/check", { text })).status).toBe(504);
  expect(calls).toHaveLength(2);
});

const wallet = "1".repeat(32);
const memo = (held: number) => `receipts:v2:${"a".repeat(64)}:Example:100001:${held}:0:0`;

test("chain pages and evidence share one snapshot, with incomplete RPC results disclosed", async () => {
  const wallets = [wallet, "2".repeat(32), "3".repeat(32)];
  const { calls, get, advance } = setup({
    wallets,
    upstream: (_, init) => {
      const address = JSON.parse(String(init?.body)).params[0];
      if (address === wallets[1]) return Response.json({});
      if (address === wallets[2]) return Response.json({}, { status: 503 });
      return Response.json({ result: [{ blockTime: 10, signature: "s1", memo: memo(2) }] });
    },
  });
  const [view, detail] = await Promise.all([get("/leaderboard?source=chain"), get("/account?source=chain&posts=1&handle=example")]);
  expect(view).toMatchObject({ total: 1, partial: true, summary: { numbers: 2 } });
  expect(view.wallets[1].error).toBeTruthy();
  expect(view.wallets[2].error).toContain("503");
  expect(detail.recent[0].url).toBe(url);
  await get("/leaderboard?source=chain&q=EX");
  expect(calls).toHaveLength(3);
  expect((await get("/leaderboard")).total).toBe(0);
  advance(61_000);
  await get("/leaderboard?source=chain");
  expect(calls).toHaveLength(6);
});

test("receipts within the same second resolve by slot and signature regardless of wallet order", async () => {
  const wallets = [wallet, "2".repeat(32), "3".repeat(32)];
  const fake = (async (_, init) => {
    const i = wallets.indexOf(JSON.parse(String(init?.body)).params[0]);
    return Response.json({ result: [{ blockTime: 10, slot: [2, 3, 3][i], signature: ["z", "a", "b"][i], memo: memo(i + 1) }] });
  }) as typeof fetch;
  const a = await readChain(wallets, { fetch: fake });
  const b = await readChain([...wallets].reverse(), { fetch: fake });
  expect(a.store).toEqual(b.store);
  expect(a.store.posts["example/100001"].held).toBe(3);
});

function samplePost(seed: Store, handle: string, id: number, postedAt?: string, held = 1, off = 0) {
  const key = String(id);
  return seed.posts[handle.toLowerCase() + "/" + key] = {
    handle, key, postedAt, checkedAt: new Date(id * 1000).toISOString(),
    held, off, olderData: 0, unknown: 0, opinion: 0,
  };
}

test("status and order are applied before paging without renumbering or mutating the cached board", async () => {
  const seed = emptyStore();
  for (let i = 0; i < 10; i++) {
    samplePost(seed, "Bella", 100000 + i);
    samplePost(seed, "Adam", 200000 + i, undefined, 1, i === 0 ? 1 : 0);
    samplePost(seed, "Drew", 300000 + i);
  }
  samplePost(seed, "Oscar", 400000, undefined, 0, 4);
  samplePost(seed, "Zoe", 500000, undefined, 0).opinion = 1;
  const { get } = setup({ seed });
  const base = await get("/leaderboard");
  expect(base.counts).toEqual({ ranked: 3, qualifying: 1, unchecked: 1, misses: 2 });
  expect(base.accounts.map((a: any) => a.rank)).toEqual([1, 1, 3, undefined, undefined]);
  const sorted = await get("/leaderboard?sort=handle&limit=1&status=ranked");
  expect(sorted).toMatchObject({ total: 3, counts: base.counts, summary: base.summary });
  expect(sorted.accounts[0]).toMatchObject({ handle: "Adam", rank: 3 });
  const misses = await get("/leaderboard?sort=misses&status=misses&limit=1&offset=1");
  expect(misses).toMatchObject({ total: 2, summary: base.summary });
  expect(misses.accounts[0]).toMatchObject({ handle: "Adam", rank: 3 });
  const selected = await get("/leaderboard?status=qualifying&q=@OS");
  expect(selected).toMatchObject({ total: 1, counts: base.counts, summary: base.summary });
  expect(selected.accounts[0].handle).toBe("Oscar");
  expect((await get("/leaderboard?status=unchecked")).accounts[0].handle).toBe("Zoe");
  expect((await get("/leaderboard?sort=accuracy")).accounts.map((a: any) => a.handle))
    .toEqual(["Bella", "Drew", "Adam", "Oscar", "Zoe"]); // zero accuracy precedes missing accuracy
  expect((await get("/leaderboard?sort=checked&limit=2")).accounts.map((a: any) => a.handle))
    .toEqual(["Bella", "Drew"]);
  expect(await get("/leaderboard")).toEqual(base);
});

test("publication windows recalculate ranks and feedback, expire at boundaries and refresh on writes", async () => {
  const seed = emptyStore();
  const current = "2026-12-14T12:00:00Z";
  for (let i = 0; i < 9; i++) samplePost(seed, "Alice", 100000 + i, current);
  samplePost(seed, "Alice", 100009, "2026-12-07T12:00:00Z");
  samplePost(seed, "Alice", 100010, "2026-11-30T00:00:00Z", 0, 1);
  samplePost(seed, "Old", 100011, "2026-10-30T00:00:00Z");
  samplePost(seed, "Future", 100012, "2026-12-14T12:00:00.001Z");
  samplePost(seed, "Undated", 100013);
  samplePost(seed, "Invalid", 100014, "not a timestamp");
  seed.votes["alice/100009"] = { first: 1 };
  seed.votes["alice/100010"] = { second: -1 };
  const { get, advance, post } = setup({ seed });
  const week = await get("/leaderboard?days=7");
  expect(week.summary).toEqual({ accounts: 1, ranked: 1, checkedPosts: 10, numbers: 10 });
  expect(week.accounts[0]).toMatchObject({ rank: 1, rankScore: 0.787, agree: 1, disagree: 0 });
  expect((await get("/leaderboard?days=30")).accounts[0]).toMatchObject({ checkedPosts: 11, off: 1, disagree: 1 });
  expect((await get("/leaderboard?days=90")).total).toBe(2);
  expect((await get("/leaderboard?days=0")).total).toBe(5);
  const detail = await get("/account?handle=ALICE&days=7&posts=1");
  expect(detail).toMatchObject({ recentTotal: 10, agree: 1, disagree: 0, rankScore: 0.787 });
  expect(detail.recent.some((p: any) => p.off)).toBe(false);
  advance(1);
  const moved = await get("/leaderboard?days=7");
  expect(moved.summary).toEqual({ accounts: 2, ranked: 0, checkedPosts: 10, numbers: 10 });
  expect(moved.accounts[0]).toMatchObject({ handle: "Alice", checkedPosts: 9, agree: 0 });
  expect(moved.accounts[0].rank).toBeUndefined();
  await post("/note", { url: "https://x.com/Alice/status/100000" });
  expect((await get("/leaderboard?days=7")).accounts[0].notes).toBe(1);
  expect((await get("/account?handle=alice&days=7")).notes).toBe(1);
  expect((await get("/leaderboard")).accounts[0].checkedPosts).toBe(11);
});

test("evidence supports checked, missed and unchecked posts with independent totals and pages", async () => {
  const seed = emptyStore();
  samplePost(seed, "Alice", 100000, undefined, 0, 2);
  samplePost(seed, "Alice", 100001);
  const unverified = samplePost(seed, "Alice", 100002, undefined, 0);
  unverified.unknown = 1;
  unverified.opinion = 3;
  const { get } = setup({ seed });
  const detail = "/account?handle=alice&posts=1";
  const first = await get(detail + "&postFilter=all&limit=1");
  expect(first).toMatchObject({ recentTotal: 3, checkedPosts: 2, numbers: 3 });
  expect(first.recent).toHaveLength(1);
  expect(first.recent[0]).toMatchObject({ unknown: 1, opinion: 3, held: 0, off: 0 });
  const second = await get(detail + "&offset=1&limit=1");
  expect(second).toMatchObject({ recentTotal: 2, postFilter: "checked", checkedPosts: 2 });
  expect(second.recent[0].url).toBe("https://x.com/Alice/status/100000");
  const missed = await get(detail + "&postFilter=misses");
  expect(missed).toMatchObject({ recentTotal: 1, checkedPosts: 2 });
  expect(missed.recent).toEqual(second.recent);
  expect((await get(detail + "&postFilter=misses&offset=1")).recent).toEqual([]);
});

test("chain windows use post IDs rather than memo times, and invalid params never trigger RPC", async () => {
  const postedAt = "2026-12-12T12:00:00.000Z";
  const id = (BigInt(Date.parse(postedAt) - 1288834974657) << 22n).toString();
  const { get, calls, request } = setup({
    wallets: [wallet],
    upstream: () => Response.json({ result: [
      { blockTime: 10, signature: "s1", memo: memo(2).replace("100001", id) },
      { blockTime: Date.parse(postedAt) / 1000, signature: "s2", memo: memo(3) },
    ] }),
  });
  for (const path of [
    "/leaderboard?status=pro", "/leaderboard?sort=bogus", "/leaderboard?days=8", "/leaderboard?days=",
    ...["postFilter=bogus", "limit=101", "limit=0", "offset=-1", "offset=1.5", "days=10", "posts=2"]
      .map(value => "/account?handle=Example&" + value),
  ]) {
    expect((await request(path + "&source=chain")).status).toBe(400);
  }
  expect(calls).toHaveLength(0);
  expect((await get("/leaderboard?source=chain&days=7")).summary.numbers).toBe(2);
  expect((await get("/leaderboard?source=chain")).summary.numbers).toBe(5);
  const detail = await get("/account?source=chain&handle=Example&posts=1&days=7");
  expect(detail.recentTotal).toBe(1);
  expect(detail.recent[0]).toMatchObject({ postedAt, held: 2 });
  expect(calls).toHaveLength(1);
});

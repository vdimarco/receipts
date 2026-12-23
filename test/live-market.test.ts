import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { PUBLIC_BASE } from "../src/coingecko.ts";
import { Ledger, type Deps } from "../src/ledger.ts";
import { liveMarket } from "../src/live-market.ts";

const market = PUBLIC_BASE + "/coins/markets?ids=bitcoin";
const search = PUBLIC_BASE + "/search?query=BTC";
const sample = '[{"id":"bitcoin", "current_price":90000.00}]';

function fixture(reply: (n: number) => Response = () => new Response(sample), maxCalls = 500, perMinute = 60) {
  const controller = new AbortController();
  const starts: number[] = [];
  let clock = 0;
  const deps: Deps = {
    sleep: async ms => { clock += ms; },
    now: () => new Date(clock),
    fetch: (async (_url: string) => {
      starts.push(clock);
      return reply(starts.length);
    }) as typeof fetch,
  };
  return {
    ...liveMarket({ maxCalls, perMinute, deps, signal: controller.signal }),
    starts, controller, advance: (ms: number) => { clock += ms; },
  };
}

test("concurrent checks share a read, preserving original bytes and fetch time through Ledger", async () => {
  const run = fixture();
  const request = () => new Ledger(run.deps).request({
    kind: "coingecko", label: "markets", method: "GET", url: market, auth: "none",
  });
  const [first, second] = await Promise.all([request(), request()]);
  expect(first.ok).toBe(true);
  expect(first.response).toEqual([{ id: "bitcoin", current_price: 90_000 }]);
  expect(second.responseSha256).toBe(first.responseSha256);
  run.advance(9_999);
  const cached = await request();
  expect(cached.responseSha256).toBe(first.responseSha256);
  expect(cached.fetchedAt).toBe(first.fetchedAt);
  expect(first.responseSha256).toBe(createHash("sha256").update(sample).digest("hex"));
  expect(run.stats).toEqual({ calls: 1, hits: 2 });
  run.advance(1);
  expect((await request()).fetchedAt).toBe(new Date(10_000).toISOString());
  expect(run.starts).toEqual([0, 10_000]);
});

test("only successful provider GETs are retained, with five minutes for search", async () => {
  const { deps, starts, advance } = fixture();
  await deps.fetch(search);
  advance(299_999);
  await deps.fetch(search);
  expect(starts).toHaveLength(1);
  advance(1);
  await deps.fetch(search);
  await deps.fetch(search, { headers: { accept: "text/plain" } });
  await deps.fetch(search, { method: "POST" });
  await deps.fetch(search, { method: "POST" });
  await deps.fetch("https://rpc.example.com/data");
  await deps.fetch("https://rpc.example.com/data");
  expect(starts).toHaveLength(7);
});

test("failures, non-JSON and oversized responses cannot poison the shared cache", async () => {
  const responses = [
    new Response("temporarily unavailable", { status: 503 }),
    new Response("not JSON"), Response.json({ error: "quota" }),
    Response.json({ status: { error_code: 1001 } }),
    Response.json({ big: "a".repeat(256 * 1024) }),
  ];
  const { deps, stats } = fixture(n => responses[n - 1] ?? new Response(sample));
  for (const _ of responses) await deps.fetch(market);
  expect(await (await deps.fetch(market)).text()).toBe(sample);
  expect(await (await deps.fetch(market)).text()).toBe(sample);
  expect(stats).toEqual({ calls: 6, hits: 1 });
});

test("bounded cache evicts old search keys", async () => {
  const { deps, stats } = fixture();
  for (let i = 0; i < 129; i++) await deps.fetch(search + i);
  await deps.fetch(search + 128);
  await deps.fetch(search + 0);
  expect(stats).toEqual({ calls: 130, hits: 1 });
});

test("concurrent misses respect the same pace and hard call limit; cache hits remain free", async () => {
  const { deps, starts, exhausted } = fixture(undefined, 3, 30);
  const calls = await Promise.allSettled([0, 1, 2, 3, 4].map(i => deps.fetch(market + i)));
  expect(calls.map(c => c.status)).toEqual(["fulfilled", "fulfilled", "fulfilled", "rejected", "rejected"]);
  expect(starts).toEqual([0, 2_000, 4_000]);
  expect(exhausted()).toBe(true);
  const cached = await deps.fetch(market + 1);
  expect(deps.fetchedAt!(cached)).toEqual(new Date(2_000));
  expect(starts).toHaveLength(3);
});

test("429 backoff passes Retry-After to the ledger and charges each attempt", async () => {
  const run = fixture(n => n === 1 ? new Response("", { status: 429, headers: { "retry-after": "3" } }) : new Response(sample), 2);
  const result = await new Ledger(run.deps).request({
    kind: "coingecko", label: "markets", method: "GET", url: market, auth: "none", backoffMs: 100,
  });
  expect(result.ok).toBe(true);
  expect(run.starts).toEqual([0, 3_000]);
  expect(run.exhausted()).toBe(true);
});

test("an aborted run does not keep reading cached or queued responses", async () => {
  const never = new Promise<void>(() => {});
  const controller = new AbortController();
  const sleeping = Promise.withResolvers<void>();
  const run = liveMarket({
    maxCalls: 10, perMinute: 5, signal: controller.signal,
    deps: {
      now: () => new Date(0),
      fetch: (async (_url: string) => new Response(sample)) as typeof fetch,
      sleep: () => { sleeping.resolve(); return never; },
    },
  });
  await run.deps.fetch(market);
  const queued = run.deps.fetch(search);
  await sleeping.promise;
  controller.abort(new Error("stop now"));
  await expect(queued).rejects.toThrow("stop now");
  await expect(run.deps.fetch(market)).rejects.toThrow("stop now");
  await expect(run.deps.sleep(500)).rejects.toThrow("stop now");
  expect(run.stats.calls).toBe(1);
});

test("a stalled provider times out without filling the cache", async () => {
  const run = liveMarket({
    maxCalls: 2, perMinute: 60, timeoutMs: 20, signal: new AbortController().signal,
    deps: {
      now: () => new Date(0), sleep: async () => {},
      fetch: ((_url: string) => new Promise<Response>(() => {})) as typeof fetch,
    },
  });
  await expect(run.deps.fetch(market)).rejects.toHaveProperty("name", "TimeoutError");
  expect(run.stats).toEqual({ calls: 1, hits: 0 });
});

test("an individual visitor deadline interrupts backoff without disabling the shared market", async () => {
  const request = new AbortController();
  const provider = liveMarket({ signal: new AbortController().signal, maxCalls: 2, perMinute: 10, deps: {
    now: () => new Date(), sleep: () => new Promise(() => {}), fetch: (async (_url: string) => Response.json({ ok: true })) as typeof fetch,
  } });
  const guest = provider.forRequest(request.signal);
  const waiting = guest.sleep(60_000);
  request.abort();
  await expect(waiting).rejects.toThrow();
  await expect(guest.fetch(market)).rejects.toThrow();
  expect((await provider.deps.fetch(market)).status).toBe(200);
  expect(provider.stats.calls).toBe(1);
});

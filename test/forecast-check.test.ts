// Only the loopback API is real. Inject a fixed clock and in-memory CoinGecko responses.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseClaims } from "../src/claims.ts";
import { resultHash } from "../src/receipt.ts";
import { startServer } from "../src/server.ts";

const hour = 3_600_000;
const start = Date.parse("2026-12-01T10:00:00Z");
const at = (h: number) => start + h * hour;
const input = {
  text: "$SOL will hit $120 within 4 hours", postedAt: new Date(start).toISOString(),
  url: "https://x.com/sample/status/123456", index: 0,
};
let server: ReturnType<typeof startServer>;
let directory: string;

afterEach(async () => {
  await server?.stop(true);
  if (directory) rmSync(directory, { recursive: true, force: true });
});

function setup(response: () => Response | Promise<Response>) {
  const calls: URL[] = [];
  let clock = at(5);
  directory = mkdtempSync(join(tmpdir(), "receipts-forecast-"));
  const dataPath = join(directory, "scores.json");
  const upstream = (async (url) => {
    calls.push(new URL(String(url)));
    return response();
  }) as typeof fetch;
  server = startServer({ dataPath, cfg: {
    cg: { apiKey: "fixture-key", plan: "demo" },
    deps: { now: () => new Date(clock), fetch: upstream, sleep: async () => {} },
  } });
  const post = async (body: object, path = "/forecast") => {
    const res = await fetch(new URL(path, server.url), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    });
    const data: any = await res.json();
    return { status: res.status, ...data };
  };
  return { calls, post, dataPath, setClock: (value: number) => { clock = value; } };
}

test("local previews cost no requests and hindsight never changes the receipt or posts", async () => {
  const { post, calls, dataPath } = setup(() => Response.json({ prices: [[start, 100], [at(1), 120]] }));
  const seen = await post(input, "/check");
  expect(seen.forecasts).toMatchObject([{ index: 0, token: "$SOL", anchor: "$120", deadline: new Date(at(4)).toISOString() }]);
  expect(seen.result).not.toHaveProperty("forecasts");
  expect(seen.hash).toBe(resultHash(seen.result));
  expect(seen.result.counts).toMatchObject({ checks: 0, off: 0, vague: 1 });
  expect(calls).toHaveLength(0);
  const before = readFileSync(dataPath, "utf8");
  const checked = await post({ ...input, target: 999, deadline: "2020-01-01" });
  expect(checked.forecast).toMatchObject({ status: "hit", observedPrice: 120, sampleCount: 1, sources: [1] });
  expect(checked.source.url).toBe(calls[0].href);
  expect(checked).not.toHaveProperty("hash");
  expect(JSON.stringify(checked)).not.toContain("fixture-key");
  expect(calls).toHaveLength(1);
  expect(calls[0].pathname).toBe("/api/v3/coins/solana/market_chart/range");
  expect(calls[0].searchParams.get("from")).toBe(String(at(-2) / 1000));
  expect(calls[0].searchParams.get("to")).toBe(String(at(4) / 1000));
  expect(await post(input, "/check")).toMatchObject({ cached: true, hash: seen.hash, result: seen.result });
  expect(readFileSync(dataPath, "utf8")).toBe(before);
});

test("a dated arrow is a target and leaves neighboring spot prices alone", () => {
  for (const horizon of ["by Dec 31", "before November", "within 12 hours", "                  within 2 days"]) {
    const claims = parseClaims("SOL at $240. BTC → $100K " + horizon + ".");
    expect(claims.map(c => [c.kind, c.anchor])).toEqual([["price", "$240"], ["vague", "$100K"]]);
  }
  expect(parseClaims("BTC → $99,000")[0].kind).toBe("price");
});

test("arrow targets preview in /check without querying prices or crediting the account", async () => {
  const { post, calls } = setup(() => Response.json({ prices: [[start, 90], [at(2), 101]] }));
  const article = { ...input, text: "BTC → $100 by Dec 31" };
  const seen = await post(article, "/check");
  expect(seen.result.counts).toEqual({ checks: 0, off: 0, unknown: 0, vague: 1 });
  expect(seen.account).toMatchObject({ numbers: 0, checkedPosts: 0 });
  expect(seen.forecasts[0]).toMatchObject({ index: 0, token: "$BTC", deadline: "2026-12-31T23:59:59.999Z" });
  expect(calls).toHaveLength(0);
  expect((await post(article)).forecast.status).toBe("hit");
  expect(calls).toHaveLength(1);
  expect(await post(article, "/check")).toMatchObject({ hash: seen.hash, account: seen.account });
});

test("only the selected target is fetched, up to the current time or its own deadline", async () => {
  const { calls, post, setClock, dataPath } = setup(() => Response.json({
    prices: [[start, 100], [at(1), 101], [at(2), 102], [at(3), 103], [at(4), 104], [at(4) + 1, 150]],
  }));
  const text = "BTC to $105 within 1 day. ETH to $102 within 4 hours.";
  const eth = { ...input, text, index: text.indexOf("ETH") };
  setClock(at(1));
  expect((await post(eth)).forecast.status).toBe("pending");
  expect(calls[0].searchParams.get("to")).toBe(String(at(1) / 1000));
  expect(calls[0].pathname).toContain("/ethereum/");
  setClock(at(5));
  expect((await post(eth)).forecast).toMatchObject({ status: "hit", observedPrice: 102 });
  expect((await post({ ...input, text: "Bitcoin to $105 within 4 hours" })).forecast.status).toBe("miss");
  expect(calls[2].pathname).toContain("/bitcoin/");
  expect(calls).toHaveLength(3);
  expect(existsSync(dataPath)).toBe(false);
});

test("unsupported assets, long windows and missing or invalid targets make no calls", async () => {
  const { calls, post, setClock } = setup(() => Response.json({}));
  setClock(at(24 * 150));
  for (const change of [
    { url: "https://example.net" }, { postedAt: undefined }, { postedAt: new Date(at(24 * 151)).toISOString() },
    { text: "SOL to $120" }, { text: "SOL $120" }, { index: 2 }, { text: "x".repeat(2001) },
  ]) expect((await post({ ...input, ...change })).status).toBeGreaterThanOrEqual(400);
  for (const text of ["$FAKE to $90 within 1 day", "ETH to $100 within 200 days"]) {
    const preview = await post({ ...input, text }, "/check");
    expect(preview.forecasts[0].unavailable).toBeTruthy();
    expect((await post({ ...input, text })).status).toBe(422);
  }
  expect(calls).toHaveLength(0);
});

test("gaps, stale baselines, inconsistent readings and provider failures are never misses", async () => {
  const replies = [
    Response.json({ prices: [[start, 100], [at(4), 100]] }),
    Response.json({ prices: [[at(-3), 100], [at(1), 121]] }),
    Response.json({ prices: [[start, 100], [at(1), 101], [at(1), 125]] }),
    Response.json({ prices: "broken" }), Response.json({}, { status: 429 }),
  ];
  const { calls, post } = setup(() => replies.shift()!);
  for (let i = 0; i < 5; i++) expect((await post(input)).forecast.status).toBe("inconclusive");
  expect(calls).toHaveLength(5);
});

test("identical requests share a chart, with at most two distinct targets active", async () => {
  const gate = Promise.withResolvers<void>();
  const ready = Promise.withResolvers<void>();
  let active = 0;
  const { post, calls } = setup(async () => {
    if (++active === 2) ready.resolve();
    await gate.promise;
    return Response.json({ prices: [[start, 100], [at(1), 120]] });
  });
  const first = post(input);
  const second = post({ ...input, text: "Bitcoin to $120 within 4 hours" });
  await ready.promise;
  const repeat = post(input);
  try {
    expect((await post({ ...input, text: "ETH to $120 within 4 hours" })).status).toBe(429);
  } finally {
    gate.resolve();
  }
  expect((await Promise.all([first, second, repeat])).map(r => r.status)).toEqual([200, 200, 200]);
  expect(calls).toHaveLength(2);
  expect((await post(input)).status).toBe(200);
});

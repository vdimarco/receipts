import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { BOARD_BATCHES, leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import type { Claim, Window } from "../src/claims.ts";
import type { History } from "../src/coingecko.ts";
import { fig } from "../src/fig.ts";
import { postedFromId } from "../src/grade.ts";
import { MIN_POSTS } from "../src/scores.ts";
import { verify } from "../src/verify.ts";

type Check = {
  token: string; kind: "price" | "market_cap" | "change" | "volume"; cmp: "eq" | "gte" | "lte";
  window?: Window; value: number; actual: number; at: string; match: boolean;
};
type Post = { key: string; postedAt: string; held: number; off: number; checks?: Check[] };

// This replays the arithmetic against the saved observations, without fetching new quotes.
test("all batches reproduce from pre-publication observations and only distinct checks earn ranks", () => {
  const batches: { accounts: { handle: string; posts: Post[] }[] }[] = BOARD_BATCHES.map(
    name => JSON.parse(readFileSync(`examples/${name}-counts.json`, "utf8")),
  );
  const radar = batches[BOARD_BATCHES.indexOf("radar")];
  expect(radar.accounts.some(a => a.posts.some(p => p.checks?.length))).toBe(true);
  const expected = new Map<string, string>();
  for (const account of leaderboardSnapshot(undefined, false).accounts) {
    for (const post of account.evidence) {
      if (post.held || post.off) expected.set(post.key, account.handle.toLowerCase());
    }
  }
  const previous = expected.size;
  for (const { handle, posts } of batches.flatMap(batch => batch.accounts)) {
    for (const post of posts) {
      const id = handle + "/" + post.key;
      const time = Date.parse(post.postedAt);
      const published = postedFromId(post.key);
      expect(published, id).toBeDefined();
      expect(Math.abs(time - Date.parse(published!)), id).toBeLessThanOrEqual(1200);
      let held = 0, off = 0;
      for (const c of post.checks ?? []) {
        const label = id + " " + c.token + " " + c.kind + " " + c.value;
        const age = time - Date.parse(c.at);
        expect(age, label).toBeGreaterThanOrEqual(0);
        expect(age, label).toBeLessThanOrEqual(2 * 60 * 60 * 1000);
        expect(Number.isFinite(c.value) && Number.isFinite(c.actual), label).toBe(true);
        expect(["eq", "gte", "lte"], label).toContain(c.cmp);
        const claim: Claim = {
          kind: c.kind, cmp: c.cmp, value: c.value, window: c.window,
          token: { ref: c.token, kind: "ticker", index: 0 }, raw: "", anchor: "", index: 0,
        };
        const observation = fig(label, c.actual, []);
        const history: History = { at: c.at };
        if (c.kind === "price") history.price = observation;
        else if (c.kind === "market_cap") history.marketCap = observation;
        else if (c.kind === "volume") history.volume24h = observation;
        else {
          expect(c.kind, label).toBe("change");
          expect(["24h", "7d", "30d"], label).toContain(c.window ?? "");
          history.change = { [c.window!]: observation };
        }
        const result = verify(claim, { ref: c.token, id: c.token, history }, true);
        expect(["checks", "off"], label).toContain(result.status);
        expect(c.match, label).toBe(result.status === "checks");
        if (result.status === "checks") held++;
        else off++;
      }
      expect({ held, off }, id).toEqual({ held: post.held, off: post.off });
      if (held + off) {
        expect(expected.has(post.key), id).toBe(false);
        expected.set(post.key, handle.toLowerCase());
      }
    }
  }
  expect(expected.size).toBeGreaterThan(previous);
  expect(MIN_POSTS).toBeGreaterThanOrEqual(10);
  const { accounts } = leaderboardSnapshot();
  for (const account of accounts) {
    const eligible = account.evidence.filter(p => p.held || p.off);
    for (const post of eligible) {
      expect(expected.get(post.key), post.key).toBe(account.handle.toLowerCase());
      expected.delete(post.key);
    }
    expect(account.checked, account.handle).toBe(eligible.length);
    expect(account.rank !== undefined, account.handle).toBe(eligible.length >= MIN_POSTS);
  }
  expect(expected.size).toBe(0);
  const major = accounts.filter(a => a.rank && a.reach && a.reach.followers >= 100_000);
  expect(new Set(major.map(a => a.handle.toLowerCase())).size).toBeGreaterThanOrEqual(25);
});

for (const name of ["radar", "supplement", "financial"] as const) {
  test(name + " prices have contemporaneous USD chart references and never reuse forecast posts", () => {
    type SourcePost = Post & {
      displayedAt?: string; archivedAt?: string; archiveKind?: "post" | "comment"; checks: (Check & { chart: number })[];
    };
    type SourceBatch = {
      checkedAt: string;
      sources: { url: string; responseSha256: string; fetchedAt: string }[];
      accounts: { handle: string; posts: SourcePost[] }[];
    };
    const batch: SourceBatch = JSON.parse(readFileSync("examples/" + name + "-counts.json", "utf8"));
    const forecasts: { checks: { id: string }[] } = JSON.parse(readFileSync("examples/forecast-observations.json", "utf8"));
    const forecastIds = new Set(forecasts.checks.map(c => c.id));
    const coinIds: Record<string, string> = {
      BTC: "bitcoin", ETH: "ethereum", SOL: "solana", XRP: "ripple",
      BNB: "binancecoin", HYPE: "hyperliquid", LINK: "chainlink",
    };
    const used = new Set<number>();
    expect(new Set(batch.sources.map(s => s.url)).size).toBe(batch.sources.length);
    for (const source of batch.sources) {
      expect(source.responseSha256).toMatch(/^[0-9a-f]{64}$/);
      expect(Date.parse(source.fetchedAt)).toBeLessThanOrEqual(Date.parse(batch.checkedAt));
      const url = new URL(source.url);
      expect(url.origin).toBe("https://api.coingecko.com");
      expect([...url.searchParams.keys()].sort()).toEqual(["from", "to", "vs_currency"]);
      expect(url.searchParams.get("vs_currency")).toBe("usd");
      expect(source).not.toHaveProperty("response");
    }
    for (const { handle, posts } of batch.accounts) {
      for (const post of posts) {
        const label = handle + "/" + post.key;
        expect(forecastIds.has(post.key), label).toBe(false);
        expect(post, label).not.toHaveProperty("text");
        expect(post.postedAt, label).toBe(postedFromId(post.key)!);
        const recordedAt = name === "radar" ? post.displayedAt : post.archivedAt;
        expect(Math.abs(Date.parse(recordedAt!) - Date.parse(post.postedAt)), label).toBeLessThanOrEqual(1000);
        if (name !== "radar") {
          expect(["post", "comment"], label).toContain(post.archiveKind ?? "");
          expect(post, label).not.toHaveProperty("displayedAt");
        } else {
          expect(post, label).not.toHaveProperty("archiveKind");
        }
        expect(post.checks.length, label).toBeGreaterThan(0);
        for (const c of post.checks) {
          expect(Number.isInteger(c.chart), label).toBe(true);
          const chart = batch.sources[c.chart];
          expect(chart, label).toBeDefined();
          const url = new URL(chart.url);
          expect(url.pathname, label).toBe("/api/v3/coins/" + coinIds[c.token] + "/market_chart/range");
          const t = Date.parse(c.at);
          expect(t, label).toBeGreaterThanOrEqual(Number(url.searchParams.get("from")) * 1000);
          expect(t, label).toBeLessThanOrEqual(Number(url.searchParams.get("to")) * 1000);
          expect(t, label).toBeLessThanOrEqual(Date.parse(chart.fetchedAt));
          used.add(c.chart);
        }
      }
    }
    expect(used.size).toBe(batch.sources.length);
  });
}

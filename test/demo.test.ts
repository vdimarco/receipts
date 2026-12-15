import { expect, test } from "bun:test";
import { demo } from "../scripts/demo.ts";

test("offline demo opens with the current leaderboard and real ranked accounts", async () => {
  const [board] = (await demo()).split("\n\n");
  expect(board).toStartWith("Receipts · Current leaderboard\n536 accounts tracked · 1,918 posts scanned · 1,141 posts checked · 41 accounts ranked");
  expect(board).toContain("483 accounts with posts · 441 with checks · 10 checked posts required to rank");
  expect(board).toContain("1,439 comparisons · 203 outside tolerance · 955 clean posts");
  expect(board).toContain("#1 @BTC_NewsBot · 50/50 clean posts · 94.9 points");
  expect(board).toContain("#2 @SwapHunt · 25/25 clean posts · 90.2 points");
});

test("forecast outcomes appear separately and only include dated targets", async () => {
  const [, forecasts] = (await demo()).split("\n\n");
  expect(forecasts).toStartWith("Price forecasts · Separate from rankings · 2026-12-15T16:00:00.000Z");
  expect(forecasts).toContain("5 dated forecasts · 1 hit · 3 misses · 1 pending");
  expect(forecasts).toContain("5,809 hourly checks across the dated forecasts");
  expect(forecasts).toContain("@CryptoXDElon · BTC < $60,000.00 by 2027-07-31 UTC");
  expect(forecasts).toContain("First observed hit · $59,402.03 at 2026-11-20T16:00:00.000Z");
  expect(forecasts).toContain("https://x.com/CryptoXDElon/status/2086718408121299318");
  expect(forecasts).not.toContain("$HYPE");
});

test("offline demo replays archived claims and verifies both historical response hashes", async () => {
  const output = await demo();
  expect(output).toContain("@Havochl_");
  expect(output).toContain("Held · $SOL mcap is at $34B [4]");
  expect(output).toContain("Solana's market cap was $34.32B");
  expect(output).toContain("Off · $HYPE mcap is $18B [5]");
  expect(output).toContain("Hyperliquid's market cap was $14.25B");
  expect(output).toContain("$1,000 · Forecast excluded from scoring (no deadline)");
  expect(output).toContain("/coins/solana/market_chart/range");
  expect(output).toContain("/coins/hyperliquid/market_chart/range");
  expect(output.match(/HTTP 200 · SHA-256 verified/g)).toHaveLength(2);
  expect(output).toContain("SHA-256 verified 929e39882d3259dd");
  expect(output).toEndWith("SHA-256 verified 2224d3c21ff411aa…");
  expect(output).not.toMatch(/study|fictional|kol-results/i);
});

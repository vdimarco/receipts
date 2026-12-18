import { decemberSnapshot } from "./december-snapshot.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { publicSummary } from "../scripts/publish-summary.ts";
import { expect, test } from "bun:test";
import { demo } from "../scripts/demo.ts";

test("offline demo opens with the current leaderboard and real ranked accounts", async () => {
  const [board] = (await demo()).split("\n\n");
  const base = decemberSnapshot();
  expect(publicSummary(base)).toMatchObject({tracked:538, scanned:1944, checked:1167, ranked:44, sampled:485,
    authors:443, figures:1469, off:206, clean:978});
  const snapshot = leaderboardSnapshot();
  const data = publicSummary(snapshot);
  const fmt = (n:number) => n.toLocaleString("en-US");
  expect(board).toStartWith(`Receipts · Current leaderboard\n${fmt(data.tracked)} accounts tracked · ${fmt(data.scanned)} posts scanned · ${fmt(data.checked)} posts checked · ${fmt(data.ranked)} accounts ranked`);
  expect(board).toContain(`${fmt(data.sampled)} accounts with posts · ${fmt(data.authors)} with checks · 10 checked posts required to rank`);
  expect(board).toContain(`${fmt(data.figures)} comparisons · ${fmt(data.off)} outside tolerance · ${fmt(data.clean)} clean posts`);
  const top = (s: typeof snapshot) => s.accounts.filter(a => a.rank).sort((a,b) => a.rank! - b.rank!).slice(0,2)
    .map(a => `#${a.rank} @${a.handle} · ${a.clean}/${a.checked} clean posts · ${(100*a.score!).toFixed(1)} points`);
  expect(top(base)).toEqual(["#1 @BTC_NewsBot · 50/50 clean posts · 94.9 points","#2 @SwapHunt · 25/25 clean posts · 90.2 points"]);
  expect(board.split("\n").slice(-2)).toEqual(top(snapshot));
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

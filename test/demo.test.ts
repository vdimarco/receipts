import { expect, test } from "bun:test";
import { studySnapshot } from "../scripts/build-study.ts";
import { demo } from "../scripts/demo.ts";

test("offline demo replays archived claims, verifies the two price histories and separates fictional ranks", async () => {
  const output = await demo();
  expect(output).toContain("@Havochl_");
  expect(output).toContain("Held · $SOL mcap is at $34B [4]");
  expect(output).toContain("Solana's market cap was $34.32B");
  expect(output).toContain("Off · $HYPE mcap is $18B [5]");
  expect(output).toContain("Hyperliquid's market cap was $14.25B");
  expect(output).toContain("$1,000 · Forecast excluded from scoring");
  expect(output).toContain("/coins/solana/market_chart/range");
  expect(output).toContain("/coins/hyperliquid/market_chart/range");
  expect(output.match(/HTTP 200 · SHA-256 verified/g)).toHaveLength(2);
  const [archive, fiction] = output.split("Fictional comparison");
  expect(archive).toContain("37 accounts · 17 checked posts · 19 checked numbers · 0 ranked");
  expect(archive).toContain("3 checked posts. Ranking requires 10.");
  expect(fiction).toContain("10/10 clean posts → 78.7 points");
  expect(fiction).toContain("50/50 clean posts → 94.9 points");
});

test("public study preserves the archived totals and links only to checked posts", () => {
  const rows = studySnapshot();
  const posts = rows.flatMap(row => row.evidence);
  expect(rows).toHaveLength(37);
  expect(posts).toHaveLength(17);
  expect(posts.every(p => p.held + p.off > 0 && /^\d+$/.test(p.key) && p.date)).toBe(true);
  expect(posts.reduce((n, p) => n + p.held, 0)).toBe(18);
  expect(posts.reduce((n, p) => n + p.off, 0)).toBe(1);
  expect(rows.reduce((n, row) => n + row.unknown, 0)).toBe(24);
  expect(rows.reduce((n, row) => n + row.opinion, 0)).toBe(285);
});

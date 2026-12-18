import { decemberSnapshot } from "./december-snapshot.ts";
import { expect, test } from "bun:test";
import { feedArchive } from "../scripts/feed-archive.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { publicCsv } from "../scripts/publish-csv.ts";
import { postedFromId } from "../src/grade.ts";
import { MIN_POSTS } from "../src/scores.ts";

test("two samples have disjoint ranked handles and distinct source-linked posts", async () => {
  const recent = leaderboardSnapshot();
  const history = feedArchive(recent);
  const ids = new Set(recent.accounts.flatMap(a => a.evidence.map(p => p.key)));
  const all = [...recent.accounts, ...history.accounts];
  expect(new Set(all.map(a => a.handle.toLowerCase())).size).toBe(all.length);
  const baseline = [...decemberSnapshot().accounts,...history.accounts];
  expect(baseline.filter(a => a.rank)).toHaveLength(108);
  expect(baseline.filter(a => a.rank && a.evidence.filter(p => !p.archiveKind && (p.held || p.off)).length >= MIN_POSTS)).toHaveLength(103);
  expect(history.accounts).toHaveLength(64);
  const summary = publicCsv(history);
  expect(summary.posts).toBe(await Bun.file("site/feeds-posts.csv").text());
  expect(summary.figures).toBe(await Bun.file("site/feeds-figures.csv").text());
  expect(history.accounts.reduce((s,a) => s+a.checked, 0)).toBe(885);
  expect(history.accounts.reduce((s,a) => s+a.off, 0)).toBe(1);
  for (const a of history.accounts) {
    expect(a.rank).toBeDefined();
    expect(a.checked).toBeGreaterThanOrEqual(MIN_POSTS);
    expect(a.checked).toBe(a.evidence.length);
    expect(new Set(a.evidence.map(p => p.date)).size).toBeGreaterThanOrEqual(6);
    const windows = new Set<number>();
    for (const p of a.evidence) {
      expect(ids.has(p.key)).toBe(false);
      ids.add(p.key);
      expect(p.postedAt).toBe(postedFromId(p.key));
      const post = Date.parse(p.postedAt!);
      windows.add(Math.floor(post / 43200000));
      const [c] = p.checks!;
      expect(c.token).toBe("BTC");
      expect(c.source).toStartWith("https://api.exchange.coinbase.com/products/BTC-USD/candles?");
      expect(Date.parse(c.at)).toBe(Math.floor(post/60000)*60000);
      expect(c.match).toBe(Math.abs(c.value-c.actual) / c.value <= .05);
    }
    expect(windows.size).toBe(a.checked);
  }
});

test("archive rejects cross-sample attribution, duplicate posts, and missing prices", async () => {
  const recent = leaderboardSnapshot();
  const data = await Bun.file("examples/feeds-2022.json").json();
  const rows = Object.values(data.accounts)[0] as unknown[][];
  data.accounts = { [recent.accounts[0].handle]: rows };
  expect(() => feedArchive(recent, data)).toThrow("archived handle");
  data.accounts = { TestFeed: [...rows,rows[0]] };
  expect(() => feedArchive(recent, data)).toThrow("status");
  rows[0][2] = null;
  expect(() => feedArchive(recent, data)).toThrow("price observation");
});

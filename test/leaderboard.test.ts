import { expect, test } from "bun:test";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { emptyStore, loadStore, scoreAccounts } from "../src/scores.ts";

test("the expanded archive distinguishes watchlist, sample, checked and ranked accounts", () => {
  const { accounts, minimum, archive } = leaderboardSnapshot();
  const posts = accounts.flatMap(a => a.evidence);
  expect(archive).toBe(true);
  expect(minimum).toBe(10);
  expect(new Set(accounts.map(a => a.handle.toLowerCase())).size).toBe(119);
  expect(accounts.filter(a => a.evidence.length)).toHaveLength(59);
  expect(accounts.filter(a => a.checked)).toHaveLength(14);
  expect(accounts.some(a => a.rank || a.score !== undefined)).toBe(false);
  expect(posts).toHaveLength(618);
  expect(new Set(posts.map(p => p.key)).size).toBe(618);
  expect(posts.filter(p => p.receipt)).toHaveLength(4);
  expect(posts.filter(p => p.exclusion)).toHaveLength(2);
  expect(posts.filter(p => p.held || p.off)).toHaveLength(19);
  expect(accounts.reduce((n, a) => n + a.held, 0)).toBe(46);
  expect(accounts.reduce((n, a) => n + a.off, 0)).toBe(8);
  for (const a of accounts.filter(a => a.handle === "saylor" || a.handle === "IncomeSharks")) {
    expect(a.checked).toBe(0);
    expect(a.evidence.some(p => p.exclusion && !p.held)).toBe(true);
  }
  expect(scoreAccounts(loadStore("examples/kol-results.json")).filter(a => a.checkedPosts)).toHaveLength(12);
});

test("a custom report uses the standard ranks and only explicitly selected records", () => {
  const store = emptyStore();
  for (const handle of ["Alpha", "Beta", "Gamma"]) {
    for (let i = 0; i < 10; i++) {
      const key = String(100000 + Object.keys(store.posts).length);
      const id = handle.toLowerCase() + "/" + key;
      const miss = i === 1 && handle === "Gamma";
      store.posts[id] = {
        key, handle, held: miss ? 0 : 1, off: +miss, unknown: 0, opinion: 0, olderData: 0,
        checkedAt: "2026-12-14T02:00:00Z", hash: "do-not-export", receipt: "do-not-export",
        url: "https://example.org/do-not-export",
      };
      store.votes[id] = { "do-not-export": 1 };
    }
  }
  const report = leaderboardSnapshot(store);
  expect(report.archive).toBe(false);
  expect(report.accounts.map(a => a.rank)).toEqual([1, 1, 3]);
  expect(report.accounts[0].score).toBe(0.787);
  expect(JSON.stringify(report)).not.toContain("do-not-export");
});

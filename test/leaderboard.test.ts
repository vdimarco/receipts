import { expect, test } from "bun:test";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { emptyStore, loadStore, scoreAccounts } from "../src/scores.ts";

test("the expanded archive distinguishes watchlist, sample, checked and ranked accounts", () => {
  const { accounts, minimum, archive } = leaderboardSnapshot(undefined, false);
  const posts = accounts.flatMap(a => a.evidence);
  expect(archive).toBe(true);
  expect(minimum).toBe(10);
  expect(new Set(accounts.map(a => a.handle.toLowerCase())).size).toBe(119);
  expect(accounts.filter(a => a.evidence.length)).toHaveLength(59);
  expect(accounts.filter(a => a.checked)).toHaveLength(14);
  expect(accounts.some(a => a.reach)).toBe(false);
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

function pilotSample() {
  const account = (handle: string, start: number, count: number) => ({
    handle, name: "Test account", group: "Test group", private: "do-not-export",
    posts: Array.from({ length: count }, (_, i) => ({
      key: String(start + i), postedAt: "2026-12-15T01:00:00.000Z",
      held: 2, off: 0, olderData: 0, unknown: 0, opinion: 0, text: "do-not-export",
    })),
  });
  return {
    checkedAt: "2026-12-15T02:00:00Z",
    accounts: [account("defiignas", 100000, 7), account("PilotExample", 200000, 11)],
  };
}

test("pilot evidence merges by handle and uses the existing distinct-post ranking rules", () => {
  const sample = pilotSample();
  Object.assign(sample.accounts[1].posts[0], { off: 1, olderData: 1 });
  Object.assign(sample.accounts[1].posts[1], { held: 0, unknown: 1, opinion: 1 });
  const snapshot = leaderboardSnapshot(undefined, sample);
  expect(snapshot.archive).toBe(true);
  expect(snapshot.accounts).toHaveLength(120);
  const existing = snapshot.accounts.find(a => a.handle === "DefiIgnas")!;
  expect(existing).toMatchObject({ checked: 10, clean: 10, rank: 1, score: 0.787 });
  expect(existing.evidence).toHaveLength(39);
  expect(existing.evidence[0].date).toBe("2026-12-15");
  const added = snapshot.accounts.find(a => a.handle === "PilotExample")!;
  expect(added).toMatchObject({ checked: 10, clean: 9, rank: 2, off: 1, olderData: 1, unknown: 1, opinion: 1 });
  expect(added.evidence).toHaveLength(11);
  expect(JSON.stringify(snapshot)).not.toContain("do-not-export");
  sample.accounts[1].posts.pop();
  expect(leaderboardSnapshot(undefined, sample).accounts.find(a => a.handle === "PilotExample")?.rank).toBeUndefined();
});

test("pilot IDs cannot duplicate the study, saved receipts, or each other under a different handle", () => {
  const archive = leaderboardSnapshot(undefined, false).accounts.flatMap(a => a.evidence);
  const sample = pilotSample();
  for (const key of [archive.find(p => !p.receipt)!.key, archive.find(p => p.receipt)!.key, sample.accounts[0].posts[0].key]) {
    sample.accounts[1].posts[0].key = key;
    expect(() => leaderboardSnapshot(undefined, sample)).toThrow("Duplicate status ID");
  }
});

const audience = { followers: 100_000, asOf: "2026-12-15", source: "X", url: "https://x.com/pilotexample" };

test("later batches can complete a record, with independent audience evidence and globally distinct post IDs", () => {
  const pilot = pilotSample();
  const expansion = pilotSample();
  pilot.accounts[1].posts.splice(9);
  expansion.accounts.shift();
  expansion.accounts[0].handle = "PILOTEXAMPLE";
  expansion.accounts[0].posts = expansion.accounts[0].posts.slice(9, 10);
  const reach = { pilotexample: { ...audience, private: "do-not-export" } };
  const before = leaderboardSnapshot(undefined, { batches: [pilot], reach });
  const prior = before.accounts.find(a => a.handle === "PilotExample")!;
  expect(prior.reach).toEqual(audience);
  expect(prior.checked).toBe(9);
  expect(prior.rank).toBeUndefined();
  const batches = [pilot, expansion];
  const after = leaderboardSnapshot(undefined, { batches, reach });
  expect(after.accounts).toHaveLength(before.accounts.length);
  const added = after.accounts.find(a => a.handle === "PilotExample")!;
  expect(added).toMatchObject({ checked: 10, clean: 10, score: 0.787, rank: 1, reach: audience });
  expect(JSON.stringify(after)).not.toContain("do-not-export");
  const smaller = leaderboardSnapshot(undefined, { batches, reach: { pilotexample: { ...audience, followers: 99_999 } } });
  expect(smaller.accounts.find(a => a.handle === "PilotExample")).toMatchObject({ rank: 1, score: 0.787 });
  expansion.accounts[0].posts[0].key = pilot.accounts[0].posts[0].key;
  expect(() => leaderboardSnapshot(undefined, { batches, reach })).toThrow("Duplicate status ID");
});

test("audience metadata must cite the right profile with a valid date and count", () => {
  const batches = [pilotSample()];
  for (const change of [
    { followers: -1 }, { followers: 1.25 }, { followers: "100000" }, { followers: Number.MAX_SAFE_INTEGER + 1 },
    { asOf: "2026-02-29" }, { asOf: "2026-12-15T09:00:00Z" },
    { url: "javascript:alert(1)" }, { url: "https://x.com/OtherHandle" }, { url: "https://x.com/pilotexample?extra=1" },
    { source: "Unlisted" }, { source: "OffMedian" },
  ]) {
    const reach = { PilotExample: Object.assign({}, audience, change) };
    expect(() => leaderboardSnapshot(undefined, { batches, reach })).toThrow("Invalid reach record");
  }
  const reach = { PilotExample: audience, pilotexample: audience };
  expect(() => leaderboardSnapshot(undefined, { batches, reach })).toThrow("Invalid reach record");
});

test("invalid pilot records cannot enter the public board", () => {
  const sample = pilotSample();
  const row = sample.accounts[0].posts[0];
  for (const change of [
    { held: -1 }, { off: 0.5 }, { unknown: Number.MAX_SAFE_INTEGER + 1 }, { opinion: "2" },
    { olderData: 1 }, { key: "12345?x" }, { key: "012345" }, { key: 123456 },
    { postedAt: "2026-02-30T00:00:00Z" }, { postedAt: "2026-12-16T01:00:00Z" },
  ]) {
    const bad = pilotSample();
    bad.accounts[0].posts[0] = Object.assign({}, row, change);
    expect(() => leaderboardSnapshot(undefined, bad)).toThrow();
  }
  sample.accounts[1].handle = "DefiIgnas";
  expect(() => leaderboardSnapshot(undefined, sample)).toThrow("Duplicate pilot account");
  sample.accounts[1].handle = "@invalid";
  expect(() => leaderboardSnapshot(undefined, sample)).toThrow("Invalid pilot account");
  sample.checkedAt = "invalid";
  expect(() => leaderboardSnapshot(undefined, sample)).toThrow("Invalid pilot timestamp");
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
  expect(leaderboardSnapshot(store, pilotSample())).toEqual(report);
  const reach = { Alpha: { ...audience, url: "https://x.com/Alpha" } };
  expect(leaderboardSnapshot(store, { batches: [pilotSample()], reach })).toEqual(report);
  expect(report.accounts.some(a => a.reach)).toBe(false);
  expect(report.accounts.map(a => a.rank)).toEqual([1, 1, 3]);
  expect(report.accounts[0].score).toBe(0.787);
  expect(JSON.stringify(report)).not.toContain("do-not-export");
});

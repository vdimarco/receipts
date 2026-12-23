import { expect, test } from "bun:test";
import { assertCommunityDays, leaderboardSnapshot } from "../scripts/build-leaderboard.ts";

const proposed = (handle: string, postedAt: string, group = "Community review") => ({
  checkedAt: "2026-12-20T12:00:00.000Z",
  accounts: [{ handle, name: "", group, posts: [{
    key: String(BigInt(Date.parse(postedAt) - 1288834974657) << 22n),
    postedAt, held: 1, off: 0, unknown: 0, opinion: 0, olderData: 0,
  }] }],
});
const board = (...batches: ReturnType<typeof proposed>[]) => leaderboardSnapshot(undefined, { batches, reach: {} });

test("baseline misses reserve the author’s UTC day at staging and publication, in either batch order", () => {
  const prior = proposed("DailyFixture", "2026-12-10T23:15:00-04:00", "News");
  Object.assign(prior.accounts[0].posts[0], { held: 0, off: 1 });
  const next = proposed("DAILYfixture", "2026-12-11T21:00:00Z");
  const conflict = "already selected on dailyfixture/2026-12-11";
  expect(() => assertCommunityDays([next], board(prior).accounts)).toThrow(conflict);
  expect(() => board(prior, next)).toThrow(conflict);
  expect(() => board(next, prior)).toThrow(conflict);
  expect(() => board(prior, proposed("dailyfixture", "2026-12-10T22:00:00Z"),
    proposed("SomeoneElse", "2026-12-11T20:00:00Z"))).not.toThrow();
});

test("pre-existing multiple reports remain intact and unscored posts do not occupy a date", () => {
  const a = proposed("DailyFixture", "2026-12-11T01:00:00Z", "Archive");
  const b = proposed("DailyFixture", "2026-12-11T02:00:00Z", "Pilot");
  const unscored = proposed("DailyFixture", "2026-12-12T02:00:00Z", "News");
  Object.assign(unscored.accounts[0].posts[0], { held: 0, unknown: 1 });
  const next = proposed("DailyFixture", "2026-12-12T03:00:00Z");
  const account = board(a, b, unscored, next).accounts.find(a => a.handle === "DailyFixture")!;
  expect(account.checked).toBe(3);
  expect(account.evidence).toHaveLength(4);
  expect(() => board(a, b, proposed("DailyFixture", "2026-12-11T04:00:00Z"))).toThrow("already selected");
});

test("the pre-pilot receipts reserve dates but removed false matches do not", () => {
  const { accounts } = leaderboardSnapshot(undefined, false);
  const historical = accounts.flatMap(a => a.evidence.map(row => ({ ...row, handle: a.handle })));
  const receipt = historical.find(p => p.receipt && (p.held || p.off))!;
  const removed = historical.find(p => p.exclusion)!;
  const onDate = (p: typeof receipt) => proposed(p.handle, p.date + "T12:00:01Z");
  expect(() => board(onDate(receipt))).toThrow("already selected");
  expect(() => board(onDate(removed))).not.toThrow();
});

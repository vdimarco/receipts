import { expect, test } from "bun:test";
import { indexVersions, knownVersions, originalProgress } from "../src/edit-histories.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { reservedIds } from "../scripts/release.ts";

test("retained revisions cannot return as new posts, even for the uncaptured last version", () => {
  const ids = reservedIds();
  expect(knownVersions.size).toBe(37);
  expect(new Set(knownVersions.values()).size).toBe(18);
  for (const id of knownVersions.keys()) expect(ids.has(id)).toBeTrue();
  const board = leaderboardSnapshot().accounts;
  const counts = originalProgress(board);
  const raw = board.reduce((n,a) => n + a.checked, 0);
  expect([...counts.values()].reduce((n,v) => n+v,0)).toBe(raw-1);
  expect(counts.get("thebitcoinconf")).toBe(board.find(a => a.handle.toLowerCase() === "thebitcoinconf")!.checked - 1);
  expect(knownVersions.get("2090093206981554409")).toBe("2090098155278786900");
});

test("known edits count once irrespective of order, author case, observed misses or missing readings", () => {
  const a = "2090093206981554409", b = "2090097867956375959", c = "2090098155278786900";
  const rows = [{key:c},{key:b,off:1},{key:a,held:1}];
  for (const evidence of [rows, [...rows].reverse()]) {
    expect(originalProgress([{handle:"Same",checked:2,evidence}]).get("same")).toBe(1);
  }
  expect(() => originalProgress([{handle:"A",checked:1,evidence:[rows[1]]},
    {handle:"B",checked:0,evidence:[rows[0]]}])).toThrow("Inconsistent");
  for (const chains of [[[a]],[[a,b],[b,c]],[[b,a]],[[a,a]],[[a,"bad"]]])
    expect(() => indexVersions(chains)).toThrow("edit history");
});

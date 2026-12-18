import { decemberSnapshot } from "./december-snapshot.ts";
import { expect, test } from "bun:test";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { publicCsv } from "../scripts/publish-csv.ts";
import { emptyStore } from "../src/scores.ts";

function read(csv: string) {
  const [head, ...rows] = csv.trimEnd().split("\n").map(line => line.split(","));
  return rows.map(row => Object.fromEntries(head.map((key, idx) => [key, row[idx]])));
}

test("public CSVs tie every itemized reading to its post and account for saved counts separately", async () => {
  const data = publicCsv(leaderboardSnapshot());
  for (const file of ["posts", "figures"] as const) {
    expect(data[file]).toBe(await Bun.file(import.meta.dir + "/../site/" + file + ".csv").text());
  }
  const posts = read(data.posts), figures = read(data.figures);
  const byUrl = new Map(posts.map(p => [p.post_url, p]));
  expect(byUrl.size).toBe(posts.length);
  const ids = new Set(decemberSnapshot().accounts.flatMap(a => a.evidence.map(p => p.key)));
  const baseline = posts.filter(p => ids.has(p.post_url.split("/").pop()!));
  const original = figures.filter(p => ids.has(p.post_url.split("/").pop()!));
  expect(baseline).toHaveLength(1944);
  expect(baseline.filter(p => p.result === "clean")).toHaveLength(978);
  expect(baseline.filter(p => p.result === "has_miss")).toHaveLength(189);
  expect(baseline.filter(p => p.author_note === "saved_handle_only")).toHaveLength(91);
  expect(baseline.reduce((n, p) => n + Number(p.outside_tolerance), 0)).toBe(206);
  for (const [kind, count, checks] of [["counts_only", 15, 17], ["receipt", 4, 37], ["itemized", 1148, 1415]] as const) {
    const group = baseline.filter(p => p.evidence === kind);
    expect(group).toHaveLength(count);
    expect(group.reduce((n, p) => n + Number(p.checked_figures), 0)).toBe(checks);
  }
  expect(original).toHaveLength(1415);
  expect(original.filter(f => f.direction !== "eq")).toHaveLength(994);
  expect(original.filter(f => f.margin_only === "1")).toHaveLength(361);
  const held = new Map<string, number>();
  for (const f of figures) {
    expect(byUrl.get(f.post_url)?.evidence).toBe("itemized");
    expect(Date.parse(f.observed_at_utc)).toBeLessThanOrEqual(Date.parse(f.posted_at_utc));
    held.set(f.post_url, (held.get(f.post_url) ?? 0) + Number(f.within_tolerance));
  }
  for (const p of posts) if (p.evidence === "itemized") expect(held.get(p.post_url)).toBe(Number(p.within_tolerance));
});

test("local reports are excluded from public exports", () => {
  expect(() => publicCsv(leaderboardSnapshot(emptyStore()))).toThrow("public snapshot");
});

import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { publicSummary, renderSummary } from "../scripts/publish-summary.ts";
import { feedArchive } from "../scripts/feed-archive.ts";
import { publicCsv } from "../scripts/publish-csv.ts";

const home = readFileSync("site/index.html", "utf8");
const board = readFileSync("site/leaderboard.html", "utf8");

test("generated current counts reconcile to the post ledger and itemized figures only", () => {
  const snapshot = leaderboardSnapshot();
  const current = publicSummary(snapshot);
  const csv = publicCsv(snapshot);
  const records = csv.posts.trimEnd().split("\n").slice(1).map(r => r.split(","));
  const checks = csv.figures.trimEnd().split("\n").slice(1).map(r => r.split(","));
  expect(current.scanned).toBe(new Set(records.map(r => r[3])).size);
  expect(current.checked).toBe(records.filter(r => Number(r[7]) > 0).length);
  expect(current.missed).toBe(records.filter(r => r[6] === "has_miss").length);
  expect(current.ranked).toBe(new Set(records.filter(r => r[2]).map(r => r[1])).size);
  expect(current.itemized).toBe(checks.length);
  expect(current.directional).toBe(checks.filter(r => r[4] !== "eq").length);
  expect(current.margin).toBe(checks.filter(r => r[11] === "1").length);
  expect(current.figures).toBe(current.itemized + current.inCounts + current.onReceipts);
  expect(renderSummary(home,current,"home")).toBe(home);
  expect(renderSummary(board,current,"board")).toBe(board);
  expect(() => publicSummary(feedArchive(snapshot))).toThrow("current sample");
  expect(() => publicSummary({...snapshot,archive:false})).toThrow("current sample");
  expect(() => renderSummary(board.replace('data-stat="margin"','class="unchanged"'),current,"board")).toThrow("Missing public metric");
  expect(() => renderSummary(home.replace('data-stat="held"','data-stat="typo"'),current,"home")).toThrow("Unknown public metric");
  snapshot.accounts[0].checked++;
  expect(() => publicSummary(snapshot)).toThrow("disagree");
});

test("a later publication containing a miss updates the public figures and leaves the recorded demo unchanged", () => {
  const snapshot = leaderboardSnapshot(), start = publicSummary(snapshot);
  const author = snapshot.accounts.find(a => a.checked === 1)!;
  const record = author.evidence.find(p => p.held || p.off)!;
  author.evidence.push({ ...record, key:"1900000000000000001", held:0, off:1, receipt:undefined, checks:undefined });
  author.checked++;
  author.off++;
  snapshot.asOf = "2027-01-01T00:03:01.000Z";
  const current = publicSummary(snapshot);
  const next = renderSummary(home,current,"home");
  expect(current.missed).toBe(start.missed+1);
  expect(current.checked).toBe(start.checked+1);
  expect(current.off).toBe(start.off+1);
  expect(current.ranked).toBe(start.ranked);
  expect(next).toContain('data-stat="asOf">1 Jan 2027');
  expect(next).toContain('data-stat="checked">'+current.checked.toLocaleString("en-US"));
  expect(next).toContain("grid-template-columns: " + current.held + "fr " + current.off + "fr");
  expect(next.split('id="demo"')[1].split("</section>")[0]).toEqual(home.split('id="demo"')[1].split("</section>")[0]);
  expect(renderSummary(next,start,"home")).toBe(home);
});

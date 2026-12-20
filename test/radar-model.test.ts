import { originalProgress } from "../src/edit-histories.ts";
import { expect, test } from "bun:test";
import { roster } from "../scripts/live.ts";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { auditPolicy, priorCommunity } from "../scripts/release.ts";
import "../extension/radar-model.js";
import "../extension/radar-roster.js";
import "../site/archive-index.js";

interface Lead { handle: string; id: string | null; url: string; seenAt: string }
interface Profile { handle: string; checked: number; archive: number; followers?: number }
interface Snapshot { minimum: number; accounts: Profile[]; ids: string[]; days?: [string, string[]][] }
declare const ReceiptsRadar: {
  newDates(groups: { handle: string; posts: Lead[] }[], snapshot: Snapshot, now: number): {handle: string; posts: Lead[]}[];
  searchPlan(groups: { handle: string }[], page: number, period: number, now: number): {
    first: number; last: number; since: string; through: string; query: string;
  };
  merge(previous: unknown[], urls: string[], roster: string[], nowIso: string, snapshot?: Snapshot, includeTracked?: boolean): Lead[];
  group(rows: Lead[]): Array<{ handle: string; posts: Lead[]; seenAt: string }>;
  lists(rows: Lead[], roster: string[], snapshot: Snapshot): {
    saved: Lead[]; discovery: { handle: string; posts: Lead[] }[];
    watchlist: (Profile & { posts: Lead[]; needed: number })[];
  };
};
declare const receiptsRadarRoster: string[];
declare const receiptsRadarSnapshot: Snapshot;
declare const receiptsArchiveIndex: { ids: string[]; days: [string, string[]][] };
const { merge, group, lists } = ReceiptsRadar;
const first = "2026-12-14T20:00:00.000Z", last = "2026-12-15T20:00:00.000Z";
const id = (n: number) => String(1800000000000000000n + BigInt(n));
const url = (handle: string, n: number) => "https://x.com/" + handle + "/status/" + id(n);

test("date view keeps the earliest ID per author per uncovered UTC day without deleting other links", () => {
  const now = Date.parse("2026-12-20T00:00:00Z");
  const post = (handle: string, age: number, n = 0) => {
    const id = String(((BigInt(now - age) - 1288834974657n) << 22n) + BigInt(n));
    return { handle, id, url: "https://x.com/" + handle + "/status/" + id, seenAt: new Date(now).toISOString() };
  };
  const day = 86400000;
  const leads = [{ handle: "ABC", posts: [post("abc", 1), post("ABC", 0, 9), post("ABC", 0, 3),
    post("ABC", day * 364 + 1), post("abc", -1), post("ABC", day * 364)] },
    { handle: "other", posts: [post("other", 1, 5), post("other", 2000), post("other", day + 1)] },
    { handle: "empty", posts: [] }];
  const snapshot: Snapshot = { accounts: [], minimum: 10, ids: [], days: [["abc", ["2026-12-19"]]] };
  const original = JSON.stringify(leads);
  const fresh = ReceiptsRadar.newDates(leads, snapshot, now);
  expect(fresh.map(a => a.posts.map(p => p.id))).toEqual([
    [post("ABC", 0, 3).id, post("abc", day * 364).id],
    [post("other", 2000).id, post("other", day + 1).id],
  ]);
  expect(JSON.stringify(leads)).toBe(original);
});

test("search suggestions partition accounts and 13 completed four-week periods without overlap", () => {
  const groups = Array.from({ length: 538 }, (_, i) => ({ handle: "user" + i }));
  const now = Date.parse("2026-12-20T08:35:00Z");
  const plan = (page: number, period: number) => ReceiptsRadar.searchPlan(groups, page, period, now);
  for (const ticker of ["BTC","ETH","SOL","XRP","BNB","DOGE","$HYPE","SUI","$LINK","AVAX"])
    expect(plan(0, 0).query.split(/[^A-Z$]+/)).toContain(ticker);
  expect(plan(0, 0).since).toBe("2026-11-22");
  expect(plan(0, 0).through).toBe("2026-12-19");
  expect(plan(0, 12).since).toBe("2025-12-21");
  for (let i = 1; i < 13; i++) expect(plan(0, i).query).toContain("until:" + plan(0, i - 1).since);
  const authors = Array.from({ length: 108 }, (_, i) => plan(i, 0).query.match(/from:\w+/g)).flat();
  expect(authors).toEqual(groups.map(a => "from:" + a.handle));
  expect(plan(107, 0).last).toBe(538);
});

test("Radar reserves all published IDs and dates but measures progress on eligible originals", () => {
  expect(receiptsRadarRoster).toEqual(roster().map(h => h.toLowerCase()).sort());
  const { accounts, minimum } = leaderboardSnapshot();
  const { reviewProgress } = auditPolicy(originalProgress(accounts), [], priorCommunity());
  expect(receiptsRadarSnapshot.minimum).toBe(minimum);
  expect(receiptsRadarSnapshot.days).toEqual(receiptsArchiveIndex.days);
  expect(receiptsRadarSnapshot.ids).toEqual(receiptsArchiveIndex.ids);
  expect(receiptsRadarSnapshot.accounts).toEqual(accounts.map(a => ({
    handle: a.handle, checked: reviewProgress.get(a.handle.toLowerCase())!,
    archive: a.evidence.filter(p => p.archiveKind && (p.held || p.off)).length,
    ...(a.reach && { followers: a.reach.followers }),
  })));
  expect(merge([], [url("Saylor", 0), url("Cz_Binance", 1)], receiptsRadarRoster, first)).toEqual([]);
});

const snapshot: Snapshot = {
  minimum: 10, ids: [id(7)], accounts: [
    { handle: "Publisher", checked: 8, archive: 0 },
    { handle: "Announcer", checked: 9, archive: 2 },
    { handle: "Major", checked: 8, archive: 0, followers: 180000 },
    { handle: "Ranked", checked: 10, archive: 0 },
  ],
};
const known = snapshot.accounts.map(a => a.handle);

test("watchlist collection is opt-in, respects the threshold and keeps only unseen status IDs", () => {
  const urls = [url("Major", 1), url("major", 1), url("MAJOR", 2), "https://x.com/Publisher",
    url("Ranked", 3), url("NewName", 7), url("wire", 4)];
  expect(merge([], urls, known, first, snapshot).map(p => p.handle)).toEqual(["wire"]);
  const rows = merge([], urls, known, first, snapshot, true);
  expect(rows.map(r => r.id)).toEqual([id(4), id(2), id(1)]);
  expect(merge(rows, [url("Major", 5)], known, last, snapshot, false)).toEqual(rows);
  const more = merge(rows, [url("Major", 5), url("newname", 2)], known, last, snapshot, true);
  expect(more.map(r => r.id)).toEqual([id(5), id(4), id(1)]);
});

test("published checks alone determine watchlist order and progress, even with many local links", () => {
  const links = Array.from({ length: 12 }, (_, n) => url("publisher", n + 10));
  const rows = merge([], [...links, url("Wires", 2), url("Wires", 3)], known, first, snapshot, true);
  const { discovery, watchlist } = lists(rows, known, snapshot);
  expect(discovery.map(a => a.handle)).toEqual(["Wires"]);
  expect(watchlist.map(a => [a.handle, a.checked, a.needed, a.archive, a.posts.length])).toEqual([
    ["Announcer", 9, 1, 2, 0], ["Major", 8, 2, 0, 0], ["Publisher", 8, 2, 0, 12],
  ]);
});

test("updating the snapshot moves returning authors into the watchlist and retires ranked or published links", () => {
  const rows = merge([], [url("Publisher", 1), url("RANKED", 3), url("wire", 7), "https://x.com/Major"], [], first);
  const result = lists(rows, known, snapshot);
  expect(result.discovery).toEqual([]);
  expect(result.saved.map(p => p.id)).toEqual([id(1)]);
  expect(result.watchlist.find(a => a.handle === "Publisher")?.posts).toEqual(result.saved);
});

test("discoveries keep just canonical links, display handles and the original observation time", () => {
  const input = [url("Source_A", 1) + "?s=20#fragment", url("source_a", 1), url("Other", 2)];
  const rows = merge([], input, ["oTher"], first);
  expect(rows).toEqual([{ handle: "Source_A", id: id(1), url: url("Source_A", 1), seenAt: first }]);
  const again = merge([{ ...rows[0], text: "Must not be stored" }], [url("SOURCE_A", 1)], [], last);
  expect(again).toEqual(rows);
  expect(merge(again, [], ["source_a"], last)).toEqual([]);
  expect(merge([], [url("One", 3).replace("x.com", "twitter.com") + "/"], [], first)[0].url).toBe(url("One", 3));
});

test("conflicting author paths are discarded even across scans or when one author is tracked", () => {
  const real = url("Real", 1), other = url("Fake", 1);
  expect(merge([], [other, real, other], [], first)).toEqual([]);
  expect(merge([], [real, other], ["Real"], first)).toEqual([]);
  const rows = merge([], [real], [], first);
  expect(merge(rows, [other], [], last)).toEqual([]);
  expect(merge([{ ...rows[0], id: id(2) }, { ...rows[0], handle: "Fake" }], [], [], last)).toEqual([]);
});

test("only plausible status links are accepted", () => {
  const good = url("Test", 0);
  const bad = [url("i", 0), url("search", 1), url("h".repeat(16), 2), good.replace("x.com", "x.com.other.test"),
    good.replace("https:", "http:"), good + "/extra", good + " other words", good.replace("Test", "Fake/../Test"),
    good.replace(id(0), "0123456789012345"), good.replace(id(0), "123"), good.replace(id(0), "9999999999999999999")];
  expect(merge([], bad, [], first)).toEqual([]);
  expect(merge([], [good], [], "bad date")).toEqual([]);
});

test("candidate accounts use unique IDs, most distinct posts first then most recently seen", () => {
  const early = merge([], [url("Wires", 1), url("WIRES", 2), url("Earlier", 3)], [], first);
  const rows = merge(early, [url("Latest", 4), url("latest", 4)], [], last);
  const grouped = group([...rows, rows[0]]);
  expect(grouped.map(a => a.handle.toLowerCase())).toEqual(["wires", "latest", "earlier"]);
  expect(grouped[0].posts.map(p => p.id)).toEqual([id(2), id(1)]);
});

test("only the 2,000 newest distinct links are retained", () => {
  const old = merge([], [url("Older", 0)], [], first);
  const newest = merge(old, Array.from({ length: 2001 }, (_, i) => url("Wire", i + 1)), [], last);
  expect(newest).toHaveLength(2000);
  expect(newest[0].id).toBe(id(2001));
  expect(newest.at(-1)?.id).toBe(id(2));
});

test("profile-only cards create one lead per handle and never count as posts", () => {
  const profile = "https://x.com/Wire_News";
  const rows = merge([], [profile, profile.toLowerCase(), "https://x.com/KnOwN"], ["known"], first);
  expect(rows).toEqual([{ handle: "Wire_News", id: null, url: profile, seenAt: first }]);
  expect(merge(rows, [profile], [], last)).toEqual(rows);
  const next = merge(rows, ["https://x.com/Latest"], [], last);
  expect(group(next)).toEqual([
    { handle: "Latest", posts: [], seenAt: last },
    { handle: "Wire_News", posts: [], seenAt: first },
  ]);
  expect(merge(next, [], ["latest", "wire_news"], last)).toEqual([]);
});

test("a status replaces the same author's profile regardless of arrival order", () => {
  const profile = "https://x.com/Wire_News";
  const status = url("wire_NEWS", 4);
  const early = merge([], [profile], [], first);
  const upgraded = merge(early, [status, profile], [], last);
  expect(upgraded).toEqual([{ handle: "wire_NEWS", id: id(4), url: status, seenAt: last }]);
  const later = merge(merge([], [status], [], first), [profile, "https://x.com/Other"], [], last);
  expect(later).toHaveLength(2);
  expect(group(later).map(a => [a.handle, a.posts.length, a.seenAt])).toEqual([
    ["wire_NEWS", 1, first], ["Other", 0, last],
  ]);
});

test("profile discovery allows only canonical X profile links and validates saved rows", () => {
  const invalid = ["i", "home", "SEARCH", "settings", "notifications", "hashtag", "name?tracking=x", "name/status",
    "name/extra", "n".repeat(16), "name#bio", "name with space", "@name", "name%20", ""].map(h => "https://x.com/" + h);
  invalid.push("https://other.test/name", "https://x.com.evil.test/name", "https://twitter.com/name", "http://x.com/name");
  const rows = merge([], ["https://x.com/Wire"], [], first);
  expect(merge([{ ...rows[0], id: id(1) }, { ...rows[0], handle: "Fake" }], invalid, [], last)).toEqual([]);
});

test("the storage cap covers profiles and posts together", () => {
  const old = merge([], [url("Older", 1), "https://x.com/Other"], [], first);
  const rows = merge(old, Array.from({ length: 1999 }, (_, i) => "https://x.com/Wire" + i), [], last);
  expect(rows).toHaveLength(2000);
  expect(rows.filter(r => r.id === null)).toHaveLength(1999);
});

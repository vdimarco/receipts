import { knownVersions } from "../src/edit-histories.ts";
// The published snapshot reads only the checked-in examples and roster. Local
// score exports use an explicit path and a separate, ignored output directory.
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import community from "../examples/community-batches.json";
import { validatePublishedBatch } from "./community-validation.ts";
import { feedArchive } from "./feed-archive.ts";
import { publicSummary, renderReadme, renderSummary } from "./publish-summary.ts";
import { publicCsv } from "./publish-csv.ts";
import { join } from "node:path";
import { EXAMPLES, exampleStore } from "../src/example-scores.ts";
import { parsePosts } from "../src/grade.ts";
import { loadStore, MIN_POSTS, parseStatusUrl, scoreAccounts, validHandle, type Store } from "../src/scores.ts";

type Profile = { handle: string; name: string; group: string };
type Comparison = {
  source?: string;
  token: string; kind: "price" | "market_cap" | "change" | "volume"; cmp: "eq" | "gte" | "lte"; window?: string;
  value: number; actual: number; at: string; match: boolean; reviewed?: boolean; shorthand?: boolean;
};
type Evidence = {
  archiveKind?: "post" | "comment";
  key: string; date?: string; held?: number; off?: number; olderData?: number;
  opinion?: number; unknown?: number; exclusion?: string; receipt?: string; postedAt?: string; checks?: Comparison[];
};
type PilotPost = {
  archiveKind?: "post" | "comment";
  key: string; postedAt: string; held: number; off: number;
  olderData: number; unknown: number; opinion: number; checks?: Comparison[];
};
type Pilot = { checkedAt: string; accounts: (Profile & { posts: PilotPost[] })[] };
type Reach = { followers: number; asOf: string; source: string; url: string };
type Publication = { batches: Pilot[]; reach: Record<string, Reach> };

// Adding reviewed evidence to the public sample requires an explicit
// manifest edit and code review. Files left in data/ never participate.
const additions: string[] = community;
if (!Array.isArray(additions) || new Set(additions).size !== additions.length ||
    additions.some(n => typeof n !== "string" || !/^community-[0-9]{8}-[0-9]{2}$/.test(n))) {
  throw new Error("Invalid community batch manifest");
}
export const BOARD_BATCHES = ["pilot", "expansion", "radar", "supplement", "financial", ...additions];

// At staging the snapshot is the existing board. During the build it also
// contains the proposed rows, so distinguish a row from another post that day.
export function assertCommunityDays(batches: Pilot[], accounts: { handle: string; evidence: Evidence[] }[] = []) {
  const days = new Map<string, string>();
  for (const batch of batches) {
    for (const account of batch.accounts) {
      if (account.group !== "Community review") continue;
      for (const row of account.posts) {
        if (!row.held && !row.off) continue;
        const date = timestamp(row.postedAt).slice(0, 10);
        const key = account.handle.toLowerCase() + "/" + date;
        if (days.has(key)) throw new Error("Community report already selected on " + key);
        days.set(key, row.key);
      }
    }
  }
  if (!days.size) return;
  for (const account of accounts) {
    const author = account.handle.toLowerCase();
    for (const row of account.evidence) {
      if (row.exclusion || (!row.held && !row.off)) continue;
      if (!row.date) throw new Error("Missing date on checked evidence " + row.key);
      const key = author + "/" + row.date;
      const candidate = days.get(key);
      if (candidate !== undefined && candidate !== row.key)
        throw new Error("Community report already selected on " + key);
    }
  }
}

function publication(input?: Pilot | Publication | false): Publication {
  if (input === false) return { batches: [], reach: {} };
  if (input) return "batches" in input ? input : { batches: [input], reach: {} };
  const reserved = new Set(knownVersions.keys());
  if (additions.length) {
    for (const row of JSON.parse(readFileSync("examples/forecast-observations.json", "utf8")).checks) reserved.add(row.id);
    const feeds = JSON.parse(readFileSync("examples/feeds-2022.json", "utf8"));
    for (const rows of Object.values(feeds.accounts) as [string, ...number[]][][]) {
      for (const [key] of rows) reserved.add(key);
    }
  }
  return {
    batches: BOARD_BATCHES.map(name => {
      const data = JSON.parse(readFileSync(`examples/${name}-counts.json`, "utf8"));
      return name.startsWith("community-") ? validatePublishedBatch(name, data, reserved) : data;
    }),
    reach: JSON.parse(readFileSync("examples/board-reach.json", "utf8")),
  };
}

// Require the named source's public profile for this exact handle, with no query parameters.
const sources = new Map([
  ["X", "https://x.com/"],
  ["TopKOLs", "https://topkols.com/kol/"],
  ["OffMedian", "https://offmedian.com/kol/"],
]);

function reachByHandle(data: Record<string, Reach>) {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid reach records");
  const result = new Map<string, Reach>();
  for (const [handle, record] of Object.entries(data)) {
    const id = handle.toLowerCase();
    const { followers, asOf, source, url } = record ?? {};
    const base = sources.get(source);
    if (!validHandle(handle) || result.has(id) || !Number.isSafeInteger(followers) || followers < 0 ||
        typeof asOf !== "string" || !/^\d{4}-\d\d-\d\d$/.test(asOf) || !Number.isFinite(Date.parse(asOf)) ||
        new Date(asOf).toISOString().slice(0, 10) !== asOf || !base || typeof url !== "string" ||
        url.toLowerCase() !== base + id) {
      throw new Error("Invalid reach record for " + handle);
    }
    result.set(id, { followers, asOf, source, url });
  }
  return result;
}

const exclusions = new Map([
  ["saylor/2125574561735520444", "One-year move misread as a daily change"],
  ["incomesharks/2127805623014461706", "Fund ticker misread as a crypto asset"],
]);

function roster() {
  const list: Profile[] = [];
  let group = "People and analysts";
  for (const line of readFileSync("accounts/crypto-kols.txt", "utf8").split(/\r?\n/)) {
    if (line.startsWith("# News,")) group = "News and data";
    if (!line || line.startsWith("#")) continue;
    const [handle, name] = line.split("|").map(v => v.trim());
    if (!validHandle(handle) || !name) throw new Error("Invalid watchlist entry");
    list.push({ handle, name, group });
  }
  return list;
}

// Reject impossible calendar dates that Date.parse would otherwise roll into the next month.
function timestamp(iso: string) {
  if (typeof iso !== "string" || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(iso)
    || !Number.isFinite(Date.parse(iso)) || new Date(iso.slice(0, 10)).toISOString().slice(0, 10) !== iso.slice(0, 10)) {
    throw new Error("Invalid pilot timestamp");
  }
  return new Date(iso).toISOString();
}

/** Pass false to reproduce the pre-pilot archive. Local reports never load public batches or audience data. */
export function leaderboardSnapshot(local?: Store, input?: Pilot | Publication | false) {
  const profiles = new Map<string, Profile & { evidence: Evidence[] }>();
  const { batches, reach } = publication(local ? false : input);
  const audience = reachByHandle(reach);
  const byId = new Map<string, Evidence>();
  const add = (profile: Profile) => {
    const id = profile.handle.toLowerCase();
    if (!profiles.has(id)) profiles.set(id, { ...profile, evidence: [] });
    return profiles.get(id)!;
  };
  const store = local ?? loadStore("examples/kol-results.json");
  const receipts = new Map<string, string>();
  if (!local) {
    const statuses = new Set<string>();
    const reserve = (key: string) => {
      if (statuses.has(key)) throw new Error("Duplicate status ID " + key);
      statuses.add(key);
    };
    roster().forEach(add);
    const batch = parsePosts(readFileSync("examples/kol-posts.jsonl", "utf8"));
    if (batch.skipped) throw new Error("Unexpected skipped posts in the archive");
    for (const post of batch.posts) {
      const { handle, id } = parseStatusUrl(post.url)!;
      reserve(id);
      const evidence = { key: id, date: post.postedAt?.slice(0, 10) };
      add({ handle, name: "", group: "Archive" }).evidence.push(evidence);
      byId.set(handle.toLowerCase() + "/" + id, evidence);
    }
    // Keep the historical study as published. Only the expanded board
    // removes the two documented false matches, without rescoring other posts.
    for (const key of exclusions.keys()) {
      const post = store.posts[key];
      if (post?.held !== 1 || post.off) throw new Error("Review changed historical result " + key);
      post.held = 0;
    }
    const samples = exampleStore().store.posts;
    for (const [id, post] of Object.entries(samples)) {
      reserve(post.key);
      store.posts[id] = post;
    }
    for (const [name, url] of Object.entries(EXAMPLES)) {
      const status = parseStatusUrl(url)!;
      receipts.set(status.id, name);
    }
    // Handles can recur in later batches. Status IDs must be unique across the entire archive.
    for (const data of batches) {
      if (!Array.isArray(data?.accounts)) throw new Error("Invalid pilot accounts");
      const checkedAt = timestamp(data.checkedAt);
      const handles = new Set<string>();
      for (const account of data.accounts) {
        const { handle, name, group, posts } = account ?? {};
        if (!validHandle(handle) || typeof name !== "string" || typeof group !== "string" || !group.trim() || !Array.isArray(posts)) {
          throw new Error("Invalid pilot account");
        }
        const user = handle.toLowerCase();
        if (handles.has(user)) throw new Error("Duplicate pilot account " + handle);
        handles.add(user);
        const profile = add({ handle, name, group });
        for (const row of posts) {
          const { key, held, off, olderData, unknown, opinion } = row ?? {};
          if (typeof key !== "string" || key.startsWith("0") || parseStatusUrl(`https://x.com/${handle}/status/${key}`)?.id !== key) {
            throw new Error("Invalid pilot status ID");
          }
          reserve(key);
          const postedAt = timestamp(row.postedAt);
          if (postedAt > checkedAt) throw new Error("Pilot post after check " + key);
          if (![held, off, olderData, unknown, opinion].every(n => Number.isSafeInteger(n) && n >= 0) || olderData > off) {
            throw new Error("Invalid pilot counts for " + key);
          }
          const id = user + "/" + key;
          const checks = row.checks?.map(({token, kind, cmp, window, value, actual, at, match, reviewed, shorthand, source}) =>
            ({token, kind, cmp, window, value, actual, at, match, reviewed, shorthand, source}));
          if (checks && (checks.length !== held + off || checks.filter(c => c.match).length !== held)) {
            throw new Error("Inconsistent pilot evidence " + key);
          }
          const evidence = { key, date: postedAt.slice(0, 10), postedAt: checks ? postedAt : undefined,
            checks, archiveKind: row.archiveKind };
          profile.evidence.push(evidence);
          byId.set(id, evidence);
          store.posts[id] = { handle, key, postedAt, checkedAt, held, off, olderData, unknown, opinion };
        }
      }
    }
  }

  for (const [id, post] of Object.entries(store.posts)) {
    let evidence = byId.get(id);
    if (!evidence) {
      if (!local && !receipts.has(post.key)) throw new Error("Missing archived post " + id);
      const profile = add({ handle: post.handle, name: "", group: local ? "Saved checks" : "Receipt examples" });
      evidence = { key: post.key, date: post.postedAt?.slice(0, 10) };
      profile.evidence.push(evidence);
    }
    Object.assign(evidence, {
      held: post.held, off: post.off, olderData: post.olderData, unknown: post.unknown,
      opinion: post.opinion, exclusion: local ? undefined : exclusions.get(id), receipt: receipts.get(post.key),
    });
  }
  const scores = new Map(scoreAccounts(store).map(a => [a.handle.toLowerCase(), a]));
  const accounts = [...profiles.entries()].map(([key, profile]) => {
    const score = scores.get(key);
    profile.evidence.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || b.key.localeCompare(a.key));
    return { ...profile, reach: audience.get(key), checked: score?.checkedPosts ?? 0, clean: score?.cleanPosts ?? 0,
      held: score?.held ?? 0, off: score?.off ?? 0, olderData: score?.olderData ?? 0,
      unknown: score?.unknown ?? 0, opinion: score?.opinion ?? 0, rank: score?.rank, score: score?.rankScore };
  });
  // validatePublishedBatch requires approval for every community batch except
  // the digest-pinned historical ones. Their dates still block new additions.
  // Explicit fixture batches have no manifest and get no historical exemption.
  assertCommunityDays(input ? batches : batches.filter(b => "approval" in b), accounts);
  const asOf = batches.map(b => timestamp(b.checkedAt)).sort().at(-1);
  return { archive: !local, minimum: MIN_POSTS, accounts, ...(asOf ? { asOf } : {}) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length && (args[0] !== "--report" || args.length !== 2)) {
    throw new Error("Usage: bun run build:leaderboard [--report path/to/graded-scores.json]");
  }
  const snapshot = leaderboardSnapshot(args.length ? loadStore(args[1]) : undefined);
  let dir = "site";
  if (!snapshot.archive) {
    if (!snapshot.accounts.length) throw new Error("No saved checks found in " + args[1]);
    mkdirSync("out", { recursive: true });
    dir = mkdtempSync("out/leaderboard-");
    for (const name of ["leaderboard.html", "leaderboard.js", "leaderboard.css", "site.css", "brand.svg",
      "inter.woff2", "space-grotesk.woff2", "inter-LICENSE.txt", "space-grotesk-LICENSE.txt"]) {
      copyFileSync(join("site", name), join(dir, name));
    }
  }
  if (snapshot.archive) {
    const history = feedArchive(snapshot);
    const summary = publicSummary(snapshot);
    const readme = renderReadme(readFileSync("README.md", "utf8"), summary);
    const home = renderSummary(readFileSync(join(dir, "index.html"), "utf8"), summary, "home");
    const board = renderSummary(readFileSync(join(dir, "leaderboard.html"), "utf8"), summary, "board");
    const prices = publicCsv(history);
    writeFileSync(join(dir, "feeds-posts.csv"), prices.posts);
    writeFileSync(join(dir, "feeds-figures.csv"), prices.figures);
    const { posts, figures } = publicCsv(snapshot);
    writeFileSync(join(dir, "feed-data.js"), [
      "// Generated by bun run build:leaderboard. Historical cohorts are scored separately.",
      "const historicalFeeds = { archive: true, historical: true, minimum: " + history.minimum + ", accounts: [",
      history.accounts.map(a => "  " + JSON.stringify(a)).join(",\n"), "] };", "",
    ].join("\n"));
    writeFileSync("README.md", readme);
    writeFileSync(join(dir, "index.html"), home);
    writeFileSync(join(dir, "leaderboard.html"), board);
    writeFileSync(join(dir, "posts.csv"), posts);
    writeFileSync(join(dir, "figures.csv"), figures);
  }
  if (!snapshot.archive) writeFileSync(join(dir, "feed-data.js"), "const historicalFeeds = null;\n");
  const { archive, minimum, accounts } = snapshot;
  const rows = accounts.map(a => "  " + JSON.stringify(a)).join(",\n");
  writeFileSync(join(dir, "leaderboard-data.js"), [
    "// Generated by bun run build:leaderboard. Public handles, audience counts, status IDs and market comparisons.",
    `const leaderboardData = { archive: ${archive}, minimum: ${minimum}, accounts: [`, rows, "] };", "",
  ].join("\n"));
  console.log(`${accounts.length} accounts · ${dir}/leaderboard.html`);
}

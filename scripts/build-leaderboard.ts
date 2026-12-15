// The published snapshot reads only the checked-in examples and roster. Local
// score exports use an explicit path and a separate, ignored output directory.
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLES, exampleStore } from "../src/example-scores.ts";
import { parsePosts } from "../src/grade.ts";
import { loadStore, MIN_POSTS, parseStatusUrl, scoreAccounts, validHandle, type Store } from "../src/scores.ts";

type Profile = { handle: string; name: string; group: string };
type Evidence = {
  key: string; date?: string; held?: number; off?: number; olderData?: number;
  opinion?: number; unknown?: number; exclusion?: string; receipt?: string;
};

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

/** Publish counts and public status IDs only. Never export votes, hashes, text or arbitrary URLs. */
export function leaderboardSnapshot(local?: Store) {
  const profiles = new Map<string, Profile & { evidence: Evidence[] }>();
  const byId = new Map<string, Evidence>();
  const add = (profile: Profile) => {
    const id = profile.handle.toLowerCase();
    if (!profiles.has(id)) profiles.set(id, { ...profile, evidence: [] });
    return profiles.get(id)!;
  };
  const store = local ?? loadStore("examples/kol-results.json");
  const receipts = new Map<string, string>();
  if (!local) {
    roster().forEach(add);
    const batch = parsePosts(readFileSync("examples/kol-posts.jsonl", "utf8"));
    if (batch.skipped) throw new Error("Unexpected skipped posts in the archive");
    for (const post of batch.posts) {
      const { handle, id } = parseStatusUrl(post.url)!;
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
      if (store.posts[id] || byId.has(id)) throw new Error("Duplicate archived post " + id);
      store.posts[id] = post;
    }
    for (const [name, url] of Object.entries(EXAMPLES)) {
      const status = parseStatusUrl(url)!;
      receipts.set(status.id, name);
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
    return { ...profile, checked: score?.checkedPosts ?? 0, clean: score?.cleanPosts ?? 0,
      held: score?.held ?? 0, off: score?.off ?? 0, olderData: score?.olderData ?? 0,
      unknown: score?.unknown ?? 0, opinion: score?.opinion ?? 0, rank: score?.rank, score: score?.rankScore };
  });
  return { archive: !local, minimum: MIN_POSTS, accounts };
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
  const { archive, minimum, accounts } = snapshot;
  const rows = accounts.map(a => "  " + JSON.stringify(a)).join(",\n");
  writeFileSync(join(dir, "leaderboard-data.js"), [
    "// Generated by bun run build:leaderboard. Contains public handles, status IDs and counts.",
    `const leaderboardData = { archive: ${archive}, minimum: ${minimum}, accounts: [`, rows, "] };", "",
  ].join("\n"));
  console.log(`${accounts.length} accounts · ${dir}/leaderboard.html`);
}

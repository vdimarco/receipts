import { ContributionInbox, inboxPath } from "../src/contributions.ts";
import { loadMarkets } from "./review-markets.ts";
import { ReviewQueue } from "../src/review.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";
import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";

export function openReview(path: string, signal: AbortSignal) {
  const { accounts } = leaderboardSnapshot();
  const published = new Set(accounts.flatMap(a => a.evidence.map(p => p.key)));
  const history = JSON.parse(readFileSync("examples/feeds-2022.json", "utf8"));
  for (const rows of Object.values(history.accounts) as [string, number, number, number][][]) {
    for (const [key] of rows) published.add(key);
  }
  const forecasts = JSON.parse(readFileSync("examples/forecast-observations.json", "utf8"));
  for (const row of forecasts.checks) published.add(row.id);
  const progress = new Map(accounts.filter(a => !a.rank).map(a => [a.handle.toLowerCase(), a.checked]));
  return new ReviewQueue({ path, signal, published, progress, library: loadMarkets(path) });
}

export function importLinks(contents: string) {
  const raw = contents.trim();
  if (!raw.startsWith("[")) return raw.split(/\s+/).filter(Boolean);
  let rows: unknown[];
  try { rows = JSON.parse(raw); }
  catch { throw new Error("Invalid Radar JSON. Supply an array of links or Radar records."); }
  return rows.map(row => typeof row === "string" ? row :
    (typeof row === "object" && row && "url" in row && typeof row.url === "string") ? row.url : "");
}

// Operator only. The public submit route deliberately never reveals whether a
// status ID was already present. Keep that detail local and return counts only.
export function importReport(inbox: ContributionInbox, path: string, links: string[], now = Date.now()) {
  const counts = { links: links.length, accepted: 0, duplicates: 0, invalid: 0, profiles: 0, conflicts: 0, full: 0 };
  const groups = new Map<string, { urls: Map<string, string>; count: number }>();
  for (const raw of links) {
    const link = raw.trim();
    const match = link.length <= 2048 &&
      /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(\w{1,15})(?:\/status\/([1-9]\d{14,19}))?\/?(?:[?#]\S*)?$/i.exec(link);
    if (!match || /^(i|home|search|explore)$/i.test(match[1])) { counts.invalid++; continue; }
    const [, handle, id] = match;
    if (!id) { counts.profiles++; continue; }
    const group = groups.get(id) ?? { urls: new Map<string, string>(), count: 0 };
    if (!group.urls.has(handle.toLowerCase())) group.urls.set(handle.toLowerCase(), "https://x.com/" + handle + "/status/" + id);
    group.count++;
    groups.set(id, group);
  }
  inbox.expire(now);
  const db = new Database(path, { readonly: true, strict: true });
  try {
    const lookup = db.query<{ handle: string | null }, [string]>("SELECT handle FROM suggestions WHERE id=?");
    for (const [id, { urls, count }] of groups) {
      const prior = lookup.get(id);
      const [first, other] = urls.values();
      const result = inbox.submit(first, now);
      if (result === "invalid") { counts.invalid += count; continue; }
      if (result === "full" && !prior) { counts.full += count; continue; }
      // A second attribution quarantines the ID, including its earlier checks.
      // The inbox still applies quarantine when it cannot accept another ID.
      if (other) inbox.submit(other, now);
      if (!lookup.get(id)?.handle) { counts.conflicts += count; continue; }
      const added = prior ? 0 : 1;
      counts.accepted += added;
      counts.duplicates += count - added;
    }
  } finally { db.close(); }
  return { ...counts, skipped: counts.links - counts.accepted };
}

if (import.meta.main) {
  const [action, input, ...extra] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || extra.length || (action === "import" ? !input : !!input || !["run", "status", "export"].includes(action))) {
    throw new Error("Usage: bun run review import public-links.txt | run | status | export");
  }
  const inbox = new ContributionInbox(path);
  try {
    if (action === "import") {
      const links = importLinks(readFileSync(input, "utf8"));
      console.log(JSON.stringify(importReport(inbox, path, links)));
    } else {
      const queue = openReview(path, new AbortController().signal);
      try {
        if (action === "run") console.log(await queue.run());
        else if (action === "status") console.log(JSON.stringify({ ...queue.counts(), quarantined: inbox.quarantined() }));
        else for (const row of queue.results()) console.log(JSON.stringify(row));
      } finally { queue.close(); }
    }
  } finally { inbox.close(); }
}

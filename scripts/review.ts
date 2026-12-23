import { knownVersions } from "../src/edit-histories.ts";
import { ContributionInbox, inboxPath, INTAKE_SOURCES, validIntakeSource } from "../src/contributions.ts";
import { loadMarkets } from "./review-markets.ts";
import { coveredDates, eligibleProgress } from "./release.ts";
import { ReviewQueue } from "../src/review.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";
import { readFileSync } from "node:fs";

export function openReview(path: string, signal: AbortSignal) {
  const { accounts } = leaderboardSnapshot();
  const published = new Set(accounts.flatMap(a => a.evidence.map(p => p.key)));
  for (const id of knownVersions.keys()) published.add(id);
  const history = JSON.parse(readFileSync("examples/feeds-2022.json", "utf8"));
  for (const rows of Object.values(history.accounts) as [string, number, number, number][][]) {
    for (const [key] of rows) published.add(key);
  }
  const forecasts = JSON.parse(readFileSync("examples/forecast-observations.json", "utf8"));
  for (const row of forecasts.checks) published.add(row.id);
  const progress = eligibleProgress(accounts);
  const publishedDays = new Map(coveredDates(accounts).map(([handle, dates]) => [handle, new Set(dates)]));
  // Binance's free minute archive settles clear price claims without a chart
  // request. RECEIPTS_BINANCE_ARCHIVE=off restores the CoinGecko-only path.
  const binance = process.env.RECEIPTS_BINANCE_ARCHIVE !== "off";
  return new ReviewQueue({ path, signal, published, progress, publishedDays, library: loadMarkets(path), binance });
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
export function importReport(inbox: ContributionInbox, _path: string, links: string[], now = Date.now(), source?: string) {
  if (source !== undefined && !validIntakeSource(source)) throw new Error("Invalid intake source");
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
  for (const { urls, count } of groups.values()) {
    const [first, other] = urls.values();
    const result = inbox.importLink(first, other, now, source);
    if (result === "invalid") { counts.invalid += count; continue; }
    if (result === "full") { counts.full += count; continue; }
    if (result === "conflict") { counts.conflicts += count; continue; }
    const added = result === "accepted" ? 1 : 0;
    counts.accepted += added;
    counts.duplicates += count - added;
  }
  return { ...counts, skipped: counts.links - counts.accepted };
}

if (import.meta.main) {
  const [action, input, source, ...extra] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || extra.length || (action === "import" ? !input || (source !== undefined && !validIntakeSource(source)) :
      action === "reconsider" ? !input || source !== undefined :
      input !== undefined || !["run", "status", "export"].includes(action))) {
    throw new Error("Usage: bun run review import public-links.txt [" + INTAKE_SOURCES.join("|") + "] | reconsider original-links.txt | run | status | export");
  }
  const inbox = new ContributionInbox(path);
  try {
    if (action === "import") {
      const links = importLinks(readFileSync(input, "utf8"));
      console.log(JSON.stringify(importReport(inbox, path, links, Date.now(), source)));
    } else {
      const queue = openReview(path, new AbortController().signal);
      try {
        if (action === "reconsider") {
          const urls = readFileSync(input!, "utf8").trim().split(/\s+/);
          const result = await queue.run(urls);
          if (!result) throw new Error("The worker is already running.");
          console.log(JSON.stringify({ requested: urls.length, ...result, ...queue.passMetrics }));
        } else if (action === "run") console.log(await queue.run());
        else if (action === "status") console.log(JSON.stringify({ ...queue.counts(), quarantined: inbox.quarantined() }));
        else for (const row of queue.results()) console.log(JSON.stringify(row));
      } finally { queue.close(); }
    }
  } finally { inbox.close(); }
}

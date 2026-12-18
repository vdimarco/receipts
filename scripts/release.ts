import { readFileSync, writeFileSync } from "node:fs";
import { reviewSheet } from "../src/release.ts";
import { validateCommunityBatch } from "./community-validation.ts";
import { assertPanel } from "../src/qa-panel.ts";
import { verifiedStage } from "../src/review-proof.ts";
import { inboxPath } from "../src/contributions.ts";
import { loadMarkets } from "./review-markets.ts";
import { assertCommunityDays, BOARD_BATCHES, leaderboardSnapshot } from "./build-leaderboard.ts";
import { feedArchive } from "./feed-archive.ts";

export function reservedIds() {
  const snapshot = leaderboardSnapshot();
  const archive = feedArchive(snapshot);
  const ids = new Set([...snapshot.accounts, ...archive.accounts].flatMap(a => a.evidence.map(e => e.key)));
  for (const r of JSON.parse(readFileSync("examples/forecast-observations.json", "utf8")).checks) ids.add(r.id);
  return ids;
}

if (import.meta.main) {
  const [action, exportPath, decisions, qaReport, output, ...rest] = Bun.argv.slice(2);
  if (!exportPath || !decisions || rest.length || !(action === "prepare" && !qaReport || action === "stage" && output)) {
    throw new Error("Usage: bun run release prepare export.jsonl review.json | stage export.jsonl review.json qa-report.json batch.json");
  }
  const rows = readFileSync(exportPath, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const ids = reservedIds();
  const data = action === "prepare" ? reviewSheet(rows, ids) : (() => {
    const path = inboxPath(process.env);
    if (!path) throw new Error("Use the original review inbox for staging.");
    const text = readFileSync(decisions, "utf8");
    assertPanel(JSON.parse(readFileSync(qaReport, "utf8")), text);
    return verifiedStage(path, rows, JSON.parse(text), loadMarkets(path), ids);
  })();
  if (!Array.isArray(data)) {
    const prior = BOARD_BATCHES.filter(n => n.startsWith("community-"))
      .map(n => JSON.parse(readFileSync("examples/" + n + "-counts.json", "utf8")));
    validateCommunityBatch(data, ids);
    assertCommunityDays([...prior, data]);
  }
  writeFileSync(output ?? decisions, JSON.stringify(data, null, 2) + "\n", {flag: "wx", mode: 0o600});
  console.log(Array.isArray(data) ? { awaitingDecisions: data.length } :
    { approved: data.provenance.reviewed - data.provenance.excluded, authors: data.accounts.length, published: false });
}

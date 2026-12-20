import { knownVersions, originalProgress } from "../src/edit-histories.ts";
import { readFileSync, writeFileSync } from "node:fs";
import aiOnly from "../examples/community-ai-only.json";
import { reviewSheet } from "../src/release.ts";
import { recordSample, validateCommunityBatch } from "./community-validation.ts";
import { assertPanel } from "../src/qa-panel.ts";
import { verifiedReview } from "../src/review-proof.ts";
import { approvalPlan, assertApproval } from "../src/batch-approval.ts";
import { inboxPath } from "../src/contributions.ts";
import { loadMarkets } from "./review-markets.ts";
import { assertCommunityDays, BOARD_BATCHES, leaderboardSnapshot } from "./build-leaderboard.ts";
import { feedArchive } from "./feed-archive.ts";

export function reservedIds() {
  const snapshot = leaderboardSnapshot();
  const archive = feedArchive(snapshot);
  const ids = new Set([...snapshot.accounts, ...archive.accounts].flatMap(a => a.evidence.map(e => e.key)));
  for (const id of knownVersions.keys()) ids.add(id);
  for (const r of JSON.parse(readFileSync("examples/forecast-observations.json", "utf8")).checks) ids.add(r.id);
  return ids;
}

// Use only the validated batches present in the current public manifest.
// The baseline and human-approved additions count in both scopes.
export function auditPolicy(progress: Map<string, number>, models: string[],
                            prior: {name: string; accounts: {handle: string; posts: unknown[]}[]}[]) {
  const reviewProgress = new Map(progress);
  for (const {name, accounts} of prior) {
    if (!Object.hasOwn(aiOnly, name)) continue;
    for (const account of accounts) {
      const handle = account.handle.toLowerCase();
      const n = (reviewProgress.get(handle) ?? 0) - account.posts.length;
      if (n < 0) throw new Error("Legacy contributions exceed the published count for " + handle);
      reviewProgress.set(handle, n);
    }
  }
  return { reviewProgress, inspectAll: models.some(m => m.startsWith("ollama:")) };
}

export function priorCommunity() {
  return BOARD_BATCHES.filter(n => n.startsWith("community-"))
    .map(name => ({ ...JSON.parse(readFileSync("examples/" + name + "-counts.json", "utf8")) as
      ReturnType<typeof verifiedReview>["batch"], name }));
}

// Radar, the review queue and growth all measure distance to the same floor.
export function eligibleProgress(accounts: Parameters<typeof originalProgress>[0]) {
  return auditPolicy(originalProgress(accounts), [], priorCommunity()).reviewProgress;
}

// Even a post outside the growth count occupies its published author-day.
export function coveredDates(accounts: ReturnType<typeof leaderboardSnapshot>["accounts"]) {
  return accounts.filter(a => a.checked).map(a => [
    a.handle.toLowerCase(),
    [...new Set(a.evidence.flatMap(p => (p.held || p.off) && p.date ? [p.date] : []))].sort(),
  ] as const);
}

if (import.meta.main) {
  const [action, exportPath, decisions, qaReport, next, final, ...rest] = Bun.argv.slice(2);
  if (!exportPath || !decisions || rest.length || !(action === "prepare" && !qaReport ||
    action === "audit" && qaReport && next?.endsWith(".html") && !final || action === "stage" && qaReport && next && final))
    throw new Error("Usage: release prepare export.jsonl review.json | audit export.jsonl decisions.json qa.json audit.html | stage export.jsonl decisions.json qa.json human-approval.json batch.json");
  const rows = readFileSync(exportPath, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const ids = reservedIds();
  const save = (file: string, text: string) => writeFileSync(file, text, {flag:"wx", mode:0o600});
  if (action === "prepare") {
    const sheet = reviewSheet(rows, ids);
    save(decisions, JSON.stringify(sheet, null, 2) + "\n");
    console.log({ awaitingDecisions: sheet.length });
  } else {
    const path = inboxPath(process.env);
    if (!path) throw new Error("Use the original review inbox for staging.");
    const text = readFileSync(decisions, "utf8"), report = readFileSync(qaReport, "utf8");
    const panel = JSON.parse(report);
    assertPanel(panel, text);
    const {batch, proof} = verifiedReview(path, rows, JSON.parse(text), loadMarkets(path), ids);
    const prior = priorCommunity();
    validateCommunityBatch(batch, ids);
    const { accounts } = leaderboardSnapshot();
    assertCommunityDays([batch], accounts);
    const progress = new Map(accounts.map(a => [a.handle.toLowerCase(), a.checked]));
    const { reviewProgress, inspectAll } = auditPolicy(originalProgress(accounts), panel.models, prior);
    const plan = approvalPlan(rows, text, report, proof, progress, reviewProgress, inspectAll);
    if (action === "audit") {
      const { reviewForm } = await import("./review-form.ts");
      save(next, reviewForm(plan.selected, ids, plan.proof, plan.audit));
      console.log({ awaitingHumanReview: plan.selected.length, proposed: plan.audit.proposed, published: false });
    } else {
      assertApproval(plan, JSON.parse(readFileSync(next, "utf8")));
      const approved = recordSample(batch, plan.expected.filter(d => d.decision === "include").length);
      validateCommunityBatch(approved, ids);
      save(final, JSON.stringify(approved, null, 2) + "\n");
      console.log({ approved: plan.audit.proposed, authors: batch.accounts.length, published: false });
    }
  }
}

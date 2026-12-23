// Private sign-off after model QA. A reviewer checks a fresh, blind sample.
// Nothing here signs for the reviewer or changes the public batch schema.
import { decisionsHash } from "./qa-panel.ts";
import { replayPins, type ReviewProof } from "./review-proof.ts";
import { reviewSheet } from "./release.ts";
import { MIN_POSTS } from "./scores.ts";

type Rows = Parameters<typeof reviewSheet>[0];
type Sheet = ReturnType<typeof reviewSheet>;
type Entry = Sheet[number];
const handle = (d: Entry) => d.url.split("/")[3].toLowerCase();
const day = (d: Entry) => handle(d) + "/" + d.postedAt.slice(0, 10);

export function approvalPlan(rows: Rows, sheetText: string, reportText: string, proof: ReviewProof,
                             progress: Map<string, number>, reviewProgress = progress, inspectAll = false) {
  // This runs only after the full sheet, model votes and live proof pass.
  const sheet: Sheet = JSON.parse(sheetText);
  const byURL = new Map(sheet.map(d => [d.url, d]));
  const included = sheet.filter(d => d.decision === "include");
  if (!included.length || included.some(d => d.marketViewed !== true))
    throw new Error("Every proposed inclusion needs a market review.");
  const additions = new Map<string, number>();
  for (const d of included) additions.set(handle(d), 1 + (additions.get(handle(d)) ?? 0));
  const qualifies = (d: Entry) => {
    const author = handle(d), added = additions.get(author) ?? 0;
    // A public rank may precede the first rank without the AI-only batches.
    return [progress, reviewProgress].some(counts => {
      const n = counts.get(author) ?? 0;
      return n < MIN_POSTS && n + added >= MIN_POSTS;
    });
  };
  // Status IDs alone determine order. A rerun or a different market result
  // cannot change the draw. Always inspect at least one post.
  const draw = included.map(d => ({ d, hash: decisionsHash(d.url.split("/")[5]) }))
    .sort((a,b) => a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0)
    .slice(0, Math.ceil(included.length / 20));
  const days = new Set(draw.map(({d}) => day(d)));
  const candidates = rows.filter(r => r.outcome === "review");
  const collisions = new Set(proof.sameAuthorDay.flat());
  for (const [i, row] of candidates.entries()) {
    const d = byURL.get(row.url)!;
    if (d.decision !== "include") continue;
    if (inspectAll || qualifies(d) || collisions.has(i+1) || row.checks.some(c => c.basis) ||
        proof.posts[i].figures.some(f => f.status === "corroborated")) days.add(day(d));
  }
  // Include all same-day alternatives, even the ones the panel held.
  const selected = candidates.filter(r => days.has(day(byURL.get(r.url)!)));
  const wanted = new Set(selected.map(r => r.url));
  const posts = proof.posts.filter(p => wanted.has(p.url));
  const keys = posts.map(p => [p.url, p.digest, replayPins(p), p.earlierOutsideSet]);
  const batch = decisionsHash(JSON.stringify(["human-review-v1", decisionsHash(sheetText), decisionsHash(reportText), keys]));
  const audit = { batch, proposed: included.length, excluded: sheet.length - included.length };
  return { audit, selected, proof: { ...proof, posts }, expected: selected.map(r => byURL.get(r.url)!) };
}

// A separate declaration covers every row for one author, including exclusions.
// The original panels stay intact. A full-batch signature cannot be repurposed
// for an individual author or vice versa.
export function authorPlan(author: string, rows: Rows, sheet: Sheet, parents: readonly string[], proof: ReviewProof) {
  if (!rows.length || !parents.length || sheet.length !== rows.length || proof.posts.length !== rows.length ||
      !sheet.some(d => d.decision === "include") || sheet.some((d, i) => handle(d) !== author ||
        d.url !== rows[i].url || d.url !== proof.posts[i].url || d.digest !== proof.posts[i].digest ||
        (d.decision === "include" && !d.marketViewed)))
    throw new Error("Incomplete author audit");
  const keys = proof.posts.map(p => [p.url, p.digest, replayPins(p), p.earlierOutsideSet]);
  const batch = decisionsHash(JSON.stringify(["human-author-v1", author, parents, keys]));
  const proposed = sheet.filter(d => d.decision === "include").length;
  const audit = { batch, author, proposed, excluded: sheet.length - proposed };
  return { audit, selected: rows, proof, expected: sheet };
}

export function assertApproval(plan: ReturnType<typeof approvalPlan>, record: unknown, now = Date.now()) {
  const r = record as { type: string; batch: string; reviewer: string; approvedAt: string; approved: boolean;
    decisions: (Entry & { replayPins?: string[]; earlierOutsideSet?: boolean })[] };
  if (r?.type !== "receipts-human-review-v1" || r.batch !== plan.audit.batch || r.approved !== true ||
      typeof r.reviewer !== "string" || !/^[A-Za-z0-9_.-]{2,48}$/.test(r.reviewer) ||
      !Number.isFinite(Date.parse(r.approvedAt)) || new Date(r.approvedAt).toISOString() !== r.approvedAt ||
      Date.parse(r.approvedAt) > now || !Array.isArray(r.decisions) || r.decisions.length !== plan.expected.length)
    throw new Error("Missing or stale human approval. Open a fresh batch audit.");
  for (const [i, d] of plan.expected.entries()) {
    const answer = r.decisions[i], post = plan.proof.posts[i];
    if (!answer || answer.url !== d.url || answer.digest !== d.digest || answer.postedAt !== d.postedAt ||
        JSON.stringify(answer.claims) !== JSON.stringify(d.claims) ||
        JSON.stringify(answer.replayPins) !== JSON.stringify(replayPins(post) ?? []) ||
        answer.earlierOutsideSet !== post.earlierOutsideSet || answer.decision !== d.decision ||
        Date.parse(r.approvedAt) < Date.parse(plan.selected[i].checkedAt) ||
        (d.sourceExcluded && (!answer.sourceExcluded || answer.marketViewed || answer.marketConfirmed)) ||
        (d.decision === "include" && (answer.sourceExcluded !== false || answer.authorConfirmed !== true ||
          answer.contextConfirmed !== true || answer.marketViewed !== true || answer.marketConfirmed !== true)))
      throw new Error("Human review disagrees or is incomplete. Resolve the batch and repeat QA.");
  }
}

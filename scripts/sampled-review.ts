// Fill a review sheet by rule and draw a random audit sample for a person.
// Usage: bun run review:sampled export.jsonl proof.json decisions.json audit.json [salt]
// The proof comes from `review:form --verify` for the same export. Posts the rule
// cannot settle stay "pending", so `release stage` refuses the set until a person
// decides them. The audit file lists the sampled posts and the salt that drew them.
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { reviewSheet } from "../src/release.ts";
import { replayPins, type ReviewProof } from "../src/review-proof.ts";
import { publicPost } from "../src/public-post.ts";
import { audited, judge, type Fetched } from "../src/sampled-review.ts";
import { reservedIds } from "./release.ts";

if (import.meta.main) {
  const [exportPath, proofPath, out, auditOut, given, ...rest] = Bun.argv.slice(2);
  if (!exportPath || !proofPath || !out || !auditOut || rest.length)
    throw new Error("Usage: bun run review:sampled export.jsonl proof.json decisions.json audit.json [salt]");
  const salt = given ?? randomBytes(16).toString("hex");
  const rows = readFileSync(exportPath, "utf8").split(/\r?\n/).filter(Boolean).map(l => JSON.parse(l));
  const proof: ReviewProof = JSON.parse(readFileSync(proofPath, "utf8"));
  const proofs = new Map(proof.posts.map(p => [p.url, p]));
  const sheet = reviewSheet(rows, reservedIds());
  const counts: Record<string, number> = {};
  const audit: { url: string; reason: string }[] = [];
  const texts: string[] = [];
  for (const d of sheet) {
    let post: Fetched;
    try {
      const p = await publicPost(d.url);
      post = { url: d.url, handle: p.handle, text: p.text };
      texts.push(JSON.stringify({ url: d.url, handle: p.handle, postedAt: d.postedAt, text: p.text }));
    } catch (e) { post = { url: d.url, error: String(e) }; }
    await Bun.sleep(1500); // stay well under the public embed endpoint's limits
    const p = proofs.get(d.url);
    const v = judge(d.url, d.claims, post, p);
    counts[v.decision] = (counts[v.decision] ?? 0) + 1;
    if (v.decision === "include") {
      Object.assign(d, { decision: "include", authorConfirmed: true, contextConfirmed: true,
        marketViewed: true, marketConfirmed: true });
      if (p!.figures.some(f => f.status === "corroborated")) Object.assign(d, { replayPins: replayPins(p!) });
      if (audited(d.digest, salt)) audit.push({ url: d.url, reason: v.reason });
    } else if (v.decision === "ambiguous") {
      Object.assign(d, { decision: "ambiguous", sourceExcluded: true });
    }
  }
  writeFileSync(out, JSON.stringify(sheet, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  writeFileSync(auditOut, JSON.stringify({ salt, rate: "1 in 20", posts: audit }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  // Post text for `review:qa`. Keep it private with the other review files.
  writeFileSync(out + ".posts.jsonl", texts.join("\n") + "\n", { flag: "wx", mode: 0o600 });
  console.log({ ...counts, audit: audit.length });
}

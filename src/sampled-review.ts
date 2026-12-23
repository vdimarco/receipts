// Rule-based first pass for the review sheet, with a random human audit sample.
// It only includes a post when every reason a person would hold it is ruled out
// mechanically: the fetched author matches the link, every figure in the text is
// one of the checked claims, the wording reports a level rather than hedging or
// predicting, and every claim replayed against its pinned chart. Anything else is
// held as "ambiguous" so a person can look at it. Nothing here touches staging:
// `release stage` still enforces one post per author per UTC day and the proofs.
import { createHash } from "node:crypto";
import { NONSPOT_AMOUNT } from "./claims.ts";

export type Claim = { token: string; kind: string; cmp: string; value: number; window?: string };
export type Fetched = { url: string; handle?: string; text?: string; error?: string };
export type ProofPost = { url: string; current: boolean; earlierOutsideSet: boolean;
  figures: { status: string }[] };

// Words that make a reported level approximate, conditional or forward-looking.
const HEDGE = /\b(around|about|near(?:ly)?|roughly|approx\w*|almost|nears|nearing|toward|towards|could|would|will|might|may|if|when|until|unless|target|predict\w*|forecast\w*|expect\w*|soon|next)\b|~|≈|\?/i;
// Context that implies its own unchecked number even when the number is not written as money.
const EXTRA = /\b(liquidat\w*|candles?|wiped|portfolio|asset rankings?|ranked #?\d+)\b/i;
const FIGURE = /\$?\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s?(k|thousand|m|mn|million|b|bn|billion|t|trillion)?(?![A-Za-z])\s?(%)?/gi;
const SCALE: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mn: 1e6, million: 1e6,
  b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 };

// Every money, percent or magnitude figure in the text, as a number.
export function figures(text: string) {
  const out: number[] = [];
  for (const m of text.matchAll(FIGURE)) {
    const [whole, digits, unit, pct] = m;
    const money = whole.trimStart().startsWith("$");
    if (!money && !unit && !pct) continue; // bare counts like "24 hours" or a year
    const scale = unit ? SCALE[unit.toLowerCase()] ?? 1 : 1;
    out.push(Number(digits.replace(/,/g, "")) * scale);
  }
  return out;
}

function same(a: number, b: number) { return Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * 1e-6); }

export type Verdict = { url: string; decision: "include" | "ambiguous" | "pending"; reason: string };

export function judge(url: string, claims: Claim[], post: Fetched | undefined, proof: ProofPost | undefined): Verdict {
  const handle = url.split("/")[3]?.toLowerCase();
  if (!post || post.error || !post.text) return { url, decision: "pending", reason: "post text unavailable" };
  if (post.handle?.toLowerCase() !== handle) return { url, decision: "pending", reason: "author does not match link" };
  if (!proof || !proof.current || proof.earlierOutsideSet)
    return { url, decision: "pending", reason: "no current market proof" };
  if (proof.figures.length !== claims.length || proof.figures.some(f => f.status !== "exact" && f.status !== "corroborated"))
    return { url, decision: "pending", reason: "market replay not exact or corroborated" };
  const text = post.text.replace(/https?:\/\/\S+/g, " ");
  // Previously exported claims may predate the current spot-price filter.
  if (NONSPOT_AMOUNT.test(text)) return { url, decision: "ambiguous", reason: "non-spot dollar amount" };
  if (HEDGE.test(text)) return { url, decision: "ambiguous", reason: "approximate, conditional or forward-looking wording" };
  if (EXTRA.test(text)) return { url, decision: "ambiguous", reason: "context with its own unchecked figure" };
  // "down 5%" is stored as -5, while the text holds 5. The parser already settled the direction.
  const claimed = claims.map(c => Math.abs(c.value));
  const extra = figures(text).filter(v => !claimed.some(c => same(v, c)));
  if (extra.length) return { url, decision: "ambiguous", reason: "unchecked figure " + extra[0] };
  if (claimed.some(c => !figures(text).some(v => same(v, c))))
    return { url, decision: "pending", reason: "claimed figure not found in text" };
  return { url, decision: "include", reason: "all figures checked, exact replay" };
}

// A stable 1-in-N audit draw per post. The salt is chosen per batch and recorded,
// so the sample can be reproduced but not steered by picking which posts to submit.
export function audited(digest: string, salt: string, rate = 20) {
  const h = createHash("sha256").update(salt + "\0" + digest).digest();
  return h.readUInt32BE(0) % rate === 0;
}

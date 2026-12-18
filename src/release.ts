// Offline boundary between untrusted suggestions and a public batch.
// No X requests, paid providers, private post text or score-store mutations.
import { createHash } from "node:crypto";
import { COLLECTION, COLLECTION_WITH_BINANCE, isBinanceSource, replayBinanceCheck, type Basis } from "./binance-review.ts";
import type { Claim, Window } from "./claims.ts";
import { PUBLIC_BASE, type History } from "./coingecko.ts";
import { fig } from "./fig.ts";
import { postedFromId } from "./grade.ts";
import { coins } from "./review.ts";
import { parseStatusUrl } from "./scores.ts";
import { verify } from "./verify.ts";

type Check = {
  token: string; kind: "price" | "market_cap" | "change" | "volume";
  cmp: "eq" | "lte" | "gte"; window?: Window; value: number; actual: number;
  at: string; match: boolean; source: { url: string; fetchedAt: string; responseSha256: string };
  /** Binance readings only: the USDC/USDT minute that shows USDT was near its peg. */
  basis?: Basis;
};
type Result = { url: string; outcome: string; checkedAt: string; checks: Check[] };
const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
const sourceReasons = new Set(["forecast", "promotion", "ambiguous", "attribution", "incomplete", "prior_copy"]);
const reasons = new Set(["duplicate", "outside_sample", ...sourceReasons]);
const hour = 3_600_000;

function timestamp(s: string) {
  const n = Date.parse(s);
  if (!Number.isFinite(n) || new Date(n).toISOString() !== s) throw new Error("Invalid evidence timestamp");
  return n;
}

function candidate(row: Result) {
  const parsed = parseStatusUrl(row.url);
  if (!parsed || row.url !== "https://x.com/" + parsed.handle + "/status/" + parsed.id ||
      parsed.id.startsWith("0") || !postedFromId(parsed.id)) throw new Error("Invalid public post URL");
  if (!Array.isArray(row.checks) || !row.checks.length || row.checks.length > 12) throw new Error("Invalid claim count");
  return { ...parsed, postedAt: postedFromId(parsed.id)! };
}

function replay(c: Check, posted: number, checked: number) {
  if (isBinanceSource(c.source?.url)) return replayBinanceCheck(c, posted, checked);
  if (c.basis !== undefined) throw new Error("Bad market source");
  const { token, kind, cmp, window, value, actual, at } = c;
  const coin = coins.get(token);
  const age = posted - timestamp(at);
  if (!coin || age < 0 || age > 2 * hour || !Number.isFinite(value) || !Number.isFinite(actual) ||
      !["eq", "gte", "lte"].includes(cmp) || (kind !== "change" && (value <= 0 || actual < 0 || (kind !== "volume" && actual === 0))) ||
      (kind === "change" ? !["24h", "7d", "30d"].includes(window ?? "") || cmp !== "eq" :
        kind === "volume" ? window !== "24h" : window !== undefined)) throw new Error("Bad claim or observation");
  const lookback = kind === "change" ? { "24h": 24, "7d": 168, "30d": 720 }[window!] * hour : 0;
  const { url, fetchedAt, responseSha256 } = c.source;
  const fetched = timestamp(fetchedAt);
  const prefix = PUBLIC_BASE + "/coins/" + coin + "/market_chart/range?vs_currency=usd&from=";
  const match = typeof url === "string" && url.startsWith(prefix) && /^(\d{10})&to=(\d{10})$/.exec(url.slice(prefix.length));
  if (!match || !/^[a-f0-9]{64}$/.test(responseSha256) || typeof responseSha256 !== "string" ||
      fetched > checked || fetched < posted || Number(match[1]) * 1000 > timestamp(at) - lookback ||
      (Number(match[2]) + 1) * 1000 <= posted || Number(match[2]) * 1000 > fetched) throw new Error("Bad market source");
  const claim: Claim = { kind, cmp, value, window, token: { ref: token, kind: "ticker", index: 0 }, raw: "", anchor: "", index: 0 };
  const observed = fig(token, actual, []);
  const history: History = { at };
  if (kind === "price") history.price = observed;
  else if (kind === "market_cap") history.marketCap = observed;
  else if (kind === "volume") history.volume24h = observed;
  else if (kind === "change") history.change = { [window!]: observed };
  else throw new Error("Unsupported metric");
  const v = verify(claim, { ref: token, id: coin, history }, true);
  if (!["off", "checks"].includes(v.status) || c.match !== (v.status === "checks")) throw new Error("Verdict mismatch");
  return { token, kind, cmp, window, value, actual, at, match: c.match, reviewed: true, source: url, fetchedAt, responseSha256 };
}

export function reviewSheet(results: Result[], reserved: Set<string>) {
  const seen = new Set<string>();
  return results.filter(r => r.outcome === "review").map(r => {
    const { id, postedAt } = candidate(r);
    if (seen.has(id) || reserved.has(id)) throw new Error("Duplicate, forecast or published ID " + id);
    seen.add(id);
    // First pass shows the claims and source, with the outcome and market value hidden.
    return { url: r.url, postedAt, digest: hash(r),
      claims: r.checks.map(({token, kind, cmp, window, value, source}) =>
        ({ token, kind, cmp, window, value, chart: source.url })),
      decision: "pending", sourceExcluded: false, marketViewed: false, authorConfirmed: false, contextConfirmed: false, marketConfirmed: false };
  });
}

export function stage(results: Result[], decisions: ReturnType<typeof reviewSheet>, reserved: Set<string>, now: Date) {
  const rows = results.filter(r => r.outcome === "review");
  const originals = reviewSheet(rows, reserved);
  if (!originals.length || !Array.isArray(decisions) || decisions.length !== rows.length) throw new Error("Incomplete review set");
  const seen = new Set<string>();
  const byURL = new Map(decisions.map(d => [d.url, d]));
  // Use status order, even for a reversed export or ties in millisecond time.
  // A generic skip or exclusion after looking at a miss cannot make the
  // next post from the same author on the same UTC date eligible.
  const first = new Map<string, bigint>();
  for (const original of originals) {
    const d = byURL.get(original.url);
    if (d && sourceReasons.has(d.decision) && d.sourceExcluded === true &&
        d.marketViewed === false && d.marketConfirmed === false) continue;
    const [, , , handle, , id] = original.url.split("/");
    const key = handle.toLowerCase() + "/" + original.postedAt.slice(0,10);
    if (!first.has(key) || BigInt(id) < first.get(key)!) first.set(key, BigInt(id));
  }
  const groups = new Map<string, { handle: string; name: string; group: string; posts: ReturnType<typeof approved>[] }>();
  function approved(r: Result) {
    const { id, postedAt } = candidate(r);
    const checked = timestamp(r.checkedAt);
    if (checked > now.getTime() || checked < timestamp(postedAt)) throw new Error("Invalid check time");
    const checks = r.checks.map(q => replay(q, timestamp(postedAt), checked));
    const held = checks.filter(c => c.match).length;
    return { key: id, postedAt, checks, held, off: checks.length - held, olderData: 0, unknown: 0, opinion: 0 };
  }
  for (const [index, original] of originals.entries()) {
    const d = byURL.get(original.url);
    if (!d || d.digest !== original.digest || d.postedAt !== original.postedAt || hash(d.claims) !== hash(original.claims)) {
      throw new Error("Evidence changed. Repeat the review.");
    }
    if (reasons.has(d.decision)) continue;
    if (d.decision !== "include" || d.authorConfirmed !== true || d.contextConfirmed !== true ||
        d.marketConfirmed !== true) throw new Error("Unresolved review for " + d.url);
    const {handle, postedAt, id} = candidate(rows[index]);
    const key = handle.toLowerCase();
    const day = key + "/" + postedAt.slice(0, 10);
    if (seen.has(day)) throw new Error("Select one original report per author per UTC day");
    if (d.sourceExcluded || first.get(day) !== BigInt(id))
      throw new Error("Review the earlier original before selecting a later report for " + day);
    seen.add(day);
    const group = groups.get(key) ?? { handle, name: "", group: "Community review", posts: [] };
    group.posts.push(approved(rows[index]));
    groups.set(key, group);
  }
  if (!groups.size) throw new Error("No approved posts");
  const accounts = [...groups.values()];
  const archive = accounts.some(a => a.posts.some(p => p.checks.some(c => "basis" in c)));
  return { checkedAt: now.toISOString(), provenance: { collection: archive ? COLLECTION_WITH_BINANCE : COLLECTION,
    reviewed: rows.length, excluded: rows.length - seen.size }, accounts };
}

export { replay as replayCommunityCheck };

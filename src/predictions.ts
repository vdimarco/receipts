// Time-bound price calls are separate from claims about the market at publication.
import { findTokens, num, type TokenRef } from "./claims.ts";
import type { History } from "./coingecko.ts";

export interface Prediction {
  token: TokenRef;
  target: number;
  direction: "up" | "down";
  /** "Above" and "below" exclude equality. A touch counts for "hit" and "to". */
  strict: boolean;
  deadline: string;
  index: number;
  anchor: string;
  raw: string;
}
type Target = Omit<Prediction, "deadline"> & { deadline: string | null };

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_GAP = 2 * HOUR;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Inclusive UTC deadlines. Never silently roll an invalid date or an expired call into next year. */
function expiry(horizon: string, post: Date): string | undefined {
  const relative = /^within (?:the next )?([1-9]\d{0,3})\s*(hours?|h|days?|d|weeks?|w)$/i.exec(horizon);
  if (relative) {
    const unit = relative[2][0].toLowerCase();
    const ms = post.getTime() + Number(relative[1]) * (unit === "h" ? HOUR : unit === "w" ? 7 * DAY : DAY);
    return new Date(ms).toISOString();
  }
  const when = /^(by|before) (.+?)(?: UTC)?$/i.exec(horizon);
  if (!when) return;
  const date = when[2].toLowerCase();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const named = /^(?:(?:the )?end of )?(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?: (\d{1,2})(?:st|nd|rd|th)?)?(?:,? (\d{4}))?$/.exec(date);
  const yearEnd = /^(?:the )?end of (20\d{2})$/.exec(date);
  let end: number;
  if (iso || named) {
    const year = iso ? +iso[1] : Number(named![3] ?? post.getUTCFullYear());
    const month = iso ? +iso[2] - 1 : MONTHS.indexOf(named![1].slice(0, 3));
    const day = iso?.[3] ?? named?.[2];
    const start = Date.UTC(year, month, Number(day ?? 1));
    const actual = new Date(start);
    if (actual.getUTCFullYear() !== year || actual.getUTCMonth() !== month) return;
    // "By December" means before December starts. "By December 1" includes that day.
    if (!day && date.includes("end of")) end = Date.UTC(year, month + 1, 1) - 1;
    else end = start + (day && when[1].toLowerCase() === "by" ? DAY : 0) - 1;
  } else if (yearEnd) {
    end = Date.UTC(+yearEnd[1] + 1, 0, 1) - 1;
  } else if (/^(?:eoy|year[- ]end|(?:the )?end of (?:the |this )?year|(?:the |this )?year ends)$/.test(date)) {
    end = Date.UTC(post.getUTCFullYear() + 1, 0, 1) - 1;
  } else return;
  return end > post.getTime() ? new Date(end).toISOString() : undefined;
}

// Anchor the whole sentence. Free text between the asset, target and horizon can change
// what is being predicted (market cap, ranges, conditions, someone else's past call).
const UP = /^(?:will (?:hit|reach|touch|rise to|climb to|rally to|(?:break |go |trade |be )?(?:above|over))|to|(?:price )?target(?: of)?|→)$/i;
const DOWN = /^will (?:drop to|fall to|dip to|crash to|(?:break |fall |drop |go |trade |be )?(?:below|under))$/i;
const PRICE = /^(\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(k|m|million|thousand)?)(?:\s+(.+))?$/i;

/** Include explicit undated targets for an exclusion note, never a verdict. */
export function parsePriceTargets(text: string, postedAt: Date): Target[] {
  if (!Number.isFinite(postedAt.getTime()) || /\b(?:if|unless|provided that|assuming|conditional on|predicted|called|said|previously|old call|previous forecast|polymarket|kalshi|market odds)\b/i.test(text)) return [];
  const targets: Target[] = [];
  // Don't end a sentence at "Dec." in "by Dec. 15". Preserve original offsets.
  const scan = text.replace(/\b(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\.(?=\s+\d)/gi, "$1 ")
    .replace(/(?<=\S)[\r\n]+(?=[ \t]*will\s)/gi, s => " ".repeat(s.length));
  for (const part of scan.matchAll(/.+?(?:(?<=[.!?])(?=\s)|$)/gm)) {
    if (part[0].includes("?")) continue;
    const raw = part[0].trim().replace(/[.!]+$/, "");
    const index = part.index + part[0].indexOf(raw);
    // The original demo archive stores only anchors, reconstructed as "Target $1,000 per $HYPE".
    const reversed = /^target (\$[\d,.]+[km]?) per (\$[a-z]\w+)$/i.exec(raw);
    const token = findTokens(raw)[0];
    if (!token || token.kind !== "ticker") continue;
    const lead = raw.slice(0, token.index).trim();
    if (!reversed && lead && !/^(?:(?:in my opinion,|i think|i predict|(?:my )?(?:prediction|forecast):)\s*)?#?$/i.test(lead)) continue;
    const body = reversed ? "target " + reversed[1] : raw.slice(token.index + token.len!).trim();
    const at = body.indexOf("$");
    if (at < 1) continue;
    const verb = body.slice(0, at).trim().replace(/:$/, "").trim().replace(/\s+/g, " ");
    if (!UP.test(verb) && !DOWN.test(verb)) continue;
    const match = PRICE.exec(body.slice(at));
    if (!match) continue;
    const [, anchor, amount, unit, horizon] = match;
    const target = num(amount, unit);
    if (!Number.isFinite(target) || target <= 0) continue;
    const deadline = horizon ? expiry(horizon.replace(/\s+/g, " "), postedAt) : null;
    if (deadline === undefined) continue;
    const direction = DOWN.test(verb) ? "down" : "up";
    const strict = /\b(?:above|over|under|below)\b/i.test(verb);
    targets.push({ token: { ...token, index: token.index + index }, target, direction, strict, deadline, index, anchor, raw: text.slice(index, index + raw.length) });
  }
  return targets;
}

export function parsePredictions(text: string, postedAt: Date): Prediction[] {
  return parsePriceTargets(text, postedAt).filter((t): t is Prediction => t.deadline !== null);
}

export interface PredictionObservation {
  at: string;
  price: number;
  role: "baseline" | "hit" | "closest" | "last";
  /** Position in the original CoinGecko prices array. */
  pointIndex: number;
}

export interface PredictionResult extends Pick<Prediction, "target" | "direction" | "deadline" | "index" | "anchor"> {
  token: string;
  status: "hit" | "miss" | "pending" | "inconclusive";
  text: string;
  sources: number[];
  sampleCount: number;
  observations: PredictionObservation[];
  observedAt?: string;
  observedPrice?: number;
}

export const FORECAST_REASONS = {
  hit: "CoinGecko recorded the target crossing before or at the deadline.",
  pending: "The window is still open. No crossing has been observed yet.",
  miss: "No sampled CoinGecko price reached the target by the deadline. Brief moves between samples can be missed.",
  unscorable: "No deadline was given.",
};

/** A hit needs a witnessed crossing. A miss also needs coverage through the deadline. */
export function evaluatePrediction(
  p: Prediction, postedAt: Date, now: Date, history?: Pick<History, "points" | "call" | "pointIndices">,
): PredictionResult {
  const start = postedAt.getTime(), end = Date.parse(p.deadline), asOf = now.getTime();
  const stop = Math.min(end, asOf);
  const observations: PredictionObservation[] = [];
  let sampleCount = 0;
  const result = (status: PredictionResult["status"], text: string): PredictionResult => {
    const observed = observations.find(o => o.role === "hit" || o.role === "closest") ?? observations.find(o => o.role === "last");
    return {
      token: "$" + p.token.ref, target: p.target, direction: p.direction, deadline: p.deadline, index: p.index, anchor: p.anchor,
      status, text, sources: history?.call === undefined ? [] : [history.call], sampleCount, observations,
      observedAt: observed?.at, observedPrice: observed?.price,
    };
  };
  if (!(start <= asOf && start < end && Number.isFinite(p.target) && p.target > 0)) {
    return result("inconclusive", "Invalid target or time window.");
  }
  const points = (history?.points ?? []).flatMap((point, i) => {
    if (!Array.isArray(point)) return [];
    const [ms, price] = point;
    if (!Number.isSafeInteger(ms) || ms < start - MAX_GAP || ms > stop || !Number.isFinite(price) || price <= 0) return [];
    return [{ ms, price, pointIndex: history?.pointIndices?.[i] ?? i }];
  }).sort((a, b) => a.ms - b.ms);
  type Point = typeof points[number];
  const keep = (point: Point, role: PredictionObservation["role"]) =>
    observations.push({ role, at: new Date(point.ms).toISOString(), price: point.price, pointIndex: point.pointIndex });
  const crosses = (price: number) => price === p.target ? !p.strict : p.direction === "up" ? price > p.target : price < p.target;
  const baseline = points.findLast(point => point.ms <= start);
  if (!baseline) return result("inconclusive", "No CoinGecko price within two hours at or before publication.");
  if (points.some((point, i) => i && point.ms === points[i - 1].ms && point.price !== points[i - 1].price)) {
    return result("inconclusive", "CoinGecko prices disagree at the same timestamp.");
  }
  keep(baseline, "baseline");
  if (crosses(baseline.price)) return result("inconclusive", "The threshold was already met at publication.");
  let last: Point | undefined, closest: Point | undefined;
  let gap = false;
  for (const point of points) {
    if (point.ms <= start || point.ms === last?.ms) continue;
    sampleCount++;
    if (crosses(point.price)) {
      keep(point, "hit");
      return result("hit", FORECAST_REASONS.hit);
    }
    if (point.ms - (last?.ms ?? baseline.ms) > MAX_GAP) gap = true;
    if (!closest || Math.abs(point.price - p.target) < Math.abs(closest.price - p.target)) closest = point;
    last = point;
  }
  if (asOf < end) {
    if (last) keep(last, "last");
    return result("pending", FORECAST_REASONS.pending);
  }
  if (!last || gap || end - last.ms > MAX_GAP) {
    return result("inconclusive", "CoinGecko coverage is missing or has a gap longer than two hours.");
  }
  if (closest && closest !== last) keep(closest, "closest");
  keep(last, "last");
  return result("miss", FORECAST_REASONS.miss);
}

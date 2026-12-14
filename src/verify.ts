// Compares each claim with the data and writes a verdict.
// Plain arithmetic with fixed tolerances. Every number in a verdict is a Fig with sources.

import type { Claim, Window } from "./claims.ts";
import type { History, Market, MarketWide, Pool } from "./coingecko.ts";
import { fig, fmtUsd, type Fig } from "./fig.ts";

export type Status = "checks" | "off" | "unknown" | "vague";

export interface Verdict {
  claim: Claim;
  status: Status;
  /** One plain sentence. */
  text: string;
  figs: Fig[];
  /** Off at the post time, but the post's figures matched CoinGecko a few hours earlier. */
  olderData?: boolean;
  /** An older post checked against today's data because the data at the post time could not be read. */
  currentData?: boolean;
}

/** The note on a verdict made from today's data for an older post. */
export const CURRENT_DATA_NOTE = " This is current data;";

/** Marks a held or off verdict that carries the current-data note. */
function markCurrent(v: Verdict): Verdict {
  if ((v.status === "checks" || v.status === "off") && v.text.includes(CURRENT_DATA_NOTE)) v.currentData = true;
  return v;
}

/**
 * The counts an account is scored on. A number checked against today's data for an older post says
 * nothing about whether the account was right when it posted, so it counts as can't-check, not held or off.
 */
export function scoreCounts(r: { counts: Record<Status, number>; verdicts: { status: Status; olderData?: boolean; currentData?: boolean }[] }): { held: number; off: number; olderData: number; unknown: number; opinion: number } {
  const current = (s: Status) => r.verdicts.filter((v) => v.status === s && v.currentData).length;
  return {
    held: r.counts.checks - current("checks"),
    off: r.counts.off - current("off"),
    olderData: r.verdicts.filter((v) => v.status === "off" && v.olderData && !v.currentData).length,
    unknown: r.counts.unknown + current("checks") + current("off"),
    opinion: r.counts.vague,
  };
}

export interface TokenData {
  ref: string;
  id?: string;
  name?: string;
  note?: string;
  market?: Market;
  /** Present when the post is older than an hour: data at the post time. */
  history?: History;
  pool?: Pool;
  holders?: { share?: Fig; note?: string; topN: number };
  needsKey?: boolean;
}

/** Tokens looked up per post; each costs CoinGecko calls, and the public API is rate limited. */
export const MAX_TOKENS = 10;

export const TOL = {
  price: 0.05, // ±5%
  metric: 0.15, // ±15% for market cap, FDV, volume, liquidity
  // ±N percentage points by window (a 3-point miss on a 24h move is a different day)…
  changePts: { "24h": 1.5, "7d": 3, "30d": 5 } as Record<Window, number>,
  changeRel: 0.25, // …or ±25% of the claimed move, whichever is larger
  rank: 2,
  marketTotal: 0.05, // ±5% for the total crypto market cap
  athPct: 5, // within 5% of the ATH counts as "at the ATH"
  holderPts: 5,
};

export function fmtBig(v: number): string {
  const a = Math.abs(v);
  const s = v < 0 ? "-$" : "$";
  if (a >= 1e12) return `${s}${(a / 1e12).toFixed(2)}T`;
  if (a >= 1e9) return `${s}${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}${(a / 1e6).toFixed(1)}M`;
  if (a >= 1e3) return `${s}${(a / 1e3).toFixed(1)}K`;
  return fmtUsd(v);
}
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const WIN: Record<Window, string> = { "24h": "24 hours", "7d": "7 days", "30d": "30 days" };

function near(actual: number, claimed: number, tol: number): boolean {
  if (claimed === 0) return Math.abs(actual) < 1e-12;
  return Math.abs(actual - claimed) / Math.abs(claimed) <= tol;
}

function cmpOk(actual: number, claimed: number, cmp: Claim["cmp"], tol: number): boolean {
  if (cmp === "gte") return actual >= claimed * (1 - 0.01);
  if (cmp === "lte") return actual <= claimed * (1 + 0.01);
  return near(actual, claimed, tol);
}

const cmpWord = (cmp: Claim["cmp"]) => (cmp === "gte" ? "at or above " : cmp === "lte" ? "at or below " : "");

export function changeOk(actual: number, claimed: number, w: Window = "24h"): boolean {
  if (Math.sign(actual) !== Math.sign(claimed) && Math.abs(actual) > 1) return false;
  return Math.abs(actual - claimed) <= Math.max(TOL.changePts[w], TOL.changeRel * Math.abs(claimed));
}

/** How close an earlier figure must be to count as the one the post copied. */
export const STALE = { pricePct: 0.3, movePts: 0.3, maxHours: 24, minHours: 1 };

export interface DataTime {
  /** The earlier time whose CoinGecko figures match the post. */
  ms: number;
  hoursBefore: number;
  /** The figures at that time that match the post. */
  figs: Fig[];
  text: string;
}

/**
 * Posts are often written from a snapshot taken hours earlier. When a token's moves are off at the post
 * time, look back up to a day for the hour where most of the post's figures for that token (at least two,
 * one of them a move) match CoinGecko most closely. That hour is most likely when the post's data was taken.
 */
export function findDataTime(h: History | undefined, claims: Claim[], postedAt: Date, name: string): DataTime | undefined {
  const pts = h?.points;
  if (!pts?.length || h?.call === undefined) return undefined;
  const call = h.call;
  const priceClaims = claims.filter((c) => c.kind === "price" && c.cmp === "eq" && c.value);
  const moveClaims = claims.filter((c) => c.kind === "change" && !c.windowAssumed && c.window);
  if (!moveClaims.length || priceClaims.length + moveClaims.length < 2) return undefined;
  const ms: Record<Window, number> = { "24h": 86400_000, "7d": 7 * 86400_000, "30d": 30 * 86400_000 };
  const before = (t: number): number => {
    let best = -1;
    for (let i = 0; i < pts.length && pts[i][0] <= t; i++) best = i;
    return best;
  };
  const ref = (i: number) => ({ kind: "call" as const, call, field: `prices[${i}][1]`, path: `prices[${i}][1]` });
  const t = postedAt.getTime();
  let best: (DataTime & { err: number }) | undefined;
  for (let k = before(t - STALE.minHours * 3600_000); k >= 0 && t - pts[k][0] <= STALE.maxHours * 3600_000; k--) {
    const [kms, kv] = pts[k];
    const figs: Fig[] = [];
    const parts: string[] = [];
    let moves = 0;
    let err = 0;
    for (const c of priceClaims) {
      const e = (Math.abs(kv - c.value!) / c.value!) * 100;
      if (e <= STALE.pricePct) {
        err += e / STALE.pricePct;
        figs.push(fig(`price ${Math.round((t - kms) / 3600_000)}h before the post`, kv, [ref(k)]));
        parts.push(fmtUsd(kv));
      }
    }
    for (const c of moveClaims) {
      const b = before(kms - ms[c.window!]);
      if (b < 0 || kms - ms[c.window!] - pts[b][0] > 2 * 3600_000 || pts[b][1] <= 0) continue;
      const mv = (kv / pts[b][1] - 1) * 100;
      const e = Math.abs(mv - c.value!);
      if (e <= STALE.movePts) {
        err += e / STALE.movePts;
        figs.push(fig(`${c.window} move ${Math.round((t - kms) / 3600_000)}h before the post`, mv, [ref(b), ref(k)], `price then ÷ price ${c.window} earlier − 1`));
        parts.push(`${pct(mv)} over ${WIN[c.window!]}`);
        moves++;
      }
    }
    if (moves < 1 || figs.length < 2) continue;
    // More matching figures win; among equals, the closest match.
    const score = err / figs.length - figs.length;
    if (best && best.err <= score) continue;
    const hours = Math.round((t - kms) / 3600_000);
    const hhmm = new Date(kms).toISOString().slice(11, 16);
    best = {
      err: score,
      ms: kms,
      hoursBefore: hours,
      figs,
      text: ` The post's ${name} figures match CoinGecko at ${hhmm} UTC, about ${hours} hour${hours === 1 ? "" : "s"} before the post (${parts.join(", ")}), so the post likely used older data.`,
    };
  }
  if (!best) return undefined;
  const { err: _err, ...out } = best;
  return out;
}

/** A claim about the whole crypto market, checked against CoinGecko's global data. */
export function verifyMarket(c: Claim, g: MarketWide | undefined, old: boolean): Verdict {
  const v = (status: Status, text: string, figs: Fig[] = []): Verdict => markCurrent({ claim: c, status, text, figs });
  if (!g) return v("unknown", "CoinGecko's global market data could not be read, so this was not checked.");
  const when = g.atPost ? "at the time of the post" : "now";
  const stale = old && !g.atPost ? `${CURRENT_DATA_NOTE} the total at the post time was not available.` : "";
  if (c.kind === "market_cap") {
    const f = g.marketCap;
    if (!f) return v("unknown", "CoinGecko returned no total market cap.");
    const ok = cmpOk(f.v, c.value!, c.cmp, TOL.marketTotal);
    return v(ok ? "checks" : "off", `The total crypto market cap was ${fmtBig(f.v)} ${when}; the post says ${cmpWord(c.cmp)}${fmtBig(c.value!)}.${stale}`, [f]);
  }
  if (c.kind === "change") {
    if (c.window !== "24h") return v("unknown", `CoinGecko's global data gives only the 24-hour move of the total market cap, not the ${WIN[c.window!]} move.`);
    const f = g.change24h;
    if (!f) return v("unknown", "CoinGecko returned no 24-hour move for the total market cap.");
    const ok = changeOk(f.v, c.value!, "24h");
    const extra = c.windowAssumed ? " The post gave no timeframe, so this is the 24-hour move." : "";
    return v(ok ? "checks" : "off", `The total crypto market cap moved ${pct(f.v)} over 24 hours ${g.atPost ? "into the post" : "to now"}; the post says ${pct(c.value!)}.${extra}${stale}`, [f]);
  }
  return v("unknown", "This claim type is not checked.");
}

export function verify(c: Claim, t: TokenData | undefined, old: boolean, market?: MarketWide): Verdict {
  const v = (status: Status, text: string, figs: Fig[] = []): Verdict => markCurrent({ claim: c, status, text, figs });

  if (c.scope === "market") return verifyMarket(c, market, old);

  if (c.kind === "vague") return v("vague", "Market data can't confirm or deny this. Treat it as opinion.");
  if (!t && c.token) return v("unknown", `Not checked: Receipts looks up at most ${MAX_TOKENS} tokens per post.`);
  if (!t) return v("unknown", "No token is named next to this number, so there is nothing to check it against.");
  if (!t.id && c.kind !== "holders") return v("unknown", t.note ?? `CoinGecko has no coin for ${t.ref}.`);
  const name = t.name ?? t.ref;
  const m = t.market;
  const h = old ? t.history : undefined;
  const when = h ? "at the time of the post" : "now";
  const stale = old && !h ? `${CURRENT_DATA_NOTE} the price at the post time was not available.` : "";

  switch (c.kind) {
    case "price": {
      const p = h?.price ?? m?.price;
      if (!p) return v("unknown", `CoinGecko returned no price for ${name}.`);
      // A price five times off in either direction is almost always about another asset with the same ticker
      // (a stock, a new token) or not a price at all, so it is not counted against the poster.
      if (c.cmp === "eq" && (c.value! > p.v * 5 || c.value! < p.v / 5)) {
        return v("unknown", `The post says ${fmtUsd(c.value!)}, but ${name} on CoinGecko was ${fmtUsd(p.v)} ${when}. That is too far apart to be the same asset, so this was not checked.${stale}`, [p]);
      }
      const ok = cmpOk(p.v, c.value!, c.cmp, TOL.price);
      return v(ok ? "checks" : "off", `${name} was ${fmtUsd(p.v)} ${when}; the post says ${cmpWord(c.cmp)}${fmtUsd(c.value!)}.${stale}`, [p]);
    }
    case "change": {
      const src = h?.change ?? m?.change ?? {};
      const w = c.window!;
      const tried: Window[] = c.windowAssumed ? (["24h", "7d", "30d"] as Window[]).filter((x) => src[x]) : [w];
      const exact = src[w];
      if (!tried.length || (!c.windowAssumed && !exact)) return v("unknown", `CoinGecko returned no ${WIN[w]} price change for ${name}.`);
      const hit = tried.find((x) => changeOk(src[x]!.v, c.value!, x));
      if (hit) {
        const f = src[hit]!;
        const extra = c.windowAssumed && hit !== w ? ` The post gave no timeframe; it matches the ${WIN[hit]} move.` : "";
        return v("checks", `${name} moved ${pct(f.v)} over ${WIN[hit]} ${h ? "into the post" : "to now"}; the post says ${pct(c.value!)}.${extra}${stale}`, [f]);
      }
      const shown = tried.map((x) => src[x]!).slice(0, 3);
      const list = tried.map((x) => `${pct(src[x]!.v)} over ${WIN[x]}`).join(", ");
      // No timeframe written and no window matches: the post may mean a drawdown, a year or a trade,
      // so Receipts can't tell what period it means and doesn't count it as a miss.
      if (c.windowAssumed) {
        return v("unknown", `The post says ${pct(c.value!)} with no timeframe. CoinGecko shows ${list}, so it matches none of these and Receipts can't tell which period the post means.${stale}`, shown);
      }
      return v("off", `The post says ${pct(c.value!)}${c.windowAssumed ? "" : ` over ${WIN[w]}`}. CoinGecko shows ${list}.${stale}`, shown);
    }
    case "market_cap":
    case "fdv":
    case "volume": {
      const f = c.kind === "market_cap" ? h?.marketCap ?? m?.marketCap : c.kind === "volume" ? h?.volume24h ?? m?.volume24h : m?.fdv;
      const label = c.kind === "market_cap" ? "market cap" : c.kind === "fdv" ? "fully diluted value" : "24-hour volume";
      if (!f) return v("unknown", `CoinGecko returned no ${label} for ${name}.`);
      const ok = cmpOk(f.v, c.value!, c.cmp, TOL.metric);
      const w2 = c.kind === "fdv" ? "now" : when;
      return v(ok ? "checks" : "off", `${name}'s ${label} was ${fmtBig(f.v)} ${w2}; the post says ${cmpWord(c.cmp)}${fmtBig(c.value!)}.${c.kind === "fdv" ? stale : stale}`, [f]);
    }
    case "liquidity": {
      if (t.needsKey) return v("unknown", "Checking liquidity needs a CoinGecko API key, which this server does not have.");
      const f = t.pool?.liquidity;
      if (!f) return v("unknown", `CoinGecko returned no Solana pool liquidity for ${name}.`);
      const ok = cmpOk(f.v, c.value!, c.cmp, TOL.metric);
      return v(ok ? "checks" : "off", `${name} has ${fmtBig(f.v)} of ${f.label} on Solana now; the post says ${cmpWord(c.cmp)}${fmtBig(c.value!)}.${old ? " Liquidity is current, not from the post time." : ""}`, [f]);
    }
    case "rank": {
      const f = m?.rank;
      if (!f) return v("unknown", `CoinGecko has no market cap rank for ${name}.`);
      const ok = c.cmp === "lte" ? f.v <= c.value! : Math.abs(f.v - c.value!) <= TOL.rank;
      return v(ok ? "checks" : "off", `${name} is #${f.v} by market cap now; the post says ${c.cmp === "lte" ? "top " : "#"}${c.value}.`, [f]);
    }
    case "ath": {
      const d = m?.athChangePct;
      if (!d || !m?.ath) return v("unknown", `CoinGecko has no all-time high for ${name}.`);
      const ok = d.v >= -TOL.athPct;
      const date = m.athDate ? ` (set ${m.athDate.slice(0, 10)})` : "";
      return v(ok ? "checks" : "off", ok
        ? `${name} is within ${Math.abs(d.v).toFixed(1)}% of its all-time high of ${fmtUsd(m.ath.v)}${date}.`
        : `${name} is ${Math.abs(d.v).toFixed(1)}% below its all-time high of ${fmtUsd(m.ath.v)}${date}.`, [d, m.ath]);
    }
    case "holders": {
      const s = t.holders?.share;
      if (!s) return v("unknown", t.holders?.note ?? `No Solana mint found for ${name}, so holders can't be read.`);
      const ok = Math.abs(s.v - c.value!) <= TOL.holderPts;
      return v(ok ? "checks" : "off", `The top ${c.topN} token accounts hold ${s.v.toFixed(1)}% of supply now; the post says ${c.value}%. Exchange and pool accounts count as holders here.`, [s]);
    }
  }
  return v("unknown", "This claim type is not checked.");
}

/** Context for a token the post names: the numbers the post left out. */
export function context(t: TokenData): { text: string; figs: Fig[] } | undefined {
  const m = t.market;
  if (!m?.price) return undefined;
  const parts = [fmtUsd(m.price.v)];
  const figs: Fig[] = [m.price];
  if (m.change?.["24h"]) {
    parts.push(`${pct(m.change["24h"].v)} 24h`);
    figs.push(m.change["24h"]);
  }
  if (m.marketCap) {
    parts.push(`${fmtBig(m.marketCap.v)} market cap`);
    figs.push(m.marketCap);
  }
  if (m.athChangePct && m.athChangePct.v < -TOL.athPct) {
    parts.push(`${Math.abs(m.athChangePct.v).toFixed(0)}% below its high`);
    figs.push(m.athChangePct);
  }
  return { text: `${m.name ?? t.ref} now: ${parts.join(", ")}`, figs };
}

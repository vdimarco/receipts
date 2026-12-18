// CoinGecko data behind every verdict. Each number is a Fig that points at the
// exact call in the ledger it came from.
//
// Endpoints used:
//   GET /search?query={ticker}                        ticker -> coin id
//   GET /coins/solana/contract/{mint}                 mint -> coin id
//   GET /coins/markets?vs_currency=usd&ids=...        price, change, market cap, FDV, volume, rank, ATH
//       &price_change_percentage=24h,7d,30d
//   GET /coins/{id}/market_chart/range?vs_currency=usd&from&to
//                                                     price, market cap, volume at the time of the post
//   GET /coins/{id}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false
//                                                     the coin's Solana mint (for liquidity and holder checks)
//   GET /onchain/networks/solana/tokens/{mint}?include=top_pools   liquidity (needs a key)

import { derive, fig, type Fig } from "./fig.ts";
import type { CallRecord, Ledger } from "./ledger.ts";

export const PRO_BASE = "https://pro-api.coingecko.com/api/v3";
export const PUBLIC_BASE = "https://api.coingecko.com/api/v3";
export const WRAPPED_SOL = "So11111111111111111111111111111111111111112";

export interface CgConfig {
  apiKey?: string;
  plan?: "pro" | "demo";
}

export interface Market {
  id: string;
  symbol: string;
  name: string;
  price?: Fig;
  change?: Partial<Record<"24h" | "7d" | "30d", Fig>>;
  marketCap?: Fig;
  fdv?: Fig;
  volume24h?: Fig;
  rank?: Fig;
  ath?: Fig;
  athChangePct?: Fig;
  athDate?: string;
}

export interface History {
  /** Figures at (or just before) the post time. */
  price?: Fig;
  marketCap?: Fig;
  volume24h?: Fig;
  change?: Partial<Record<"24h" | "7d" | "30d", Fig>>;
  at: string;
  /** The price series behind the figures, oldest first, and the call it came from. */
  points?: [number, number][];
  /** Original response positions, even if missing or unordered points were skipped. */
  pointIndices?: number[];
  call?: number;
}

/** The whole crypto market, from CoinGecko's global data. */
export interface MarketWide {
  marketCap?: Fig;
  change24h?: Fig;
  /** True when the figures are at the post time, not now. */
  atPost: boolean;
}

export interface Pool {
  liquidity?: Fig;
  poolName?: string;
  poolCreatedAt?: string;
}

const ref = (rec: CallRecord, path: string) => ({ kind: "call" as const, call: rec.id, field: path, path });
const finite = (x: unknown): x is number | string =>
  (typeof x === "number" || (typeof x === "string" && /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(x))) && Number.isFinite(Number(x));
const positive = (x: unknown) => finite(x) && Number(x) > 0;
const validRank = (x: unknown) => positive(x) && Number.isInteger(Number(x));

export class CoinGecko {
  constructor(private ledger: Ledger, private cfg: CgConfig) {}

  get hasKey(): boolean {
    return !!this.cfg.apiKey;
  }

  private base(): string {
    return this.cfg.apiKey && (this.cfg.plan ?? "pro") === "pro" ? PRO_BASE : PUBLIC_BASE;
  }

  private get(label: string, path: string, maxAttempts = 2): Promise<CallRecord> {
    const plan = this.cfg.plan ?? "pro";
    const headers: Record<string, string> = {};
    let auth: CallRecord["auth"] = "none";
    if (this.cfg.apiKey) {
      headers[plan === "pro" ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = this.cfg.apiKey;
      auth = plan === "pro" ? "coingecko-pro-key" : "coingecko-demo-key";
    }
    return this.ledger.request({ kind: "coingecko", label, method: "GET", url: this.base() + path, headers, auth, maxAttempts, backoffMs: 4000 });
  }

  /** Ticker -> coin id. Picks the best-ranked coin with that exact symbol; reports when the choice is unclear. */
  async resolveTicker(sym: string): Promise<{ id?: string; note?: string; rec?: CallRecord }> {
    const rec = await this.get(`search ${sym}`, `/search?query=${encodeURIComponent(sym)}`);
    if (!rec.ok) return { note: rec.status === 0 ? "Couldn't reach CoinGecko" : `CoinGecko search failed (HTTP ${rec.status})`, rec };
    return { ...pickCoin(rec.response, sym), rec };
  }

  async resolveMint(mint: string): Promise<{ id?: string; note?: string; rec?: CallRecord }> {
    const rec = await this.get(`coin by Solana mint`, `/coins/solana/contract/${mint}`);
    if (rec.ok && typeof (rec.response as any)?.id === "string") return { id: (rec.response as any).id, rec };
    return { note: `CoinGecko has no coin page for this mint (HTTP ${rec.status})`, rec };
  }

  async markets(ids: string[]): Promise<Map<string, Market>> {
    const out = new Map<string, Market>();
    if (!ids.length) return out;
    const rec = await this.get(
      "markets",
      `/coins/markets?vs_currency=usd&ids=${ids.map(encodeURIComponent).join(",")}&price_change_percentage=24h,7d,30d`,
    );
    if (!rec.ok || !Array.isArray(rec.response)) return out;
    for (const m of parseMarkets(rec.response, rec)) out.set(m.id, m);
    return out;
  }

  /** Price, market cap and volume at the post time, and the moves into it. */
  async history(id: string, postedAt: Date): Promise<History | undefined> {
    const to = Math.floor(postedAt.getTime() / 1000) + 3600;
    const from = to - 31 * 86400 - 3600;
    const rec = await this.get(`history ${id}`, `/coins/${encodeURIComponent(id)}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`);
    if (!rec.ok) return undefined;
    return parseHistory(rec.response, rec, postedAt);
  }

  /** A single user-requested look at later prices. The spot history parser discards those. */
  forecastPrices(id: string, from: number, to: number): Promise<CallRecord> {
    return this.get(`forecast ${id}`, `/coins/${encodeURIComponent(id)}/market_chart/range?vs_currency=usd&from=${from}&to=${to}`, 1);
  }

  /** Total crypto market cap and its 24-hour move, now. */
  async global(): Promise<MarketWide | undefined> {
    const rec = await this.get("global market", "/global");
    if (!rec.ok) return undefined;
    return parseGlobal(rec.response, rec);
  }

  /** Total market cap at the post time and the 24 hours into it. Needs a paid API key; undefined otherwise. */
  async globalAt(postedAt: Date, now: Date): Promise<MarketWide | undefined> {
    if (!this.hasKey || (this.cfg.plan ?? "pro") !== "pro") return undefined;
    const days = Math.min(365, Math.max(2, Math.ceil((now.getTime() - postedAt.getTime()) / 86400_000) + 2));
    const rec = await this.get("global market history", `/global/market_cap_chart?vs_currency=usd&days=${days}`);
    if (!rec.ok) return undefined;
    return parseGlobalChart(rec.response, rec, postedAt);
  }

  async solanaMint(id: string): Promise<string | undefined> {
    if (id === "solana") return WRAPPED_SOL;
    const rec = await this.get(
      `coin platforms ${id}`,
      `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false`,
    );
    const mint = (rec.response as any)?.platforms?.solana;
    return rec.ok && typeof mint === "string" && mint ? mint : undefined;
  }

  async pool(mint: string): Promise<Pool | undefined> {
    if (!this.hasKey) return undefined;
    const rec = await this.get(`onchain token ${mint.slice(0, 4)}`, `/onchain/networks/solana/tokens/${mint}?include=top_pools`);
    if (!rec.ok) return undefined;
    return parsePool(rec.response, rec);
  }
}

// ---------- pure parsers (exported for tests) ----------

export function pickCoin(json: any, sym: string): { id?: string; note?: string } {
  const coins: any[] = Array.isArray(json?.coins) ? json.coins : [];
  const exact = coins.filter((c) => typeof c?.id === "string" && c.id && String(c.symbol ?? "").toUpperCase() === sym.toUpperCase());
  if (!exact.length) return { note: `No coin with the ticker $${sym} on CoinGecko` };
  const ranked = exact.filter((c) => validRank(c.market_cap_rank)).sort((a, b) => a.market_cap_rank - b.market_cap_rank);
  if (!ranked.length) {
    return exact.length === 1 ? { id: exact[0].id } : { note: `${exact.length} unranked coins share the ticker $${sym}` };
  }
  if (ranked.length > 1 && Number(ranked[0].market_cap_rank) === Number(ranked[1].market_cap_rank)) {
    return { note: `Several coins share the ticker $${sym} and the same top rank.` };
  }
  const note = exact.length > 1 ? `${exact.length} coins share $${sym}; using the highest ranked, ${ranked[0].name}` : undefined;
  return { id: ranked[0].id, note };
}

export function parseMarkets(rows: any[], rec: CallRecord): Market[] {
  return rows.flatMap((r, i) => {
    if (typeof r?.id !== "string" || !r.id) return [];
    const p = (f: string) => `[${i}].${f}`;
    const m: Market = { id: r.id, symbol: String(r.symbol ?? "").toUpperCase(), name: typeof r.name === "string" ? r.name : r.id, change: {} };
    if (positive(r.current_price)) m.price = fig("price", Number(r.current_price), [ref(rec, p("current_price"))]);
    if (positive(r.market_cap)) m.marketCap = fig("market cap", Number(r.market_cap), [ref(rec, p("market_cap"))]);
    if (positive(r.fully_diluted_valuation)) m.fdv = fig("FDV", Number(r.fully_diluted_valuation), [ref(rec, p("fully_diluted_valuation"))]);
    if (finite(r.total_volume) && Number(r.total_volume) >= 0) m.volume24h = fig("24h volume", Number(r.total_volume), [ref(rec, p("total_volume"))]);
    if (validRank(r.market_cap_rank)) m.rank = fig("market cap rank", Number(r.market_cap_rank), [ref(rec, p("market_cap_rank"))]);
    if (positive(r.ath)) m.ath = fig("all-time high", Number(r.ath), [ref(rec, p("ath"))]);
    if (finite(r.ath_change_percentage)) m.athChangePct = fig("distance from all-time high", Number(r.ath_change_percentage), [ref(rec, p("ath_change_percentage"))]);
    if (typeof r.ath_date === "string") m.athDate = r.ath_date;
    const ch: [keyof NonNullable<Market["change"]>, string][] = [
      ["24h", "price_change_percentage_24h_in_currency"],
      ["7d", "price_change_percentage_7d_in_currency"],
      ["30d", "price_change_percentage_30d_in_currency"],
    ];
    for (const [w, f] of ch) {
      const v = r[f] ?? (w === "24h" ? r.price_change_percentage_24h : undefined);
      const field = r[f] != null ? f : "price_change_percentage_24h";
      if (finite(v)) m.change![w] = fig(`${w} price change`, Number(v), [ref(rec, p(field))]);
    }
    return m;
  });
}

export function parseGlobal(json: any, rec: CallRecord): MarketWide | undefined {
  const d = json?.data;
  if (!d) return undefined;
  const out: MarketWide = { atPost: false };
  if (positive(d.total_market_cap?.usd)) out.marketCap = fig("total crypto market cap", Number(d.total_market_cap.usd), [ref(rec, "data.total_market_cap.usd")]);
  if (finite(d.market_cap_change_percentage_24h_usd)) {
    out.change24h = fig("total market cap 24h change", Number(d.market_cap_change_percentage_24h_usd), [ref(rec, "data.market_cap_change_percentage_24h_usd")]);
  }
  return out.marketCap || out.change24h ? out : undefined;
}

export function parseGlobalChart(json: any, rec: CallRecord, postedAt: Date): MarketWide | undefined {
  const series = json?.market_cap_chart?.market_cap;
  const t = postedAt.getTime();
  const cur = at(series, t);
  if (!cur || cur.v <= 0 || t - cur.ms > 3 * 3600_000) return undefined;
  const path = (i: number) => `market_cap_chart.market_cap[${i}][1]`;
  const out: MarketWide = { atPost: true, marketCap: fig("total crypto market cap", cur.v, [ref(rec, path(cur.i))]) };
  const prev = at(series, cur.ms - 86400_000);
  if (prev && prev.v > 0 && cur.ms - 86400_000 - prev.ms <= 3 * 3600_000) {
    const before = fig("total market cap 24h before", prev.v, [ref(rec, path(prev.i))]);
    out.change24h = derive("total market cap 24h change", ((cur.v - prev.v) / prev.v) * 100, [before, out.marketCap!], "(cap at post - cap 24h before) / cap 24h before x 100");
  }
  return out;
}

/** Last point at or before t. Series are [ms, value] pairs, oldest first. */
function at(series: any, t: number): { i: number; v: number; ms: number } | undefined {
  if (!Array.isArray(series)) return undefined;
  let best: { i: number; v: number; ms: number } | undefined;
  series.forEach((pt: any, i: number) => {
    if (!Array.isArray(pt) || !finite(pt[0]) || !finite(pt[1])) return;
    const ms = Number(pt[0]);
    if (ms <= t && (!best || ms >= best.ms)) best = { i, v: Number(pt[1]), ms };
  });
  return best;
}

export function parseHistory(json: any, rec: CallRecord, postedAt: Date): History | undefined {
  const t = postedAt.getTime();
  const p = at(json?.prices, t);
  if (!p || p.v <= 0) return undefined;
  // A point more than 2 hours before the post is too stale to judge it by.
  if (t - p.ms > 2 * 3600_000) return undefined;
  const ordered = (json.prices as any[]).flatMap((x, i) =>
    Array.isArray(x) && finite(x[0]) && positive(x[1]) && Number(x[0]) <= t
      ? [{ point: [Number(x[0]), Number(x[1])] as [number, number], i }]
      : []
  ).sort((a, b) => a.point[0] - b.point[0]);
  const h: History = { at: new Date(p.ms).toISOString(), change: {}, points: ordered.map((x) => x.point), pointIndices: ordered.map((x) => x.i), call: rec.id };
  h.price = fig("price at post time", p.v, [ref(rec, `prices[${p.i}][1]`)]);
  const mc = at(json?.market_caps, t);
  if (mc && mc.v > 0 && t - mc.ms <= 2 * 3600_000) h.marketCap = fig("market cap at post time", mc.v, [ref(rec, `market_caps[${mc.i}][1]`)]);
  const vol = at(json?.total_volumes, t);
  if (vol && vol.v >= 0 && t - vol.ms <= 2 * 3600_000) h.volume24h = fig("24h volume at post time", vol.v, [ref(rec, `total_volumes[${vol.i}][1]`)]);
  for (const [w, ms] of [["24h", 86400_000], ["7d", 7 * 86400_000], ["30d", 30 * 86400_000]] as const) {
    const b = at(json?.prices, p.ms - ms);
    if (b && b.v > 0 && p.ms - ms - b.ms < 2 * 3600_000) {
      h.change![w] = fig(`${w} price change into the post`, (p.v / b.v - 1) * 100, [ref(rec, `prices[${b.i}][1]`), ref(rec, `prices[${p.i}][1]`)], `price at post ÷ price ${w} earlier − 1`);
    }
  }
  return h;
}

export function parsePool(json: any, rec: CallRecord): Pool {
  const out: Pool = {};
  const included: any[] = Array.isArray(json?.included) ? json.included : [];
  const poolId = json?.data?.relationships?.top_pools?.data?.[0]?.id;
  const pi = included.findIndex((x) => x?.id === poolId && x?.type === "pool");
  const total = json?.data?.attributes?.total_reserve_in_usd;
  // One pool cannot settle a claim about total liquidity.
  if (finite(total) && Number(total) >= 0) out.liquidity = fig("liquidity across pools", Number(total), [ref(rec, "data.attributes.total_reserve_in_usd")]);
  if (pi >= 0) {
    out.poolName = included[pi]?.attributes?.name;
    out.poolCreatedAt = included[pi]?.attributes?.pool_created_at;
  }
  return out;
}

/** Provider observation, distinct from the time the HTTP request was made.
 * Derived changes use the more recent endpoint of the two observations. */
export function observationTime(figure: Fig, calls: CallRecord[]): string | undefined {
  let latest = -Infinity;
  for (const source of figure.refs) {
    if (source.kind !== "call") continue;
    const call = calls[source.call - 1];
    if (!call?.ok || call.kind !== "coingecko") continue;
    const body = call.response as any;
    const spot = /^\[(\d+)\]\./.exec(source.path);
    const series = /^(prices|market_caps|total_volumes|market_cap_chart\.market_cap)\[(\d+)\]\[1\]$/.exec(source.path);
    let ms: number | undefined;
    if (call.label === "markets" && spot) {
      const time = body?.[Number(spot[1])]?.last_updated;
      if (typeof time === "string" && /^\d{4}-\d\d-\d\dT/.test(time)) ms = Date.parse(time);
    } else if (call.label === "global market" && Number.isFinite(body?.data?.updated_at)) {
      ms = body.data.updated_at * 1000;
    } else if (series) {
      const rows = series[1] === "market_cap_chart.market_cap" ? body?.market_cap_chart?.market_cap : body?.[series[1]];
      ms = rows?.[Number(series[2])]?.[0];
    }
    if (typeof ms === "number" && Number.isFinite(ms) && ms > 0 && ms < 8.64e15) latest = Math.max(latest, ms);
  }
  return Number.isFinite(latest) ? new Date(latest).toISOString() : undefined;
}

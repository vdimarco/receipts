import { evaluatePrediction, FORECAST_REASONS, parsePriceTargets, type PredictionObservation, type PredictionResult } from "./predictions.ts";

// Resolve tickers explicitly. Never substitute an unrelated chart for an unknown asset.
export const ASSET_IDS: Readonly<Record<string, string>> = {
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", HYPE: "hyperliquid",
  XRP: "ripple", DOGE: "dogecoin", ADA: "cardano", LINK: "chainlink",
  BNB: "binancecoin", DOT: "polkadot", AVAX: "avalanche-2", TRX: "tron",
  SUI: "sui", TON: "the-open-network",
};

export interface PredictionPost {
  id: string;
  handle: string;
  text: string;
  postedAt: string;
}

export interface PredictionRow extends Omit<PredictionPost, "text"> {
  postUrl: string;
  asset: string;
  target: number;
  direction: "up" | "down";
  strict: boolean;
  deadline: string | null;
  status: PredictionResult["status"] | "unscorable";
  reason: string;
  sampleCount: number;
  observations: (Omit<PredictionObservation, "pointIndex"> & { url: string })[];
}

export interface PredictionReport {
  asOf: string;
  rows: PredictionRow[];
}

/** Offline report. The input charts use [Unix milliseconds, USD] as returned by CoinGecko. */
export function buildPredictionReport(
  posts: readonly PredictionPost[], prices: Record<string, [number, number][]>, asOf: Date,
): PredictionReport {
  const rows: PredictionRow[] = [];
  for (const post of posts) {
    const postedAt = new Date(post.postedAt);
    if (!Number.isFinite(postedAt.getTime()) || postedAt > asOf) continue;
    const handle = post.handle.replace(/^@/, "");
    const postUrl = "https://x.com/" + encodeURIComponent(handle) + "/status/" + encodeURIComponent(post.id);
    for (const p of parsePriceTargets(post.text, postedAt)) {
      const asset = p.token.ref;
      const coin = ASSET_IDS[asset];
      const common = {
        id: post.id, handle, postUrl, postedAt: postedAt.toISOString(), asset,
        target: p.target, direction: p.direction, strict: p.strict, deadline: p.deadline,
      };
      if (!p.deadline) {
        rows.push({ ...common, status: "unscorable", reason: FORECAST_REASONS.unscorable, sampleCount: 0, observations: [] });
        continue;
      }
      const result = evaluatePrediction({ ...p, deadline: p.deadline }, postedAt, asOf, { points: coin ? prices[coin] : undefined });
      const url = "https://www.coingecko.com/en/coins/" + coin + "/historical_data";
      const observations = result.observations.map(({ at, price, role }) => ({ at, price, role, url }));
      rows.push({
        ...common, status: result.status, sampleCount: result.sampleCount, observations,
        reason: coin ? result.text : "No verified CoinGecko asset mapping for this symbol.",
      });
    }
  }
  return { asOf: asOf.toISOString(), rows };
}

// On-demand only. A price target never enters the check ledger, memo or account score.
import { CoinGecko, type CgConfig } from "./coingecko.ts";
import { Ledger, type Deps } from "./ledger.ts";
import { ASSET_IDS } from "./prediction-report.ts";
import { evaluatePrediction, type Prediction } from "./predictions.ts";

const HOUR = 3_600_000;
// Leave room for the baseline in a single CoinGecko range under 90 days.
const MAX_WINDOW = 89 * 24 * HOUR;

export function forecastPreview(p: Prediction, postedAt: Date, now: Date) {
  const end = Math.min(now.getTime(), Date.parse(p.deadline));
  const unavailable = !Object.hasOwn(ASSET_IDS, p.token.ref) ? "No verified CoinGecko asset for this symbol."
    : end - postedAt.getTime() > MAX_WINDOW ? "The elapsed forecast window exceeds the 89-day limit."
    : undefined;
  const { index, anchor, deadline, direction, strict } = p;
  return { index, token: "$" + p.token.ref, anchor, deadline, direction, strict, unavailable };
}

export async function checkForecast(p: Prediction, postedAt: Date, cg: CgConfig, deps: Deps) {
  const now = deps.now();
  const { unavailable } = forecastPreview(p, postedAt, now);
  if (unavailable) return { error: unavailable };

  const coin = ASSET_IDS[p.token.ref];
  const from = Math.floor((postedAt.getTime() - 2 * HOUR) / 1000);
  const to = Math.floor(Math.min(now.getTime(), Date.parse(p.deadline)) / 1000);
  const provider = new CoinGecko(new Ledger(deps), cg);
  const call = await provider.forecastPrices(coin, from, to);
  const prices = (call.response as { prices?: unknown } | null)?.prices;
  // Preserve original point indices. The evaluator rejects malformed, stale and future samples.
  const points = call.ok && Array.isArray(prices) && prices.length <= 5000 ? prices : undefined;
  const forecast = evaluatePrediction(p, postedAt, now, { points, call: call.id });
  if (!points) forecast.text = call.ok ? "CoinGecko returned an unusable price series."
    : call.status ? `CoinGecko request failed (HTTP ${call.status}).` : "Could not reach CoinGecko.";
  const { id, url, fetchedAt, status, responseSha256 } = call;
  return {
    checkedAt: now.toISOString(), forecast,
    source: { id, url, fetchedAt, status, responseSha256, history: `https://www.coingecko.com/en/coins/${coin}/historical_data` },
  };
}

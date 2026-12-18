// Rebuild the static report offline from reviewed numerical evidence.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { postedFromId } from "../src/grade.ts";
import { ASSET_IDS, buildPredictionReport, type PredictionPost, type PredictionReport, type PredictionRow } from "../src/prediction-report.ts";
import { FORECAST_REASONS } from "../src/predictions.ts";

type Point = [ms: number, usd: number];
type Day = [count: number, extremeMs: number, extremeUsd: number];
type Call = Pick<PredictionRow, "id" | "postUrl" | "postedAt" | "asset" | "direction" | "strict" | "target" | "deadline">;
type Check = Call & { baseline?: Point; days?: Day[]; last?: Point };
export interface ForecastArchive {
  asOf: string;
  intervalMs: number;
  method: string;
  checks: Check[];
}
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const method = "Hourly CoinGecko USD samples through the first hit, deadline or snapshot. Each UTC day stores [count, extreme time in Unix milliseconds, USD high for up or low for down]. Baseline and last store [Unix milliseconds, USD].";
const reached = (c: Call, v: number) => v === c.target ? !c.strict : c.direction === "up" ? v > c.target : v < c.target;
const better = (c: Call, v: number, previous: number) => c.direction === "up" ? v > previous : v < previous;

/** Compress a reviewed batch of uninterrupted, on-the-hour observations. Raw charts stay local. */
export function summarizeForecasts(calls: Call[], prices: Record<string, Point[]>, asOf: string): ForecastArchive {
  const checks = calls.map(({ id, postUrl, postedAt, asset, direction, strict, target, deadline }) => {
    const call = { id, postUrl, postedAt, asset, direction, strict, target, deadline };
    if (deadline === null) return call;
    const start = Math.floor(Date.parse(postedAt) / HOUR) * HOUR;
    const end = Math.min(Date.parse(deadline), Date.parse(asOf));
    const chart = prices[ASSET_IDS[asset]];
    assert(chart, "Missing chart for " + asset);
    const points = chart.filter(([ms]) => ms >= start && ms <= end).sort(([a], [b]) => a - b);
    const baseline = points[0];
    assert(baseline?.[0] === start && !reached(call, baseline[1]), "No usable baseline for " + id);
    const days = new Map<number, Day>();
    let last: Point | undefined;
    for (let i = 1; i < points.length; i++) {
      const [ms, value] = points[i];
      assert(ms === start + i * HOUR && Number.isFinite(value) && value > 0, "Incomplete hourly chart for " + id);
      const key = Math.floor(ms / DAY);
      const day = days.get(key) ?? [0, ms, value];
      day[0]++;
      if (better(call, value, day[2])) [day[1], day[2]] = [ms, value];
      days.set(key, day);
      last = points[i];
      if (reached(call, value)) break;
    }
    assert(last && (reached(call, last[1]) || end - last[0] < HOUR), "Missing final price for " + id);
    return { ...call, baseline, days: [...days.values()], last };
  });
  return { asOf, intervalMs: HOUR, method, checks };
}

/** Replay threshold arithmetic without generating or interpolating any hourly prices. */
export function replayForecasts(archive: ForecastArchive): PredictionReport {
  assert.equal(archive.intervalMs, HOUR);
  assert.equal(new Set(archive.checks.map(c => c.id)).size, archive.checks.length);
  const rows = archive.checks.map((c): PredictionRow => {
    const { id, postUrl, postedAt, asset, direction, strict, target, deadline, baseline, days, last } = c;
    const source = /^https:\/\/x\.com\/(\w{1,15})\/status\/(\d+)$/.exec(postUrl);
    assert(source && source[2] === id);
    const start = Date.parse(postedAt);
    assert(Math.abs(start - Date.parse(postedFromId(id)!)) < 1200 && start <= Date.parse(archive.asOf));
    assert(ASSET_IDS[asset] && Number.isFinite(target) && target > 0 && ["up", "down"].includes(direction));
    const common = { id, handle: source[1], postUrl, postedAt, asset, target, direction, strict, deadline };
    if (deadline === null) {
      return { ...common, status: "unscorable", reason: FORECAST_REASONS.unscorable, sampleCount: 0, observations: [] };
    }
    const end = Math.min(Date.parse(deadline), Date.parse(archive.asOf));
    assert(baseline && days?.length && last && end > start, "Incomplete archive for " + id);
    assert(baseline[0] === Math.floor(start / HOUR) * HOUR && baseline[1] > 0 && !reached(c, baseline[1]));
    let cursor = baseline[0];
    let best: Point | undefined;
    for (const [count, ms, usd] of days) {
      const first = cursor + HOUR;
      cursor += count * HOUR;
      assert(Number.isInteger(count) && count > 0 && cursor <= end && Math.floor(first / DAY) === Math.floor(cursor / DAY));
      assert(ms >= first && ms <= cursor && ms % HOUR === 0 && Number.isFinite(usd) && usd > 0);
      if (reached(c, usd)) assert(ms === last[0] && usd === last[1]);
      if (!best || better(c, usd, best[1])) best = [ms, usd];
    }
    assert(best && cursor === last[0] && last[1] > 0 && !better(c, last[1], days.at(-1)![2]));
    const hit = reached(c, best[1]);
    assert(hit || end - cursor < HOUR, "Insufficient coverage for " + id);
    const status = hit ? "hit" : end < Date.parse(deadline) ? "pending" : "miss";
    const observations: PredictionRow["observations"] = [];
    const add = (role: typeof observations[number]["role"], [ms, price]: Point) =>
      observations.push({ at: new Date(ms).toISOString(), price, role, url: "https://www.coingecko.com/en/coins/" + ASSET_IDS[asset] + "/historical_data" });
    add("baseline", baseline);
    if (status === "miss" && best[0] !== last[0]) add("closest", best);
    add(hit ? "hit" : "last", last);
    return { ...common, status, sampleCount: (cursor - baseline[0]) / HOUR, observations, reason: FORECAST_REASONS[status] };
  });
  return { asOf: archive.asOf, rows };
}

export function forecastScript(report: PredictionReport): string {
  return "window.RECEIPTS_FORECASTS = " + JSON.stringify(report, null, 2) + ";\n";
}

if (import.meta.main) {
  const archive: ForecastArchive = JSON.parse(readFileSync("examples/forecast-observations.json", "utf8"));
  const report = replayForecasts(archive);
  const [flag, path, postPath] = Bun.argv.slice(2);
  if (flag) {
    assert(flag === "--verify-prices" && path, "Usage: bun run scripts/build-forecasts.ts [--verify-prices prices.json [posts.json]]");
    const prices = JSON.parse(readFileSync(path, "utf8"));
    assert.deepEqual(summarizeForecasts(archive.checks, prices, archive.asOf), archive);
    if (postPath) {
      // Verify the direct calls against private input. Never export unreviewed rows or text.
      const posts: PredictionPost[] = JSON.parse(readFileSync(postPath, "utf8"));
      const live = buildPredictionReport(posts, prices, new Date(archive.asOf));
      const dated = (r: PredictionReport) => r.rows.filter(row => row.deadline).sort((a, b) => b.postedAt.localeCompare(a.postedAt));
      assert.deepEqual(dated(live), dated(report));
    }
  }
  writeFileSync("site/forecasts-data.js", forecastScript(report));
  console.log("Rebuilt", report.rows.length, "forecast rows as of", report.asOf);
}

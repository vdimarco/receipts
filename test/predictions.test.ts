import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { forecastScript, replayForecasts, summarizeForecasts, type ForecastArchive } from "../scripts/build-forecasts.ts";
import { parseClaims } from "../src/claims.ts";
import { postedFromId } from "../src/grade.ts";
import { evaluatePrediction, parsePredictions } from "../src/predictions.ts";
import { ASSET_IDS, buildPredictionReport, type PredictionReport, type PredictionRow } from "../src/prediction-report.ts";

const post = new Date("2026-10-04T16:32:10Z");
const at = (hours: number) => post.getTime() + hours * 3_600_000;
const chart = (hours: number, price = 100): [number, number][] =>
  Array.from({ length: hours + 1 }, (_, i) => [at(i), price]);
const text = "$SOL will hit $120 within 1 day";
const [up] = parsePredictions(text, post);
const [down] = parsePredictions("$SOL will fall below $80 within 1 day", post);
const end = new Date(at(24));

describe("price targets with deadlines", () => {
  test("month boundaries, inclusive dates and elapsed time are UTC", () => {
    for (const [phrase, deadline] of [
      ["by the end of October", "2026-10-31T23:59:59.999Z"],
      ["by December", "2026-11-30T23:59:59.999Z"],
      ["before December 1", "2026-11-30T23:59:59.999Z"],
      ["by December 1st, 2026", "2026-12-01T23:59:59.999Z"],
      ["by Dec. 15, 2026", "2026-12-15T23:59:59.999Z"],
      ["before the year ends", "2026-12-31T23:59:59.999Z"],
      ["by the end of 2027", "2027-12-31T23:59:59.999Z"],
      ["by 2027-02-01", "2027-02-01T23:59:59.999Z"],
      ["within the next 7 days", "2026-10-11T16:32:10.000Z"],
      ["within 24h", end.toISOString()],
    ]) {
      expect(parsePredictions("Bitcoin will hit $100,000 " + phrase, post)[0]).toMatchObject({
        token: { ref: "BTC" }, direction: "up", target: 100000, deadline,
      });
    }
  });

  test("each target must have its own token, price and horizon", () => {
    const source = "BTC to $100K by December. ETH will drop to $1,234.56 within 3 days!\n$HYPE target $1,000";
    const calls = parsePredictions(source, post);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ anchor: "$100K", target: 100000 });
    expect(calls[1]).toMatchObject({ direction: "down", target: 1234.56, index: source.indexOf("ETH") });
    expect(calls[1].token.index).toBe(source.indexOf("ETH"));
  });

  test("formatting around an asset preserves both its meaning and offsets", () => {
    const spaced = "My thesis\n$SOL\r\n  will reach $120 within 2 days!";
    const [call] = parsePredictions(spaced, post);
    expect(call.token.index).toBe(spaced.indexOf("$SOL"));
    expect(call.raw).toBe(spaced.slice(call.index, -1));
    expect(parsePredictions("In my opinion, #Solana will hit $250 by December. #Crypto", post)[0]).toMatchObject({
      token: { ref: "SOL" }, deadline: "2026-11-30T23:59:59.999Z",
    });
    expect(parsePredictions(text + ". That's the chance on Polymarket.", post)).toEqual([]);
  });

  test("rejects ambiguous, conditional, undated, invalid and past calls", () => {
    for (const phrase of [
      "$SOL target $120", "$SOL hit $120 within 1 day", "I said " + text, "I called this:\n" + text, text + "?",
      "If support holds,\n" + text, text + " unless BTC drops", "$SOL could hit $120 within 1 day",
      "$SOL to $120 by summer", "$SOL to $120 by September", "$SOL to $120 by 2026-02-29",
      "$SOL to $120 by 2027-13-01", "$SOL to $120 by April 31 2027", "$SOL to $120 by Jan 1 2024",
      "$SOL to $120 within 0 days", "$SOL to $0 by November", "$SOL to $120-$150 by November",
      "$SOL to $120 market cap by November", "BTC or ETH to $100K by November", "$BTC was $100K by December",
    ]) expect(parsePredictions(phrase, post)).toEqual([]);
    expect(parsePredictions(text, new Date(NaN))).toEqual([]);
  });

  test("targets stay excluded from checks of the market at publication", () => {
    for (const sentence of [text, "Bitcoin will hit $100k before December 1", "$SOL will fall below $80 within 1 day"]) {
      expect(parsePredictions(sentence, post)).toHaveLength(1);
      expect(parseClaims(sentence).every(claim => claim.kind === "vague")).toBe(true);
    }
  });
});

describe("sampled historical prices", () => {
  test("uses first hit after post, preserves provenance and ignores later prices", () => {
    const points: [number, number][] = [[at(3), 155], [at(-1), 150], [at(0), 100], [at(2), 120]];
    expect(evaluatePrediction(up, post, end, { points, call: 7, pointIndices: [10, 5, 2, 8] })).toMatchObject({
      status: "hit", sampleCount: 1, observedPrice: 120, observedAt: new Date(at(2)).toISOString(), sources: [7],
      observations: [{ role: "baseline", price: 100, pointIndex: 2 }, { role: "hit", price: 120, pointIndex: 8 }],
    });
    expect(points[0][1]).toBe(155);
  });

  test("an unfinished window stays pending until an actual crossing, never looks ahead", () => {
    const points = chart(20);
    points.push([at(21), 125]);
    expect(evaluatePrediction(up, post, new Date(at(20)), { points })).toMatchObject({
      status: "pending", observedPrice: 100, sampleCount: 20,
    });
    expect(evaluatePrediction(up, post, new Date(at(21)), { points }).status).toBe("hit");
  });

  test("strict prices exclude equality, touches qualify exactly at expiry, one ms late does not", () => {
    const points = chart(23);
    points.push([at(24), 80], [at(24) + 1, 79]);
    expect(evaluatePrediction(down, post, new Date(at(25)), { points }).status).toBe("miss");
    const [touch] = parsePredictions("$SOL will drop to $80 within 1 day", post);
    expect(evaluatePrediction(touch, post, end, { points })).toMatchObject({ status: "hit", observedPrice: 80 });
    points[24][1] = 79;
    expect(evaluatePrediction(down, post, end, { points }).status).toBe("hit");
  });

  test("incomplete, contradictory and already-met evidence is inconclusive", () => {
    const cases: [number, number][][] = [
      [], [[at(-3), 100], [at(1), 130]], chart(24, 120), chart(18), chart(24).slice(1),
      [...chart(24), [at(10), 122]], chart(24).filter((_, i) => i < 7 || i > 10),
      [[at(0), 100], [at(12), NaN], [at(20), -1], [at(23), Infinity]],
    ];
    for (const points of cases) expect(evaluatePrediction(up, post, end, { points }).status).toBe("inconclusive");
  });

  test("misses preserve the nearest price and the last price through expiry, deduplicating samples", () => {
    const points = chart(24);
    points[16][1] = 119;
    points.push([at(4), 100], [at(25), 140]);
    expect(evaluatePrediction(up, post, new Date(at(26)), { points })).toMatchObject({
      status: "miss", sampleCount: 24, observedPrice: 119,
      observations: [{ role: "baseline" }, { role: "closest", price: 119 }, { role: "last", price: 100 }],
    });
  });
});

test("public report links evidence, keeps undated targets out of grading, and omits full posts and future posts", () => {
  const input = { id: "11", handle: "@example", postedAt: post.toISOString(), text };
  const original = { ...input, id: "12", text: "$SOL mcap is at $34B\n$HYPE mcap is $18B\nTarget $1,000 per $HYPE" };
  const prices = chart(24);
  prices[5][1] = 140;
  const result = buildPredictionReport([
    input, original, { ...input, id: "13", postedAt: new Date(at(25)).toISOString() },
    { ...input, id: "14", text: "$FAKE to $120 by December" },
  ], { solana: prices }, end);
  expect(result.rows).toHaveLength(3);
  expect(result.rows[0]).toMatchObject({
    asset: "SOL", postUrl: "https://x.com/example/status/11", status: "hit", sampleCount: 5,
    observations: [{ role: "baseline", price: 100 }, { role: "hit", price: 140, url: "https://www.coingecko.com/en/coins/solana/historical_data" }],
  });
  expect(result.rows[0]).not.toHaveProperty("text");
  expect(result.rows[1]).toMatchObject({ asset: "HYPE", target: 1000, status: "unscorable", deadline: null, observations: [] });
  expect(result.rows[2]).toMatchObject({ asset: "FAKE", status: "inconclusive", observations: [] });
});

test("archive generation rejects gaps and keeps the first hit even with a later reversal", () => {
  const postedAt = "2026-10-04T16:00:00.000Z";
  const id = String(BigInt(Date.parse(postedAt) - 1288834974657) << 22n);
  const input = { id, handle: "example", postedAt, text };
  const prices: [number, number][] = Array.from({ length: 25 }, (_, i) => [Date.parse(postedAt) + i * 3_600_000, i === 10 ? 121 : 100]);
  const report = buildPredictionReport([input], { solana: prices }, end);
  const archive = summarizeForecasts(report.rows, { solana: prices }, report.asOf);
  expect(replayForecasts(archive)).toEqual(report);
  prices.splice(4, 1);
  expect(() => summarizeForecasts(report.rows, { solana: prices }, report.asOf)).toThrow("Incomplete hourly chart");
});

test("published forecast outcomes replay from daily extremes and hourly coverage", () => {
  const script = readFileSync("site/forecasts-data.js", "utf8");
  const report: PredictionReport = JSON.parse(script.replace(/^window\.RECEIPTS_FORECASTS = /, "").replace(/;\s*$/, ""));
  type Point = [number, number];
  const archive: ForecastArchive = JSON.parse(readFileSync("examples/forecast-observations.json", "utf8"));
  expect(forecastScript(replayForecasts(archive))).toBe(script);
  const hour = archive.intervalMs;
  expect(hour).toBe(3_600_000);
  expect(report.asOf).toBe(archive.asOf);
  expect(report.rows.map(r => r.id)).toEqual(archive.checks.map(c => c.id));
  expect(new Set(report.rows.map(r => r.id)).size).toBe(report.rows.length);
  expect(report.rows.length).toBeGreaterThan(1);
  for (const [i, check] of archive.checks.entries()) {
    const row = report.rows[i];
    const { baseline, days, last, ...target } = check;
    const start = Date.parse(check.postedAt);
    expect(row).toMatchObject(target);
    expect(row).not.toHaveProperty("text");
    expect(row.postUrl).toBe("https://x.com/" + row.handle + "/status/" + row.id);
    expect(Math.abs(start - Date.parse(postedFromId(row.id)!))).toBeLessThan(1200);
    if (check.deadline === null) {
      expect(row).toMatchObject({ status: "unscorable", observations: [], sampleCount: 0 });
      continue;
    }
    if (!baseline || !days || !last) throw new Error("Missing published evidence for " + row.id);
    const cutoff = Date.parse(check.deadline);
    const limit = Math.min(cutoff, Date.parse(report.asOf));
    const passed = (v: number) => v === check.target ? !check.strict : check.direction === "up" ? v > check.target : v < check.target;
    expect(baseline[0]).toBe(Math.floor(start / hour) * hour);
    expect(passed(baseline[1])).toBe(false);
    let cursor = baseline[0], nearest: Point | undefined;
    for (const [count, ms, price] of days) {
      const first = cursor + hour;
      cursor += hour * count;
      // Each bucket covers a contiguous UTC day (partial at the edges).
      expect(Math.floor(first / 86_400_000)).toBe(Math.floor(cursor / 86_400_000));
      expect(ms % hour === 0 && ms >= first && ms <= cursor && price > 0).toBe(true);
      if (passed(price)) expect(ms).toBe(last[0]);
      if (!nearest || Math.abs(price - check.target) < Math.abs(nearest[1] - check.target)) nearest = [ms, price];
    }
    expect(cursor).toBe(last[0]);
    expect(cursor).toBeLessThanOrEqual(limit);
    expect(row.sampleCount).toBe((cursor - baseline[0]) / hour);
    const hit = passed(last[1]);
    if (!hit) expect(limit - cursor).toBeLessThan(hour);
    const status = hit ? "hit" : cutoff > limit ? "pending" : "miss";
    expect(row.status).toBe(status);
    const evidence = (role: PredictionRow["observations"][number]["role"], [ms, price]: Point) => ({
      role, at: new Date(ms).toISOString(), price, url: "https://www.coingecko.com/en/coins/" + ASSET_IDS[row.asset] + "/historical_data",
    });
    const expected = [evidence("baseline", baseline)];
    if (status === "miss" && nearest && nearest[0] !== last[0]) expected.push(evidence("closest", nearest));
    expected.push(evidence(hit ? "hit" : "last", last));
    expect(row.observations).toEqual(expected);
  }
});

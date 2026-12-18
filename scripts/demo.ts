// Run the current checker on the archived claims without credentials, network access or writes.
import { strict as assert } from "node:assert";
import { join } from "node:path";
import { check, type CheckResult } from "../src/check.ts";
import { EXAMPLES } from "../src/example-scores.ts";
import { fmtUsd } from "../src/fig.ts";
import type { CallRecord } from "../src/ledger.ts";
import { replayForecasts } from "./build-forecasts.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";

const examples = join(import.meta.dir, "../examples");

function leaderboardLines(): string[] {
  const { accounts, minimum } = leaderboardSnapshot();
  const total = (key: "checked" | "held" | "off" | "clean") => accounts.reduce((sum, account) => sum + account[key], 0);
  const count = (n: number) => n.toLocaleString("en-US");
  const posts = accounts.flatMap(a => a.evidence);
  const withPosts = accounts.filter(a => a.evidence.length > 0).length;
  const withChecks = accounts.filter(a => a.checked > 0).length;
  const ranked = accounts.filter(a => a.rank !== undefined).sort((a, b) => a.rank! - b.rank!);
  assert.equal(new Set(posts.map(p => p.key)).size, posts.length, "Duplicate post in leaderboard");
  assert.equal(posts.filter(p => p.held || p.off).length, total("checked"), "Checked posts disagree with leaderboard totals");
  return [
    "Receipts · Current leaderboard",
    `${count(accounts.length)} accounts tracked · ${count(posts.length)} posts scanned · ${count(total("checked"))} posts checked · ${count(ranked.length)} accounts ranked`,
    `${count(withPosts)} accounts with posts · ${count(withChecks)} with checks · ${minimum} checked posts required to rank`,
    `${count(total("held") + total("off"))} comparisons · ${count(total("off"))} outside tolerance · ${count(total("clean"))} clean posts`,
    "Each post counts once. A clean post passes every checked comparison.",
    ...ranked.slice(0, 2).map(a => `#${a.rank} @${a.handle} · ${a.clean}/${a.checked} clean posts · ${(100 * a.score!).toFixed(1)} points`),
  ];
}

async function forecastLines(): Promise<string[]> {
  const { asOf, rows } = replayForecasts(await Bun.file(join(examples, "forecast-observations.json")).json());
  const dated = rows.filter(row => row.deadline !== null);
  const outcomes = (status: "hit" | "miss" | "pending") => dated.filter(row => row.status === status).length;
  const hits = outcomes("hit"), misses = outcomes("miss");
  const lines = [
    `Price forecasts · Separate from rankings · ${asOf}`,
    `${dated.length} dated forecasts · ${hits} hit${hits === 1 ? "" : "s"} · ${misses} miss${misses === 1 ? "" : "es"} · ${outcomes("pending")} pending`,
  ];
  const samples = dated.reduce((n, row) => n + (row.sampleCount ?? 0), 0);
  lines.push(samples.toLocaleString("en-US") + " hourly checks across the dated forecasts");
  const hit = dated.find(row => row.status === "hit");
  if (hit) {
    const first = hit.observations.find(point => point.role === "hit");
    assert(first, "Missing price observation for a resolved forecast");
    const op = hit.direction === "down" ? hit.strict ? "<" : "≤" : hit.strict ? ">" : "≥";
    lines.push(`@${hit.handle} · ${hit.asset} ${op} ${fmtUsd(hit.target)} by ${hit.deadline!.slice(0, 10)} UTC`,
      `First observed hit · ${fmtUsd(first.price)} at ${first.at} · ${hit.postUrl}`);
  }
  return lines;
}

export async function demo(): Promise<string> {
  const saved: CheckResult = await Bun.file(join(examples, "havochl.result.json")).json();
  const calls: CallRecord[] = await Bun.file(join(examples, "havochl.calls.json")).json();

  // The original archive stores claim anchors and a post hash, not the full text.
  const text = saved.verdicts.map(v => v.kind === "vague"
    ? `Target ${v.anchor} per ${v.token}`
    : `${v.token} ${v.anchor}`).join("\n");
  const { result } = await check({ text, postedAt: saved.postedAt, url: EXAMPLES.havochl }, {
    cg: {},
    deps: {
      now: () => new Date(saved.checkedAt),
      sleep: async () => {},
      fetch: (async (url: string) => {
        const call = calls.find(c => c.url === url);
        assert(call, `No recorded response for ${url}`);
        return Response.json(call.response, { status: call.status });
      }) as typeof fetch,
    },
  });

  const claims = (r: CheckResult) => r.verdicts.map(v => [v.token, v.anchor, v.status, v.sources]);
  assert.deepEqual(claims(result), claims(saved), "Replay disagrees with the archived verdicts");
  assert.deepEqual(result.counts, { checks: 1, off: 1, unknown: 0, vague: 1 });
  const lines = [
    ...leaderboardLines(), "",
    ...await forecastLines(), "",
    "Receipts · Offline replay of saved CoinGecko data",
    `@Havochl_ · ${saved.postedAt} · ${result.url}`,
    "Reconstructed claims from examples/havochl.result.json",
    "",
  ];
  const trace: string[] = [];
  for (const v of result.verdicts) {
    if (v.status === "vague") {
      lines.push(`~ ${v.token} target ${v.anchor} · Forecast excluded from scoring (no deadline)`);
      continue;
    }
    const label = v.status === "checks" ? "✓ Held" : "✗ Off";
    lines.push(`${label} · ${v.token} ${v.anchor} [${v.sources.join(", ")}]\n  ${v.text}`);
    for (const id of v.sources) {
      const source = result.sources.find(s => s.id === id);
      const original = saved.sources.find(s => s.id === id);
      assert(source && original && !source.failed && source.url === original.url);
      assert.equal(source.responseSha256, original.responseSha256, `History response ${id} changed`);
      trace.push(`[${id}] ${source.url}\n    HTTP ${source.status} · SHA-256 verified ${source.responseSha256.slice(0, 16)}…`);
    }
  }

  return [...lines, "", "Historical requests · examples/havochl.calls.json", ...trace].join("\n");
}

if (import.meta.main) console.log(await demo());

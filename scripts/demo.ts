// Run the current checker on the archived claims without credentials, network access or writes.
import { strict as assert } from "node:assert";
import { join } from "node:path";
import { check, type CheckResult } from "../src/check.ts";
import { EXAMPLES } from "../src/example-scores.ts";
import type { CallRecord } from "../src/ledger.ts";
import { loadStore, MIN_POSTS, scoreAccounts, wilsonLower } from "../src/scores.ts";

const examples = join(import.meta.dir, "../examples");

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
    "Receipts · Offline replay of saved CoinGecko data",
    `@Havochl_ · ${saved.postedAt} · ${result.url}`,
    "Reconstructed claims from examples/havochl.result.json",
    "",
  ];
  const trace: string[] = [];
  for (const v of result.verdicts) {
    if (v.status === "vague") {
      lines.push(`~ ${v.token} target ${v.anchor} · Forecast excluded from scoring`);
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

  const accounts = scoreAccounts(loadStore(join(examples, "kol-results.json")));
  const posts = accounts.reduce((n, a) => n + a.checkedPosts, 0);
  const numbers = accounts.reduce((n, a) => n + a.numbers, 0);
  const most = Math.max(...accounts.map(a => a.checkedPosts));
  const ranked = accounts.filter(a => a.ranked).length;
  const perfect = (n: number) => `${n}/${n} clean posts → ${(100 * wilsonLower(n, n)).toFixed(1)} points`;
  return [
    ...lines, "", "Historical requests · examples/havochl.calls.json", ...trace,
    "", "Archived study · examples/kol-results.json",
    `${accounts.length} accounts · ${posts} checked posts · ${numbers} checked numbers · ${ranked} ranked`,
    `The largest sample was ${most} checked posts. Ranking requires ${MIN_POSTS}. Each post counts once.`,
    "", "Fictional comparison · More evidence at the same clean rate",
    `${perfect(10)}  |  ${perfect(50)}`,
  ].join("\n");
}

if (import.meta.main) console.log(await demo());

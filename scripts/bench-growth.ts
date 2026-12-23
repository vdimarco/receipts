// Offline only. Exercise the opt-in inbox, the real public excerpt parser,
// hourly queue, SQLite cache, exports and 30-day expiry on a synthetic clock.
// No public score, service, contributor database or provider is touched.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox } from "../src/contributions.ts";
import { ReviewQueue } from "../src/review.ts";
import { postedFromId } from "../src/grade.ts";
import type { Deps } from "../src/ledger.ts";

const total = Number(Bun.argv[2] ?? 116_700);
if (Bun.argv.length > 3 || !Number.isSafeInteger(total) || total < 1 || total > 250_000) {
  throw new Error("Usage: bun run scripts/bench-growth.ts [1–250000 synthetic links]");
}
const authors = Math.min(4400, Math.max(1, Math.floor(total / 10)));
const hour = 3_600_000, week = 168 * hour, start = Date.parse("2025-01-06T00:00:00Z");
const coins = ["bitcoin", "ethereum", "solana"], symbols = ["BTC", "ETH", "SOL"];
const time = (i: number) => start + Math.floor(i / 60) * hour + (i % 60) * 60_000;
const id = (i: number) => String(BigInt(time(i) - 1288834974657) << 22n);
const url = (i: number) => "https://x.com/fixture_" + (i % authors) + "/status/" + id(i);
const index = (key: string) => (Date.parse(postedFromId(key)!) - start) / 60_000;
const matches = (i: number) => (Math.floor(i / authors) + i) % 10 !== 0;
let now = start + week, reads = 0, charts = 0, duplicates = 0, hits = 0;
let passes = 0, reviewed = 0, misses = 0, maxStored = 0;
const byAuthor = new Map<string, number>();
const ids = new Set<string>();

// Strict fixture transport. Unexpected calls fail, with no network fallback.
const fixtures: Deps = {
  now: () => new Date(now),
  sleep: async () => {},
  fetch: (async (target: string, init: RequestInit) => {
    const request = new URL(target);
    assert.equal(init.credentials, "omit");
    assert.equal(init.redirect, "error");
    if (request.origin === "https://publish.x.com" && request.pathname === "/oembed") {
      reads++;
      const link = request.searchParams.get("url")!;
      const [, , , handle, , key] = link.split("/");
      const i = index(key);
      assert.equal(link, url(i));
      const body = "$" + symbols[i % 3] + " at $" + (matches(i) ? "100" : "150");
      return Response.json({
        type: "rich", url: link, author_url: "https://x.com/" + handle, provider_name: "X",
        html: '<blockquote class="twitter-tweet"><p>' + body + '</p>&mdash; Fixture (@' +
          handle + ') <a href="' + link + '">UTC</a></blockquote>',
      });
    }
    assert.equal(request.origin, "https://api.coingecko.com");
    assert.ok(coins.some(c => request.pathname === "/api/v3/coins/" + c + "/market_chart/range"));
    charts++;
    const end = Number(request.searchParams.get("to")) * 1000;
    // Hourly readings for this closed week only. Every post is a spot price.
    return Response.json({ prices: Array.from({ length: 168 }, (_, i) => [end - week + i * hour, 100]) });
  }) as typeof fetch,
};

const dir = mkdtempSync(join(tmpdir(), "receipts-bench-growth-"));
const path = join(dir, "inbox.sqlite");
const inbox = new ContributionInbox(path);
const queue = new ReviewQueue({ path, signal: new AbortController().signal, published: new Set(), progress: new Map(), deps: fixtures });
const started = performance.now();
try {
  for (let offset = 0; offset < total; offset += 60) {
    const n = Math.min(60, total - offset);
    now = start + week + passes * hour;
    // Up to 20 distinct links and a replay per 20 simulated minutes. This
    // tests the inbox directly. HTTP origin and rate limits have separate tests.
    for (let j = 0; j < n; j += 20) {
      const batch = Array.from({ length: Math.min(20, n - j) }, (_, k) => url(offset + j + k));
      const submitted = now - hour + j * 60_000;
      assert.equal(inbox.submitBatch(batch, submitted), "accepted");
      assert.equal(inbox.submit(batch[0], submitted), "accepted");
      duplicates++;
    }
    inbox.expire(now);
    const pass = await queue.run();
    assert.equal(pass?.considered, n);
    assert.equal(pass?.ready, n);
    assert.ok(pass.charts <= 12);
    hits += queue.passMetrics.cacheHits;
    passes++;
    // Read private output periodically, before older batches age out.
    if (passes % 168 === 0 || offset + n === total) {
      const rows = queue.results(now);
      maxStored = Math.max(maxStored, rows.length);
      for (const row of rows) {
        if (ids.has(row.url)) continue;
        const [, , , handle, , key] = row.url.split("/");
        const i = index(key);
        assert.equal(row.url, url(i));
        assert.equal(row.outcome, "review");
        assert.equal(row.checks.length, 1);
        const check = row.checks[0];
        assert.equal(check.token, symbols[i % 3]);
        assert.equal(check.match, matches(i));
        assert.equal(Date.parse(check.at), Math.floor(time(i) / hour) * hour);
        ids.add(row.url);
        byAuthor.set(handle, (byAuthor.get(handle) ?? 0) + 1);
        reviewed++;
        if (!check.match) misses++;
      }
      assert.equal(reviewed, offset + n);
    }
  }
  assert.equal(reads, total);
  assert.equal(byAuthor.size, authors);
  assert.equal(reviewed, total);
  assert.equal(queue.counts(now).pending, 0);
  assert.equal(charts, Math.floor((total - 1) / (60 * 168)) * 3 + Math.min(3, (total - 1) % (60 * 168) + 1));
  assert.equal(hits + charts, (passes - 1) * 3 + Math.min(3, (total - 1) % 60 + 1));
  console.log(JSON.stringify({ mode: "offline synthetic hourly passes, three shared assets, no publication",
    distinctLinks: total, duplicates, passes, simulatedPostReads: reads, simulatedMarketRequests: charts,
    persistedChartHits: hits, exportedForReview: reviewed, outsideTolerance: misses, fixtureAuthors: byAuthor.size,
    authorsWithTenOrMore: [...byAuthor.values()].filter(n => n >= 10).length,
    largestExport: maxStored, elapsedMs: Math.round(performance.now() - started) }));
} finally {
  queue.close();
  inbox.close();
  rmSync(dir, { recursive: true, force: true });
}

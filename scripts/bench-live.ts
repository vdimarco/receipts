// Offline, synthetic throughput check. Tests the stream decoder, deduplication, checker,
// shared cache, SQLite and ranking. The network and all provider responses are simulated.
import { strict as assert } from "node:assert";
import { auditStream } from "../src/live.ts";
import { LiveStore } from "../src/live-store.ts";
import { liveMarket } from "../src/live-market.ts";
import { streamPosts, planStreamRules } from "../src/x-stream.ts";

const accounts = Number(Bun.argv[2] ?? 1000);
if (!Number.isSafeInteger(accounts) || accounts < 1 || accounts > 10000) throw new Error("Pass 1 to 10000 accounts.");
const handles = Array.from({ length: accounts }, (_, i) => "fixture_" + i);
const rules = planStreamRules(handles).map((r, i) => ({ id: String(i + 1), ...r }));
const mapping = new Map(rules.flatMap(r => Array.from(r.value.matchAll(/from:(\w+)/g), match => [match[1], { id:r.id, tag:r.tag }] as const)));
const time = "2026-12-12T09:21:17.000Z";
const base = BigInt(Date.parse(time) - 1288834974657) << 22n;
const connection = new AbortController();
const frames = accounts * 11;
let emitted = 0;
const encode = new TextEncoder();
const stream = streamPosts({
  handles, signal: connection.signal, maxEvents: frames, token: "offline",
  fetch: (async (url: string) => {
    if (new URL(url).pathname.endsWith("/rules")) return Response.json({ data: rules });
    return new Response(new ReadableStream({
      pull(controller) {
        let buffer = "";
        for (let batch = 0; batch < 16 && emitted < frames; batch++, emitted++) {
          const account = Math.floor(emitted / 11), n = emitted % 11;
          const name = handles[account], author = String(account + 1);
          const id = String(base + BigInt(10 * account + n % 10)); // Repeat each first post.
          buffer += JSON.stringify({
            data: { id, author_id: author, text: n % 10 === 0 ? "$SOL at $200" : "$SOL at $240", created_at: time },
            includes: { users: [{ username: name, id: author }] }, matching_rules: [mapping.get(name)],
          }) + "\r\n";
        }
        controller.enqueue(encode.encode(buffer));
        if (emitted === frames) controller.close();
      },
    }));
  }) as typeof fetch,
});
const signal = new AbortController().signal;
const sol = { id: "solana", symbol: "SOL", name: "Solana", market_cap_rank: 5, current_price: 240, last_updated: time };
const market = liveMarket({ maxCalls: 20, perMinute: 60, signal, deps: {
  now: () => new Date(time), sleep: async () => {},
  fetch: (async (url: string) => Response.json(url.includes("/search?") ? { coins: [sol] } : [sol])) as typeof fetch,
} });
const store = new LiveStore(":memory:");
try {
  const start = performance.now();
  const stats = await auditStream(stream, { store, signal, market, cg: {}, stopReading: () => connection.abort() });
  const elapsedMs = Math.round(performance.now() - start);
  const summary = store.summary();
  console.log(JSON.stringify({ mode: "synthetic offline, one shared asset, fixed clock, in-memory SQLite",
    frames, elapsedMs, stats, summary, simulatedProvider: market.stats }, null, 2));
  assert.equal(stats.received, frames);
  assert.equal(stats.duplicates, accounts);
  assert.deepEqual(summary, { accounts, scanned: accounts*10, checked: accounts*10, held: accounts*9, off: accounts, ranked: accounts });
  assert.equal(market.stats.calls, 2);
  assert.equal(store.leaderboard(1)[0].rank, 1);
} finally { store.close(); }

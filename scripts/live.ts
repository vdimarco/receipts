// The default path is a replay. Only "watch --allow-paid-x" can open a network stream.
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { configFromEnv, type CheckResult } from "../src/check.ts";
import { EXAMPLES } from "../src/example-scores.ts";
import { auditStream } from "../src/live.ts";
import { liveMarket } from "../src/live-market.ts";
import { LiveStore } from "../src/live-store.ts";
import type { CallRecord, Deps } from "../src/ledger.ts";
import { parseStatusUrl } from "../src/scores.ts";
import { readHandles } from "../src/x-import.ts";
import { planStreamRules, streamPosts } from "../src/x-stream.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";

const database = "data/live.sqlite";
const print = (value: unknown) => console.log(JSON.stringify(value));
const usage = [
  "bun run live demo                           offline, in memory (default)",
  "bun run live plan [--watchlist file]        print X rule JSON only",
  "bun run live status                         show this computer's live records",
  "bun run live watch --allow-paid-x --max-events N --max-calls N --minutes N [--per-minute N] [--watchlist file]",
].join("\n");

export function roster(file?: string) {
  return file === undefined
    ? leaderboardSnapshot().accounts.map(a => a.handle)
    : readHandles(readFileSync(file, "utf8"));
}

function positive(s: string | undefined, label: string, cap: number) {
  if (!s || !/^[1-9]\d*$/.test(s) || Number(s) > cap) throw new Error("--" + label + " must be between 1 and " + cap);
  return Number(s);
}

// Build a frame from the archived claim anchors. The archive lacks an X user ID,
// so use a synthetic author ID only inside the disposable replay database.
export async function replayStream() {
  const saved: CheckResult = await Bun.file("examples/havochl.result.json").json();
  const calls: CallRecord[] = await Bun.file("examples/havochl.calls.json").json();
  const { handle, id } = parseStatusUrl(EXAMPLES.havochl)!;
  const rule = { id: "1", ...planStreamRules([handle])[0] };
  const frame = JSON.stringify({
    data: {
      id, author_id: "1", created_at: saved.postedAt,
      text: saved.verdicts.map(v => v.kind === "vague" ? "Target " + v.anchor + " per " + v.token : v.token + " " + v.anchor).join("\n"),
    },
    includes: { users: [{ id: "1", username: handle }] },
    matching_rules: [{ id: rule.id, tag: rule.tag }],
  });
  const signal = new AbortController().signal;
  const feed = streamPosts({ handles: [handle], token: "offline", maxEvents: 2, signal,
    fetch: (async (url: string) => new URL(url).pathname.endsWith("/rules")
      ? Response.json({ data: [rule] })
      : new Response(frame + "\r\n\r\n" + frame + "\r\n")) as typeof fetch });
  const times = new WeakMap<Response, Date>();
  const deps: Deps = {
    fetchedAt: response => times.get(response),
    now: () => new Date(saved.checkedAt), sleep: async () => {},
    fetch: (async (url: string) => {
      const call = calls.find(c => c.url === url);
      if (!call) throw new Error("No archived response");
      const response = Response.json(call.response, { status: call.status });
      times.set(response, new Date(call.fetchedAt));
      return response;
    }) as typeof fetch,
  };
  const market = liveMarket({ maxCalls: 20, perMinute: 60, signal, deps });
  const store = new LiveStore(":memory:");
  try {
    const run = await auditStream(feed, { store, market, cg: {}, signal, stopReading() {} });
    const summary = store.summary();
    const event = store.recent(1)[0];
    if (run.duplicates !== 1 || summary.scanned !== 1 || summary.checked !== 1 || summary.held !== 1 || summary.off !== 1 ||
        ![4, 5].every(n => event.evidence.some(e => e.sources.some(s => s.responseSha256 === saved.sources[n - 1].responseSha256)))) {
      throw new Error("Stream replay no longer matches the saved checks");
    }
    return { mode: "offline replay", run, summary, url: event.url, evidence: event.evidence, record: event };
  } finally { store.close(); }
}

export async function main(args: string[], env: Record<string, string | undefined> = process.env) {
  const [mode = "demo", ...flags] = args;
  if (mode === "--help") return console.log(usage);
  if (mode === "demo" && !flags.length) return print(await replayStream());
  if (mode === "status" && !flags.length) {
    if (!(await Bun.file(database).exists())) return print({ state: "No live records yet" });
    const store = new LiveStore(database);
    try { print({ summary: store.summary(), leaderboard: store.leaderboard(), recent: store.recent(10) }); }
    finally { store.close(); }
    return;
  }
  if (mode === "plan") {
    const { values } = parseArgs({ args: flags, options: { watchlist: { type: "string" } } });
    return print({ add: planStreamRules(roster(values.watchlist)) });
  }
  if (mode !== "watch") throw new Error(usage);
  const { values } = parseArgs({ args: flags, options: {
    "allow-paid-x": { type: "boolean" }, watchlist: { type: "string" },
    "max-events": { type: "string" }, "max-calls": { type: "string" },
    "per-minute": { type: "string" }, minutes: { type: "string" },
  } });
  if (!values["allow-paid-x"]) throw new Error("Paid X access is disabled. Preview rules with bun run live plan.");
  const maxEvents = positive(values["max-events"], "max-events", 1_000_000);
  const maxCalls = positive(values["max-calls"], "max-calls", 1_000_000);
  const minutes = positive(values.minutes, "minutes", 1440);
  const perMinute = positive(values["per-minute"] ?? "20", "per-minute", 1000);
  const token = env.X_BEARER_TOKEN;
  if (!token?.trim()) throw new Error("X_BEARER_TOKEN is required for live intake");
  const handles = roster(values.watchlist);
  const rules = planStreamRules(handles);
  const store = new LiveStore(database);
  const run = new AbortController();
  const input = new AbortController();
  const stop = () => run.abort();
  const timeout = setTimeout(stop, minutes * 60_000);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const market = liveMarket({ maxCalls, perMinute, signal: run.signal });
  const counts: Record<string, number> = {};
  try {
    print({ type: "starting", accounts: handles.length, rules: rules.length, maxEvents, maxCalls, minutes, perMinute });
    const feed = streamPosts({ handles, token, maxEvents, signal: AbortSignal.any([run.signal, input.signal]),
      onEvent(kind) {
        counts[kind] = (counts[kind] ?? 0) + 1;
        if (kind === "connected" || kind === "reconnect") print({ type: kind });
      } });
    const stats = await auditStream(feed, {
      store, market, cg: configFromEnv(env).cg, signal: run.signal,
      stopReading: () => input.abort(),
      onRecord: record => print({ type: "post", record, summary: store.summary() }),
    });
    print({ type: "finished", stats, frames: counts, provider: market.stats, summary: store.summary(), leaderboard: store.leaderboard() });
  } finally {
    clearTimeout(timeout);
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
    run.abort();
    store.close();
  }
}

if (import.meta.main) main(Bun.argv.slice(2)).catch(err => {
  console.error(err instanceof Error ? err.message : "Stream failed");
  process.exitCode = 1;
});

// A hosted run consumes one explicit authorization before the first request.
// The listener can remain online for on-demand checks after the stream stops.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";
import { configFromEnv } from "./check.ts";
import { realDeps } from "./ledger.ts";
import { auditStream } from "./live.ts";
import { liveMarket } from "./live-market.ts";
import type { LiveStore } from "./live-store.ts";
import { planStreamRules, streamPosts } from "./x-stream.ts";

type WorkerState = "standby" | "streaming" | "paused" | "connecting";
interface WorkerOptions {
  store: LiveStore;
  handles: string[];
  env: Record<string, string | undefined>;
  signal: AbortSignal;
  /** Existing persistent directory shared with the live leaderboard. */
  directory: string;
  onRecord?: () => void;
  /** Injected for offline tests. All X and verification requests go through it. */
  fetch?: typeof fetch;
}

function limit(value: string | undefined, max: number) {
  return value && /^[1-9]\d*$/.test(value) && Number(value) <= max ? Number(value) : 0;
}

function reserveRun({ env, directory }: WorkerOptions, runId: string) {
  if (!directory) return false;
  const path = realpathSync(directory);
  // A deploy with a detached Railway volume must never reset the run budget.
  if (env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_ID || env.RAILWAY_VOLUME_MOUNT_PATH) {
    const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
    if (!mount || !isAbsolute(mount)) return false;
    const rel = relative(realpathSync(mount), path);
    if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) return false;
  }
  const db = new Database(join(path, "live-runs.sqlite"), { create: true });
  try {
    db.exec(`PRAGMA busy_timeout = 5000;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS runs (digest TEXT PRIMARY KEY, started TEXT NOT NULL);`);
    const digest = createHash("sha256").update(runId).digest("hex");
    return db.query("INSERT INTO runs VALUES (?, ?) ON CONFLICT(digest) DO NOTHING")
      .run(digest, new Date().toISOString()).changes === 1;
  } finally {
    db.close();
  }
}

export function startLiveWorker(options: WorkerOptions): { state: () => WorkerState; done: Promise<void> } {
  const { env, signal, handles, store } = options;
  const runId = env.RECEIPTS_LIVE_RUN_ID?.trim();
  let state: WorkerState = runId ? "paused" : "standby";

  async function run() {
    const token = env.X_BEARER_TOKEN;
    const maxEvents = limit(env.RECEIPTS_LIVE_MAX_EVENTS, 1_000_000);
    const maxCalls = limit(env.RECEIPTS_LIVE_MAX_CALLS, 1_000_000);
    const minutes = limit(env.RECEIPTS_LIVE_MINUTES, 1440);
    const perMinute = limit(env.RECEIPTS_LIVE_PER_MINUTE ?? "20", 1000);
    if (signal.aborted || !runId || !token || /\s/.test(token) || !maxEvents || !maxCalls || !minutes || !perMinute) return;
    planStreamRules(handles);
    if (!reserveRun(options, runId)) return;

    state = "connecting";
    const deadline = new AbortController();
    const reader = new AbortController();
    const session = AbortSignal.any([signal, deadline.signal]);
    const timer = setTimeout(() => deadline.abort(), minutes * 60_000);
    try {
      const market = liveMarket({
        maxCalls, perMinute, signal: session,
        deps: options.fetch ? { ...realDeps, fetch: options.fetch } : realDeps,
      });
      const feed = streamPosts({
        handles, token, maxEvents, fetch: options.fetch, signal: AbortSignal.any([session, reader.signal]),
        onEvent(kind) {
          if (kind === "connected") state = "streaming";
          if (kind === "reconnect") state = "connecting";
          if (kind === "limit") state = "paused";
        },
      });
      await auditStream(feed, {
        store, market, signal: session, cg: configFromEnv(env).cg,
        stopReading: () => reader.abort(), onRecord: options.onRecord,
      });
    } finally {
      clearTimeout(timer);
      deadline.abort();
      state = "paused";
    }
  }

  // A bad configuration, storage failure or rejected stream must not crash the
  // public service, disclose provider responses, or retry a consumed run ID.
  const done = run().catch(() => { state = "paused"; });
  return { state: () => state, done };
}

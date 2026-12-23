// One stream connection, a small in-memory work queue, and a single SQLite writer.
// No wallet and no outDir. The stream can never publish a memo or write the extension's scores.
import { check, type CheckConfig, type CheckResult } from "./check.ts";
import { parseClaims } from "./claims.ts";
import { hasFailedSource } from "./scores.ts";
import type { LiveStore } from "./live-store.ts";
import type { StreamPost } from "./x-stream.ts";

export interface AuditOptions {
  store: LiveStore;
  market: { deps: NonNullable<CheckConfig["deps"]>; exhausted(): boolean };
  cg: CheckConfig["cg"];
  signal: AbortSignal;
  stopReading: () => void;
  onRecord?: (record: ReturnType<LiveStore["recent"]>[number]) => void;
  workers?: number;
  capacity?: number;
}

// Never apply a delayed spot reading to an old post. Older replay fixtures use
// check()'s historical path (over an hour), with the original observation time.
function stale(age: number) {
  return age > 60_000 && age <= 3_600_000;
}

export async function auditStream(feed: AsyncIterable<StreamPost>, options: AuditOptions) {
  const { store, market, signal, workers = 3, capacity = 32 } = options;
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 16 ||
      !Number.isSafeInteger(capacity) || capacity < workers || capacity > 256) throw new Error("Invalid audit capacity");
  const stats = { received: 0, duplicates: 0, saved: 0, stale: 0, unavailable: 0, deferred: 0, highWater: 0 };
  const pending = new Set<string>();
  const queue: StreamPost[] = [];
  const running = new Set<Promise<void>>();
  let failure: unknown;
  let stopped: "provider_limit" | "queue_full" | "aborted" | undefined;
  function stop(reason: NonNullable<typeof stopped>) {
    if (!stopped) {
      stopped = reason;
      options.stopReading();
    }
  }

  function save(post: StreamPost, result?: CheckResult) {
    if (!store.record(post, result)) {
      stats.duplicates++;
      return;
    }
    stats.saved++;
    options.onRecord?.(store.recent(1)[0]);
  }

  async function audit(post: StreamPost) {
    const age = () => market.deps.now().getTime() - Date.parse(post.postedAt);
    if (signal.aborted || failure || market.exhausted()) {
      stats.deferred++;
      return;
    }
    const initialAge = age();
    if (!Number.isFinite(initialAge) || initialAge < 0 || stale(initialAge)) {
      stats.stale++;
      return;
    }
    if (!parseClaims(post.text.slice(0, 2000)).some(c => c.kind !== "vague")) {
      save(post);
      return;
    }
    const { result } = await check({ text: post.text, postedAt: post.postedAt, url: post.url },
      { cg: options.cg, deps: market.deps, includeObserved: true });
    // A network failure or an expired spot window can be retried after redelivery.
    // Neither can silently turn into a win, a miss, or a terminal duplicate.
    if (signal.aborted || hasFailedSource(result)) stats.unavailable++;
    else if (initialAge <= 60_000 && (age() > 60_000 || result.verdicts.some(v => {
      if (v.status !== "checks" && v.status !== "off") return false;
      // Holder and pool calls expose retrieval times only. Never imply an exact
      // post-time market observation for a metric with no provider timestamp.
      if (v.kind === "holders" || v.kind === "liquidity") return false;
      const quote = Date.parse(v.observedAt ?? "");
      return !Number.isFinite(quote) || quote < Date.parse(post.postedAt) - 60_000 || quote > market.deps.now().getTime();
    }))) stats.stale++;
    else save(post, result);
    if (market.exhausted()) stop("provider_limit");
  }

  function schedule() {
    while (queue.length && running.size < workers) {
      const post = queue.shift()!;
      const task = audit(post).catch(err => {
        if (signal.aborted) stats.deferred++;
        else {
          failure ??= err;
          options.stopReading();
        }
      }).finally(() => {
        pending.delete(post.id);
        running.delete(task);
        schedule();
      });
      running.add(task);
    }
  }

  try {
    for await (const post of feed) {
      stats.received++;
      if (signal.aborted || stopped || failure || market.exhausted()) {
        stats.deferred++;
        stop(signal.aborted ? "aborted" : "provider_limit");
        break;
      }
      if (pending.has(post.id) || store.has(post.id)) {
        stats.duplicates++;
        continue;
      }
      pending.add(post.id);
      queue.push(post);
      stats.highWater = Math.max(stats.highWater, pending.size);
      schedule();
      // Close the billed connection before reading past capacity. Do not silently
      // discard a burst, or keep buying events while the verifier is stalled.
      if (pending.size >= capacity) {
        stop("queue_full");
        break;
      }
    }
  } catch (err) {
    if (!signal.aborted && !stopped) failure ??= err;
  } finally {
    while (running.size) await Promise.all(running);
  }
  if (failure) throw failure;
  return { ...stats, stopped: stopped ?? (signal.aborted ? "aborted" : "end") };
}

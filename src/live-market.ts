// A single live run shares its provider budget and short-lived market reads.
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { PUBLIC_BASE, PRO_BASE } from "./coingecko.ts";
import { realDeps, type Deps } from "./ledger.ts";

interface Snapshot {
  text: string;
  status: number;
  headers: Headers;
  started: Date;
}

function cacheable(read: Snapshot): boolean {
  if (read.status !== 200 || Buffer.byteLength(read.text) > 256 * 1024) return false;
  try {
    const data = JSON.parse(read.text);
    return !!data && typeof data === "object" && !data.error && !data.status?.error_code;
  } catch {
    return false;
  }
}

// Provider reads, queued callers and injected sleeps must all stop on cancellation.
function untilAbort<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

export function liveMarket(options: {
  maxCalls: number; perMinute: number; signal: AbortSignal; deps?: Deps; timeoutMs?: number;
}) {
  const { maxCalls, perMinute, signal, deps: base = realDeps, timeoutMs = 15_000 } = options;
  if (!Number.isSafeInteger(maxCalls) || maxCalls < 0) throw new Error("Invalid market call limit");
  if (!Number.isSafeInteger(perMinute) || perMinute < 1) throw new Error("Invalid market requests per minute");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) throw new Error("Invalid provider timeout");

  const stats = { calls: 0, hits: 0 };
  const exhausted = () => stats.calls >= maxCalls;
  const cache = new Map<string, Snapshot>();
  const active = new Map<string, Promise<Snapshot>>();
  const timestamps = new WeakMap<Response, Date>();
  const sleep = (ms: number, stop: AbortSignal) => base.sleep === realDeps.sleep
    ? delay(ms, undefined, { signal: stop }) : untilAbort(base.sleep(ms), stop);

  // Serialize admission only. A slow response does not block the next request.
  let gate = Promise.resolve();
  let next = 0;
  function admit(stop: AbortSignal) {
    const slot = gate.then(async () => {
      stop.throwIfAborted();
      if (exhausted()) throw new Error("Market call limit reached");
      const wait = next - base.now().getTime();
      if (wait > 0) await sleep(wait, stop);
      stop.throwIfAborted();
      const started = base.now();
      next = started.getTime() + Math.ceil(60_000 / perMinute);
      stats.calls++;
      return started;
    });
    gate = slot.then(() => {}, () => {});
    return slot;
  }

  const deps: Deps = {
    now: base.now,
    fetchedAt: res => timestamps.get(res),
    async sleep(ms) {
      signal.throwIfAborted();
      if (!exhausted()) await sleep(ms, signal);
    },
    fetch: (async (input, init) => {
      const request = input instanceof Request ? input : undefined;
      const url = request?.url ?? String(input);
      const caller = init?.signal ?? request?.signal;
      const stop = caller ? AbortSignal.any([signal, caller]) : signal;
      stop.throwIfAborted();
      const get = (init?.method ?? request?.method ?? "GET").toUpperCase() === "GET";
      const provider = url.startsWith(PUBLIC_BASE + "/") || url.startsWith(PRO_BASE + "/");
      // Partition by request and plan without retaining query strings or credentials.
      const key = get && provider ? createHash("sha256").update(url)
        .update(JSON.stringify([...new Headers(init?.headers ?? request?.headers)])).digest("hex") : undefined;
      const ttl = key && new URL(url).pathname.endsWith("/search") ? 300_000 : 10_000;

      async function load(): Promise<Snapshot> {
        const started = await admit(stop);
        const timeout = AbortSignal.any([stop, AbortSignal.timeout(timeoutMs)]);
        const res = await untilAbort(base.fetch(input, { ...init, signal: timeout }), timeout);
        const text = await untilAbort(res.text(), timeout);
        const headers = new Headers();
        for (const name of ["content-type", "retry-after"]) {
          const value = res.headers.get(name);
          if (value !== null) headers.set(name, value);
        }
        const read = { text, headers, status: res.status, started: base.fetchedAt?.(res) ?? started };
        if (key && cacheable(read)) {
          if (cache.size >= 128) cache.delete(cache.keys().next().value!);
          cache.set(key, read);
        }
        return read;
      }

      let read = key ? cache.get(key) : undefined;
      if (key && read && base.now().getTime() - read.started.getTime() >= ttl) {
        cache.delete(key);
        read = undefined;
      }
      let task = key ? active.get(key) : undefined;
      if (read || task) stats.hits++;
      if (!read) {
        if (!task) {
          task = load().finally(() => { if (key) active.delete(key); });
          if (key) active.set(key, task);
        }
        read = await untilAbort(task, stop);
      }
      // Each ledger receives a separately consumable body, with the original bytes
      // and request time even if another check fetched the data seconds earlier.
      const body = [204, 205, 304].includes(read.status) ? null : read.text;
      const response = new Response(body, { headers: read.headers, status: read.status });
      timestamps.set(response, read.started);
      return response;
    }) as typeof fetch,
  };
  // Independent visitor deadlines share the same upstream pacing and response cache.
  function forRequest(deadline: AbortSignal): Deps {
    const stop = AbortSignal.any([signal, deadline]);
    return {
      ...deps,
      async sleep(ms) {
        stop.throwIfAborted();
        if (!exhausted()) await sleep(ms, stop);
      },
      fetch: ((input, init) => deps.fetch(input, { ...init,
        signal: init?.signal ? AbortSignal.any([init.signal, stop]) : stop,
      })) as typeof fetch,
    };
  }
  return { deps, stats, exhausted, forRequest };
}

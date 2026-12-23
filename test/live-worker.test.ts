import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LiveStore } from "../src/live-store.ts";
import { startLiveWorker } from "../src/live-worker.ts";
import { planStreamRules } from "../src/x-stream.ts";

const handles = ["FixtureUser"];
const rule = { id: "42", ...planStreamRules(handles)[0] };
const settings = {
  X_BEARER_TOKEN: "offline-test-only",
  RECEIPTS_LIVE_RUN_ID: "fixture-1",
  RECEIPTS_LIVE_MAX_EVENTS: "1",
  RECEIPTS_LIVE_MAX_CALLS: "3",
  RECEIPTS_LIVE_MINUTES: "1",
  RECEIPTS_LIVE_PER_MINUTE: "1000",
};
const active: ReturnType<typeof startLiveWorker>[] = [];
let store: LiveStore, directory: string, controller: AbortController;

afterEach(async () => {
  controller.abort();
  await Promise.all(active.splice(0).map(task => task.done));
  store.close();
  rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  directory = mkdtempSync(join(tmpdir(), "receipts-worker-"));
  store = new LiveStore(":memory:");
  controller = new AbortController();
  const { signal } = controller;
  const urls: URL[] = [];
  const events: number[] = [];
  const created = Date.now() - 1500;
  const date = new Date(created).toISOString();
  const postId = String((BigInt(created) - 1288834974657n) << 22n);
  const sol = { symbol: "SOL", id: "solana", name: "Solana", market_cap_rank: 5, current_price: 240, last_updated: date };
  const post = {
    data: { id: postId, author_id: "23", created_at: date, text: "$SOL at $240" },
    matching_rules: [{ id: rule.id, tag: rule.tag }], includes: { users: [{ id: "23", username: handles[0] }] },
  };
  let closed = false;
  const feed = new ReadableStream<Uint8Array>({ cancel() { closed = true; } });
  const connected = Promise.withResolvers<void>();
  const config = { correct: true, idle: false };
  const mock = (async (url: string, init?: RequestInit) => {
    const request = new URL(url);
    urls.push(request);
    if (init?.method !== "GET") throw new Error("Expected a GET");
    if (request.pathname.endsWith("/rules")) return Response.json({ data: config.correct ? [rule] : [] });
    if (request.pathname.endsWith("/stream")) {
      connected.resolve();
      if (config.idle) return new Response(feed);
      return new Response(JSON.stringify(post) + "\r\n" + JSON.stringify(post) + "\r\n");
    }
    if (request.pathname.endsWith("/search")) return Response.json({ coins: [sol] });
    if (request.pathname.endsWith("/coins/markets")) return Response.json([sol]);
    throw new Error("Unexpected provider request");
  }) as typeof fetch;
  function start(env: Record<string, string | undefined> = settings, onDisk = directory) {
    const task = startLiveWorker({ handles, store, signal, directory: onDisk, env, fetch: mock, onRecord() { events.push(store.summary().checked); } });
    active.push(task);
    return task;
  }
  return { start, urls, events, config, connected, closed: () => closed };
}

test("standby makes no requests or files, even with an X token and valid limits", async () => {
  const { start, urls } = fixture();
  for (const env of [{}, { ...settings, RECEIPTS_LIVE_RUN_ID: " " }]) {
    const worker = start(env);
    await worker.done;
    expect(worker.state()).toBe("standby");
  }
  expect(readdirSync(directory)).toEqual([]);
  expect(urls).toEqual([]);
});

test("invalid configuration, missing volume or aborted startup never opens the connection", async () => {
  const { start, urls } = fixture();
  for (const change of [
    { X_BEARER_TOKEN: undefined }, { RECEIPTS_LIVE_MAX_EVENTS: undefined },
    { RECEIPTS_LIVE_MAX_CALLS: "0" }, { RECEIPTS_LIVE_MINUTES: "1441" },
    { RECEIPTS_LIVE_MAX_EVENTS: "1e2" }, { RECEIPTS_LIVE_PER_MINUTE: "2.7" },
    { RAILWAY_PROJECT_ID: "test" }, { RAILWAY_VOLUME_MOUNT_PATH: "relative" },
    { RAILWAY_VOLUME_MOUNT_PATH: join(directory, "missing") },
  ]) {
    const worker = start({ ...settings, ...change });
    await worker.done;
    expect(worker.state()).toBe("paused");
  }
  await start(settings, join(directory, "missing")).done;
  controller.abort();
  await start().done;
  expect(urls).toEqual([]);
  expect(readdirSync(directory)).toEqual([]);
});

test("one atomic reservation covers simultaneous starts, event cap, and subsequent restarts", async () => {
  const { start, urls, events } = fixture();
  const first = start({ ...settings, RAILWAY_VOLUME_MOUNT_PATH: directory });
  expect(first.state()).toBe("connecting");
  const duplicate = start();
  await Promise.all([first.done, duplicate.done]);
  expect(first.state()).toBe("paused");
  expect(duplicate.state()).toBe("paused");
  expect(store.summary()).toEqual({ scanned: 1, checked: 1, held: 1, off: 0, accounts: 1, ranked: 0 });
  expect(events).toEqual([1]);
  expect(urls.map(u => u.pathname)).toEqual([
    "/2/tweets/search/stream/rules", "/2/tweets/search/stream", "/api/v3/search", "/api/v3/coins/markets",
  ]);
  await start({ ...settings, RECEIPTS_LIVE_MAX_EVENTS: "100" }).done;
  expect(urls.length).toBe(4);
  const marker = readFileSync(join(directory, "live-runs.sqlite"));
  expect(marker.includes(settings.X_BEARER_TOKEN)).toBeFalse();
  expect(marker.includes(settings.RECEIPTS_LIVE_RUN_ID)).toBeFalse();
});

test("a rule mismatch consumes the run ID without starting the stream or accepting a retry", async () => {
  const { start, urls, config } = fixture();
  config.correct = false;
  const first = start();
  await first.done;
  expect(first.state()).toBe("paused");
  config.correct = true;
  await start().done;
  expect(urls.map(u => u.pathname)).toEqual(["/2/tweets/search/stream/rules"]);
  await start({ ...settings, RECEIPTS_LIVE_RUN_ID: "fixture-2" }).done;
  expect(store.summary().held).toBe(1);
  expect(urls.length).toBe(5);
});

test("the provider request cap stops verification without adding a false verdict", async () => {
  const { start, urls } = fixture();
  const task = start({ ...settings, RECEIPTS_LIVE_MAX_CALLS: "1" });
  await task.done;
  expect(task.state()).toBe("paused");
  expect(store.summary().scanned).toBe(0);
  expect(urls.map(u => u.pathname)).toEqual(["/2/tweets/search/stream/rules", "/2/tweets/search/stream", "/api/v3/search"]);
});

test("shutdown cancels an idle connection and the same run cannot resume", async () => {
  const { start, urls, config, connected, closed } = fixture();
  config.idle = true;
  const task = start();
  await connected.promise;
  await Bun.sleep(0);
  expect(task.state()).toBe("streaming");
  controller.abort();
  await task.done;
  expect(closed()).toBeTrue();
  expect(task.state()).toBe("paused");
  const restart = startLiveWorker({
    handles, store, directory, signal: new AbortController().signal, env: settings,
    fetch: (async (url: string) => { urls.push(new URL(url)); return new Response("", { status: 403 }); }) as typeof fetch,
  });
  await restart.done;
  expect(urls.length).toBe(2);
});

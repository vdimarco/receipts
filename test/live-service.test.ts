import { expect, test } from "bun:test";
import { liveService } from "../src/live-service.ts";
import { LiveStore } from "../src/live-store.ts";

const site = "https://receipts-blush.vercel.app";
const posted = "2026-03-12T18:49:45.581Z";
const now = new Date(Date.parse(posted) + 6000);
const url = "https://x.com/CryptoReport/status/2032167177365100000";
const post = { type: "rich", url, author_url: "https://x.com/CryptoReport", provider_name: "X", provider_url: "https://x.com",
  html: '<blockquote class="twitter-tweet"><p lang="en">$SOL at $240</p>&mdash; Crypto Report (@CryptoReport) <a href="' +
    url + '">March 12, 2026</a></blockquote>' };
async function setup(time = posted, offline = false) {
  const store = new LiveStore(":memory:");
  const calls: string[] = [];
  const sol = { symbol: "SOL", id: "solana", name: "Solana", market_cap_rank: 5, current_price: 240, last_updated: time };
  const read = (async (path: string) => {
    calls.push(path);
    if (offline) return Response.json({ error: "private provider details" }, { status: 403 });
    if (path.includes("/oembed?")) return Response.json(post);
    if (path.includes("/search?")) return Response.json({ coins: [sol] });
    if (path.includes("/coins/markets?")) return Response.json([sol]);
    if (path.includes("/market_chart/range?")) return Response.json({
      prices: [[Date.parse(posted) - 60000, 145], [now.getTime(), 240]], market_caps: [], total_volumes: [],
    });
    throw new Error("Unexpected URL");
  }) as typeof fetch;
  const request = await liveService({ store, state: () => "standby", watchlist: 536, signal: new AbortController().signal,
    deps: { now: () => now, sleep: async () => {}, fetch: read }, embedFetch: read });
  const api = (path: string, body?: unknown, origin = site, headers = {}, method = body ? "POST" : "GET") =>
    request(new Request("https://service.test/api/" + path, { method, headers: { origin, "content-type": "application/json", ...headers },
      body: JSON.stringify(body) }));
  return { store, api, calls };
}

test("replaying or inspecting an archived post is offline and cannot seed the live board", async () => {
  const { store, api, calls } = await setup();
  try {
    const replay = await (await api("replay")).json();
    expect(replay.record).toMatchObject({ held: 1, off: 1, opinion: 1 });
    expect(replay.record.authorId).toBeUndefined();
    const archived = await Bun.file("examples/havochl.calls.json").json();
    for (const figure of replay.record.evidence) for (const source of figure.sources) {
      expect(source.fetchedAt).toBe(archived[source.id - 1].fetchedAt);
    }
    const saved = await (await api("check", { url: replay.record.url })).json();
    expect(saved).toEqual({ mode: "archive", record: replay.record });
    const past = await (await api("check", { url: "https://x.com/AltcoinDaily/status/2062335204359127143" })).json();
    expect(past.mode).toBe("archive");
    expect(past.record.evidence.length).toBeGreaterThan(0);
    expect(await (await api("live")).json()).toMatchObject({
      state: "standby", watchlist: 536, summary: { scanned: 0, checked: 0, ranked: 0 }, recent: [], leaderboard: [],
    });
    expect(calls).toEqual([]);
  } finally { store.close(); }
});

test("a public post from seconds ago uses only pre-publication history, a pasted claim uses spot", async () => {
  const { store, api, calls } = await setup();
  try {
    const current = await (await api("check", { text: "$SOL at $240" })).json();
    expect(current).toMatchObject({ mode: "claim", record: { held: 1, off: 0 } });
    expect(current.record.evidence[0]).toMatchObject({ observed: 240, observedAt: posted });
    expect(current.record.evidence[0].sources[0].responseSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(calls.some(c => c.includes("x.com"))).toBe(false);
    const result = await (await api("check", { url })).json();
    expect(result).toMatchObject({ mode: "public", record: { url, postedAt: posted, held: 0, off: 1 } });
    expect(result.record.evidence[0].observed).toBe(145);
    expect(JSON.stringify(result)).not.toContain("$SOL at");
    expect(store.summary().scanned).toBe(0);
  } finally { store.close(); }
});

test("stale, missing and future prices cannot give a visitor a verdict", async () => {
  for (const date of ["", new Date(+now - 300001).toISOString(), new Date(+now + 500).toISOString()]) {
    const { api, store } = await setup(date);
    try {
      const { record } = await (await api("check", { text: "$SOL at $240" })).json();
      expect(record).toMatchObject({ held: 0, off: 0, unknown: 1 });
      expect(record.evidence[0].observed).toBeUndefined();
    } finally { store.close(); }
  }
});

test("a failed provider returns a useful error without returning provider text or changing scores", async () => {
  const { api, store } = await setup(posted, true);
  try {
    const response = await api("check", { text: "$SOL at $240" });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private provider details");
    expect(store.summary().scanned).toBe(0);
  } finally { store.close(); }
});

test("the hosted website can preflight and invalid requests never reach a provider", async () => {
  const { api, store, calls } = await setup();
  try {
    const preflight = await api("check", undefined, site, {}, "OPTIONS");
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(site);
    const extension = "chrome-extension://" + "a".repeat(32);
    expect((await api("health", undefined, extension)).headers.get("access-control-allow-origin")).toBe(extension);
    expect((await api("health", undefined, extension + ".example.org")).status).toBe(403);
    expect((await api("health")).headers.get("cache-control")).toBe("no-store");
    expect((await api("check", { url }, "https://unrelated.test")).status).toBe(403);
    expect((await api("check", { text: "no" }, site, { "content-type": "text/plain" })).status).toBe(415);
    expect((await api("check", { url }, site, { "content-length": "13000" })).status).toBe(413);
    expect((await api("check", { url: "https://example.org/" })).status).toBe(400);
    expect((await api("check", { url, text: "$SOL at $50" })).status).toBe(400);
    expect((await api("check", { text: "just an opinion" })).status).toBe(422);
    expect((await api("check", { text: "a".repeat(2001) })).status).toBe(400);
    expect((await api("watch", { paid: true })).status).toBe(404);
    expect(calls).toEqual([]);
  } finally { store.close(); }
});

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox, inboxPath, reviewLinks } from "../src/contributions.ts";
import { liveService } from "../src/live-service.ts";
import { LiveStore } from "../src/live-store.ts";

const site = "https://receipts-blush.vercel.app";
const id = "1200000000000000000";
const handle = "Public_Example";
const url = "https://x.com/" + handle + "/status/" + id;
const duplicate = url.replace(handle, handle.toLowerCase());
const conflict = url.replace(handle, "Other");
const next = url.slice(0, -1) + "1";
let dir: string, path: string, inbox: ContributionInbox, store: LiveStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "receipts-inbox-"));
  path = join(dir, "contributions.sqlite");
  inbox = new ContributionInbox(path, 2);
  store = new LiveStore(":memory:");
});
afterEach(() => {
  inbox.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

test("only unexpired, attributed links survive export, quarantine and restarts", () => {
  const now = Date.now();
  expect(inbox.submit(url, now)).toBe("accepted");
  expect(inbox.submit(duplicate, now + 1)).toBe("accepted");
  expect(reviewLinks(path)).toEqual([{ id, handle, url, receivedAt: new Date(now).toISOString() }]);
  expect(inbox.submit(conflict, now + 2)).toBe("accepted");
  expect(inbox.quarantined(now + 2)).toBe(1);
  inbox.close();
  inbox = new ContributionInbox(path, 2);
  expect(inbox.submit(url, now + 3)).toBe("accepted");
  expect(reviewLinks(path)).toEqual([]);
  expect(inbox.submit(next, now + 4)).toBe("accepted");
  const cli = Bun.spawnSync([process.execPath, "src/contributions.ts", "export", "--db", path]);
  expect(cli.exitCode).toBe(0);
  expect(JSON.parse(cli.stdout.toString())).toEqual({
    id: next.split("/").at(-1), handle, url: next, receivedAt: new Date(now + 4).toISOString(),
  });
  const expired = now + 30 * 86_400_000;
  expect(inbox.quarantined(expired)).toBe(0);
  expect(reviewLinks(path, expired)).toHaveLength(1);
  expect(reviewLinks(path, expired + 4)).toEqual([]);
  inbox.expire(expired + 4);
  expect(reviewLinks(path, now)).toEqual([]);
  expect(inbox.submit(url, expired + 5)).toBe("accepted");
  expect(reviewLinks(path, expired + 5)).toHaveLength(1);
});

test("a full inbox refuses new IDs but still quarantines conflicting attributions", () => {
  expect(inbox.submit(url)).toBe("accepted");
  expect(inbox.submit(next)).toBe("accepted");
  expect(inbox.submit(url.slice(0, -1) + "2")).toBe("full");
  expect(inbox.submit(conflict)).toBe("full");
  expect(reviewLinks(path).map(r => r.url)).toEqual([next]);
});

async function setup(enabled = true, reviewStatus?: () => Record<string, unknown>) {
  let calls = 0;
  const offline = (async () => { calls++; throw new Error("Unexpected request"); }) as unknown as typeof fetch;
  const request = await liveService({
    inbox: enabled ? inbox : undefined, store, reviewStatus, state: () => "standby", signal: new AbortController().signal,
    watchlist: 536, deps: { now: () => new Date(), fetch: offline, sleep: async () => {} }, embedFetch: offline,
  });
  function post(body: unknown, origin = site, headers = {}) {
    return request(new Request("https://api.test/api/contribute", {
      method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...headers },
    }));
  }
  function batch(body: unknown, origin = site, headers = {}) {
    return request(new Request("https://api.test/api/contribute/batch", {
      method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
      headers: { "content-type": "application/json", ...(origin ? { origin } : {}), ...headers },
    }));
  }
  return { post, batch, calls: () => calls, request };
}

test("only an explicit contribution writes a link. The private checker and live leaderboard stay separate", async () => {
  const { post, calls, request } = await setup();
  const check = await request(new Request("https://api.test/api/check", {
    method: "POST", headers: { "content-type": "application/json", origin: site },
    body: JSON.stringify({ url: "https://x.com/AltcoinDaily/status/2062335204359127143" }),
  }));
  expect(check.status).toBe(200);
  expect(reviewLinks(path)).toEqual([]);
  const preflight = await request(new Request("https://api.test/api/contribute", { method: "OPTIONS", headers: { origin: site } }));
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get("access-control-allow-origin")).toBe(site);
  for (const link of [url, duplicate, conflict, next]) {
    const response = await post({ url: link });
    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ accepted: true });
  }
  expect((await post({ url })).status).toBe(503);
  const listing = await request(new Request("https://api.test/api/contribute", { headers: { origin: site } }));
  expect(listing.status).toBe(404);
  expect(reviewLinks(path).map(r => r.url)).toEqual([next]);
  expect(store.summary()).toMatchObject({ scanned: 0, checked: 0, ranked: 0 });
  expect(store.recent()).toEqual([]);
  expect(calls()).toBe(0);
});

test("rejects unsupported sources, noncanonical links, extra fields and oversized payloads", async () => {
  const { post, calls } = await setup();
  for (const origin of ["", "https://unknown.test", "chrome-extension://" + "a".repeat(32)]) {
    expect((await post({ url }, origin)).status).toBe(403);
  }
  expect((await post({ url }, site, { "content-type": "text/plain" })).status).toBe(415);
  expect((await post({ url }, site, { "content-length": "600" })).status).toBe(413);
  expect((await post({ url: "a".repeat(513) })).status).toBe(413);
  for (const body of ["{", null, [], { text: "a claim" }, { url, text: "a claim" }, { url: [url] }]) {
    expect((await post(body)).status).toBe(400);
  }
  for (const link of [url + "?s=20", url + "/", url + "#fragment", url + "/photo/1", url.replace(handle, "i"),
    url.replace("x.com", "twitter.com"), url.replace(handle, "Bad-name"), url.replace(id, "12345"),
    url.replace(id, "0" + id), url.replace(id, "99999999999999999999"), "https://x.com/" + handle]) {
    expect((await post({ url: link })).status).toBe(400);
  }
  expect(reviewLinks(path)).toEqual([]);
  expect(calls()).toBe(0);
});

test("the contribution rate limit is isolated from private checks", async () => {
  const { post, request } = await setup();
  for (let i = 0; i < 30; i++) expect((await post({ url })).status).toBe(202);
  expect((await post({ url: next })).status).toBe(429);
  const check = await request(new Request("https://api.test/api/check", {
    method: "POST", headers: { "content-type": "application/json", origin: site },
    body: JSON.stringify({ text: "No measurable claim" }),
  }));
  expect(check.status).toBe(422);
  expect(reviewLinks(path)).toHaveLength(1);
});

test("Railway without a durable inbox leaves the checker online and rejects contributions", async () => {
  expect(inboxPath({})).toBe("data/contributions.sqlite");
  expect(inboxPath({ RAILWAY_PROJECT_ID: "demo" })).toBeUndefined();
  expect(inboxPath({ RAILWAY_VOLUME_MOUNT_PATH: "relative" })).toBeUndefined();
  expect(inboxPath({ RAILWAY_VOLUME_MOUNT_PATH: "/data" })).toBe("/data/contributions.sqlite");
  const { post, request, batch } = await setup(false);
  expect((await post({ url })).status).toBe(503);
  expect((await batch({ urls: [url] })).status).toBe(503);
  expect((await request(new Request("https://api.test/api/review-status"))).status).toBe(503);
  expect((await request(new Request("https://api.test/api/health"))).status).toBe(200);
});

const urls = Array.from({ length: 31 }, (_, i) => url.replace(id, String(BigInt(id) + BigInt(i))));
test("batch validation is atomic, first-party only, and protects private checks and authorship", async () => {
  const { batch, request, calls } = await setup();
  const endpoint = "https://api.test/api/contribute/batch";
  const options = await request(new Request(endpoint, { method: "OPTIONS", headers: { origin: site } }));
  expect(options.status).toBe(204);
  expect(options.headers.get("access-control-allow-origin")).toBe(site);
  for (const origin of ["", "https://unknown.test", "chrome-extension://" + "a".repeat(32)]) {
    expect((await batch({ urls: [url] }, origin)).status).toBe(403);
  }
  expect((await batch({ urls: [url] }, site, { "content-type": "text/plain" })).status).toBe(415);
  expect((await batch({ urls: [url] }, site, { "content-length": "4097" })).status).toBe(413);
  expect((await batch(" ".repeat(4097))).status).toBe(413);
  for (const data of [null, [], { url }, { urls: url }, { urls: [] }, { urls: urls.slice(0, 26) },
    { urls: [url], text: "private" }, { urls: [url, next + "?s=20"] }, { urls: [url, { url: next }] },
    { urls: [url, duplicate] }, { urls: [url, conflict] }, { urls: [url, next.replace(/\d+$/, "9999999999999999999")] }]) {
    expect((await batch(data)).status).toBe(400);
  }
  expect(reviewLinks(path)).toEqual([]);
  expect((await request(new Request(endpoint, { headers: { origin: site } }))).status).toBe(404);
  expect(calls()).toBe(0);
});

test("a submitted batch discloses no previous submissions, keeps conflicts quarantined and never scores links", async () => {
  inbox.close();
  inbox = new ContributionInbox(path, 50);
  const snapshot = { awaitingReview: 2, retrying: 1, pending: 4 };
  const { request, batch, calls } = await setup(true, () => snapshot);
  const earlier = Date.now() - 42_000;
  inbox.submit(duplicate, earlier);
  for (const first of [url, duplicate, conflict, url]) {
    const response = await batch({ urls: [first, next] });
    expect(response.status).toBe(202);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ accepted: true, submitted: 2 });
    if (first === duplicate) expect(reviewLinks(path)[0].receivedAt).toBe(new Date(earlier).toISOString());
  }
  expect(reviewLinks(path).map(r => r.url)).toEqual([next]);
  const response = await request(new Request("https://api.test/api/review-status", { headers: { origin: site } }));
  expect(response.status).toBe(200);
  expect(response.headers.get("access-control-allow-origin")).toBe(site);
  expect(await response.json()).toEqual(snapshot);
  expect(store.summary().scanned).toBe(0);
  expect(calls()).toBe(0);
});

test("full inbox rejects a batch without inserting any new links", async () => {
  const { batch } = await setup();
  inbox.submit(url);
  expect((await batch({ urls: [next, urls[2]] })).status).toBe(503);
  expect((await batch({ urls: [next, url] })).status).toBe(503);
  expect(reviewLinks(path).map(r => r.url)).toEqual([url]);
  expect((await batch({ urls: [next] })).status).toBe(202);
});

test("concurrent batches and single links share one 30-link budget, including repeats", async () => {
  inbox.close();
  inbox = new ContributionInbox(path, 50);
  const { batch, post, calls } = await setup();
  const attempts = await Promise.all([batch({ urls: urls.slice(0, 25) }), batch({ urls: urls.slice(0, 25) })]);
  expect(attempts.map(r => r.status).sort()).toEqual([202, 429]);
  expect((await post({ url })).status).toBe(202);
  expect((await batch({ urls: urls.slice(25, 30) })).status).toBe(429);
  expect((await batch({ urls: urls.slice(25, 29) })).status).toBe(202);
  expect((await post({ url: urls[30] })).status).toBe(429);
  expect(reviewLinks(path)).toHaveLength(29);
  expect(calls()).toBe(0);
});

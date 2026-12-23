import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox, reviewLinks } from "../src/contributions.ts";
import { importLinks, importReport } from "../scripts/review.ts";
import { ReviewQueue, chartUrl, eligible } from "../src/review.ts";
import { proveReview } from "../scripts/review-proof.ts";
import { postedFromId } from "../src/grade.ts";
import type { Deps } from "../src/ledger.ts";

const start = Date.parse("2026-11-23T00:00:00Z");
const hour = 3600000;
const idFor = (n: number) => String(BigInt(start + n * hour + 3000 - 1288834974657) << 22n);
const url = (n: number, handle = "reporter") => "https://x.com/" + handle + "/status/" + idFor(n);

function make() {
  const dir = mkdtempSync(join(tmpdir(), "receipts-review-"));
  const path = join(dir, "inbox.sqlite");
  const inbox = new ContributionInbox(path);
  const calls: string[] = [];
  let now = start + 20 * hour;
  const prices = [[start, 50100], [start + hour, 60000], [start + 2 * hour, 80000]];
  const texts = new Map<string, string>();
  const opts = {
    path, published: new Set([idFor(3)]), signal: new AbortController().signal,
    progress: new Map([["reporter", 9]]),
    publishedDays: new Map<string, Set<string>>(),
    read: async (url: string) => {
      const [, , , handle, , id] = url.split("/");
      return { id, url, handle, postedAt: postedFromId(id)!, text: texts.get(id) ?? "$BTC at $50000" };
    },
    deps: {
      now: () => new Date(now), sleep: async (_ms: number) => {},
      fetch: (async (url: string, init: RequestInit) => {
        calls.push(url);
        expect(init.credentials).toBe("omit");
        expect([...new Headers(init.headers).keys()].sort()).toEqual(["accept", "user-agent"]);
        return Response.json({ prices });
      }) as typeof fetch,
    } satisfies Deps,
  };
  const queue = new ReviewQueue(opts);
  return {
    get now() { return now; }, inbox, calls, queue, texts, opts,
    submit: (n: number, handle?: string) => inbox.submit(url(n, handle), now),
    tick: (ms: number) => { now += ms; },
    advance: (hours = 31 * 24) => { now += hours * hour; inbox.expire(now); },
    close() { queue.close(); inbox.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test("same-author repeat posts share one public chart with different cutoffs, unaffected by future values", async () => {
  const t = make();
  try {
    t.submit(0); t.submit(1); t.submit(1, "REPORTER"); t.submit(3);
    expect(await t.queue.run()).toEqual({ considered: 2, ready: 2, charts: 1 });
    expect(t.calls).toHaveLength(1);
    expect(t.calls[0]).toStartWith("https://api.coingecko.com/api/v3/coins/bitcoin/market_chart/range?");
    const rows = t.queue.results(t.now);
    expect(rows.map(row => [row.checks[0].actual, row.checks[0].match])).toEqual([[50100,true],[60000,false]]);
    expect(t.queue.summary(t.now)).toEqual({ awaitingReview: 2, retrying: 0 });
    expect(rows[0].checks[0].source.responseSha256).toHaveLength(64);
    expect(JSON.stringify(rows)).not.toContain("$BTC at");
    expect((await t.queue.run())?.considered).toBe(0);
    t.submit(1, "someone_else");
    expect(t.queue.results(t.now).map(r => r.url)).toEqual([url(0)]);
    expect(t.queue.summary(t.now).awaitingReview).toBe(1);
    t.advance();
    expect(t.queue.results(t.now)).toEqual([]);
  } finally { t.close(); }
});

test("skip promotions, ambiguous moves, and forecasts before any market request", async () => {
  const t = make();
  try {
    ["$BTC at $50000, join my giveaway", "$BTC will be at $50000", "$BTC up 30%", "existing", "Bitcoin is back above $48000. Huge pump is coming!"].forEach((text, i) => {
      t.texts.set(idFor(i), text); t.submit(i);
    });
    expect(await t.queue.run()).toEqual({ considered: 4, ready: 0, charts: 0 });
    expect(t.queue.results(t.now).every(r => r.outcome === "unscored")).toBe(true);
  } finally { t.close(); }
});

test("market data errors stop the batch on throttling and leave evidence unscored", async () => {
  const t = make();
  try {
    t.opts.deps.fetch = (async (_input: RequestInfo | URL) => Response.json({}, { status: 429 })) as typeof fetch;
    t.submit(0); t.submit(1);
    expect(await t.queue.run()).toEqual({ considered: 1, ready: 0, charts: 1 });
    expect(t.queue.results(t.now)[0]).toMatchObject({ checks: [], outcome: "retry" });
  } finally { t.close(); }
});

test("weekly grouping permits prior observations and rejects future or out-of-range posts", () => {
  const now = start + 21 * 86400000;
  expect(chartUrl("bitcoin", start, now)).toBe(chartUrl("bitcoin", start + 167 * hour, now));
  expect(chartUrl("bitcoin", start, now)).not.toBe(chartUrl("bitcoin", start + 168 * hour, now));
  expect(chartUrl("bitcoin", now + 1, now)).toBeUndefined();
  expect(chartUrl("bitcoin", now - 366 * 86400000, now)).toBeUndefined();
});


test("Radar exports and public link lists use only URL fields", () => {
  expect(importLinks(JSON.stringify([{ handle: "someone", url: url(0), id: idFor(1) }]))).toEqual([url(0)]);
  expect(importLinks(url(0) + "\n" + url(1))).toEqual([url(0), url(1)]);
  expect(importLinks("\uFEFF" + JSON.stringify([url(0), { url: url(1) }, null]))).toEqual([url(0), url(1), ""]);
  expect(() => importLinks('[{"url":"private draft"')).toThrow("Invalid Radar JSON");
});

test("private import counts unique posts, conflicted rows and skipped profiles without returning links", () => {
  const t = make();
  try {
    t.submit(2);
    const links = importLinks(JSON.stringify([
      url(0).replace("x.com", "mobile.twitter.com") + "?private=discard",
      { url: url(0, "REPORTER"), seenAt: "private", handle: "ignored" },
      url(1), url(1, "other"), url(2, "other"), "https://x.com/reporter",
      null, url(21), url(3) + "/photo/1", "https://x.com.evil/reporter",
    ]));
    const report = importReport(t.inbox, t.opts.path, links, t.now);
    expect(report).toEqual({ links: 10, accepted: 1, duplicates: 1, invalid: 4, profiles: 1, conflicts: 3, full: 0, skipped: 9 });
    expect(reviewLinks(t.opts.path, t.now).map(row => row.url)).toEqual([url(0)]);
    expect(t.inbox.quarantined(t.now)).toBe(2);
    expect(importReport(t.inbox, t.opts.path, links, t.now)).toEqual({ ...report, accepted: 0, duplicates: 2, skipped: 10 });
    expect(t.calls).toHaveLength(0);
  } finally { t.close(); }
});

test("partial imports distinguish full from repeats, preserve conflicts and permit retry", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-import-"));
  const path = join(dir, "inbox.sqlite");
  const inbox = new ContributionInbox(path, 2);
  const now = start + 20 * hour;
  try {
    const links = [url(0), url(1), url(2)];
    expect(importReport(inbox, path, links, now)).toMatchObject({ accepted: 2, full: 1, duplicates: 0 });
    expect(importReport(inbox, path, links, now)).toMatchObject({ accepted: 0, full: 1, duplicates: 2 });
    expect(importReport(inbox, path, [url(0, "other")], now)).toMatchObject({ conflicts: 1, full: 0 });
    expect(reviewLinks(path, now).map(row => row.url)).toEqual([url(1)]);
    expect(importReport(inbox, path, [url(2)], now + 31 * 24 * hour)).toMatchObject({ accepted: 1, full: 0 });
  } finally { inbox.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("only first accepted local imports receive private source credit, scoped to the original receipt", () => {
  const t = make();
  const db = new Database(t.opts.path, { readonly:true });
  const sources = () => db.query("SELECT id,received,source FROM intake_sources ORDER BY id").all();
  try {
    const add = (links:string[], source?:string) => importReport(t.inbox, t.opts.path, links, t.now, source);
    const first = t.now;
    t.submit(0);
    add([url(1)]);
    expect(add([url(0),url(1),url(2),url(2,"REPORTER")],"radar")).toMatchObject({accepted:1, duplicates:3});
    t.tick(100);
    expect(add([url(2)],"archive")).toMatchObject({accepted:0, duplicates:1});
    expect(add([url(4),url(4,"other")],"directory")).toMatchObject({conflicts:2});
    expect(sources()).toEqual([{id:idFor(2),received:first,source:"radar"}]);
    t.submit(2,"conflict");
    expect(sources()).toEqual([]);
    expect(add([url(2)],"extension").conflicts).toBe(1);
    add([url(5)],"publisher");
    expect(sources()).toEqual([{id:idFor(5),received:t.now,source:"publisher"}]);
    t.advance();
    expect(sources()).toEqual([]);
    expect(add([url(5)],"other").accepted).toBe(1);
    expect(sources()).toEqual([{id:idFor(5),received:t.now,source:"other"}]);
    expect(reviewLinks(t.opts.path,t.now)[0]).not.toHaveProperty("source");
    expect(t.calls).toHaveLength(0);
  } finally { db.close(); t.close(); }
});

test("a failed source write rolls back the new suggestion and invalid labels never write", () => {
  const t = make();
  const db = new Database(t.opts.path);
  try {
    for (const source of ["", "RADAR", "automatic", "/private/export.txt"]) {
      expect(() => importReport(t.inbox,t.opts.path,[url(0)],t.now,source)).toThrow("Invalid intake source");
    }
    db.exec("CREATE TRIGGER reject_source BEFORE INSERT ON intake_sources BEGIN SELECT RAISE(ABORT,'fixture'); END");
    expect(() => importReport(t.inbox,t.opts.path,[url(0)],t.now,"unknown")).toThrow("fixture");
    expect(reviewLinks(t.opts.path,t.now)).toEqual([]);
    expect(db.query("SELECT * FROM intake_sources").all()).toEqual([]);
  } finally { db.close(); t.close(); }
});

test("only explicit CLI source labels are stored, never raw metadata or an inferred filename", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-source-cli-"));
  try {
    const file = join(dir,"radar.json");
    const path = join(dir,"contributions.sqlite");
    const run = (...args:string[]) => Bun.spawnSync([process.execPath,"--no-env-file","run","scripts/review.ts","import",file,...args], {
      env:{RAILWAY_VOLUME_MOUNT_PATH:dir,BUN_CONFIG_NO_LOAD_ENV:"1"},
    });
    const id = BigInt(Date.now() - hour - 1288834974657) << 22n;
    const link = "https://x.com/test/status/";
    writeFileSync(file,JSON.stringify([{url:link+id,source:"extension"}]));
    expect(run("typo").exitCode).not.toBe(0);
    expect(run().exitCode).toBe(0);
    writeFileSync(file,JSON.stringify([link+id, {url:link+(id+1n),source:"extension",text:"private"}]));
    const result = run("archive");
    expect(result.exitCode).toBe(0);
    expect(JSON.parse(result.stdout.toString())).toMatchObject({accepted:1,duplicates:1});
    expect(result.stdout.toString()).not.toMatch(/archive|private|radar|https/);
    const db = new Database(path, { readonly:true });
    try {
      expect(db.query("SELECT id,source FROM intake_sources").all()).toEqual([{id:String(id+1n),source:"archive"}]);
      expect(db.query("SELECT * FROM intake_sources").get()).toHaveProperty("received");
    } finally { db.close(); }
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

test("hourly import command emits one JSON summary and uses the supplied private inbox", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-import-cli-"));
  try {
    const file = join(dir, "radar.json");
    const id = String(BigInt(Date.now() - hour - 1288834974657) << 22n);
    const link = "https://x.com/test/status/" + id;
    writeFileSync(file, JSON.stringify([link, { url: link, text: "private" }, "https://x.com/test"]));
    const run = Bun.spawnSync([process.execPath, "--no-env-file", "run", "scripts/review.ts", "import", file], {
      env: { RAILWAY_VOLUME_MOUNT_PATH: dir, BUN_CONFIG_NO_LOAD_ENV: "1" },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stderr.toString()).toBe("");
    expect(JSON.parse(run.stdout.toString())).toEqual({
      links: 3, accepted: 1, duplicates: 1, profiles: 1, invalid: 0, conflicts: 0, full: 0, skipped: 2,
    });
    expect(reviewLinks(join(dir, "contributions.sqlite")).map(r => r.url)).toEqual([link]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("closed-week charts survive restarts with original source identity and independent post cutoffs", async () => {
  const t = make();
  try {
    t.advance(168);
    t.submit(0);
    expect(await t.queue.run()).toEqual({ considered: 1, ready: 1, charts: 1 });
    const source = t.queue.results(t.now)[0].checks[0].source;
    const restarted = new ReviewQueue(t.opts);
    try {
      t.advance(1);
      t.submit(1);
      expect(await restarted.run()).toEqual({ considered: 1, ready: 1, charts: 0 });
      expect(restarted.passMetrics).toEqual({ cacheHits: 1, throttled: false });
      expect(restarted.results(t.now)[1].checks[0]).toMatchObject({ actual: 60000, match: false, source });
      t.advance(30 * 24);
      t.submit(2);
      expect((await restarted.run())?.charts).toBe(1);
      expect(t.calls).toHaveLength(2);
    } finally { restarted.close(); }
  } finally { t.close(); }
});

test("open weekly charts, failed calls and malformed series never enter the durable cache", async () => {
  const t = make();
  try {
    t.submit(0);
    await t.queue.run();
    t.submit(1);
    expect((await t.queue.run())?.charts).toBe(1);
    // The same open week was fetched again. Its original data is retained
    // only for proof, never as a market cache hit for the newer report.
    const proof = proveReview(t.opts.path, t.queue.results(t.now), undefined, new Set(), t.now);
    expect(proof.totals.exact).toBe(2);
    t.advance(168);
    const normal = t.opts.deps.fetch;
    t.opts.deps.fetch = (async (_: unknown) => Response.json({ prices: [] })) as typeof fetch;
    t.submit(2);
    expect(await t.queue.run()).toEqual({ considered: 1, ready: 0, charts: 1 });
    t.opts.deps.fetch = (async (_: unknown) => Response.json({}, { status: 503 })) as typeof fetch;
    t.submit(4);
    expect(await t.queue.run()).toEqual({ considered: 1, ready: 0, charts: 1 });
    t.opts.deps.fetch = normal;
    t.submit(5);
    expect((await t.queue.run())?.charts).toBe(1);
    expect(t.queue.counts(t.now)).toEqual({ pending: 0, awaitingReview: 2, retrying: 1, exhausted: 0, unscored: 2, ignored: 0 });
  } finally { t.close(); }
});

test("backlog counters distinguish unattempted, ignored, quarantined, published and exhausted links", async () => {
  const t = make();
  try {
    t.submit(0); t.submit(1); t.submit(2); t.submit(3); t.submit(-365 * 24);
    t.submit(2, "Other");
    expect(t.queue.counts(t.now)).toMatchObject({ pending: 2, ignored: 2 });
    const read = t.opts.read;
    t.opts.read = async link => {
      if (link === url(1)) throw new Error("Transient failure");
      return read(link);
    };
    await t.queue.run();
    expect(t.queue.counts(t.now)).toMatchObject({ pending: 0, retrying: 1, awaitingReview: 1 });
    t.opts.published.add(idFor(0));
    expect(t.queue.results(t.now).map(r => r.url)).toEqual([url(1)]);
    for (let i = 0; i < 2; i++) { t.advance(1); await t.queue.run(); }
    expect(t.queue.counts(t.now)).toEqual({ pending: 0, awaitingReview: 0, retrying: 0, exhausted: 1, unscored: 0, ignored: 3 });
    t.advance(1);
    expect((await t.queue.run())?.considered).toBe(0);
  } finally { t.close(); }
});

test("a provider throttle stops this worker and an immediate restart without spending more attempts", async () => {
  const t = make();
  try {
    t.submit(0); t.submit(1);
    const read = t.opts.read;
    t.opts.read = async () => { throw new Error("X is busy. Please try again later."); };
    expect((await t.queue.run())?.considered).toBe(1);
    expect(t.queue.passMetrics.throttled).toBe(true);
    t.opts.read = read;
    const restarted = new ReviewQueue(t.opts);
    try {
      expect((await restarted.run())?.considered).toBe(0);
      expect(restarted.counts(t.now)).toMatchObject({ pending: 1, retrying: 1 });
      t.advance(1);
      expect(await restarted.run()).toEqual({ considered: 2, ready: 2, charts: 1 });
      expect(restarted.passMetrics.throttled).toBe(false);
    } finally { restarted.close(); }
  } finally { t.close(); }
});

test("the thirteenth chart is deferred without using a retry even when the worker reopens", async () => {
  const t = make();
  try {
    for (let i = 0; i < 13; i++) t.submit(-i * 168);
    const stats = await t.queue.run();
    expect(stats?.charts).toBe(12);
    expect(t.queue.counts(t.now)).toMatchObject({ pending: 1, retrying: 0 });
    const restarted = new ReviewQueue(t.opts);
    try {
      expect((await restarted.run())?.charts).toBe(0);
      expect(t.calls).toHaveLength(12);
      t.advance(1);
      expect((await restarted.run())?.charts).toBe(1);
      expect(restarted.counts(t.now).pending).toBe(0);
    } finally { restarted.close(); }
  } finally { t.close(); }
});

test("unsupported and missing secondary figures cannot give a post a partial result", async () => {
  const t = make();
  try {
    t.texts.set(idFor(0), "$BTC at $50000 and $ETH at $2000");
    t.texts.set(idFor(1), "$BTC at $50000 and $XYZ at $2000");
    t.texts.set(idFor(2), "$BTC at $50000. $ETH up 30%.");
    const normal = t.opts.deps.fetch;
    t.opts.deps.fetch = (async (resource: string, init: RequestInit) => resource.includes("/ethereum/")
      ? Response.json({ prices: [] }) : normal(resource, init)) as typeof fetch;
    t.submit(0); t.submit(1); t.submit(2);
    expect(await t.queue.run()).toEqual({ considered: 3, ready: 0, charts: 2 });
    expect(t.queue.counts(t.now).unscored).toBe(3);
    for (const row of t.queue.results(t.now)) expect(row.checks).toEqual([]);
  } finally { t.close(); }
});

test("mixed spot headlines and probabilistic, mining or investment scenarios stay out of review", async () => {
  const t = make();
  try {
    const extra = ["72% chance BTC drops below $70,000 this month.", "Chances look good.",
      "Implied probability rises.", "The cost to mine one BTC.", "Terminal value for this investment exercise."];
    extra.forEach((body, i) => {
      t.texts.set(idFor(-i), "$BTC at $50000. " + body);
      t.submit(-i);
    });
    expect(await t.queue.run()).toEqual({ considered: extra.length, ready: 0, charts: 0 });
    expect(t.queue.counts(t.now).unscored).toBe(extra.length);
  } finally { t.close(); }
});

test("gap levels, move sizes and objectives consume no charts, even alongside a spot quote", async () => {
  const t = make();
  try {
    const examples = ["Bitcoin CME gap is at $81,000", "BTC just filled the CME futures gap at $70K",
      "Bitcoin pumped $11,000+ in 24 hours.", "Bitcoin went up $10k", "BTC up $600-700", "BTC drops $1k",
      "Bitcoin fell by $512.", "Bitcoin should be $100K", "BTC eyes $90K", "Bitcoin approaches $74k",
      "Bitcoin targeting $80K", "ETH trades at $1,900. BTC is eyeing $95,000."];
    examples.forEach((text, i) => {
      expect(eligible(text), text).toEqual([]);
      t.texts.set(idFor(-i), text);
      t.submit(-i);
    });
    expect(await t.queue.run()).toEqual({ considered: examples.length, ready: 0, charts: 0 });
    expect(t.queue.counts(t.now).unscored).toBe(examples.length);
  } finally { t.close(); }
  for (const text of ["All eyes on Bitcoin at $67,000", "Bitcoin rises to $67,000",
    "Bitcoin falls under $67,000", "Bitcoin is up above $67,000", "Bitcoin up 5% in 24 hours"]) {
    expect(eligible(text),text).toHaveLength(1);
  }
});

test("index feed templates and priced necklines hold the whole post before chart reads", async () => {
  const t = make();
  try {
    const examples = [
      "Bitcoin Fear and Greed Index is 31. Fear\nCurrent price: $63,001",
      "Fear & Greed Index: 67 — Greed. $BTC Current price: $54,000",
      "ETH trades at $1,800. Bitcoin Fear and Greed Index is -4 — Neutral. BTC current price: $55,000",
      "Bitcoin neckline at $54,000",
      "BTC neckline: $40,000",
      "ETH at $1,200. Neckline is at $1,000.",
      "SOL at $130. Eye on the $100 neckline.",
    ];
    examples.forEach((text, i) => {
      expect(eligible(text), text).toEqual([]);
      t.texts.set(idFor(-i), text);
      t.submit(-i);
    });
    expect(await t.queue.run()).toEqual({ considered: examples.length, ready: 0, charts: 0 });
    expect(t.calls).toEqual([]);
    expect(t.queue.counts(t.now).unscored).toBe(examples.length);
  } finally { t.close(); }
  for (const text of ["BTC current price: $50,000", "Bitcoin is $54,000. Watching the Fear and Greed Index.",
    "BTC at $58,000. Charts suggest a neckline."]) {
    expect(eligible(text), text).toHaveLength(1);
  }
  expect(eligible("BTC at $77,000. ETH trades at $1,800.").map(c => c.value)).toEqual([77000,1800]);
});

test("network labels, historical levels and unparsed second prices abstain before chart reads", async () => {
  const t = make();
  try {
    const examples = [
      "New listing\nChain: SOLANA 💸 Price: $0.23 🛒 Market Cap: $9M",
      "Network: Ethereum\nPrice: $0.35",
      "Bitcoin climbed back above $55,000 midweek",
      "Ethereum rose above $1,999 mid-week. Bitcoin at $54,000.",
      "BTC at $54,000. Ethereum hits 1,800.",
      "SOL trades at 127.25 USD. BTC at $54,000.",
      "BTC at $54,000\n$ETH just reached 1.8k",
    ];
    examples.forEach((text, i) => {
      expect(eligible(text), text).toEqual([]);
      t.texts.set(idFor(-i), text);
      t.submit(-i);
    });
    expect(await t.queue.run()).toEqual({ considered: examples.length, ready: 0, charts: 0 });
    expect(t.calls).toEqual([]);
    expect(t.queue.counts(t.now).unscored).toBe(examples.length);
  } finally { t.close(); }
});

test("explicit spot quotes survive an unrelated label, heading or count", () => {
  for (const text of ["Network: Solana. Bitcoin at $53,000", "On-chain: SOL at $127.",
    "Midweek update: Ethereum at $1,800.", "BTC at $54,000. ETH hits 400 transactions."]) {
    expect(eligible(text), text).toHaveLength(1);
  }
  expect(eligible("BTC at $54,000. Ethereum hits $1,800.").map(c => c.value)).toEqual([54000, 1800]);
  expect(eligible("ETH up 5.5% in 24 hours")[0]).toMatchObject({kind: "change", value: 5.5});
});

test("overlapping workers for the same inbox never dispatch the same batch twice", async () => {
  const t = make();
  const second = new ReviewQueue(t.opts);
  try {
    t.submit(0);
    const first = t.queue.run();
    expect(await second.run()).toBeUndefined();
    expect((await first)?.ready).toBe(1);
    expect((await second.run())?.considered).toBe(0);
    expect(t.calls).toHaveLength(1);
  } finally { second.close(); t.close(); }
});

test("a faster pass observes rolling dispatch limits after a slow first request in the previous hour", async () => {
  const t = make();
  try {
    const times: number[] = [];
    const read = t.opts.read;
    t.opts.read = async link => {
      times.push(t.now);
      if (times.length === 1) t.tick(20_000);
      return { ...await read(link), text: "No checkable figure" };
    };
    t.opts.deps.sleep = async (ms: number) => t.tick(ms);
    for (let j = 1; j <= 60; j++) t.submit(-j);
    expect((await t.queue.run())?.considered).toBe(60);
    t.tick(times[0] + hour - t.now);
    t.submit(0); t.submit(1);
    expect((await t.queue.run())?.considered).toBe(2);
    expect(times[60] - times[0]).toBe(hour);
    expect(times[61] - times[1]).toBeGreaterThanOrEqual(hour);
  } finally { t.close(); }
});

// Compare the same crowded inbox with different pending dates or published
// counts. Every read abstains, so the scheduler cannot learn from outcomes.
async function scheduledSample(hours: number[], published: number, covered: string[] = []) {
  const t = make();
  try {
    const arrivals: string[] = [];
    const read = t.opts.read;
    t.opts.read = async link => {
      arrivals.push(link);
      return { ...await read(link), text: "No checkable figure" };
    };
    let serial = 0;
    function submit(handle: string, offset: number) {
      const link = "https://x.com/" + handle + "/status/" + (BigInt(idFor(offset)) + BigInt(++serial));
      if (t.inbox.submit(link, t.now) !== "accepted") throw new Error("Invalid fixture");
      t.tick(1);
      return link;
    }
    const oldest = Array.from({ length: 20 }, (_, i) => submit("old_" + i, 0));
    const singletons = Array.from({ length: 70 }, (_, i) => {
      t.opts.progress.set("near_" + i, 5);
      return submit("near_" + i, 0);
    });
    if (published) t.opts.progress.set("candidate", published);
    t.opts.publishedDays.set("candidate", new Set(covered));
    const links = hours.map((h, i) => submit(i % 2 ? "Candidate" : "candidate", h));
    expect(await t.queue.run()).toEqual({ considered: 60, ready: 0, charts: 0 });
    expect(new Set(arrivals).size).toBe(60);
    expect(arrivals.filter((_, i) => i % 4 === 3)).toEqual(oldest.slice(0, 15));
    expect(t.queue.counts(t.now).pending).toBe(30 + hours.length);
    expect(t.calls).toHaveLength(0);
    return { arrivals, links, singletons, picked: arrivals.filter(a => links.includes(a)) };
  } finally { t.close(); }
}

test("a thirteen-day sample reaches the first pass, while sparse or ranked authors retain ordinary order", async () => {
  const days = Array.from({ length: 13 }, (_, i) => -24 * i);
  const sparse = await scheduledSample([...days.slice(0, 9), 1, 2, 4, 5], 0);
  expect(sparse.picked).toEqual([]);
  expect(sparse.arrivals.filter((_, i) => i % 4 !== 3)).toEqual(sparse.singletons.slice(0, 45));
  expect((await scheduledSample(days, 10)).arrivals).toEqual(sparse.arrivals);

  const threshold = await scheduledSample(days, 0);
  expect(threshold.picked).toEqual([...threshold.links].reverse());
  expect(threshold.arrivals.filter(a => threshold.singletons.includes(a))).toEqual(threshold.singletons.slice(0, 32));
  expect(threshold.picked.every(link => threshold.arrivals.indexOf(link) % 4 === 2)).toBe(true);
});

test("priority caps at fifteen slots and uses published progress plus distinct UTC dates", async () => {
  const many = await scheduledSample(Array.from({ length: 25 }, (_, i) => -24 * i), 0);
  expect(many.picked).toEqual([...many.links].reverse().slice(0, 15));
  // Same UTC day does not earn a second priority slot, even with mixed-case handles.
  const oneDay = await scheduledSample([2, 0], 8);
  expect(oneDay.picked).toEqual([oneDay.links[0]]);
  // The previous UTC day's final hour supplies a second distinct date.
  const twoDays = await scheduledSample([2, 0, -1], 8);
  expect(twoDays.picked).toEqual([twoDays.links[2], twoDays.links[1]]);
  // A covered date still gets ordinary rotation, but cannot earn a priority slot.
  const covered = await scheduledSample([2, 0, -1], 8, ["2026-11-22"]);
  expect(covered.picked).toEqual([covered.links[0]]);
});

test("a 1,500-link synthetic inbox drains in 25 capped passes, sharing one chart and reserving room for discovery", async () => {
  const t = make();
  try {
    t.advance(168);
    const arrivals: string[] = [];
    const read = t.opts.read;
    t.opts.read = async link => { arrivals.push(link); return read(link); };
    const links = Array.from({ length: 1500 }, (_, i) => {
      const author = i === 0 ? "discovery" : "author_" + (i % 125);
      if (i !== 0) t.opts.progress.set(author, 9);
      return "https://x.com/" + author + "/status/" + (BigInt(idFor(i < 750 ? 0 : 1)) + BigInt(i));
    });
    for (let i = 0; i < links.length; i += 25) {
      expect(t.inbox.submitBatch(links.slice(i, i + 25), t.now)).toBe("accepted");
    }
    for (let pass = 0; pass < 25; pass++) {
      expect(await t.queue.run()).toEqual({ considered: 60, ready: 60, charts: pass ? 0 : 1 });
      if (pass === 0) {
        expect(arrivals[3]).toBe(links[0]);
        expect(new Set(arrivals.map(link => link.split("/")[3])).size).toBe(60);
        const restarted = new ReviewQueue(t.opts);
        try { expect((await restarted.run())?.considered).toBe(0); }
        finally { restarted.close(); }
      }
      expect(t.queue.counts(t.now).pending).toBe(links.length - (pass + 1) * 60);
      t.advance(1);
    }
    expect(t.calls).toHaveLength(1);
    expect(new Set(arrivals).size).toBe(links.length);
    const results = t.queue.results(t.now);
    expect(results.filter(r => r.checks[0].match)).toHaveLength(750);
    expect(results.filter(r => !r.checks[0].match)).toHaveLength(750);
    expect(t.queue.counts(t.now).awaitingReview).toBe(1500);
  } finally { t.close(); }
}, 30_000); // 1,500 SQLite round trips take about 5 s on a shared CI runner

test("symbolic thresholds retain direction and mixed liquidation headlines stay out of review", () => {
  for (const [sign, direction] of [[">", "gte"], [">=", "gte"], ["≥", "gte"], ["<", "lte"], ["<=", "lte"], ["≤", "lte"]] as const) {
    expect(eligible("Bitcoin " + sign + " $67,000").map(c=>c.cmp)).toEqual([direction]);
  }
  expect(eligible("JUST IN: Bitcoin > $67,000")[0].cmp).toBe("gte");
  for (const text of ["Bitcoin -> $67,000 by next Friday", "Bitcoin > $60K by Friday",
    "BTC → $100,000", "Bitcoin <$2 trillion market cap", "BTC ≥ $50,000 on Monday"]) {
    expect(eligible(text)).toEqual([]);
  }
  for (const extra of ["$100 million liquidated.", "Big liquidations.", "Leveraged trades wiped out.", "Positions closed."]) {
    expect(eligible("Bitcoin above $67,000. " + extra)).toEqual([]);
  }
});

test("literal cap thresholds preserve direction and price headlines tolerate only the same ticker", () => {
  for (const [word, cmp] of [["above","gte"],["over","gte"],["below","lte"],["under","lte"]]) {
    for (const label of ["$1T Market Cap","the $1 trillion market cap milestone."]) {
      const checks = eligible("Bitcoin is back " + word + " " + label);
      expect(checks).toHaveLength(1);
      expect(checks[0]).toMatchObject({kind:"market_cap", value:1e12, cmp, token:{ref:"BTC"}});
    }
  }
  expect(eligible("BREAKING: Bitcoin <$64,000 $BTC")[0]).toMatchObject({kind:"price", cmp:"lte", value:64000, token:{ref:"BTC"}});
  expect(eligible("ETH >$2,300 #ETH")[0].cmp).toBe("gte");
  for (const text of ["Bitcoin <$64,000 $ETH", "BTC > $22K #BTC by Friday", "Bitcoin <$64,00 $BTC",
    "BTC > $22K $BTC $BTC", "#ethereum drops below $2.300", "Bitcoin back above $66.400",
    "bitcoin is currently trading at less than $60,000\nJPMorgan estimates it costs about $86,000 to mine one"]) {
    expect(eligible(text)).toEqual([]);
  }
  expect(eligible("Ethereum above $2,300")[0].value).toBe(2300);
  expect(eligible("XRP above $2.300")[0].value).toBe(2.3);
});

test("a terminal reaction can follow a present-tense move to an exact price", () => {
  for (const [verb, suffix] of [["falls"," 👀"],["surges"," 🚀"],["drops","! 📉"],["rises","🟢"]]) {
    const text = "JUST IN: Bitcoin " + verb + " to $61,655" + suffix;
    expect(eligible(text).map(c => [c.kind,c.cmp,c.value,c.token.ref])).toEqual([["price","eq",61655,"BTC"]]);
  }
  for (const text of ["Bitcoin to $61,655 🚀","Bitcoin falls to $61,655 ❓","Bitcoin falls to $61,655 👀 HODL!",
    "Bitcoin falls to $61,655 👀 then to $50,000", "Bitcoin falls to $61,655 🇨🇦", "Bitcoin surges to $61,655 🚀 by June",
    "If Bitcoin falls to $61,655 👀", "Bitcoin drops to $60K 👀?", "Bitcoin slid to $60,000 👀",
    "Bitcoin falls to $61,655 🎯", "Bitcoin rises to $61,655 🤔", "Bitcoin drops to $61,655 👀\nwin a giveaway"])
    expect(eligible(text), text).toEqual([]);
});

test("operator reconsideration is bounded, atomic on invalid inputs, and never rechecks reviewed links", async () => {
  const t = make();
  try {
    for (const n of [0,1,2]) {
      t.texts.set(idFor(n),"no figures");
      t.submit(n);
    }
    await t.queue.run();
    t.submit(4);
    t.texts.set(idFor(0), "Bitcoin falls to $50,000 👀");
    t.texts.set(idFor(1), "Bitcoin rises to $50,000 🚀");
    for (const inputs of [[], Array(26).fill(url(0)), [url(0),url(0)], [url(0),url(1,"wrong")],
      [url(0),url(4)], [url(0)+"?tracker=1"],[url(0),"https://example.com/x"]]) {
      await expect(t.queue.run(inputs)).rejects.toThrow();
    }
    expect(t.calls).toHaveLength(0);
    expect(await t.queue.run([url(0,"Reporter"),url(1),url(2)])).toEqual({considered:3,ready:2,charts:1});
    const saved = t.queue.results(t.now);
    expect(saved.map(r=>[r.url,r.outcome,r.checks[0]?.match])).toEqual([
      [url(0),"review",true],[url(1),"review",false],[url(2),"unscored",undefined]]);
    expect(t.queue.counts(t.now).pending).toBe(1);
    for (const n of [0,1,2]) await expect(t.queue.run([url(n)])).rejects.toThrow("once-unscored");
    expect(t.queue.results(t.now)).toEqual(saved);
    expect((await t.queue.run())?.considered).toBe(1);
  } finally { t.close(); }
});

test("a withdrawn, quarantined, published or expired post cannot be reactivated", async () => {
  const t = make();
  try {
    for (const n of [0,1,2,4]) { t.texts.set(idFor(n),"no claims"); t.submit(n); }
    await t.queue.run();
    t.opts.published.add(idFor(0));
    t.submit(1, "conflict");
    for (const n of [0,1]) await expect(t.queue.run([url(n)])).rejects.toThrow("once-unscored");
    t.opts.read = async () => { throw new Error("X is busy"); };
    expect((await t.queue.run([url(2)]))?.ready).toBe(0);
    expect(t.queue.passMetrics.throttled).toBe(true);
    expect(t.queue.counts(t.now).retrying).toBe(0);
    t.advance();
    await expect(t.queue.run([url(4)])).rejects.toThrow("once-unscored");
    expect(t.calls).toHaveLength(0);
  } finally { t.close(); }
});

test("an observed price cannot make wishes, approaches, portfolio totals or global rankings scoreable", () => {
  for (const text of [
    "Bitcoin reclaimed $48K, and Ethereum is moving towards $1,500.",
    "ETH is moving toward $1,500.",
    "Wishing for Bitcoin at $100,000",
    "My BTC portfolio fell to $40,000",
    "ETH dropped 12 places in global asset rankings to #105. Market cap: $190.34 BILLION."
  ]) expect(eligible(text),text).toEqual([]);
  expect(eligible("Bitcoin reclaimed $48K")[0].value).toBe(48000);
});

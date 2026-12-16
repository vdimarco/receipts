import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContributionInbox } from "../src/contributions.ts";
import { importLinks } from "../scripts/review.ts";
import { ReviewQueue, chartUrl } from "../src/review.ts";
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
    read: async (url: string) => {
      const [, , , handle, , id] = url.split("/");
      return { id, url, handle, postedAt: postedFromId(id)!, text: texts.get(id) ?? "$BTC at $50000" };
    },
    deps: {
      now: () => new Date(now), sleep: async () => {},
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
    now, inbox, calls, queue, texts, opts,
    submit: (n: number, handle?: string) => inbox.submit(url(n, handle), now),
    advance: () => { now += 31 * 86400000; inbox.expire(now); },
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
});

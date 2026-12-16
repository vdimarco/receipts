// Optional offline integration check: node test/radar-browser.cjs
// A temporary profile sees synthetic markup only. No X or market requests.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { resolve } = require("node:path");

async function testRadar() {
  const path = resolve("extension");
  const browser = await chromium.launchPersistentContext("", {
    channel: "chromium", args: ["--disable-extensions-except=" + path, "--load-extension=" + path],
  });
  try {
    browser.setDefaultTimeout(5000);
    const errors = [];
    browser.on("page", page => page.on("pageerror", e => errors.push(e.message)));
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
    const page = await browser.newPage();
    await page.goto(new URL("radar.html", worker.url()).href);
    const { ranked, tracked, duplicate, total, minimum } = await worker.evaluate(() => {
      // Intercept before opening the feed. Normal checks still use Chrome messaging.
      self.calls = [];
      self.fetch = async (url, init) => {
        const p = new URL(url).pathname;
        self.calls.push(p);
        if (p === "/health") return Response.json({ ok: true });
        if (p !== "/check") throw Error("Unexpected request " + p);
        return Response.json({ result: {
          sources: [], counts: { checks: 1 }, context: [],
          verdicts: [{ status: "checks", anchor: "$40,000", text: "Checked", figs: [] }],
        } });
      };
      const { accounts, minimum, ids } = receiptsRadarSnapshot;
      const unranked = accounts.filter(a => a.checked < minimum);
      return { ranked: accounts.find(a => a.checked >= minimum).handle, tracked: unranked.find(a => a.checked > 0),
        duplicate: ids[0], total: unranked.length, minimum };
    });
    const capture = async (name, width, height) => {
      await page.setViewportSize({ width, height });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.RECEIPTS_SHOTS) await page.screenshot({ path: process.env.RECEIPTS_SHOTS + "/" + name + ".png" });
    };
    const scan = page.locator("#radarEnabled");
    const watch = page.locator("#radarWatch");
    await page.locator("#radarEnabled:enabled").waitFor();
    assert(!await scan.isChecked() && !await watch.isChecked() && await watch.isDisabled());
    await page.locator("#watch").click();
    assert.equal(await page.locator("#watchCount").innerText(), total.toLocaleString("en-US"));
    await capture("radar-watchlist", 1366, 1024);
    await capture("radar-watchlist-mobile", 320, 880);
    await page.locator("#discover").click();
    await scan.check();
    await page.locator("#radarWatch:enabled").waitFor();
    const url = (h, n) => "https://x.com/" + h + "/status/" + String(n);
    const a = url(tracked.handle, "1800000000000000001");
    const b = url(tracked.handle, "1800000000000000002");
    const feed = await browser.newPage();
    const card = (h, post) => '<div><div><a href="/' + h + '">@' + h + '</a></div>' +
      '<p>$BTC at $40,000 <a href="' + post + '">Now</a></p></div>';
    await feed.route("**/*", route => route.fulfill({ contentType: "text/html", body:
      '<!doctype html><main>' + card(tracked.handle, a) + card(ranked, url(ranked, "1800000000000000003")) +
      card("otherlead", url("otherlead", "1800000000000000004")) + card("unseen", url("unseen", duplicate)) +
      '<div data-testid="quoteTweet">' + card("quoted", url("quoted", "1800000000000000005")) + '</div></main>' }));
    await feed.goto("https://x.com/i/radar/123");
    await feed.bringToFront();
    await page.locator("#leads .find").waitFor();
    assert.equal(await page.locator("#posts").innerText(), "1");
    assert.equal(await page.locator("#accounts").innerText(), "1");
    await page.bringToFront();
    await watch.check();
    await page.locator("#watch").click();
    await page.locator("#withLinks").check();
    await feed.bringToFront();
    await page.locator("#leads .check").waitFor();
    await page.bringToFront();
    assert.equal(await page.locator("#posts").innerText(), "2");
    assert.equal(await page.locator("#accounts").innerText(), "1");
    assert.equal(await page.locator("#leads .contribute").getAttribute("href"),
      "https://receipts-blush.vercel.app/live.html#contribute=" + encodeURIComponent(a));
    assert.equal(await page.locator("#leads .find").count(), 1);
    await scan.uncheck();
    await page.locator("#importPanel summary").click();
    await page.locator("#urls").fill(a + "\n" + b + "?tracking=ignored");
    await page.locator("#import").click();
    await page.locator("#leads summary").waitFor();
    assert.equal(await page.locator("#repeat").innerText(), "1");
    assert.equal(await page.locator("#posts").innerText(), "3");
    assert((await page.locator("#leads .progress").innerText()).includes(tracked.checked + "/" + minimum + " checked"));
    await page.locator("#leads summary").click();
    await page.locator("#leads .contribute").nth(1).waitFor();
    await capture("radar-saved", 390, 1060);
    const download = page.waitForEvent("download");
    await page.locator("#export").click();
    const file = await download;
    const rows = JSON.parse(await readFile(await file.path(), "utf8"));
    assert.deepEqual(rows.map(r => r.url).sort(), [a, b, url("otherlead", "1800000000000000004")].sort());
    for (const r of rows) assert.deepEqual(Object.keys(r).sort(), ["handle", "id", "seenAt", "url"]);
    assert.deepEqual(await worker.evaluate(() => self.calls), []);
    await feed.route(b, route => route.fulfill({ contentType: "text/html", body:
      '<article><a href="' + b + '">Now</a><div lang="en">$BTC at $40,000</div></article>' +
      '<article><span data-testid="icon-lock"></span><a href="' + a + '">Now</a><div lang="en">$BTC at $40,000</div></article>' }));
    await feed.goto(b);
    await feed.bringToFront();
    await feed.locator(".rcpt-account").nth(1).waitFor();
    assert.equal(await feed.locator(".rcpt-contribute a").getAttribute("href"),
      "https://receipts-blush.vercel.app/live.html#contribute=" + encodeURIComponent(b));
    assert.deepEqual(await worker.evaluate(() => self.calls.filter(p => p !== "/health")), ["/check", "/check"]);
    await worker.evaluate(async () => {
      self.calls = [];
      chrome.permissions.contains = async () => true;
      self.fetch = async (url, init) => {
        const p = new URL(url).pathname;
        if (p === "/api/health") return Response.json({ ok: true });
        if (p !== "/api/check") throw Error("Unexpected request " + p);
        const body = JSON.parse(init.body);
        self.calls.push(body);
        const [, , , handle, , id] = body.url.split("/");
        return Response.json({ mode: "public", record: { handle, id, held: 1, off: 0, evidence: [] } });
      };
      await chrome.storage.local.set({ hosted: true });
    });
    const hosted = feed.locator(".rcpt-hosted .rcpt-contribute a");
    await hosted.waitFor();
    assert.equal(await hosted.getAttribute("href"),
      "https://receipts-blush.vercel.app/live.html#contribute=" + encodeURIComponent(b));
    assert.deepEqual(await worker.evaluate(() => self.calls), [{ url: b }]);
    await page.bringToFront();
    page.once("dialog", d => d.accept());
    await page.locator("#clear").click();
    await page.locator("#leads .lead").waitFor({ state: "detached" });
    assert.equal(await page.locator("#posts").innerText(), "0");
    assert(!await scan.isChecked() && !await watch.isChecked());
    assert.deepEqual(errors, []);
    console.log("Radar watchlist, opt-ins, manual links, deduplication, contribution previews and mobile layout passed.");
  } finally {
    await browser.close();
  }
}

testRadar().catch(e => { console.error(e); process.exitCode = 1; });

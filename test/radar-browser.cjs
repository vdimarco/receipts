// Optional offline integration check: node test/radar-browser.cjs
// A temporary profile sees synthetic markup only. No X or market requests.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const { resolve } = require("node:path");

async function testDirectory(browser, page, ranked, tracked) {
  // Retain a profile in the temporary shortlist to distinguish local exclusions
  // from the two roster exclusions. Reading a file must not change either.
  await page.locator("#urls").fill("https://x.com/SavedFixture");
  await page.locator("#import").click();
  await page.locator("#leads .lead").filter({ hasText: /savedfixture/i }).waitFor();
  const storage = () => page.evaluate(() => chrome.storage.local.get(null));
  const before = await storage();
  const launch = page.locator('a[href="radar-directory.html"]');
  assert.equal(await launch.getAttribute("target"), "_blank");
  const opened = browser.waitForEvent("page");
  await launch.click();
  const planner = await opened;
  await planner.waitForURL(new URL("radar-directory.html", page.url()).href);
  const external = [];
  await planner.route(/^https?:/, route => {
    external.push(route.request().url());
    return route.abort();
  });
  const file = planner.locator("#file");
  await file.waitFor({ state: "attached" });
  assert(await planner.locator("#plan").isHidden());
  const stamp = new Date(Date.now() - 86400000).toISOString();
  const row = (handle, collection = "priority") => {
    const profile = "https://topkols.com/kol/" + handle.toLowerCase();
    return [handle, collection, 123456, stamp, stamp, 12, "bitcoin", profile,
      "https://ignored.invalid/search", '"Data: TopKOLs, ' + profile + '"',
      '"Data: TopKOLs, https://topkols.com"'].join(",");
  };
  const priority = Array.from({ length: 7 }, (_, i) => "fixtureauthor" + i);
  const csv = [
    "handle,collection,followers,measured,lastPost,postsPerWeek,niches,profile,manualSearch,credit,source",
    row(ranked.toUpperCase()), row(tracked.handle), row("savedfixture"),
    ...priority.map(h => row(h)), row("fixtureother", "explore"),
  ].join("\r\n");
  await file.setInputFiles({ name: "Account-prospects.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await planner.locator("#status").filter({ hasText: /\b8 leads\b/ }).waitFor();
  const query = planner.locator("#query");
  const authors = async () => Array.from((await query.textContent()).matchAll(/from:(\w+)/g), m => m[1]);
  const group = planner.locator("#group");
  const period = planner.locator("#period");
  const collection = planner.locator("#collection");
  assert.equal(await collection.inputValue(), "priority");
  assert.equal(await group.locator("option").count(), 2);
  assert.deepEqual(await authors(), priority.slice(0, 5));
  assert(await planner.locator("#prev").isDisabled());
  for (const width of [320, 1366]) {
    await planner.setViewportSize({ width, height: 900 });
    assert(await planner.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      "Directory overflows at " + width + "px");
  }
  await planner.locator("#next").click();
  assert.equal(await group.inputValue(), "1");
  assert.deepEqual(await authors(), priority.slice(5));
  assert(await planner.locator("#next").isDisabled());
  assert.deepEqual(await planner.locator("#accounts li a.credit").evaluateAll(list => list.map(a => a.href)),
    priority.slice(5).map(h => "https://topkols.com/kol/" + h));
  assert.deepEqual(await planner.locator("#accounts li a.preview").evaluateAll(list => list.map(a => a.href)),
    priority.slice(5).map(h => "https://receipts-blush.vercel.app/live.html#batch&account=" + h));
  assert.equal(await planner.locator('[href*="ignored.invalid"]').count(), 0);
  const recent = await query.textContent();
  await period.selectOption("12");
  assert.notEqual(await query.textContent(), recent);
  assert.deepEqual(await authors(), priority.slice(5));
  await period.selectOption("0");
  assert.equal(await query.textContent(), recent);
  await planner.locator("#prev").click();
  assert.deepEqual(await authors(), priority.slice(0, 5));
  await group.selectOption("1");
  assert.deepEqual(await authors(), priority.slice(5));
  await collection.selectOption("explore");
  assert.equal(await group.inputValue(), "0");
  assert.deepEqual(await authors(), ["fixtureother"]);
  assert.deepEqual(await storage(), before);
  await planner.locator("#unload").click();
  assert(await planner.locator("#plan").isHidden());
  assert.equal(await file.inputValue(), "");
  assert.deepEqual(await storage(), before);
  assert.deepEqual(external, []);
  await planner.close();
  // Seed a near-full shortlist in the disposable profile. Chromium's
  // simulated typing of 2,000 lines can time out before the submit handler.
  await page.evaluate(async () => {
    const urls = Array.from({ length: 1998 }, (_, i) => "https://x.com/pastefix" + i);
    const result = await chrome.runtime.sendMessage({ type: "radar-import", urls });
    if (result.added !== urls.length) throw Error("Could not seed the capacity test");
  });
  await page.locator("#capacity").filter({ hasText: "1,999" }).waitFor();
  const nearFull = await storage();
  const fullBatch = "https://x.com/pastefix1998\nhttps://x.com/pastefix1999";
  await page.locator("#urls").fill(fullBatch);
  await page.locator("#import").click();
  await page.locator("#feedback").filter({ hasText: /would exceed 2,000/ }).waitFor();
  assert.deepEqual(await storage(), nearFull);
  assert.equal(await page.locator("#urls").inputValue(), fullBatch);
  // A duplicate profile in the paste means the full batch now fits.
  await page.locator("#urls").fill(fullBatch.replace("pastefix1999", "SavedFixture"));
  await page.locator("#import").click();
  await page.locator("#capacity").filter({ hasText: "2,000" }).waitFor();
  assert.equal((await storage()).radarPosts.length, 2000);
}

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
    await page.locator("#planner summary").click();
    const terms = page.locator("#searchTerms");
    const first = await terms.innerText();
    assert.equal(first.match(/from:/g).length, 5);
    assert.match(first, /since:\d{4}-\d\d-\d\d until:\d{4}-\d\d-\d\d/);
    await page.locator("#nextGroup").click();
    assert.notEqual(await terms.innerText(), first);
    await page.locator("#prevGroup").click();
    await page.locator("#older").click();
    assert.notEqual(await terms.innerText(), first);
    await page.locator("#newer").click();
    assert.equal(await terms.innerText(), first);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async text => { window.lastCopy = text; } },
    }));
    await page.locator("#planner .copy").click();
    assert.equal(await page.evaluate(() => window.lastCopy), first);
    assert(!await scan.isChecked());
    await capture("radar-planner", 320, 1280);
    await page.locator("#discover").click();
    await scan.check();
    await page.locator("#radarWatch:enabled").waitFor();
    const url = (h, n) => "https://x.com/" + h + "/status/" + String(n);
    const id = (BigInt(Date.now() - 86400000) - 1288834974657n) << 22n;
    const a = url(tracked.handle, id + 1n);
    const b = url(tracked.handle, id + 2n);
    const other = url("otherlead", id + 4n);
    const feed = await browser.newPage();
    const card = (h, post) => '<div><div><a href="/' + h + '">@' + h + '</a></div>' +
      '<p>$BTC at $40,000 <a href="' + post + '">Now</a></p></div>';
    await feed.route("**/*", route => route.fulfill({ contentType: "text/html", body:
      '<!doctype html><main>' + card(tracked.handle, a).replace("$BTC", "SUI") + card(ranked, url(ranked, "1800000000000000003")) +
      card("otherlead", other).replace("$BTC", "AVAX") + card("unseen", url("unseen", duplicate)) +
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
    await page.locator("#newDates").check();
    assert.equal(await page.locator("#leads summary").count(), 0);
    assert.equal(await page.locator(".pick").inputValue(), a);
    assert(await page.locator("#preview").isHidden());
    await page.locator("#planner summary").click();
    assert((await terms.innerText()).startsWith("(from:" + tracked.handle + ") "));
    assert(await page.locator("#nextGroup").isDisabled());
    await page.locator("#planner summary").click();
    await page.locator("#newDates").uncheck();
    assert.equal(await page.locator("#posts").innerText(), "3");
    assert((await page.locator("#leads .progress").innerText()).includes(tracked.checked + "/" + minimum + " checked"));
    await page.locator("#leads summary").click();
    await page.locator("#leads .contribute").nth(1).waitFor();
    assert(await page.locator("#preview").isHidden());
    await page.locator("#pick").click();
    assert.equal(await page.locator(".pick:checked").count(), 2);
    await capture("radar-saved", 390, 1060);
    await page.locator("#discover").click();
    await page.locator(".pick").check();
    const preview = page.locator("#preview");
    const chosen = new URL(await preview.getAttribute("href"));
    assert.equal(chosen.origin + chosen.pathname, "https://receipts-blush.vercel.app/live.html");
    assert.equal(chosen.search, "");
    assert.deepEqual(decodeURIComponent(chosen.hash.slice(7)).split("\n").sort(), [a, b, other].sort());
    assert.equal(await page.locator("#selected").innerText(), "3 / 25 selected · 2 hidden");
    // Exercise the handoff with an intercepted site. A click can only preview,
    // never send the selection until the separate confirmation on the site.
    const requests = [];
    await browser.route("https://receipts-blush.vercel.app/**", async route => {
      const req = route.request();
      const { pathname, search } = new URL(req.url());
      assert.equal(req.method(), "GET");
      assert.equal(search, "");
      assert.match(pathname, /^\/(?:live\.html|live(?:-config)?\.js|archive-index\.js|(?:live|site)\.css|brand\.svg|(?:inter|space-grotesk)\.woff2|media\/paper\.webp)$/);
      return route.fulfill({ path: "site" + pathname });
    });
    await browser.route("https://receipts-audit-production.up.railway.app/**", route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      const headers = { "Access-Control-Allow-Origin": chosen.origin, "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "OPTIONS, GET, POST" };
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (path === "/api/live" && req.method() === "GET") return route.fulfill({ headers, json: {
        state: "standby", updatedAt: new Date().toISOString(), watchlist: 1, summary: { scanned: 0 }, recent: [], leaderboard: [],
      } });
      requests.push([path, req.postDataJSON()]);
      return route.fulfill({ status: 202, headers, json: { accepted: true, submitted: 3 } });
    });
    const siteOpened = browser.waitForEvent("page");
    await preview.click();
    const live = await siteOpened;
    await live.locator("#batch-list li").nth(2).waitFor();
    assert.equal(live.url(), chosen.origin + chosen.pathname);
    assert.deepEqual(requests, []);
    assert.deepEqual(await live.locator("#batch-list a").evaluateAll(a => a.map(e => e.href).sort()), [a, b, other].sort());
    await live.locator("#batch-send").click();
    await live.locator("#batch-feedback").filter({ hasText: "Received 3 links" }).waitFor();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0], ["/api/contribute/batch", { urls: decodeURIComponent(chosen.hash.slice(7)).split("\n") }]);
    await live.close();
    await page.bringToFront();
    await page.locator("#unpick").click();
    assert(await preview.isHidden());
    assert.equal(await preview.getAttribute("href"), null);
    const download = page.waitForEvent("download");
    await page.locator("#export").click();
    const file = await download;
    const rows = JSON.parse(await readFile(await file.path(), "utf8"));
    assert.deepEqual(rows.map(r => r.url).sort(), [a, b, other].sort());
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
    // One author can have more links than a set can hold. Collapsed rows
    // stay unselected and opening them never silently expands a selection.
    const many = Array.from({ length: 26 }, (_, i) => url("freshname", id + 100n + BigInt(i)));
    await page.locator("#urls").fill(many.join("\n"));
    await page.locator("#import").click();
    await page.locator("#leads .lead").filter({ hasText: "freshname" }).waitFor();
    await page.locator("#query").fill("freshname");
    await page.locator("#pick").click();
    assert.equal(await page.locator("#selected").innerText(), "1 / 25 selected");
    await page.locator("#leads summary").click();
    await page.locator("#pick").click();
    assert.equal(await page.locator(".pick:checked").count(), 25);
    assert.equal(await page.locator(".pick:disabled").count(), 1);
    const urls = new URLSearchParams(new URL(await preview.getAttribute("href")).hash.slice(1)).get("batch").split("\n");
    assert.equal(urls.length, 25);
    assert(urls.every(u => many.includes(u)));
    await capture("radar-batch", 1366, 1040);
    page.once("dialog", d => d.accept());
    await page.locator("#clear").click();
    await page.locator("#leads .lead").waitFor({ state: "detached" });
    assert.equal(await page.locator("#posts").innerText(), "0");
    assert.equal(await preview.getAttribute("href"), null);
    assert(!await scan.isChecked() && !await watch.isChecked());
    await testDirectory(browser, page, ranked, tracked);
    assert.deepEqual(errors, []);
    console.log("Radar watchlist, opt-ins, manual links, deduplication, contribution previews, batch handoff and mobile layout passed.");
  } finally {
    await browser.close();
  }
}

testRadar().catch(e => { console.error(e); process.exitCode = 1; });

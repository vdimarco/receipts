// Run with node test/live-contribute-browser.cjs. Serve only local assets and
// scripted API responses, including the hosted site's cross-origin preflight.
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const site = "https://receipts-blush.vercel.app";
const api = "https://receipts-audit-production.up.railway.app";
const assets = new Set(["live.html", "live-config.js", "live.js", "live.css", "site.css", "brand.svg",
  "inter.woff2", "space-grotesk.woff2", "media/paper.webp"]);
const cors = { "Access-Control-Allow-Origin": site, "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const original = "https://x.com/Test_News/status/1800000000000000001";
const second = "https://x.com/LongAuthorName2/status/1800000000000000002";
const timestamp = "2026-12-15T20:00:00.000Z";
const record = { postedAt: timestamp, checkedAt: timestamp, held: 0, off: 0, opinion: 0, unknown: 1, evidence: [] };

async function testContributions() {
  const browser = await chromium.launch({ channel: "chromium" });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 780 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const writes = [], errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", msg => {
      if (["error", "warning"].includes(msg.type()) && !/Failed to load resource/.test(msg.text())) errors.push(msg.text());
    });
    await page.route(/^https?:/, async route => {
      const request = route.request();
      const { origin, pathname, search } = new URL(request.url());
      const file = pathname.slice(1);
      if (origin === site && !search && request.method() === "GET" && assets.has(file)) {
        return route.fulfill({ path: "site/" + file });
      }
      if (origin === api && !search) {
        if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
        if (request.method() === "GET" && pathname === "/api/live") return route.fulfill({ headers: cors,
          json: { state: "standby", updatedAt: timestamp, watchlist: 1, summary: { accounts: 0, scanned: 0, checked: 0, ranked: 0 }, recent: [], leaderboard: [] } });
        if (request.method() === "GET" && pathname === "/api/replay") return route.fulfill({ headers: cors,
          json: { mode: "replay", record } });
        if (request.method() === "POST") {
          writes.push([pathname, request.postDataJSON()]);
          if (pathname === "/api/contribute/batch") {
            if (writes.filter(([path]) => path === pathname).length === 1)
              return route.fulfill({ status: 429, headers: cors, json: { error: "Rate limited" } });
            return route.fulfill({ status: 202, headers: cors,
              json: { accepted: true, submitted: request.postDataJSON().urls.length } });
          }
          if (pathname === "/api/check") return route.fulfill({ headers: cors,
            json: { mode: request.postDataJSON().url ? "public" : "claim", record } });
          if (pathname === "/api/contribute") {
            if (writes.filter(([path]) => path === pathname).length === 1) return route.abort("internetdisconnected");
            return route.fulfill({ status: 202, headers: cors, json: { accepted: true } });
          }
        }
      }
      errors.push("Unexpected request " + request.url());
      return route.abort();
    });
    const open = async (mode, url) => {
      await page.goto("about:blank"); // force a fresh load when only the fragment changes
      await page.goto(site + "/live.html#" + mode + "=" + encodeURIComponent(url));
      await page.locator("#state[data-mode=standby]").waitFor();
      await page.evaluate(() => document.fonts.ready);
    };
    const layout = async name => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflows");
      if (process.env.RECEIPTS_SHOTS) await page.screenshot({ fullPage: true,
        path: process.env.RECEIPTS_SHOTS + "/" + name + ".png" });
    };
    const share = page.locator("#share"), send = page.locator("#send"), input = page.locator("#url");
    await open("post", original);
    assert.equal(await input.inputValue(), original);
    assert.equal(await share.getAttribute("open"), null);
    assert.deepEqual(writes, []);
    await input.press("Enter");
    await page.locator("#result h2").filter({ hasText: "No figures scored" }).waitFor();
    await page.locator("#claim-mode").click();
    assert(await share.isHidden());
    await page.locator("#text").fill("$BTC at $48,000");
    await page.locator("#check").click();
    await page.locator("#result .byline").filter({ hasText: "Pasted claim" }).waitFor();
    assert.deepEqual(writes, [["/api/check", { url: original }], ["/api/check", { text: "$BTC at $48,000" }]]);

    await open("contribute", original);
    assert.equal(page.url(), site + "/live.html");
    assert.equal(await input.inputValue(), original);
    assert.equal(await page.locator("#result .byline a").getAttribute("href"), original);
    assert(await send.isVisible());
    assert.equal(await page.locator("#share-url").getAttribute("href"), original);
    assert.match(await share.innerText(), /30 days/);
    assert.equal(writes.length, 2);
    await layout("contribute-preview-320");
    // Invalid links hide sharing. A change of author or post requires a new confirmation.
    await input.fill("https://x.com.example.org/Test_News/status/1800000000000000001");
    assert(await share.isHidden());
    await input.fill(second.replace("x.com", "www.twitter.com") + "/?s=20#tracking");
    assert.equal(await share.getAttribute("open"), null);
    assert(!(await page.locator("#result").innerText()).includes("1800000000000000001"));
    assert.equal(await page.locator("#result a").count(), 0);
    assert.doesNotMatch(await page.locator("#notice").innerText(), /Confirm the link/);
    await share.locator("summary").click();
    assert.equal(await page.locator("#share-url").textContent(), second);
    assert.equal(await page.locator("#share-url").getAttribute("href"), second);
    assert.equal(writes.length, 2);
    await send.click();
    await page.locator("#sent").filter({ hasText: /try again/i }).waitFor();
    assert(await send.isEnabled());
    assert.equal(writes.length, 3);
    await send.click();
    await page.locator("#sent").filter({ hasText: "Received for review" }).waitFor();
    assert(await send.isHidden());
    assert.deepEqual(writes.slice(2), [["/api/contribute", { url: second }], ["/api/contribute", { url: second }]]);
    await layout("contribute-sent-320");
    // Sending a prefill directly must also dismiss the old preview and prompt.
    await open("contribute", original);
    assert.equal(writes.length, 4);
    await send.click();
    await page.locator("#sent").filter({ hasText: "Received for review" }).waitFor();
    assert.deepEqual(writes[4], ["/api/contribute", { url: original }]);
    assert.doesNotMatch(await page.locator("#result").innerText(), /Ready to review|1800000000000000001/);
    assert.doesNotMatch(await page.locator("#notice").innerText(), /Confirm the link/);
    await open("contribute", "https://example.org/other");
    assert(await share.isHidden());
    assert.equal(await input.inputValue(), "");

    const base = (BigInt(Date.now() - 86400000) - 1288834974657n) << 22n;
    const post = (index, handle = "Test_News") => "https://x.com/" + handle + "/status/" + (base + BigInt(index));
    const first = post(1), next = post(2, "LongAuthorName2");
    const batch = page.locator("#batch-send"), message = page.locator("#batch-feedback");
    const rows = page.locator("#batch-list li"), draft = page.locator("#batch-input");
    await page.goto("about:blank");
    await page.goto(site + "/live.html#batch");
    await page.locator("#state[data-mode=standby]").waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert((await page.locator("#batch").boundingBox()).y < 100);
    assert(await draft.isVisible());
    await layout("batch-entry-mobile");
    await open("batch", [first + "?s=20", post(1, "TEST_NEWS"), next, post(3), post(3, "another"), original,
      "https://x.com/onlyprofile", "https://x.com.example.com/injected", post(4, "home")].join("\n"));
    assert.equal(page.url(), site + "/live.html");
    assert.match(await page.title(), /Receipts/);
    assert((await page.locator("#batch").boundingBox()).y < 100);
    assert.equal(await rows.count(), 2);
    assert.equal(await page.locator("#batch-count").innerText(), "2 posts · 2 authors");
    assert.match(await page.locator("#batch-summary").innerText(), /3 invalid.*1 too old.*1 duplicate.*1 conflicting/);
    assert.deepEqual(await page.locator("#batch-list a").evaluateAll(links => links.map(a => a.href)), [first, next]);
    assert.equal(writes.length, 5);
    await layout("batch-mobile");
    await rows.first().locator("input").uncheck();
    await rows.last().locator("input").uncheck();
    assert(await batch.isDisabled());
    await rows.last().locator("input").check();
    assert.equal(await batch.innerText(), "Send 1 link for review");
    await batch.click();
    await message.filter({ hasText: "Wait a minute" }).waitFor();
    assert(await batch.isEnabled());
    await batch.click();
    await message.filter({ hasText: "Received 1 link" }).waitFor();
    assert(await batch.isHidden());
    assert.deepEqual(writes.slice(5), [1, 2].map(() => ["/api/contribute/batch", { urls: [next] }]));
    await page.locator("#batch-edit").click();
    assert.equal(await draft.inputValue(), "");
    await draft.fill("invalid text");
    await page.locator("#batch-preview").click();
    assert.match(await message.innerText(), /No eligible links/);
    await draft.fill("[" + first + "]");
    await page.locator("#batch-preview").click();
    assert.match(await message.innerText(), /Couldn’t read this JSON/);
    await page.locator("#batch-file").setInputFiles({
      name: "too-many.txt", mimeType: "text/plain", buffer: Buffer.from((first + "\n").repeat(2001)),
    });
    await message.filter({ hasText: "2,000 entries" }).waitFor();
    assert.match(await message.innerText(), /2,000 entries/);
    await page.locator("#batch-file").setInputFiles({ name: "large.txt", mimeType: "text/plain", buffer: Buffer.alloc(2000001) });
    assert.match(await message.innerText(), /2 MB/);
    await draft.fill(first.replace("x.com", "mobile.twitter.com") + "/#discard");
    await page.locator("#batch-preview").click();
    await page.locator("#batch-edit").click();
    assert.equal(await draft.inputValue(), first);
    await page.setViewportSize({ width: 1366, height: 880 });
    const many = Array.from({ length: 26 }, (_, i) => post(10 + i, "news" + i));
    const radar = JSON.stringify(many.map(url => ({ url, seenAt: "never share", handle: "discard", id: "discard" })));
    await page.locator("#batch-file").setInputFiles({ name: "receipts-radar.json", mimeType: "application/json", buffer: Buffer.from(radar) });
    await batch.waitFor();
    assert.equal(await rows.count(), 25);
    assert.equal(await page.locator("#batch-position").innerText(), "Set 1 of 2");
    await page.locator("#batch-next").click();
    assert.equal(await rows.count(), 1);
    await page.locator("#batch-prev").click();
    await layout("batch-desktop");
    assert.equal(writes.length, 7);
    await batch.click();
    await message.filter({ hasText: "Received 25 links" }).waitFor();
    assert.equal(writes.length, 8);
    await page.locator("#batch-next").click();
    assert.equal(writes.length, 8);
    await batch.click();
    await message.filter({ hasText: "Received 1 link" }).waitFor();
    assert.deepEqual(writes.slice(7), [["/api/contribute/batch", { urls: many.slice(0, 25) }],
      ["/api/contribute/batch", { urls: many.slice(25) }]]);
    await page.goto(pathToFileURL("site/live.html").href + "#contribute=" + encodeURIComponent(original));
    await page.getByText("Offline edition").waitFor();
    assert.equal(await send.count(), 0);
    assert(await page.locator("#batch").isHidden());
    assert.equal(writes.length, 9);
    assert.deepEqual(errors, []);
    console.log("Private checks, opt-in batches, canonical URLs, Radar import, rate-limit retry and responsive layout passed.");
  } finally {
    await browser.close();
  }
}

testContributions().catch(e => { console.error(e); process.exitCode = 1; });

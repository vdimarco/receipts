// Run with node test/live-contribute-browser.cjs. Serve only local assets and
// scripted API responses, including the hosted site's cross-origin preflight.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");

const site = "https://receipts-blush.vercel.app";
const api = "https://receipts-audit-production.up.railway.app";
const assets = new Set(["live.html", "live-config.js", "live.js", "archive-index.js", "live.css", "site.css", "brand.svg",
  "inter.woff2", "space-grotesk.woff2", "media/paper.webp"]);
const cors = { "Access-Control-Allow-Origin": site, "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const day = 86400000;
const recent = Math.floor(Date.now() / day) * day - day / 2;
const post = (index, handle = "Test_News", time = recent) => "https://x.com/" + handle + "/status/" +
  (((BigInt(time) - 1288834974657n) << 22n) + BigInt(index));
const original = post(101), second = post(102, "LongAuthorName2");
const stale = "https://x.com/Test_News/status/1800000000000000001";
const timestamp = "2026-12-15T20:00:00.000Z";
const record = { postedAt: timestamp, checkedAt: timestamp, held: 0, off: 0, opinion: 0, unknown: 1, evidence: [] };

async function testContributions() {
  // Keep the served index intact except for one scoped fixture. An occupied
  // date and a reserved ID on a different date test independent exclusions.
  const index = JSON.parse(readFileSync("site/archive-index.js", "utf8").split(" = ")[1].trim().slice(0, -1));
  const account = "carlmoon";
  const utc = time => new Date(time).toISOString().slice(0, 10);
  const dates = new Map(index.days).get(account);
  const [knownAt, occupiedAt, ...available] = Array.from({ length: 64 }, (_, i) => recent - i * day)
    .filter(time => !dates.includes(utc(time)));
  const known = post(103, account, knownAt);
  index.ids.push(known.split("/").pop());
  dates.push(utc(occupiedAt));
  index.counts.find(([handle]) => handle === account)[1] = 8;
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
        if (file === "archive-index.js") return route.fulfill({ contentType: "text/javascript",
          body: "globalThis.receiptsArchiveIndex = " + JSON.stringify(index) + ";" });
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
    // The contribution window must not restrict a private check.
    await open("post", stale);
    assert.equal(await input.inputValue(), stale);
    assert.equal(await share.getAttribute("open"), null);
    assert.deepEqual(writes, []);
    await input.press("Enter");
    await page.locator("#result h2").filter({ hasText: "No figures scored" }).waitFor();
    await page.locator("#claim-mode").click();
    assert(await share.isHidden());
    await page.locator("#text").fill("$BTC at $48,000");
    await page.locator("#check").click();
    await page.locator("#result .byline").filter({ hasText: "Pasted claim" }).waitFor();
    assert.deepEqual(writes, [["/api/check", { url: stale }], ["/api/check", { text: "$BTC at $48,000" }]]);

    await open("contribute", stale);
    assert(await send.isHidden());
    assert.match(await share.innerText(), /364 days/);
    await open("contribute", known);
    assert(await send.isHidden());
    await open("contribute", post(104, account.toUpperCase(), occupiedAt));
    assert(await send.isHidden());
    assert.equal(writes.length, 2);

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
    assert(!(await page.locator("#result").innerText()).includes(original.split("/").pop()));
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
    assert.doesNotMatch(await page.locator("#result").innerText(), /Ready to review/);
    assert(!(await page.locator("#result").innerText()).includes(original.split("/").pop()));
    assert.doesNotMatch(await page.locator("#notice").innerText(), /Confirm the link/);
    await open("contribute", "https://example.org/other");
    assert(await share.isHidden());
    assert.equal(await input.inputValue(), "");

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
    await open("batch", [first + "?s=20", post(1, "TEST_NEWS"), next, post(3), post(3, "another"), stale,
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

    const covered = post(104, account.toUpperCase(), occupiedAt);
    const other = post(105, "OtherAccount", occupiedAt);
    const originals = available.slice(0, 26).map((time, i) => post(200 + i, account, time));
    const earliest = originals.at(-1);
    const later = post(106, account, available[25] + 3600000);
    const listed = () => page.locator("#batch-list a").evaluateAll(links => links.map(a => a.href));
    // A changed byline cannot make a public ID new. A covered date remains
    // open to other authors. Generic review retains same-day alternatives.
    await open("batch", [known.replace(account, "OtherAccount"), covered, other, later, earliest].join("\n"));
    assert.deepEqual((await listed()).sort(), [other, earliest, later].sort());
    assert.equal(writes.length, 9);

    await page.goto("about:blank");
    await page.goto(site + "/live.html#batch&account=" + account);
    await page.locator("#collection").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const period = page.locator("#period"), find = page.locator("#find-posts");
    assert.equal(await period.locator("option").count(), 13);
    const gap = await page.locator("#account-gap").innerText();
    assert.match(gap, /\b8\b/);
    assert.match(gap, /\b2\b/);
    const search = async () => {
      const url = new URL(await find.getAttribute("href"));
      assert.equal(url.origin + url.pathname, "https://x.com/search");
      const query = url.searchParams.get("q");
      assert.match(query, /\bfrom:carlmoon\b/i);
      const since = /\bsince:(\d{4}-\d{2}-\d{2})\b/.exec(query)?.[1];
      const until = /\buntil:(\d{4}-\d{2}-\d{2})\b/.exec(query)?.[1];
      assert.equal(Date.parse(until) - Date.parse(since), 28 * day);
      return { since, until };
    };
    const latest = await search();
    assert.equal(await page.locator('#occupied time[datetime="' + utc(occupiedAt) + '"]').count(), 1);
    await period.selectOption({ index: 1 });
    assert.equal((await search()).until, latest.since);
    await period.selectOption({ index: 0 });
    for (const [device, width, height] of [["desktop", 1366, 880], ["mobile", 320, 780]]) {
      await page.setViewportSize({ width, height });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), device + " account panel overflows");
      if (process.env.RECEIPTS_SHOTS) await page.locator("#batch").screenshot({
        path: process.env.RECEIPTS_SHOTS + "/batch-account-" + device + ".png" });
    }
    // Put the later alternative first and its earlier original on the other
    // side of the page boundary. Filter the entire list before selecting sets.
    const conflict = post(107, account, available[26]);
    await draft.fill([later, known, covered, other, conflict, conflict.replace(account, "OtherAccount"),
      ...originals].join("\n"));
    await page.locator("#batch-preview").click();
    const firstSet = await listed();
    assert.equal(firstSet.length, 25);
    assert.equal(await rows.locator("input:checked").count(), 25);
    await page.locator("#batch-next").click();
    const lastSet = await listed();
    assert.equal(lastSet.length, 1);
    assert.equal(await rows.locator("input:checked").count(), 1);
    assert.deepEqual(firstSet.concat(lastSet).sort(), originals.slice().sort());
    assert.equal(writes.length, 9);
    await batch.click();
    await message.filter({ hasText: "Received 1 link" }).waitFor();
    assert.deepEqual(writes.slice(9), [["/api/contribute/batch", { urls: lastSet }]]);

    await page.goto(site + "/live.html#batch&account=NewSource_123");
    await page.locator("#byline").filter({hasText:"@NewSource_123"}).waitFor();
    assert.match(await page.innerText("#account-gap"), /New to this sample/);
    await draft.fill([other,post(108, "newsource_123")].join("\n"));
    await page.locator("#batch-preview").click();
    assert.deepEqual(await listed(),[post(108,"newsource_123")]);
    await page.goto(site + "/live.html#batch&account=bad%20until%3A2025");
    await page.getByText(/Invalid handle/).waitFor();
    assert(await find.isHidden());
    assert(await draft.isHidden());
    assert.equal(writes.length,10);
    await page.goto(pathToFileURL("site/live.html").href + "#contribute=" + encodeURIComponent(original));
    await page.getByText("Offline edition").waitFor();
    assert.equal(await send.count(), 0);
    assert(await page.locator("#batch").isHidden());
    assert.equal(writes.length, 10);
    assert.deepEqual(errors, []);
    console.log("Private checks, targeted and generic opt-in batches, canonical URLs, Radar import, rate-limit retry and responsive layout passed.");
  } finally {
    await browser.close();
  }
}

testContributions().catch(e => { console.error(e); process.exitCode = 1; });

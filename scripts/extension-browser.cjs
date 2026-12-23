// Invoked by scripts/test-extension.ts. No X or provider traffic.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const directory = process.argv[2];

async function main() {
  const browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    args: ["--disable-extensions-except=" + directory, "--load-extension=" + directory],
  });
  try {
    browser.setDefaultTimeout(6000);
    const errors = [];
    browser.on("page", p => {
      p.on("pageerror", e => errors.push(e.message));
      p.on("console", msg => { if (["error", "warning"].includes(msg.type())) errors.push(msg.text()); });
    });
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker");
    const base = "chrome-extension://" + new URL(worker.url()).host;
    const popup = await browser.newPage();
    await popup.goto(base + "/popup.html");
    await popup.getByText(/Connected/).waitFor();
    const opened = browser.waitForEvent("page");
    await popup.locator("#board").click();
    const board = await opened;
    await board.locator(".record").first().waitFor();
    assert.equal(await board.title(), "Account records · Receipts");
    assert.equal(await board.locator("#ranked").textContent(), "0");
    assert.equal(await board.locator("#checkedPosts").textContent(), "17");
    const capture = async (page, name, width, height) => {
      await page.bringToFront();
      await page.setViewportSize({ width, height });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.RECEIPTS_SHOTS) await page.screenshot({ path: process.env.RECEIPTS_SHOTS + "/" + name + ".png" });
    };
    await capture(board, "records", 1440, 1000);
    await capture(board, "records-mobile", 390, 844);
    await board.locator("#next").click();
    await board.getByText("Page 2 of 4").waitFor();
    await board.locator("#query").fill("@defiignas");
    await board.getByText("Page 1 of 1").waitFor();
    await board.locator(".record button").click();
    await board.getByText("Recently checked posts").waitFor();
    assert.equal(await board.locator(".expanded li").count(), 3);
    await capture(board, "evidence", 390, 844);
    await board.locator(".post-filter").selectOption("all");
    await board.locator(".post-count").filter({ hasText: "1–10 of 15" }).waitFor();
    await board.locator(".post-next").click();
    await board.locator(".post-count").filter({ hasText: "11–15 of 15" }).waitFor();
    assert.equal(await board.locator(".expanded li").count(), 5);
    await board.locator(".post-filter").selectOption("misses");
    await board.getByText("No posts with misses.").waitFor();
    await board.locator("#query").fill("nomatchzz");
    await board.getByText(/No matching/).waitFor();
    await board.locator("#chain").click();
    await board.getByText(/No wallets/).waitFor();
    await board.locator("#local").click();
    await board.locator(".record").first().waitFor();

    await board.locator("#filter").selectOption("misses");
    await board.locator("#status").filter({ hasText: "1 account" }).waitFor();
    assert.match(await board.locator(".record").innerText(), /@rektcapital/);
    await board.locator("#days").selectOption("30");
    await board.locator("#status").filter({ hasText: /Undated posts excluded|No dated posts|No matching accounts/ }).waitFor();
    await board.locator("#reset").click();
    await board.locator("#page").filter({ hasText: "Page 1 of 4" }).waitFor();
    assert.equal(await board.locator("#days").inputValue(), "0");

    // Same text under two authors, in both X markup layouts.
    const feed = await browser.newPage();
    await feed.route("**/*", route => route.fulfill({ contentType: "text/html", body: `<!doctype html>
      <style>body{font:18px system-ui;max-width:610px;margin:30px auto}article{margin-bottom:24px}</style>
      <article><a href="/first">@first</a> <a href="/first/status/123456"><time datetime="${new Date().toISOString()}">Now</time></a>
      <div data-testid="tweetText">SOL $240</div></article>
      <article><a href="/second">@second</a> <a href="/second/status/234567">Now</a><div lang="en">SOL $240</div></article>` }));
    await feed.goto("https://x.com/child/status/555555");
    await feed.locator(".rcpt-account").nth(1).waitFor();
    assert.equal(await feed.locator(".rcpt-checks").count(), 2);
    const credits = feed.locator(".rcpt-bar .rcpt-credits a");
    assert.equal(await credits.count(), 2);
    assert.equal(await credits.first().getAttribute("href"), "https://www.coingecko.com/en/api");
    const lines = await feed.locator(".rcpt-account").allTextContents();
    assert.match(lines[0], /@first/);
    assert.match(lines[1], /@second/);
    await feed.locator(".rcpt-checks").first().focus();
    await feed.locator(".rcpt-tip").waitFor();
    await feed.keyboard.press("Escape");
    await feed.locator(".rcpt-tip").waitFor({ state: "hidden" });
    await feed.getByText("Agree", { exact: true }).first().click();
    await feed.getByText(/Saved: you said the marks look right/).waitFor();
    // Disagreeing opens an optional box; the reason is sent only when the reader sends it.
    await feed.getByText("Disagree", { exact: true }).first().click();
    await feed.getByText(/Saved: you said the marks look wrong/).waitFor();
    const reason = feed.locator(".rcpt-reason");
    assert.equal(await reason.locator("button[type=submit]").isDisabled(), true);
    await feed.evaluate(() => document.addEventListener("keydown", () => { window.leakedKeys = true; }));
    await reason.locator("textarea").pressSequentially("Wrong");
    assert.equal(await feed.evaluate(() => window.leakedKeys), undefined);
    await reason.locator("textarea").fill("The price was from the wrong day");
    // X can recreate the card. The draft, then the sent state, must survive it.
    await feed.locator(".rcpt-bar").first().evaluate(n => n.remove());
    await reason.waitFor();
    assert.equal(await reason.locator("textarea").inputValue(), "The price was from the wrong day");
    await reason.locator("button[type=submit]").click();
    await feed.getByText("Thanks, sent.").waitFor();
    await feed.locator(".rcpt-bar").first().evaluate(n => n.remove());
    await feed.getByText("Thanks, sent.").waitFor();
    await feed.getByText("Agree", { exact: true }).first().click();
    await feed.getByText(/Saved: you said the marks look right/).waitFor();
    assert.equal(await reason.count(), 0);
    await popup.locator("#on").uncheck();
    await feed.locator(".rcpt-bar").first().waitFor({ state: "detached" });
    await popup.locator("#on").check();
    await feed.locator(".rcpt-account").nth(1).waitFor();
    await feed.locator("article").last().locator("a").nth(1).evaluate(a => a.href = "/third/status/345678");
    await feed.getByText(/@third/).waitFor();
    // A series of posts for one account with two numbers per post. Check that
    // eligibility actually changes after ten posts, and inspect the ranked UI.
    await feed.evaluate(() => {
      for (let index = 0; index < 10; index++) {
        const article = document.createElement("article");
        const link = document.createElement("a");
        link.href = "/sample/status/" + (800000 + index);
        link.textContent = "Now";
        const text = document.createElement("div");
        text.lang = "en";
        text.textContent = "SOL $240. SOL $239";
        article.append(link, text);
        document.body.append(article);
      }
    });
    await feed.getByText(/@sample.*10\/10 clean/).nth(9).waitFor();
    assert.equal(await feed.locator(".rcpt-account").filter({ hasText: "@sample" }).count(), 10);
    await board.locator("#refresh").click();
    await board.locator(".score").first().waitFor();
    assert.equal(await board.locator("#ranked").textContent(), "1");
    assert.equal(await board.locator(".score").first().textContent(), "78.7 pts");
    await board.locator(".record button").first().click();
    await board.getByText("Recently checked posts").waitFor();
    assert.equal(await board.locator(".expanded li").count(), 10);
    await capture(board, "ranked-fixture", 1280, 960);

    // A dated forecast is checked only after a real click. Repaints reuse the result.
    await feed.evaluate(() => {
      const article = document.createElement("article");
      const link = document.createElement("a");
      link.href = "/forecast/status/900000";
      const time = document.createElement("time");
      time.dateTime = new Date(Date.now() - 3 * 3600_000).toISOString();
      time.textContent = "3h";
      link.append(time);
      const text = document.createElement("div");
      text.lang = "en";
      text.textContent = "$SOL will hit $250 within 2 hours";
      article.append(link, text);
      document.body.append(article);
    });
    const forecast = feed.locator(".rcpt-forecast");
    const action = forecast.getByRole("button", { name: /Check forecast/ });
    await action.waitFor();
    await action.evaluate(button => button.click());
    assert.match(await forecast.innerText(), /Excluded from account scores/);
    await action.click();
    await forecast.getByText("Hit", { exact: true }).waitFor();
    await forecast.locator("summary").click();
    assert.match(await forecast.innerText(), /First observed hit · \$255/);
    assert.equal(await forecast.locator("a").getAttribute("href"), "https://www.coingecko.com/en/coins/solana/historical_data");
    await forecast.evaluate(element => element.closest(".rcpt-bar").remove());
    await forecast.getByText("Hit", { exact: true }).waitFor();

    // Exercise the opt-in on a visible post. Keep the real message path and mock only
    // Chrome's permission prompt and the hosted API, leaving local checks on loopback.
    const hosted = popup.locator("#hosted");
    assert.equal(await hosted.isChecked(), false);
    const id = "1800000000000000000";
    const url = "https://x.com/coinbureau/status/" + id;
    await worker.evaluate(({ id, url }) => {
      const local = fetch;
      chrome.permissions.contains = async () => true;
      self.hostedChecks = [];
      self.fetch = async (input, init) => {
        const target = new URL(input);
        if (target.hostname === "127.0.0.1") return local(input, init);
        if (target.pathname === "/api/health") return Response.json({ ok: true, state: "standby" });
        if (target.pathname !== "/api/check" || init?.method !== "POST") throw Error("Unexpected request");
        self.hostedChecks.push(JSON.parse(init.body));
        const postedAt = "2024-06-10T03:00:17.039Z";
        return Response.json({ mode: "public", record: {
          handle: "coinbureau", id, url, postedAt, checkedAt: "2024-06-10T03:02:00.000Z",
          held: 1, off: 0, unknown: 0, opinion: 0,
          evidence: [{ token: "$BTC", claim: 48000, kind: "price", observed: 47800, observedAt: postedAt, status: "checks", sources: [] }],
        } });
      };
    }, { id, url });
    await popup.evaluate(() => { chrome.permissions.request = async () => true; });
    await feed.route(url, route => route.fulfill({ contentType: "text/html", body:
      `<article><a href="${url}">Now</a><div lang="en">$BTC at $48,000</div></article>` }));
    await feed.goto(url);
    const localAccount = feed.locator(".rcpt-account").filter({ hasText: "@coinbureau" });
    await localAccount.waitFor();
    await hosted.check();
    await popup.getByText("Connected · Hosted checks").waitFor();
    await feed.bringToFront();
    const receipt = feed.locator(".rcpt-hosted");
    await receipt.waitFor();
    const profile = receipt.locator(".rcpt-public a");
    assert.equal(await profile.getAttribute("href"), "https://receipts-blush.vercel.app/leaderboard.html?account=coinbureau");
    assert.match(await profile.innerText(), /@coinbureau · #\d+ · \d+\/\d+ clean posts/);
    assert.match(await receipt.innerText(), /✓ \$BTC price \$48,000 claimed · \$47,800 observed/);
    assert.equal(await feed.locator(".rcpt-account, .rcpt-badge").count(), 0);
    await hosted.uncheck();
    await localAccount.waitFor();
    assert.equal(await receipt.count(), 0);
    assert.deepEqual(await worker.evaluate(() => self.hostedChecks), [{ url }]);

    // Radar can show just a profile until an item is opened. Only new, visible
    // crypto authors enter discovery. A profile alone is never a checked post.
    const radarOpened = browser.waitForEvent("page");
    await popup.locator("#radar").click();
    const radar = await radarOpened;
    await radar.waitForURL(base + "/radar.html");
    const scanning = radar.locator("#radarEnabled:enabled");
    await scanning.waitFor();
    assert.equal(await scanning.isChecked(), false);
    await scanning.check();
    await radar.locator("#scanState.active").waitFor();
    const radarFeed = await browser.newPage();
    const card = (handle, text = "Bitcoin falls below $44,000") =>
      `<div><div><div><a href="/${handle}"><img width="32" height="32" alt="Avatar"></a></div>` +
      `<span>@${handle}</span></div><div>${text}</div></div>`;
    await radarFeed.route("**/*", route => route.fulfill({ contentType: "text/html", body:
      `<!doctype html><main>${card("newlead")}${card("newlead")}${card("saylor")}` +
      `${card("unrelated", "The concert begins at 7 PM")}<div style="height:200vh"></div>${card("offscreen")}</main>` }));
    await radarFeed.goto("https://x.com/i/radar/2132950395156635977");
    await radarFeed.bringToFront();
    await radar.locator("#leads .lead").filter({ hasText: "@newlead" }).waitFor();
    const radarCounts = () => radar.locator("#accounts, #posts, #repeat").allTextContents();
    assert.deepEqual(await radarCounts(), ["1", "0", "0"]);
    assert.equal(await radar.locator("#leads .check").count(), 0);
    await radar.bringToFront();
    const postLink = "https://x.com/newlead/status/1800000000000000001";
    await radar.locator("#importPanel summary").click();
    await radar.locator("#urls").fill(postLink + "\n" + postLink);
    await radar.locator("#import").click();
    const checkLink = radar.locator("#leads .lead .check");
    await checkLink.waitFor();
    assert.deepEqual(await radarCounts(), ["1", "1", "0"]);
    assert.equal(await checkLink.getAttribute("href"),
      "https://receipts-blush.vercel.app/live.html#post=" + encodeURIComponent(postLink));
    radar.once("dialog", dialog => dialog.accept());
    await radar.locator("#clear").click();
    await radar.locator("#leads .lead").waitFor({ state: "detached" });
    assert.deepEqual(await radarCounts(), ["0", "0", "0"]);
    assert.equal(await scanning.isChecked(), false);
    assert.deepEqual(await worker.evaluate(() => self.hostedChecks), [{ url }]);
    await radarFeed.close();
    await radar.close();

    // Judges can explore a downloaded copy without X, a server or API credentials.
    const site = await browser.newPage();
    const requests = [];
    await site.route(/^https?:/, route => {
      requests.push(route.request().url());
      return route.abort();
    });
    await site.emulateMedia({ reducedMotion: "reduce" });
    await site.goto(pathToFileURL("site/index.html").href);
    assert.equal(await site.title(), "Receipts · Check crypto claims on X");
    const coverage = site.locator(".coverage li");
    const labels = await coverage.allTextContents();
    const share = await site.locator('meta[property="og:description"]').getAttribute('content');
    const split = await site.locator("#results .bar").evaluate(e => e.style.gridTemplateColumns);
    assert.match(await site.locator(".cohorts").innerText(), /Archive.*Jan 2022/);
    const sample = await site.locator("#how .sample strong").allTextContents();
    await site.evaluate(() => document.fonts.ready);
    for (const [name, width, height] of [
      ["landing", 1536, 1024], ["landing-wide", 1536, 768], ["landing-laptop", 1280, 720],
      ["landing-tablet", 768, 1024], ["landing-small", 320, 568], ["landing-mobile", 375, 812],
    ]) {
      await capture(site, name, width, height);
      const boxes = await coverage.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON()));
      assert.equal(boxes.length, 4);
      for (const box of boxes) {
        assert(box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0 &&
          box.right <= width && box.bottom <= height, name + " coverage " + JSON.stringify(box));
      }
      assert.equal(new Set(boxes.map(b => b.top)).size, width <= 640 ? 2 : 1);
      assert.equal(new Set(boxes.map(b => b.left)).size, width <= 640 ? 2 : 4);
    }
    await site.locator('blockquote a[href="#sol"]').press("Enter");
    await site.locator("#sol[open] p").filter({ hasText: /0\.9% above/ }).waitFor();
    await site.locator('blockquote a[href="#hype"]').click();
    await site.locator("#hype[open] p").filter({ hasText: /20\.8% below/ }).waitFor();
    await site.locator("#hype summary").press("Enter");
    assert.equal(await site.locator("#hype p").isVisible(), false);
    await site.getByRole("link", { name: /Watch demo/ }).click();
    const video = site.locator("video");
    await site.waitForFunction(() => document.querySelector("video").currentTime > 0);
    const duration = await video.evaluate(player => {
      player.pause();
      player.currentTime = 45;
      return player.duration;
    });
    assert(Math.abs(duration - 60) < 0.1);
    await site.waitForFunction(() => {
      const player = document.querySelector("video");
      return !player.seeking && player.currentTime >= 45 && player.readyState >= 2;
    });
    assert.equal(await video.locator('track[kind="captions"]').getAttribute("src"), "media/receipts-demo.vtt");
    await site.getByText("Demo highlights", { exact: true }).click();
    assert(await site.getByText(/without a deadline/).isVisible());
    assert(await site.getByText(/tracked 536 accounts, scanned 1,918 posts and checked 1,141/).isVisible());
    assert(await site.locator("#demo").getByRole("link", { name: "41 ranked accounts" }).isVisible());
    await site.getByText("Demo highlights", { exact: true }).click();
    await site.getByRole("link", { name: /Explore the checks/ }).click();
    const snapshot = await site.locator("#results").textContent();
    const postCounts = await site.locator("#results .post-result strong").allTextContents();
    for (const width of [1280, 390, 320]) {
      await site.setViewportSize({ width, height: 844 });
      await site.locator("#results").evaluate(section => section.scrollIntoView());
      await capture(site, "snapshot-" + width, width, 844);
    }
    for (const filter of ["ranked", "major"]) {
      await site.locator('#results a[href="leaderboard.html?record=' + filter + '"]').click();
      await site.locator("#board .account").first().waitFor();
      assert.equal(await site.locator("#status").inputValue(), filter);
      await site.locator("#home").click();
    }
    await site.getByRole("link", { name: "Set up", exact: true }).click();
    await site.locator("#chrome").waitFor();
    assert.equal(await site.locator("#chrome > code").textContent(), "bun run start");
    assert.equal(await site.locator("#offline").isVisible(), false);
    await site.getByRole("button", { name: "Offline demo" }).click();
    await site.locator("#offline").waitFor();
    assert.equal(await site.locator("#offline > code").textContent(), "bun run demo");
    await site.getByRole("link", { name: "Set up the Chrome extension" }).click();
    await site.locator("#chrome").waitFor();
    assert.equal(await site.getByRole("button", { name: "Chrome extension" }).getAttribute("aria-pressed"), "true");
    await site.reload();
    await site.locator("#chrome").getByText("Load unpacked").waitFor();
    await site.getByRole("link", { name: "Leaderboard", exact: true }).click();
    await site.locator("#board .account").first().waitFor();
    const records = await site.evaluate(() => leaderboardData.accounts.map(({ handle, group, checked, clean, rank, score, reach, held, off }) =>
      ({ handle, group, checked, clean, rank, score, reach, held, off })));
    const ranked = records.filter(a => a.rank);
    const totals = await site.locator(".stats dd").evaluateAll(items =>
      Object.fromEntries(items.map(item => [item.id, Number(item.textContent.replace(/\D/g, ""))])));
    const count = n => n.toLocaleString("en-US");
    const outside = records.reduce((n, a) => n + a.off, 0);
    const within = records.reduce((n, a) => n + a.held, 0);
    const major = ranked.filter(a => a.reach?.followers >= 100_000);
    const withMisses = records.reduce((n, a) => n + a.checked - a.clean, 0);
    const past = await site.evaluate(() => ({
      accounts: historicalFeeds.accounts.length, posts: historicalFeeds.accounts.reduce((n, a) => n + a.checked, 0),
    }));
    assert.deepEqual(labels, [
      count(totals.listed) + " accounts tracked", count(totals.posts) + " posts scanned",
      count(totals.checked) + " posts checked", count(totals.ranked) + " accounts ranked",
    ]);
    assert(share.includes(count(totals.checked) + " posts and ranked " + count(totals.ranked) + " accounts"));
    assert.equal(split, within + "fr " + outside + "fr");
    assert.equal(await site.locator("#total-ranked").innerText(), "Current sample");
    assert.deepEqual(sample, [totals.sampled, totals.listed, records.filter(a => a.checked > 0).length, totals.ranked].map(count));
    assert.deepEqual(postCounts, [totals.checked - withMisses, withMisses].map(n => count(n) + " posts"));
    assert(snapshot.includes(count(within + outside) + " numbers checked"));
    assert(snapshot.includes(count(within) + " within tolerance"));
    assert(snapshot.includes(count(outside) + " outside (" + (outside / totals.numbers * 100).toFixed(1) + "%)"));
    assert(snapshot.includes(count(major.length) + " with 100K+ followers"));
    assert.match(await site.locator("#sources").textContent(), /91 archived posts.*saved handle alone/);
    assert.equal(totals.listed, records.length);
    assert.equal(totals.ranked, ranked.length);
    assert(totals.listed > 119 && totals.sampled > 59 && totals.ranked >= 25);
    assert(ranked.every(a => a.checked >= 10 && Number.isFinite(a.score)));
    assert(totals.numbers >= totals.checked && totals.checked >= 10 * totals.ranked);
    assert.equal(await site.locator(".selection").isVisible(), false);
    await site.evaluate(() => scrollTo(0, 0));
    await capture(site, "leaderboard", 1440, 1000);
    const topAccount = site.locator("#board .account button").first();
    await topAccount.click();
    assert.equal(await site.locator(".history li a:first-child").count(), 5);
    await site.locator("#board").evaluate(table => table.scrollIntoView());
    await capture(site, "leaderboard-expanded", 1440, 1000);
    await site.locator(".history .figures summary").first().click();
    await capture(site, "leaderboard-observations", 1440, 1000);
    await topAccount.click();
    await site.evaluate(() => scrollTo(0, 0));
    const refine = site.locator("#refine");
    assert(await refine.isHidden() && await site.locator("#status").isVisible());
    for (const width of [320, 390]) {
      await capture(site, width === 390 ? "leaderboard-mobile" : "leaderboard-320", width, 844);
      await site.evaluate(() => document.fonts.ready);
      assert(await refine.isVisible() && await site.locator("#status").isHidden());
      const visible = await site.locator(".account").evaluateAll(rows => rows
        .map(row => row.getBoundingClientRect()).filter(r => r.top >= 0 && r.bottom <= innerHeight).map(r => r.height));
      assert(visible.length >= 3 && visible.every(h => h >= 44 && h <= 100), width + "px row heights: " + visible);
    }
    const shortcut = site.locator("#intro a");
    assert.equal(await shortcut.isVisible(), !!major.length);
    if (major.length) {
      await shortcut.click();
      await site.locator("#board .account").first().waitFor();
      assert.equal(new URL(site.url()).searchParams.get("record"), "major");
      assert.equal(await site.locator("#status").inputValue(), "major");
      assert((await site.locator("#count").textContent()).endsWith(" of " + major.length));
      await capture(site, "leaderboard-major", 390, 844);
      const file = site.waitForEvent("download");
      await site.locator("#export").click();
      const content = require("node:fs").readFileSync(await (await file).path(), "utf8").trim().split(/\r?\n/);
      assert.equal(content.length, major.length + 1);
      assert(content.shift().endsWith(",followers,followers_as_of"));
      for (const line of content) {
        const [handle, rank, , , checked, ...fields] = line.split(",");
        const member = major.find(a => a.handle === handle);
        assert(member && Number(rank) === member.rank && Number(checked) === member.checked);
        assert.equal(Number(fields.at(-2)), member.reach.followers);
        assert.equal(fields.at(-1), member.reach.asOf);
      }
      const sample = major.find(a => a.reach.source === "TopKOLs") ?? major[0];
      await site.locator("#search").fill("@" + sample.handle);
      const result = site.locator(".account").filter({ has: site.getByText("@" + sample.handle, { exact: true }) });
      assert.equal(await result.locator(".progress strong").textContent(), "#" + sample.rank + " · " + (sample.score * 100).toFixed(1) + " pts");
      await result.locator("button").press("Enter");
      const proof = site.locator(".reach");
      assert.equal(await proof.locator("a").first().getAttribute("href"), sample.reach.url);
      assert((await proof.textContent()).includes(sample.reach.followers.toLocaleString("en-US") + " followers"));
      assert.equal(await proof.locator("time").getAttribute("datetime"), sample.reach.asOf);
      if (sample.reach.source === "TopKOLs") assert.match(await proof.textContent(), /Data: TopKOLs, https:\/\/topkols\.com/);
      assert(await site.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await shortcut.click();
      await site.locator("#board .account").first().waitFor();
      assert.equal(await site.locator("#status").inputValue(), "all");
    }
    await refine.click();
    await site.locator("#status").selectOption("publishers");
    assert((await site.locator("#count").textContent()).endsWith(" of " + ranked.filter(a => a.group !== "Market feeds").length));
    assert.equal(await site.locator(".account").filter({ hasText: "Market feed" }).count(), 0);
    await site.locator("#status").selectOption("ranked");
    assert((await site.locator("#count").textContent()).endsWith(" of " + ranked.length));
    await refine.click();
    const target = ranked.find(a => a.rank > 1) ?? ranked[0];
    await site.locator("#search").fill("@" + target.handle);
    const row = site.locator(".account").filter({ has: site.getByText("@" + target.handle, { exact: true }) });
    assert.equal(await row.locator(".progress strong").textContent(), "#" + target.rank + " · " + (target.score * 100).toFixed(1) + " pts");
    const cleanPosts = row.locator('[data-label="Clean posts"]');
    assert(await cleanPosts.isHidden());
    await row.locator("button").press("Enter");
    assert(await cleanPosts.isVisible());
    assert.equal(await cleanPosts.textContent(), target.clean + "/" + target.checked);
    const figures = site.locator(".history .figures").first();
    await figures.locator("summary").click();
    assert(await figures.getByText(/CoinGecko observations/).isVisible());
    assert(await figures.getByText(/^Claimed /).first().isVisible());
    assert(await figures.getByText(/^Observed .* UTC$/).first().isVisible());
    assert(await site.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await site.getByRole("button", { name: "Show more posts" }).click();
    const evidence = await site.locator(".history li a:first-child").evaluateAll(links => links.map(link => link.href));
    assert.equal(new Set(evidence).size, 10);
    assert(evidence.every(url => url.startsWith("https://x.com/" + target.handle + "/status/")));
    await row.locator("button").click();
    assert(await cleanPosts.isHidden() && await site.locator(".history").isHidden());
    await refine.click();
    await site.locator("#status").selectOption("misses");
    await site.locator("#sort").selectOption("misses");
    await refine.click();
    await site.locator("#search").fill("@DustsCapital");
    await site.locator(".account button").press("Enter");
    await site.locator(".history").getByText(/4 stale/).waitFor();
    const download = site.waitForEvent("download");
    await site.locator("#export").click();
    const csv = require("node:fs").readFileSync(await (await download).path(), "utf8").trim().split(/\r?\n/);
    assert.equal(csv.length, 2);
    assert.match(csv[1], /^DustsCapital,,,1,1,0,5,6,45.45,4,/);
    await site.getByRole("button", { name: "Reset" }).click();
    await site.locator("#count").filter({ hasText: "1–12 of " + totals.listed }).waitFor();
    await site.locator("#search").fill("Michael Saylor");
    await site.locator(".account button").click();
    await site.locator(".history select").selectOption("all");
    await site.locator("#search").fill("@DefiIgnas");
    await site.getByLabel("Compare @DefiIgnas").check();
    await site.locator("#search").fill("@Havochl_");
    await site.getByLabel("Compare @Havochl_").check();
    await site.locator("#compare").click();
    for (const handle of ["DefiIgnas", "Havochl_"]) {
      const record = records.find(a => a.handle === handle);
      const column = site.locator("#comparisonBody > div").filter({ hasText: "@" + handle });
      const value = record.rank ? (record.score * 100).toFixed(1) + " pts" : record.checked + "/10 posts";
      await column.getByText(value, { exact: true }).waitFor();
    }
    await site.keyboard.press("Escape");
    await site.locator("#clear").click();
    assert.equal(await site.locator(".selection").isVisible(), false);
    await site.locator("#search").clear();
    await refine.click();
    await site.locator("#status").selectOption("empty");
    await refine.click();
    await site.locator(".account button").first().click();
    await site.getByText(/No posts were collected/).waitFor();
    await capture(site, "leaderboard-empty", 320, 844);

    await site.locator("#january").click();
    await site.locator("#january[aria-current=page]").waitFor();
    assert.equal(await site.locator("#total-ranked").innerText(), "Historical sample");
    assert.equal(await site.locator("#ranked").innerText(), String(past.accounts));
    assert.equal(await site.locator("#provider").textContent(), "Coinbase BTC-USD");
    assert.equal(await site.locator("#sources").isVisible(), false);
    await site.locator("#search").fill("yourcryptolife");
    await site.locator("#board .account button").first().click();
    await site.locator("#board .figures summary").first().click();
    assert((await site.locator("#board .figures a").first().getAttribute("href")).startsWith("https://api.exchange.coinbase.com/"));
    for (const width of [320, 390, 1280]) await capture(site, "feed-history-" + width, width, 844);
    await site.locator("#december").click();
    await site.locator("#december[aria-current=page]").waitFor();
    // Inspect the published archive through both navigation paths without following external links.
    const nav = site.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: "Forecasts" }).click();
    await site.locator("#forecasts details").first().waitFor();
    const archive = await site.evaluate(() => window.RECEIPTS_FORECASTS);
    const entries = site.locator("#forecasts details");
    assert.equal(await entries.count(), archive.rows.length);
    assert.equal(await site.locator("#period time").getAttribute("datetime"), archive.asOf);
    const dated = archive.rows.filter(item => item.deadline);
    const checks = dated.reduce((sum, item) => sum + item.sampleCount, 0);
    assert.equal(await site.locator("#period span").textContent(),
      count(checks) + " hourly checks across " + count(dated.length) + " dated calls");
    await capture(site, "forecasts-mobile", 320, 844);
    const hit = archive.rows.find(item => item.status === "hit");
    const expanded = entries.filter({ hasText: "@" + hit.handle });
    assert(await expanded.locator(".evidence").isHidden());
    await expanded.locator("summary").press("Enter");
    assert(await expanded.locator(".evidence").isVisible());
    assert.equal(await expanded.getByRole("link", { name: /Original post on X/ }).getAttribute("href"), hit.postUrl);
    assert.match(hit.postUrl, /^https:\/\/x\.com\/.+\/status\/\d+$/);
    const sampled = expanded.locator(".readings li");
    assert.equal(await sampled.count(), hit.observations.length);
    for (const [i, point] of hit.observations.entries()) {
      const sample = sampled.nth(i);
      assert.equal(await sample.locator("time").getAttribute("datetime"), point.at);
      assert.equal(await sample.getByRole("link", { name: /CoinGecko/ }).getAttribute("href"), point.url);
      assert.match(point.url, /^https:\/\/www\.coingecko\.com\/en\/coins\/.+\/historical_data$/);
    }
    assert(await site.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    for (const [filter, label] of [["Hits", "Hit"], ["Misses", "Miss"], ["Pending", "Pending"], ["Unscorable", "Unscorable"]]) {
      const control = site.locator("#outcomes").getByRole("button", { name: new RegExp(filter + "$") });
      await control.click();
      assert.equal(await control.getAttribute("aria-pressed"), "true");
      const n = archive.rows.filter(item => (item.status === "inconclusive" ? "unscorable" : item.status) === label.toLowerCase()).length;
      assert.deepEqual(await entries.locator(".result").allTextContents(), Array(n).fill(label));
    }
    const find = site.getByLabel("Account or token");
    await find.fill("@" + hit.handle);
    assert(await site.locator("#empty").isVisible());
    await site.getByRole("button", { name: "Reset" }).click();
    assert.equal(await find.inputValue(), "");
    assert.equal(await entries.count(), archive.rows.length);
    await find.fill("@" + hit.handle.toLowerCase());
    assert.equal(await entries.count(), 1);
    assert(await expanded.locator(".evidence").isVisible());
    await find.fill("$" + hit.asset);
    assert.equal(await entries.count(), archive.rows.filter(item => item.asset === hit.asset).length);
    await nav.getByRole("link", { name: "Receipts" }).click();
    await nav.getByRole("link", { name: "Forecasts" }).click();
    await entries.first().waitFor();
    await capture(site, "forecasts", 1280, 960);
    await nav.getByRole("link", { name: "Receipts" }).click();
    await site.getByRole("link", { name: "Inspect the Bitcoin forecast" }).click();
    await site.locator("#post-" + hit.id + "[open] .readings").waitFor();
    assert.match(await expanded.innerText(), /59,402\.03/);
    // A shared forecast must reopen even when a previous filter hid the row.
    const shared = site.url();
    await site.getByRole("button", { name: /Misses$/ }).click();
    assert.equal(await site.evaluate(() => location.hash), "");
    await find.fill("unknown-account");
    assert.equal(await entries.count(), 0);
    await site.evaluate(hash => { location.hash = hash; }, new URL(shared).hash);
    await expanded.locator(".readings").waitFor();
    assert.equal(await find.inputValue(), "");
    assert.equal(await entries.count(), archive.rows.length);
    assert.equal(await site.locator("#forecasts details[open]").count(), 1);
    assert.equal(await site.evaluate(() => location.href), shared);
    await find.fill("@" + hit.handle);
    assert.equal(await site.evaluate(() => location.hash), "");
    await nav.getByRole("link", { name: "Leaderboard" }).click();
    await site.locator("#board .account").first().waitFor();
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log("Browser passed. Popup, account records, search, pagination, evidence, empty states, feed layouts, keyboard, votes, pause, recycled posts, receipt details, hosted checks, Radar discovery, video, current results, setup, comparison, CSV, leaderboard filters, opt-in forecast checks and the forecast archive.");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

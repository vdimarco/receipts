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
    const lines = await feed.locator(".rcpt-account").allTextContents();
    assert.match(lines[0], /@first/);
    assert.match(lines[1], /@second/);
    await feed.locator(".rcpt-checks").first().focus();
    await feed.locator(".rcpt-tip").waitFor();
    await feed.keyboard.press("Escape");
    await feed.locator(".rcpt-tip").waitFor({ state: "hidden" });
    await feed.getByText("Agree", { exact: true }).first().click();
    await feed.getByText(/You said the marks look right/).waitFor();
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
    await capture(site, "landing", 1536, 1024);
    await capture(site, "landing-mobile", 375, 812);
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
    await site.getByRole("link", { name: /Explore the checks/ }).click();
    await site.locator("#records").waitFor();
    assert.equal(await site.locator("#count").textContent(), "1–5 of 37");
    await site.locator("#next").click();
    assert.equal(await site.locator("#count").textContent(), "6–10 of 37");
    await site.locator("#prev").click();
    await site.locator("#records").scrollIntoViewIfNeeded();
    await capture(site, "archive", 1280, 900);
    const search = site.getByLabel("Explore the 37 accounts");
    await search.fill("@defiignas");
    const account = site.getByRole("button", { name: "@DefiIgnas" });
    await account.press("Enter");
    const links = site.locator("#record-DefiIgnas a");
    assert.equal(await links.count(), 3);
    assert.equal(await links.first().getAttribute("href"), "https://x.com/DefiIgnas/status/2128416674290475495");
    for (const width of [390, 320]) {
      await site.setViewportSize({ width, height: 844 });
      await site.locator("#records").scrollIntoViewIfNeeded();
      await capture(site, "archive-" + width, width, 844);
    }
    await account.click();
    assert.equal(await links.first().isVisible(), false);
    await search.fill("balajis");
    await site.getByRole("button", { name: "@balajis" }).click();
    await site.getByText(/No checked numbers/).waitFor();
    await search.fill("nomatchzz");
    assert.equal(await site.locator("#count").textContent(), "No matches");
    assert(await site.locator("#next").isDisabled());
    await search.clear();
    assert.equal(await site.locator("#count").textContent(), "1–5 of 37");
    await site.getByRole("link", { name: "Set up", exact: true }).click();
    await site.locator("#offline").waitFor();
    await site.getByRole("button", { name: "Chrome extension" }).click();
    assert.equal(await site.locator("#chrome > code").textContent(), "bun run start");
    assert.equal(await site.locator("#offline").isVisible(), false);
    await site.getByRole("button", { name: "Offline demo" }).click();
    assert.equal(await site.locator("#offline > code").textContent(), "bun run demo");
    await site.getByRole("link", { name: "Leaderboard", exact: true }).click();
    await site.locator("#board .account").first().waitFor();
    assert.equal(await site.locator("#listed").textContent(), "119");
    assert.equal(await site.locator("#sampled").textContent(), "59");
    assert.equal(await site.locator("#numbers").textContent(), "54");
    assert.equal(await site.locator(".selection").isVisible(), false);
    await site.evaluate(() => scrollTo(0, 0));
    await capture(site, "leaderboard", 1440, 1000);
    await capture(site, "leaderboard-mobile", 390, 844);
    await site.locator("#status").selectOption("ranked");
    await site.getByText(/Nobody has reached/).waitFor();
    await site.locator("#status").selectOption("misses");
    assert.equal(await site.locator(".account").count(), 3);
    await site.locator("#sort").selectOption("misses");
    assert.equal(await site.locator(".account strong").first().textContent(), "@DustsCapital");
    await site.locator(".account button").first().press("Enter");
    await site.locator(".history").getByText(/4 stale/).waitFor();
    const download = site.waitForEvent("download");
    await site.locator("#export").click();
    const csv = require("node:fs").readFileSync(await (await download).path(), "utf8").trim().split(/\r?\n/);
    assert.equal(csv.length, 4);
    assert.match(csv[1], /^DustsCapital,,,1,1,0,5,6,45.45,4,/);
    await site.getByRole("button", { name: "Reset" }).click();
    await site.locator("#search").fill("Michael Saylor");
    await site.locator(".account button").click();
    await site.locator(".history select").selectOption("all");
    await site.locator("#search").fill("@DefiIgnas");
    await site.getByLabel("Compare @DefiIgnas").check();
    await site.locator("#search").fill("@Havochl_");
    await site.getByLabel("Compare @Havochl_").check();
    await site.locator("#compare").click();
    await site.locator("dialog").getByText("3/10 posts").waitFor();
    assert.equal(await site.locator("dialog").getByText("Posts toward rank").count(), 2);
    await site.locator("dialog").getByText("1/10 posts").waitFor();
    await site.keyboard.press("Escape");
    await site.locator("#clear").click();
    assert.equal(await site.locator(".selection").isVisible(), false);
    await site.locator("#search").clear();
    await site.locator("#status").selectOption("empty");
    await site.locator(".account button").first().click();
    await site.getByText(/No posts were collected/).waitFor();
    await capture(site, "leaderboard-empty", 320, 844);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log("Browser passed. Popup, account records, search, pagination, evidence, empty states, feed layouts, keyboard, votes, pause, recycled posts, receipt details, video, offline study, setup, comparison, CSV and leaderboard filters.");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

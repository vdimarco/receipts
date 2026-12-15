// Invoked by scripts/test-extension.ts. No X or provider traffic.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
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
    await board.locator("#query").fill("nomatchzz");
    await board.getByText(/No matching/).waitFor();
    await board.locator("#chain").click();
    await board.getByText(/No wallets/).waitFor();
    await board.locator("#local").click();
    await board.locator(".record").first().waitFor();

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
    assert.deepEqual(errors, []);
    console.log("Browser passed. Popup, account records, search, pagination, evidence, empty states, feed layouts, keyboard, votes, pause and recycled posts.");
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });

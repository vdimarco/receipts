// Exercise the actual static site, including file:// use and mobile views.
// No X navigation, clipboard posting, hosted contributions or provider calls.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const path = require("node:path");
async function check() {
  const browser = await chromium.launch({ channel:"chromium" });
  try {
    const page = await browser.newPage({reducedMotion:"reduce"});
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route(/^https?:/,route => { errors.push(route.request().url()); return route.abort(); });
    const base = pathToFileURL(path.resolve("site/grow.html")).href;
    const checkLayout = async name => {
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
      if (process.env.RECEIPTS_SHOTS) await page.screenshot({ path:path.join(process.env.RECEIPTS_SHOTS, name+".png"),fullPage:true });
    };
    for (const width of [1536, 900, 390, 320]) {
      await page.setViewportSize({width,height:1024});
      await page.goto(base);
      await checkLayout("grow-"+width);
      const data = await page.evaluate(() => coverageData);
      assert.equal(await page.locator("#progress").evaluate(p=>p.value),data.growth.ranked);
      assert.ok((await page.innerText("#scope")).includes(data.checked.toLocaleString("en-US")));
      assert.ok((await page.innerText("#summary")).includes(data.growth.checked.toLocaleString("en-US")));
      assert.equal(await page.locator("#scope").isVisible(),true);
      await page.fill("#query","@CryptoSavingExp");
      const selected = data.candidates.find(a=>a.handle.toLowerCase()==="cryptosavingexp");
      if (selected) assert.equal(await page.locator("tbody td:nth-child(3)").innerText(),selected.checked+"/10");
      await page.fill("#query","");
      assert.equal(await page.locator("tbody tr").count(),5);
      assert.equal(await page.locator("tbody tr:first-child .ticks i").count(),10);
      await page.click("#next");
      assert.match(await page.innerText("#range"),/^6–10/);
      await page.click("#prev");
      await page.click("#how");
      assert.match(await page.innerText("#output"),/116,700/);
      await page.selectOption("#audience","1000000");
      await page.fill("#query","no-result!");
      assert.ok(await page.isVisible("#empty"));
      assert.equal(new URL(await page.locator("#suggest").getAttribute("href")).hash, "#batch");
      await page.fill("#query","@NewSource_123");
      assert.equal(new URL(await page.locator("#suggest").getAttribute("href")).hash, "#batch&account=newsource_123");
      await page.fill("#query","@carlmoon");
      assert.equal(await page.locator("tbody tr").count(),1);
      const destination = "https://receipts-blush.vercel.app/live.html#batch&account=carlmoon";
      assert.equal(await page.locator("tbody td:nth-child(4) a").getAttribute("href"),destination);
      await page.locator("tbody th a").click();
      await page.waitForSelector("#record-carlmoon .profile");
      assert.equal(await page.innerText("h1"),"@carlmoon");
      assert.equal(await page.locator(".record-actions a").last().getAttribute("href"),destination);
      assert.equal(await page.locator("tbody .account").count(),1);
      assert.ok(await page.isHidden(".stats"));
      assert.match(await page.innerText("#intro"),/checked posts/);
      await checkLayout("profile-"+width);
      await page.fill("#search","coin");
      assert.equal(await page.innerText("h1"),"Account leaderboard");
      assert.ok(await page.isVisible(".stats"));
    }
    await page.goto(base.replace("grow.html","leaderboard.html?account=CoinBureau"));
    assert.equal(await page.locator(".account").count(),1);
    assert.ok(await page.isVisible(".detail .history"));
    assert.match(await page.innerText("#intro"),/Rank #/);
    assert.equal(await page.locator(".record-actions a").first().getAttribute("href"),"leaderboard.html?account=coinbureau");
    await page.goto(base.replace("grow.html","leaderboard.html?sample=feeds"));
    await page.locator(".account button").first().click();
    const link=page.locator(".record-actions a");
    assert.equal(await link.count(),1);
    const target=new URL(await link.getAttribute("href"), page.url());
    assert.equal(target.searchParams.get("sample"), "feeds");
    const handle=target.searchParams.get("account");
    assert.ok(handle);
    await link.click();
    // Navigation can commit before the deferred leaderboard scripts finish.
    await page.waitForURL(target.href);
    await page.locator(".detail .history").waitFor({state:"visible"});
    assert.equal(await page.locator(".account").count(),1);
    assert.equal(await page.innerText(".detail .profile strong"),"@"+handle);
    assert.equal(await page.locator("#january").getAttribute("aria-current"),"page");
    assert.deepEqual(errors,[]);
    console.log("Coverage, profiles, sample separation and mobile layouts passed.");
  } finally { await browser.close(); }
}
check().catch(error => { console.error(error); process.exitCode = 1; });

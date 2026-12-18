// Inert fixtures and loopback only. Never open an X post or upload to Receipts.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {createServer} = require("node:http");
const {join} = require("node:path");
const {pathToFileURL} = require("node:url");

async function run() {
  const requests = [], writes = [], errors = [];
  const assets = new Set(["grow.html","grow.css","grow.js","coverage-data.js","archive.html","archive.css",
    "archive-index.js","archive-worker.js","archive-model.js","archive.js","live.html","live.js","live-config.js",
    "site.css","live.css","brand.svg","inter.woff2","space-grotesk.woff2","media/paper.webp"]);
  const server = createServer(async (request,res) => {
    const path = request.url.slice(1);
    requests.push([request.method,path]);
    if (request.method==="GET" && assets.has(path)) {
      res.setHeader("Content-Type",({js:"text/javascript",html:"text/html",css:"text/css",webp:"image/webp",
        svg:"image/svg+xml",woff2:"font/woff2"})[path.split(".").pop()]);
      return res.end(readFileSync("site/"+path));
    }
    res.setHeader("Content-Type","application/json");
    if (path==="api/live" && request.method==="GET") return res.end(JSON.stringify({state:"standby",
      updatedAt:new Date().toISOString(),watchlist:0,summary:{accounts:0,scanned:0,checked:0,ranked:0},recent:[],leaderboard:[]}));
    if (path==="api/contribute/batch" && request.method==="POST") {
      let body="";
      for await(const chunk of request) body+=chunk;
      writes.push(JSON.parse(body));
      res.statusCode=202;
      return res.end(JSON.stringify({accepted:true,submitted:writes[0].urls.length}));
    }
    if (path==="favicon.ico") { res.statusCode=204; return res.end(); }
    errors.push("Unexpected request "+path);res.statusCode=404;res.end();
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const origin = "http://127.0.0.1:"+server.address().port;
  const browser = await chromium.launch({channel:"chromium"});
  try {
    const page = await browser.newPage({viewport:{width:1366,height:900},reducedMotion:"reduce"});
    page.setDefaultTimeout(5000);
    page.on("pageerror", e=>errors.push(e.message));
    page.on("console", m=>{if(["error","warning"].includes(m.type())) errors.push(m.text())});
    await page.context().route(/^https?:/,route=>{
      if (new URL(route.request().url()).origin===origin) return route.continue();
      errors.push("External request "+route.request().url());return route.abort();
    });
    const el = id=>page.locator("#"+id);
    const shot = async name=>{
      await page.evaluate(()=>document.fonts.ready);
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+" overflow");
      if(process.env.RECEIPTS_SHOTS) await page.screenshot({path:join(process.env.RECEIPTS_SHOTS,name+".png"),fullPage:true});
    };
    const input = (name,text)=>el("posts-file").setInputFiles({name,mimeType:"text/javascript",buffer:Buffer.from(text)});
    await page.goto(origin+"/grow.html");
    await page.locator('a[href="archive.html"]').click();
    await page.waitForURL(origin+"/archive.html");
    assert.match(await page.title(),/Scan your X archive/);
    assert(await el("start").isVisible());
    assert(await el("results").isHidden());
    await shot("archive-desktop");
    const day = 86400000, now = Date.now()-day;
    const rows=Array.from({length:12},(_,i)=>{
      const t=now-(11-i)*day, id=(BigInt(t-1288834974657)<<22n).toString();
      return {tweet:{id_str:id,created_at:new Date(t).toISOString(),full_text:"Bitcoin above $"+(54000+i),
        entities:{urls:[],user_mentions:[],hashtags:[]},source:"PRIVATE_METADATA"}};
    });
    const raw = "window.YTD.tweets.part1 = " + JSON.stringify([...rows].reverse().concat(rows[0],
      {tweet:{...rows[0].tweet,id_str:String(BigInt(rows[0].tweet.id_str)+1n),protected:true,full_text:"Bitcoin above $98765"}}));
    await el("handle").fill("@MasterCryptoHq");
    assert.match(await el("gap").innerText(),/8 checked · 2 more/);
    await el("handle").fill("Fixture_1");
    await input("direct-messages.js","PRIVATE_TEST_CONTENT");
    assert.match(await el("notice").innerText(),/Choose tweets/);
    await input("tweets.js",raw+";globalThis.badArchive=true");
    await el("submit").click();
    await el("notice").filter({hasText:"Couldn’t read"}).waitFor();
    assert.equal(await page.evaluate(()=>globalThis.badArchive),undefined);
    await input("tweets-part1.js",raw);
    await el("submit").click();
    await el("results").waitFor();
    assert.equal(await el("total").innerText(),"12 candidate posts");
    assert.equal(await page.locator("#candidates input:checked").count(),0);
    assert(await el("preview").isDisabled());
    assert.doesNotMatch(await page.locator("body").innerText(),/PRIVATE_|98765/);
    const checks=page.locator("#candidates input");
    await checks.nth(0).check();
    await el("owner").check();
    await el("next").click();
    await checks.nth(1).check();
    assert(!(await el("owner").isChecked()));
    assert(await el("preview").isDisabled());
    await el("owner").check();
    await shot("archive-selected");
    const pending = page.waitForEvent("download");
    await el("download").click();
    const urls = [rows[0],rows[11]].map(r=>"https://x.com/Fixture_1/status/"+r.tweet.id_str);
    assert.equal(readFileSync(await (await pending).path(),"utf8"),urls.join("\n")+"\n");
    assert(requests.every(([method,path])=>method==="GET" && !path.startsWith("api/") && !path.includes("Fixture")));
    await el("preview").click();
    await el("batch-review").waitFor();
    assert.equal(page.url(),origin+"/live.html");
    assert.deepEqual(await page.locator("#batch-list a").evaluateAll(links=>links.map(a=>a.href)),urls);
    assert.deepEqual(writes,[]);
    await el("batch-send").click();
    await el("batch-feedback").filter({hasText:"Received"}).waitFor();
    assert.deepEqual(writes,[{urls}]);
    await page.setViewportSize({width:360,height:800});
    await page.goto(origin+"/archive.html");
    await shot("archive-mobile");
    await el("handle").fill("Fixture_1");
    await input("tweets.js",raw);
    await el("submit").click();
    await el("results").waitFor();
    await el("next").click();
    await checks.first().check();
    await shot("archive-mobile-results");
    await el("reset").click();
    assert.equal(await el("handle").inputValue(),"");
    assert.equal(await checks.count(),0);
    assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
    await page.goto(pathToFileURL("site/archive.html").href);
    await el("handle").fill("Fixture_1");
    await input("tweets.js",raw);
    await el("submit").click();
    await el("results").waitFor();
    assert(await el("preview").isHidden());
    assert.equal(writes.length,1);
    assert.deepEqual(errors,[]);
    console.log("Private export, worker, manual opt-in, URL-only handoff, downloads, offline and mobile passed.");
  } finally { await browser.close(); server.close(); }
}
run().catch(e=>{console.error(e); process.exitCode=1;});

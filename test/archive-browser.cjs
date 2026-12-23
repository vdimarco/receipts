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
    "archive-index.js","archive-worker.js","archive-model.js","archive-zip.js","archive.js","live.html","live.js","live-config.js",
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
    // A minimal deflated archive with the posts split in two and a message file the page must not open.
    const archive = files => {
      const {deflateRawSync} = require("node:zlib");
      const crc32 = b => {
        let c = 0xffffffff;
        for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
        return (c ^ 0xffffffff) >>> 0;
      };
      const parts = [], dir = [];
      let at = 0;
      for (const [name,text] of files) {
        const raw = Buffer.from(text), data = deflateRawSync(raw), n = Buffer.from(name), crc = crc32(raw);
        const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50,0); local.writeUInt16LE(20,4); local.writeUInt16LE(8,8);
        local.writeUInt32LE(crc,14); local.writeUInt32LE(data.length,18); local.writeUInt32LE(raw.length,22); local.writeUInt16LE(n.length,26);
        const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50,0); c.writeUInt16LE(20,6); c.writeUInt16LE(8,10);
        c.writeUInt32LE(crc,16); c.writeUInt32LE(data.length,20); c.writeUInt32LE(raw.length,24); c.writeUInt16LE(n.length,28); c.writeUInt32LE(at,42);
        parts.push(local,n,data); dir.push(c,n); at += 30+n.length+data.length;
      }
      const size = dir.reduce((s,b)=>s+b.length,0), end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50,0); end.writeUInt16LE(files.length,8); end.writeUInt16LE(files.length,10);
      end.writeUInt32LE(size,12); end.writeUInt32LE(at,16);
      return Buffer.concat([...parts,...dir,end]);
    };
    const zipInput = (name,files)=>el("posts-file").setInputFiles({name,mimeType:"application/zip",buffer:archive(files)});
    await page.goto(origin+"/grow.html");
    const candidates = await page.evaluate(() => coverageData.candidates.map(a => [a.handle.toLowerCase(),a.checked]));
    await page.locator('a[href="archive.html"]').click();
    await page.waitForURL(origin+"/archive.html");
    assert.match(await page.title(),/Find your X price posts/);
    assert(await el("start").isVisible());
    assert(await el("results").isHidden());
    await shot("archive-desktop");
    // Copying the agent prompt is the first action in the panel.
    assert.equal(await page.locator(".panel button:visible, .panel input:visible, .panel a:visible").first().getAttribute("id"),"copy-agent");
    await page.locator("summary",{hasText:"Read the prompt"}).click();
    assert.match(await el("agent-prompt").innerText(),/Never type my password[\s\S]*live\.html#batch=[\s\S]*Do not press Send for me/);
    const prompt = await el("agent-prompt").innerText();
    assert.match(prompt,/Posts tab[\s\S]*older than the cutoff[\s\S]*Replies tab[\s\S]*exact text and the link from its timestamp/);
    assert.doesNotMatch(prompt,/x\.com\/search|first few pages|100 posts/);
    assert.match(prompt,/batches of up to 25[\s\S]*leave none out[\s\S]*Give me every address[\s\S]*wait a minute between batches/);
    await el("copy-agent").click();
    await el("copy-status").filter({hasText:/Copied|Copy it by hand/}).waitFor();
    assert(requests.every(([method,path])=>method==="GET" && !path.startsWith("api/")));
    const day = 86400000, now = Date.now()-day;
    const rows=Array.from({length:12},(_,i)=>{
      const t=now-(11-i)*day, id=(BigInt(t-1288834974657)<<22n).toString();
      return {tweet:{id_str:id,created_at:new Date(t).toISOString(),full_text:"Bitcoin above $"+(54000+i),
        entities:{urls:[],user_mentions:[],hashtags:[]},source:"PRIVATE_METADATA"}};
    });
    rows[0].tweet.full_text = "#Bitcoin above $54000";
    rows[0].tweet.entities.hashtags.push({text:"Bitcoin",indices:["0","8"]});
    rows[11].tweet.full_text = "XRP is $1.432";
    const raw = "window.YTD.tweets.part1 = " + JSON.stringify([...rows].reverse().concat(rows[0],
      {tweet:{...rows[0].tweet,id_str:String(BigInt(rows[0].tweet.id_str)+1n),protected:true,full_text:"Bitcoin above $98765"}}));
    const {counts,minimum} = await page.evaluate(() => ({counts:receiptsArchiveIndex.counts,minimum:receiptsArchiveIndex.minimum}));
    const progress = new Map(counts);
    assert.deepEqual(new Map(counts.filter(([,n])=>n < minimum)),new Map(candidates));
    for (const handle of ["MasterCryptoHq","CryptooIndia","WatcherGuru"]) {
      await el("handle").fill("@"+handle);
      const n = progress.get(handle.toLowerCase());
      assert.equal(await el("gap").innerText(), n+" checked · "+(n < minimum ?
        (minimum-n)+" more to reach the growth threshold" : "Growth threshold reached"));
    }
    await el("handle").fill("Fixture_1");
    await input("direct-messages.js","PRIVATE_TEST_CONTENT");
    assert.match(await el("notice").innerText(),/tweets\.js from its data folder/);
    await input("tweets.js",raw+";globalThis.badArchive=true");
    await el("submit").click();
    await el("notice").filter({hasText:"Couldn’t read"}).waitFor();
    assert.equal(await page.evaluate(()=>globalThis.badArchive),undefined);
    await input("tweets-part1.js",raw);
    await el("submit").click();
    await el("results").waitFor();
    assert.equal(await el("byline").textContent(),"@Fixture_1 · 0 checked · 10 more to reach the growth threshold");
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
    // The address the agent prompt describes must open a preview and send nothing.
    const sample = (await el("agent-prompt").textContent()).match(/live\.html#batch=\S+/)[0];
    const recent = [2,3].map(d=>String(BigInt(Date.now()-d*86400000-1288834974657)<<22n));
    await page.goto(origin+"/"+sample.replaceAll("HANDLE","Fixture_1").replace("ID1",recent[0]).replace("ID2",recent[1]));
    await el("batch-review").waitFor();
    assert.deepEqual(await page.locator("#batch-list a").evaluateAll(links=>links.map(a=>a.href)),
      recent.map(id=>"https://x.com/Fixture_1/status/"+id));
    // A second batch address opened in the same tab replaces the preview and still sends nothing.
    const later = String(BigInt(Date.now()-4*86400000-1288834974657)<<22n);
    await page.goto(origin+"/live.html#batch=https://x.com/Fixture_1/status/"+later);
    await page.locator('#batch-list a[href$="'+later+'"]').waitFor();
    assert.equal(await page.locator("#batch-list a").count(),1);
    assert.equal(writes.length,1);
    await page.goto(origin+"/archive.html");
    await el("handle").fill("Fixture_1");
    await zipInput("twitter-archive.zip",[["data/direct-messages.js","PRIVATE_TEST_CONTENT"],["data/like.js","PRIVATE_LIKE"]]);
    await el("submit").click();
    await el("notice").filter({hasText:"No post file"}).waitFor();
    const half = Math.ceil(rows.length/2);
    await zipInput("twitter-archive.zip",[["data/direct-messages.js","PRIVATE_TEST_CONTENT"],
      ["data/tweets-part1.js","window.YTD.tweets.part1 = "+JSON.stringify(rows.slice(half))],
      ["data/tweets.js","window.YTD.tweets.part0 = "+JSON.stringify(rows.slice(0,half))]]);
    assert.match(await el("chosen").innerText(),/twitter-archive\.zip/);
    await el("submit").click();
    await el("results").waitFor();
    assert.equal(await el("total").innerText(),"12 candidate posts");
    assert.match(await el("candidates").innerText(),/#Bitcoin above \$54000/);
    assert.doesNotMatch(await page.locator("body").innerText(),/PRIVATE_/);
    await el("next").click();
    assert.match(await el("candidates").innerText(),/XRP is \$1\.432/);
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

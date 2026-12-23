// Disposable synthetic evidence. Never open a live post or provider.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");

async function testForm() {
  const browser = await chromium.launch({ channel: "chromium" });
  const dir = mkdtempSync(join(tmpdir(), "receipts-form-browser-"));
  try {
    const source = join(dir, "export.jsonl"), form = join(dir, "form.html");
    const env = { ...process.env, RAILWAY_VOLUME_MOUNT_PATH: dir };
    execFileSync("bun", ["--no-env-file", "test/review-browser-fixture.ts", dir], {env});
    const rows = readFileSync(source, "utf8").trim().split("\n").map(r => JSON.parse(r));
    const url = rows[0].checks[0].source.url;
    const evidence = join(dir,"proof.json");
    execFileSync("bun", ["--no-env-file", "scripts/review-form.ts", "--verify", source, form, evidence], {env});
    const audit = JSON.parse(readFileSync(evidence,"utf8"));
    assert.equal(audit.totals.reproducedPosts,3);
    assert.deepEqual(audit.sameAuthorDay,[[1,2]]);
    const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
    const el = id => page.locator("#" + id);
    page.setDefaultTimeout(4500);
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    page.on("console", msg => { if (["error", "warning"].includes(msg.type())) errors.push(msg.text()); });
    await page.route(/^https?:/, route => { errors.push("Unexpected request " + route.request().url()); return route.abort(); });
    const shot = async name => {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + " overflows");
      if (process.env.RECEIPTS_SHOTS) await page.screenshot({ path: join(process.env.RECEIPTS_SHOTS, name + ".png"), fullPage: true });
    };
    const download = async () => {
      const pending = page.waitForEvent("download");
      await el("save").click();
      return JSON.parse(readFileSync(await (await pending).path(), "utf8"));
    };
    const resume = async rows => el("resumeFile").setInputFiles({
      name: "review-progress.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(rows)),
    });
    const reveal = async () => {
      assert(await el("include").isDisabled());
      assert(await el("reveal").isDisabled());
      await el("authorConfirmed").check();
      assert(await el("reveal").isDisabled());
      await el("contextConfirmed").check();
      await el("reveal").click();
      assert(await el("include").isDisabled());
      assert.equal(await page.locator("#claims a").getAttribute("href"), url);
      assert.match(await el("claims").innerText(), /Replayed from the original response/);
      await el("marketConfirmed").check();
    };
    await page.goto(pathToFileURL(form).href);
    assert.match(await page.title(), /Private evidence review/);
    assert.equal(await el("post").getAttribute("href"), rows[0].url);
    assert.doesNotMatch(await el("claims").innerText(), /52210|tolerance/i);
    assert.equal(await page.locator("#claims a").count(), 0);
    await shot("review-start");
    await el("queue").selectOption("1");
    await el("authorConfirmed").check();
    await el("contextConfirmed").check();
    assert(await el("reveal").isDisabled());
    assert.match(await el("message").innerText(),/Review entry 1 first/);
    await el("queue").selectOption("0");
    await el("reason").selectOption("ambiguous");
    await el("sourceExcluded").check();
    await el("exclude").click();
    assert(await el("reveal").isEnabled());
    await el("reveal").click();
    await el("queue").selectOption("0");
    assert(await el("undo").isDisabled());
    const blind = await download();
    assert(blind[0].sourceExcluded && !blind[0].marketViewed && blind[1].marketViewed);
    await page.reload();
    const invalid = structuredClone(blind);
    invalid[0].decision = "duplicate";
    await resume(invalid);
    await el("notice").filter({hasText:"Couldn’t resume"}).waitFor();
    assert.match(await el("count").innerText(), /0 of 3/);
    await reveal();
    assert.match(await el("claims").innerText(), /Within tolerance only/);
    await el("contextConfirmed").uncheck();
    assert(await el("market").isHidden());
    assert(await el("include").isDisabled());
    await reveal();
    await el("include").click();
    assert.match(await el("message").innerText(), /already included/);
    await el("authorConfirmed").check();
    await el("contextConfirmed").check();
    assert(await el("reveal").isDisabled());
    assert(await el("include").isDisabled());
    await el("reason").selectOption("duplicate");
    await el("exclude").click();
    const progress = await download();
    assert.deepEqual(progress.map(r => r.decision), ["include", "duplicate", "pending"]);
    await page.reload();
    const changed = structuredClone(progress);
    changed[0].digest = "a".repeat(64);
    await resume(changed);
    await el("notice").filter({ hasText: "Couldn’t resume" }).waitFor();
    assert.match(await el("count").innerText(), /0 of 3/);
    await resume(progress);
    await el("notice").filter({ hasText: "Resumed" }).waitFor();
    assert.equal(await el("post").getAttribute("href"), rows[2].url);
    await reveal();
    assert.match(await el("claims").innerText(), /Outside tolerance/);
    await page.setViewportSize({ width: 360, height: 840 });
    await shot("review-figures");
    await el("include").click();
    const output = join(dir, "decisions.json"), staged = join(dir, "batch.json");
    const packet = join(dir,"batch-audit.html"), approval = join(dir,"human-approval.json");
    const sheet = JSON.stringify(await download()), qa = join(dir, "qa.json");
    writeFileSync(output, sheet);
    // Staging refuses a sheet without a matching panel report.
    writeFileSync(qa, JSON.stringify({ models: ["a", "b"], decisionsSha256: "0".repeat(64), results: [] }));
    assert.throws(() => execFileSync("bun", ["--no-env-file", "scripts/release.ts", "audit", source, output, qa, packet],
      {env, stdio: "pipe"}), /does not match these decisions/);
    writeFileSync(qa, JSON.stringify({ models: ["a", "b"],
      decisionsSha256: require("node:crypto").createHash("sha256").update(sheet).digest("hex"),
      results: rows.map(r => ({ url: r.url, outcome: "pass", votes: { a: "include", b: "include" } })) }));
    const run = (...args) => execFileSync("bun", ["--no-env-file", "scripts/release.ts", ...args], {env, stdio:"pipe"});
    assert.throws(() => run("stage", source, output, qa, staged), /human-approval/);
    assert.throws(() => run("stage", source, output, qa, output, staged), /human approval/);
    run("audit", source, output, qa, packet);
    await page.goto(pathToFileURL(packet).href);
    assert.match(await page.title(), /Private batch approval/);
    assert(await el("sign").isHidden());
    assert.match(await el("batchTitle").innerText(), /2 proposed.*1 excluded/);
    assert.match(await el("count").innerText(), /0 of [23] reviewed/);
    await shot("batch-audit-mobile");
    await resume(JSON.parse(sheet));
    await el("notice").filter({hasText:"Couldn’t resume"}).waitFor();
    await reveal();
    await el("include").click();
    await el("reason").selectOption("duplicate");
    await el("exclude").click();
    const saved = await download();
    assert.equal(saved.progress[0].decision, "include");
    await page.reload();
    await resume(saved);
    await el("notice").filter({hasText:"Resumed"}).waitFor();
    if (saved.progress.length === 3) {
      await reveal();
      await el("include").click();
    }
    assert(await el("approve").isDisabled());
    await el("reviewer").fill("FixtureQA");
    assert(await el("approve").isDisabled());
    await el("attest").check();
    await page.setViewportSize({width:1280,height:900});
    await shot("batch-approval");
    const signed = page.waitForEvent("download");
    await el("approve").click();
    const receipt = JSON.parse(readFileSync(await (await signed).path(), "utf8"));
    writeFileSync(approval, JSON.stringify({...receipt, batch:"0".repeat(64)}));
    assert.throws(() => run("stage", source, output, qa, approval, staged), /stale human approval/);
    const disagreement = structuredClone(receipt);
    disagreement.decisions[0].decision = "ambiguous";
    writeFileSync(approval, JSON.stringify(disagreement));
    assert.throws(() => run("stage", source, output, qa, approval, staged), /Human review disagrees/);
    writeFileSync(approval, JSON.stringify(receipt));
    run("stage", source, output, qa, approval, staged);
    assert(!readFileSync(staged, "utf8").includes("FixtureQA"));
    const data = JSON.parse(readFileSync(staged, "utf8"));
    assert.deepEqual(data.accounts[0].posts.map(p => [p.held, p.off]), [[1, 0], [0, 1]]);
    assert.equal(data.provenance.excluded, 1);
    // An author packet includes all decisions and has its own bound download.
    const groups = join(dir,"inputs.json"), desk=join(dir,"authors");
    writeFileSync(groups,JSON.stringify([{export:source,decisions:output,panel:qa}]));
    const byAuthor = (...args) => execFileSync("bun",["--no-env-file","scripts/review-authors.ts",...args],
      {env,stdio:"pipe"});
    byAuthor("audit",groups,desk);
    await page.setViewportSize({width:320,height:885});
    await page.goto(pathToFileURL(join(desk,"index.html")).href);
    assert.equal(await page.locator("li a").count(),1);
    await shot("author-desk");
    await page.goto(pathToFileURL(join(desk,"review-fixtureauthor.html")).href);
    assert.match(await el("batchTitle").innerText(), /@fixtureauthor only.*3 to check/);
    assert.match(await el("count").innerText(), /0 of 3 reviewed/);
    await resume(saved);
    await el("notice").filter({hasText:"Couldn’t resume"}).waitFor();
    await reveal();
    await el("include").click();
    await el("reason").selectOption("duplicate");
    await el("exclude").click();
    await reveal();
    await el("include").click();
    await el("reviewer").fill("FixtureAuthorQA");
    await el("attest").check();
    const agreed = page.waitForEvent("download");
    await el("approve").click();
    const single = await agreed;
    assert.match(single.suggestedFilename(), /^human-approval-fixtureauthor-[0-9a-f]{10}\.json$/);
    const list=join(dir,"approvals.json"), result=join(dir,"one.json");
    writeFileSync(list,JSON.stringify([approval]));
    assert.throws(()=>byAuthor("stage",groups,list,result), /stale human approval/);
    writeFileSync(list,JSON.stringify([await single.path()]));
    byAuthor("stage",groups,list,result);
    assert.deepEqual(JSON.parse(readFileSync(result,"utf8")).accounts,data.accounts);
    // A late conflicting byline must invalidate the already downloaded decision.
    const conflict = join(dir, "conflict.txt");
    writeFileSync(conflict, rows[0].url.replace("FixtureAuthor", "OtherByline"));
    execFileSync("bun", ["--no-env-file", "scripts/review.ts", "import", conflict], {env});
    assert.throws(() => execFileSync("bun", ["--no-env-file", "scripts/release.ts", "stage",
      source, output, qa, approval, join(dir, "stale.json")], {env, stdio: "pipe"}), /Changed or expired submission/);
    assert.deepEqual(errors, []);
    console.log("Private offline review, source gating, duplicate guard, resume, download and staging passed.");
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
testForm().catch(e => { console.error(e); process.exitCode = 1; });

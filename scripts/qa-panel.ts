// Run the blind multi-model QA panel. Uses signed-in subscription CLIs, never a metered API key.
// Usage: bun run review:qa posts.jsonl decisions.json decisions-qa.json qa-report.json [--models a,b,c]
//    or: bun run review:qa --audit posts.jsonl qa-report.json [--models a,b,c]
// posts.jsonl holds {url, handle, postedAt, text} per line and stays private.
// The first form turns every include the panel objects to into "ambiguous", and every
// include with a missing vote into "pending", which staging refuses. --audit checks
// posts that are already published and changes nothing.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { consensus, decisionsHash, readVotes, requests, SCHEMA, SYSTEM, type QaItem, type Vote } from "../src/qa-panel.ts";

const DEFAULT = "claude:opus,claude:sonnet,claude:haiku";

// Each model runs in an empty folder without tools, settings, plugins or API keys.
async function ask(model: string, prompt: string): Promise<unknown> {
  const [vendor, name] = model.split(":");
  const cwd = mkdtempSync(join(tmpdir(), "receipts-qa-"));
  try {
    const env: Record<string, string | undefined> = { ...process.env };
    for (const k of Object.keys(env)) if (/API_KEY|AUTH_TOKEN|^CLAUDECODE$/.test(k)) delete env[k];
    const last = join(cwd, "reply.json"), schema = join(cwd, "schema.json");
    let cmd: string[], input = prompt;
    if (vendor === "claude") {
      cmd = ["claude", "-p", "--safe-mode", "--model", name, "--tools", "", "--no-session-persistence",
        "--system-prompt", SYSTEM, "--output-format", "json", "--json-schema", JSON.stringify(SCHEMA)];
    } else if (vendor === "codex") {
      writeFileSync(schema, JSON.stringify(SCHEMA));
      cmd = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only",
        "--output-schema", schema, "-o", last, ...(name && name !== "default" ? ["-m", name] : []), "-"];
      input = SYSTEM + "\n\n" + prompt;
    } else throw new Error("Unknown model " + model);
    const p = Bun.spawn(cmd, { cwd, env, stdin: new Blob([input]), stdout: "pipe", stderr: "ignore", timeout: 300_000 });
    const text = await new Response(p.stdout).text();
    if (await p.exited !== 0) throw new Error("the CLI failed");
    if (vendor === "codex") return JSON.parse(readFileSync(last, "utf8"));
    const reply = JSON.parse(text);
    if (reply.is_error) throw new Error("the CLI reported an error");
    return reply.structured_output ?? JSON.parse(reply.result);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

export async function runPanel(items: QaItem[], models: string[], salt: string, call = ask) {
  const sets = requests(items, salt), errors: string[] = [], warnings: string[] = [];
  const panel = new Map<string, Map<string, Vote>>();
  await Promise.all(models.map(async model => {
    const cast = new Map<string, Vote>();
    panel.set(model, cast);
    for (const [n, set] of sets.entries()) {
      let error = "";
      // One retry covers a dropped connection. Every failure is reported, even when the retry succeeds.
      for (let tries = 0; tries < 2; tries++) {
        let r: ReturnType<typeof readVotes>;
        try { r = readVotes(set, await call(model, set.prompt)); } catch (e) { r = { error: e instanceof Error ? e.message : "failed" }; }
        if (r.warning) warnings.push(`${model} request ${n + 1}: ${r.warning}`);
        if (r.votes) { for (const [url, v] of r.votes) cast.set(url, v); break; }
        error = r.error!;
        errors.push(`${model} request ${n + 1} try ${tries + 1}: ${error}`);
      }
    }
  }));
  return { results: consensus(items.map(i => i.url), panel), errors, warnings, requests: sets.length };
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const m = args.indexOf("--models"), models = (m < 0 ? DEFAULT : args.splice(m, 2)[1]).split(",");
  const audit = args[0] === "--audit" && !!args.shift();
  if (args.length !== (audit ? 2 : 4) || new Set(models).size !== models.length || models.length < 2)
    throw new Error("Usage: review:qa posts.jsonl decisions.json decisions-qa.json qa-report.json | --audit posts.jsonl qa-report.json [--models a,b]");
  const posts = new Map(readFileSync(args[0], "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)).map(p => [p.url, p]));
  const sheet: any[] = audit ? [] : JSON.parse(readFileSync(args[1], "utf8"));
  const wanted: { url: string; claims: QaItem["claims"] }[] = audit ? [...posts.values()] : sheet.filter(d => d.decision === "include");
  if (!wanted.length) throw new Error("Nothing to check.");
  const items = wanted.map(d => {
    const p = posts.get(d.url);
    if (!p?.text || !p.handle || !d.claims?.length) throw new Error("Missing text or claims for " + d.url);
    const claims = d.claims.map(({ token, kind, cmp, value, window }) => ({ token, kind, cmp, value, window }));
    return { url: d.url, handle: p.handle, postedAt: p.postedAt, text: p.text, claims };
  });
  const salt = randomBytes(16).toString("hex");
  const { results, errors, warnings, requests: count } = await runPanel(items, models, salt);
  let decisionsSha256: string | undefined;
  if (!audit) {
    const by = new Map(results.map(r => [r.url, r.outcome]));
    const out = sheet.map(d => {
      const o = by.get(d.url);
      if (!o || o === "pass") return d;
      const { replayPins, ...kept } = d;
      const rest = { ...kept, sourceExcluded: false, authorConfirmed: false, contextConfirmed: false, marketViewed: false, marketConfirmed: false };
      return o === "hold" ? { ...rest, decision: "ambiguous", sourceExcluded: true } : { ...rest, decision: "pending" };
    });
    const text = JSON.stringify(out, null, 2) + "\n";
    decisionsSha256 = decisionsHash(text);
    writeFileSync(args[2], text, { flag: "wx", mode: 0o600 });
  }
  const tally = { checked: results.length, pass: 0, hold: 0, pending: 0 };
  for (const r of results) tally[r.outcome]++;
  writeFileSync(args[audit ? 1 : 3], JSON.stringify({ at: new Date().toISOString(), models, decisionsSha256, salt, requests: count, tally, errors, warnings, results }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log(tally, { failedAttempts: errors.length, warnings: warnings.length });
}

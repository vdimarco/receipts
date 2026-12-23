// Panel options: signed-in subscription CLIs or --local for pinned offline models.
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
import { localModels, localDigests } from "../src/local-models.ts";
import { withLocalPanel } from "./local-panel.ts";
import { postedFromId } from "../src/grade.ts";
import { parseStatusUrl } from "../src/scores.ts";
import { consensus, decisionsHash, readVotes, requests, SCHEMA, SYSTEM, type QaItem, type Vote } from "../src/qa-panel.ts";

const DEFAULT = "claude:opus,claude:sonnet,claude:haiku";

// The subscription CLIs use an empty working directory. Codex can execute read-only commands.
async function ask(model: string, prompt: string): Promise<unknown> {
  const [vendor, name] = model.split(":");
  const cwd = mkdtempSync(join(tmpdir(), "receipts-qa-"));
  try {
    const { PATH, HOME, LANG, CODEX_HOME, CLAUDE_CONFIG_DIR } = process.env;
    const env = { PATH, HOME, LANG, CODEX_HOME, CLAUDE_CONFIG_DIR };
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
  const review = async (model: string) => {
    const cast = new Map<string, Vote>();
    panel.set(model, cast);
    for (const [n, set] of sets.entries()) {
      // A failed call can be retried once. A completed vote that failed
      // validation must never be replaced by a more favorable second answer.
      for (let tries = 0; tries < 2; tries++) {
        let r: ReturnType<typeof readVotes>;
        const label = model + " request " + (n + 1) + " try " + (tries + 1);
        try { r = readVotes(set, await call(model, set.prompt)); } catch (e) {
          errors.push(label + ": " + (e instanceof Error ? e.message : "failed"));
          continue;
        }
        if (r.warning) warnings.push(`${model} request ${n + 1}: ${r.warning}`);
        if (r.votes) { for (const [url, v] of r.votes) cast.set(url, v); break; }
        errors.push(label + ": " + r.error);
        break;
      }
    }
  };
  if (models.some(m => m.startsWith("ollama:"))) {
    for (const model of models) await review(model); // only one model resident at a time
  } else await Promise.all(models.map(review));
  return { results: consensus(items.map(i => i.url), panel), errors, warnings, requests: sets.length };
}

// Private files are untrusted inputs. One status ID can have only one row per
// file, even when two links name different authors. The sheet supplies claims
// in normal mode. Only a standalone audit reads claims from the posts file.
function indexRows(rows: unknown[]) {
  const seen = new Set<string>();
  const byUrl = new Map<string, Record<string, unknown>>();
  for (const row of rows) {
    if (!row || typeof row !== "object" || !("url" in row) || !("postedAt" in row))
      throw new Error("Missing panel URL or timestamp");
    const status = parseStatusUrl(row.url);
    if (!status || row.url !== `https://x.com/${status.handle}/status/${status.id}` ||
        status.id.startsWith("0") || typeof row.postedAt !== "string" || row.postedAt !== postedFromId(status.id))
      throw new Error("Invalid panel URL or timestamp");
    if (seen.has(status.id)) throw new Error("Duplicate panel status ID");
    seen.add(status.id);
    byUrl.set(row.url, row);
  }
  return byUrl;
}

export function panelItems(rows: unknown[], sheet?: unknown): QaItem[] {
  const posts = indexRows(rows);
  if (sheet !== undefined && !Array.isArray(sheet)) throw new Error("Invalid panel decision sheet");
  const wanted = sheet === undefined ? [...posts] : [...indexRows(sheet)].filter(([, d]) => d.decision === "include");
  if (!wanted.length) throw new Error("Nothing to check.");
  return wanted.map(([url, d]) => {
    const p = posts.get(url);
    if (!p || typeof p.text !== "string" || !p.text.trim() || typeof p.handle !== "string" ||
        p.handle.toLowerCase() !== url.split("/")[3].toLowerCase() || typeof p.postedAt !== "string" || p.postedAt !== d.postedAt)
      throw new Error("Missing or mismatched post for " + url);
    if (!Array.isArray(d.claims) || !d.claims.length) throw new Error("Missing claims for " + url);
    const claims = d.claims.map(({ token, kind, cmp, value, window }) => {
      if (typeof token !== "string" || typeof kind !== "string" || typeof cmp !== "string" ||
          !Number.isFinite(value) || (window !== undefined && typeof window !== "string"))
        throw new Error("Invalid claim for " + url);
      return { token, kind, cmp, value, window };
    });
    return { url, handle: p.handle, postedAt: p.postedAt, text: p.text, claims };
  });
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const local = args.includes("--local");
  if (local) args.splice(args.indexOf("--local"), 1);
  const m = args.indexOf("--models");
  if (local && m >= 0) throw new Error("Offline QA cannot mix in subscription models.");
  const models = local ? localModels : (m < 0 ? DEFAULT : args.splice(m, 2)[1] ?? "").split(",");
  const audit = args[0] === "--audit" && !!args.shift();
  if (args.length !== (audit ? 2 : 4) || new Set(models).size !== models.length || models.length < 2 ||
      (!local && models.some(m => !/^(?:claude|codex):[a-z0-9][a-z0-9._-]*$/.test(m))))
    throw new Error("Usage: review:qa posts.jsonl decisions.json decisions-qa.json qa-report.json | --audit posts.jsonl qa-report.json [--models a,b | --local]");
  const posts = readFileSync(args[0], "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
  const sheet: any[] = audit ? [] : JSON.parse(readFileSync(args[1], "utf8"));
  const items = panelItems(posts, audit ? undefined : sheet);
  const salt = randomBytes(16).toString("hex");
  const { results, errors, warnings, requests: count } = local
    ? await withLocalPanel(call => runPanel(items, models, salt, call))
    : await runPanel(items, models, salt);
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
  writeFileSync(args[audit ? 1 : 3], JSON.stringify({ at: new Date().toISOString(), models, weights: local ? localDigests : undefined, decisionsSha256, salt, requests: count, tally, errors, warnings, results }, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  console.log(tally, { failedAttempts: errors.length, warnings: warnings.length });
}

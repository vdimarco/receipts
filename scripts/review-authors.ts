// Private, offline operator workflow. Keep each original QA report intact.
// A declaration can cover exactly one complete author's contribution across
// multiple panels. Sibling declarations can be staged at different times.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { assertApproval, authorPlan } from "../src/batch-approval.ts";
import { inboxPath } from "../src/contributions.ts";
import { assertPanel, decisionsHash } from "../src/qa-panel.ts";
import { reviewSheet } from "../src/release.ts";
import { verifiedReview } from "../src/review-proof.ts";
import { validHandle } from "../src/scores.ts";
import { assertCommunityDays, leaderboardSnapshot } from "./build-leaderboard.ts";
import { recordSample, validateCommunityBatch } from "./community-validation.ts";
import { eligibleProgress, reservedIds } from "./release.ts";
import { reviewForm } from "./review-form.ts";
import { privateReviewPath } from "./private-review-path.ts";
import { loadMarkets } from "./review-markets.ts";

type Rows = Parameters<typeof reviewSheet>[0];
type Sheet = ReturnType<typeof reviewSheet>;
type Group = { author: string; rows: Rows; sheet: Sheet; parents: Set<string> };
const read = (name: string) => readFileSync(name, "utf8");
const save = (name: string, text: string) => writeFileSync(name, text, {flag:"wx", mode:0o600});
function files(name: string) {
  const entries = JSON.parse(read(name));
  if (!Array.isArray(entries) || !entries.length) throw new Error("Expected a nonempty private manifest");
  return entries;
}
function relative(manifest: string, file: unknown) {
  if (typeof file !== "string" || !file.trim()) throw new Error("Missing private file path");
  return resolve(dirname(manifest), file);
}

export function authorGroups(manifest: string) {
  const groups = new Map<string, Group>();
  const seen = new Set<string>();
  for (const entry of files(manifest)) {
    const text = read(relative(manifest, entry?.decisions));
    const report = read(relative(manifest, entry?.panel));
    const rows: Rows = read(relative(manifest, entry?.export)).split(/\r?\n/)
      .filter(line => line.trim()).map(line => JSON.parse(line)).filter(r => r.outcome === "review");
    const sheet: Sheet = JSON.parse(text);
    if (!rows.length || !Array.isArray(sheet) || sheet.length !== rows.length)
      throw new Error("Incomplete parent set");
    assertPanel(JSON.parse(report), text);
    // Check every row, including holds. Reserved IDs and current evidence are
    // checked below on the selected groups. Published siblings must not prevent
    // staging the rest of an otherwise unchanged collection.
    const originals = reviewSheet(rows, new Set());
    const byURL = new Map(sheet.map(d => [d.url,d]));
    const parent = decisionsHash(JSON.stringify([decisionsHash(text), decisionsHash(report)]));
    for (const [i, row] of originals.entries()) {
      const d = byURL.get(row.url);
      const [, , , handle, , id] = row.url.split("/");
      if (!d || d.digest !== row.digest || d.postedAt !== row.postedAt ||
          JSON.stringify(d.claims) !== JSON.stringify(row.claims))
        throw new Error("Panel decisions do not match the complete parent export");
      if (seen.has(id)) throw new Error("Overlapping status IDs across panels. Reconcile the exports first.");
      seen.add(id);
      const key = handle.toLowerCase();
      const group: Group = groups.get(key) ?? {author:key, rows:[], sheet:[], parents:new Set()};
      group.parents.add(parent);
      group.rows.push(rows[i]);
      group.sheet.push(d);
      groups.set(key, group);
    }
  }
  for (const group of groups.values()) {
    // Chronological across all parents, with the snowflake breaking ties.
    const pairs = group.rows.map((row,i) => ({row, d:group.sheet[i], id:BigInt(row.url.split("/")[5])}));
    pairs.sort((a,b) => a.id < b.id ? -1 : 1);
    group.rows = pairs.map(p => p.row);
    group.sheet = pairs.map(p => p.d);
  }
  return groups;
}

function context(path: string) {
  const {accounts, minimum} = leaderboardSnapshot();
  const progress = eligibleProgress(accounts);
  const reserved = reservedIds();
  const library = loadMarkets(path);
  function verify(groups: Group[]) {
    const rows = groups.flatMap(g => g.rows), sheet = groups.flatMap(g => g.sheet);
    const {batch, proof} = verifiedReview(path, rows, sheet, library, reserved);
    validateCommunityBatch(batch, reserved);
    assertCommunityDays([batch], accounts);
    let offset = 0;
    const plans = groups.map(g => {
      const posts = proof.posts.slice(offset, offset + g.rows.length);
      offset += g.rows.length;
      return authorPlan(g.author, g.rows, g.sheet, [...g.parents].sort(), {...proof, posts});
    });
    return {batch, plans};
  }
  return {reserved, progress, minimum, verify};
}

export function auditAuthors(path: string, manifest: string, dir: string) {
  const groups = authorGroups(manifest);
  const {reserved, progress, minimum, verify} = context(path);
  const entries: {author:string; count:number; current:number; file?:string; hold?:string}[] = [];
  dir = privateReviewPath(dir);
  mkdirSync(dir,{mode:0o700});
  const info = (g: Group) => ({author:g.author, count:g.rows.length, current:progress.get(g.author) ?? 0});
  const candidates: Group[] = [];
  for (const g of groups.values()) {
    if (g.sheet.some(d => d.decision === "include")) candidates.push(g);
    else entries.push({...info(g),hold:"No proposed inclusion"});
  }
  // In the common case one proof reads the inbox once across many authors.
  // Bisect only failed audits so a stale account cannot suppress valid peers.
  // Staging is always atomic, with no fallback to a smaller group.
  function writePackets(chunk: Group[]) {
    if (!chunk.length) return;
    let forms;
    try {
      forms = verify(chunk).plans.map(plan => reviewForm(plan.selected, reserved, plan.proof, plan.audit));
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      if (chunk.length === 1) {
        entries.push({...info(chunk[0]),hold:error.message});
      } else {
        const mid = Math.floor(chunk.length/2);
        writePackets(chunk.slice(0,mid));
        writePackets(chunk.slice(mid));
      }
      return;
    }
    for (const [i,g] of chunk.entries()) {
      const file = "review-" + g.author + ".html";
      save(join(dir,file),forms[i]);
      entries.push({...info(g),file});
    }
  }
  writePackets(candidates);
  entries.sort((a,b) => Number(!a.file) - Number(!b.file) ||
    Number(a.current >= minimum) - Number(b.current >= minimum) || b.current - a.current || a.author.localeCompare(b.author));
  const ready = entries.filter(e => e.file);
  const reviews = ready.reduce((n,e) => n + e.count, 0);
  save(join(dir,"index.json"), JSON.stringify(entries,null,2)+"\n");
  const list = entries.map(e => {
    if (!validHandle(e.author)) throw new Error("Invalid author");
    const title = e.file ? '<a target="_blank" rel="noreferrer" href="' + e.file + '">@' + e.author + '</a>' : '@' + e.author;
    return '<li><strong>' + title + '</strong><span>' + (e.file ? e.count + (e.count === 1 ? ' post' : ' posts') : 'Held') + '</span></li>';
  });
  save(join(dir,"index.html"), '<!doctype html><html lang="en"><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; base-uri \'none\'">' +
    '<title>Private author reviews · Receipts</title><style>body{background:#0b1117;color:#f3f7fa;font:16px/1.5 system-ui,sans-serif;max-width:42rem;margin:4vh auto;padding:0 5%}h1{line-height:1.15;letter-spacing:-.04em}p,span{color:#bfd0db}a{color:#7aebc0;text-underline-offset:4px;display:inline-block;padding:10px 0}ul{list-style:none;padding:0}li{display:flex;justify-content:space-between;align-items:center;border-top:1px solid #31404b;min-height:48px;flex-wrap:wrap;gap:5px}small{color:#80eac1}</style>' +
    '<small>RECEIPTS · PRIVATE REVIEW</small><h1>' + reviews + ' posts across ' + ready.length + ' accounts</h1>' +
    '<p>Open one author at a time. Check each original and its context before revealing the market data. Count misses. Save progress before closing.</p>' +
    '<p>Only approve an account if you agree with every proposed decision. Return disputed packets for correction. An approval cannot publish a post on its own.</p>' +
    '<ul>' + list.join("") + '</ul></html>\n');
  return {authors:ready.length, awaitingHumanReview:reviews, heldAuthors:entries.length-ready.length, published:false};
}

export function stageAuthors(path: string, manifest: string, approvals: string, output: string) {
  const groups = authorGroups(manifest);
  const records = new Map<string, unknown>();
  const chosen = files(approvals).map(file => {
    const record = JSON.parse(read(relative(approvals,file)));
    const author = record?.decisions?.[0]?.url?.split("/")[3]?.toLowerCase();
    const group = groups.get(author);
    if (!group || records.has(author)) throw new Error("Unknown or duplicate author approval");
    records.set(author,record);
    return group;
  });
  // One fresh inbox snapshot for the entire requested release.
  const {verify, reserved} = context(path);
  const {batch, plans} = verify(chosen);
  for (const plan of plans) assertApproval(plan, records.get(plan.audit.author));
  const reviewed = plans.reduce((n,p) => n + p.audit.proposed,0);
  const approved = recordSample(batch,reviewed);
  validateCommunityBatch(approved,reserved);
  save(privateReviewPath(output),JSON.stringify(approved,null,2)+"\n");
  return {authors:chosen.length,approved:reviewed,published:false};
}

if (import.meta.main) {
  const [action,manifest,file,out,...rest] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || !manifest || !file || rest.length || !(action === "audit" && !out || action === "stage" && out))
    throw new Error("Usage: review:authors audit inputs.json new-private-dir | stage inputs.json approvals.json sanitized.json");
  console.log(JSON.stringify(action === "audit" ? auditAuthors(path,manifest,file) : stageAuthors(path,manifest,file,out)));
}

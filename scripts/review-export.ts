// Offline operator handoff. Opening an inbox or worker object here would
// migrate tables and prune expired suggestions, so use read-only SQLite.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { privateReviewPath } from "./private-review-path.ts";
import { inboxPath } from "../src/contributions.ts";
import { postedFromId } from "../src/grade.ts";
import { proveReview } from "../src/review-proof.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";
import { coveredDates, reservedIds } from "./release.ts";
import { reviewForm } from "./review-form.ts";
import { loadMarkets } from "./review-markets.ts";

const usage = "Usage: bun run review:export PRIVATE_NEW_DIR [--limit 1-100] [--cursor TOKEN]";
const MAX_POSTS = 250;
class ExportError extends Error {}
type Entry = { id: string; handle: string; received: number; checked: number };
type Rows = Parameters<typeof proveReview>[1];

function authorDays(db: Database, reserved: Set<string>, occupied: Set<string>, now: number) {
  // Choose days by first receipt, independent of preflight order, figures
  // and verdicts. Pull evidence only after the complete page has been chosen.
  const entries = db.query<Entry, [number, number]>(`
    SELECT s.id,s.handle,s.received,p.checked FROM suggestions s
    JOIN preflight p ON p.id=s.id AND p.received=s.received
    WHERE s.handle IS NOT NULL AND s.received>? AND s.received<=? AND p.outcome='review'
    ORDER BY s.received, length(s.id), s.id
  `);
  const days = new Map<string, Entry[]>();
  for (const row of entries.iterate(now - 30 * 86_400_000, now)) {
    if (reserved.has(row.id)) continue;
    const posted = postedFromId(row.id);
    if (!posted) throw new ExportError("Invalid status ID in queue");
    const key = row.handle.toLowerCase() + "/" + posted.slice(0, 10);
    if (occupied.has(key)) continue;
    const group = days.get(key) ?? [];
    group.push(row);
    days.set(key, group);
  }
  return [...days.values()].map(group =>
    group.sort((a, b) => a.id.length - b.id.length || (a.id < b.id ? -1 : 1)));
}

// Bind the cursor to complete groups already exported. Later groups may be
// added freely, but a newly arrived alternative on an earlier page, a
// withdrawal or an expiry must never silently move the page boundary.
function cursorFor(groups: Entry[][], offset: number) {
  return offset + "." + createHash("sha256").update(JSON.stringify(groups.slice(0, offset))).digest("hex");
}

function page(groups: Entry[][], limit: number, cursor?: string) {
  let start = 0;
  if (cursor !== undefined) {
    start = Number(cursor.split(".")[0]);
    if (!Number.isSafeInteger(start) || start < 1 || start > groups.length || cursor !== cursorFor(groups, start))
      throw new ExportError("Invalid or stale cursor. Restart without --cursor.");
  }
  const entries: Entry[] = [];
  let end = start;
  while (end < groups.length && end - start < limit) {
    if (entries.length + groups[end].length > MAX_POSTS) {
      if (end === start) throw new ExportError("One author-day exceeds the 250-post limit. No partial export.");
      break;
    }
    entries.push(...groups[end++]);
  }
  return { entries, authorDays: end - start, nextCursor: end < groups.length ? cursorFor(groups, end) : null };
}

// Preserve the original property order for proof equality. Refuse unknown
// fields instead of passing private text or operator metadata through JSONL.
function checks(raw: string): Rows[number]["checks"] {
  const data = JSON.parse(raw);
  const pin = ["url", "fetchedAt", "responseSha256"];
  const fields = ["token", "kind", "cmp", "window", "value", "actual", "at", "match", "source", "basis"];
  const only = (obj: object, keys: string[]) => Object.keys(obj).every(k => keys.includes(k));
  if (!Array.isArray(data) || data.some(c => !only(c, fields) || !only(c.source, pin) ||
      (c.basis !== undefined && !only(c.basis, [...pin, "actual"]))))
    throw new ExportError("Unexpected evidence fields. No private data exported.");
  return data;
}

export function exportReview(path: string, output: string, limit = 25, cursor?: string, now = Date.now()) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !output) throw new ExportError(usage);
  const destination = privateReviewPath(output);
  const reserved = reservedIds();
  const occupied = new Set(coveredDates(leaderboardSnapshot().accounts)
    .flatMap(([handle, dates]) => dates.map(date => handle + "/" + date)));
  const db = new Database(path, { readonly: true, strict: true });
  try {
    const version = db.query<{data_version:number}, []>("PRAGMA data_version");
    const before = version.get()!.data_version;
    db.exec("BEGIN");
    const { entries, authorDays: count, nextCursor } = page(authorDays(db, reserved, occupied, now), limit, cursor);
    if (!count) return { authorDays: 0, posts: 0, nextCursor: null, published: false };
    const read = db.query<{evidence:string}, [string]>("SELECT evidence FROM preflight WHERE id=? AND length(evidence)<=65536");
    const rows: Rows = entries.map(({handle, id, checked}) => ({
      url: "https://x.com/" + handle + "/status/" + id, checkedAt: new Date(checked).toISOString(),
      outcome: "review", checks: checks(read.get(id)!.evidence),
    }));
    db.exec("COMMIT");
    const proof = proveReview(path, rows, loadMarkets(path), reserved, now);
    const form = reviewForm(rows, reserved, proof);
    // Proof reads its own snapshot. Reject any intervening queue changes.
    if (version.get()!.data_version !== before) throw new ExportError("Queue changed during export. Retry.");
    mkdirSync(destination, { mode: 0o700 });
    const files = new Map([
      ["review.jsonl", rows.map(row => JSON.stringify(row)).join("\n") + "\n"],
      ["market-proof.json", JSON.stringify(proof, null, 2) + "\n"],
      ["review.html", form],
    ]);
    try {
      for (const [name, text] of files) writeFileSync(join(destination, name), text, { mode: 0o600, flag: "wx" });
    } catch (error) {
      for (const name of files.keys()) rmSync(join(destination, name), { force: true });
      rmdirSync(destination);
      throw error;
    }
    return { authorDays: count, posts: rows.length, nextCursor, published: false,
      earlierOutsideSet: proof.posts.filter(p => p.earlierOutsideSet).length, totals: proof.totals };
  } finally { db.close(); }
}

if (import.meta.main) {
  try {
    const [output, ...args] = Bun.argv.slice(2);
    if (!output || output.startsWith("--") || args.length % 2) throw new ExportError(usage);
    let limit: number | undefined, cursor: string | undefined;
    for (let i = 0; i < args.length; i += 2) {
      const value = args[i + 1];
      if (args[i] === "--limit" && limit === undefined && /^\d+$/.test(value)) limit = Number(value);
      else if (args[i] === "--cursor" && cursor === undefined) cursor = value;
      else throw new ExportError(usage);
    }
    const path = inboxPath(process.env);
    if (!path) throw new ExportError("Use the original mounted review inbox.");
    console.log(JSON.stringify(exportReview(path, output, limit, cursor)));
  } catch (error) {
    // SQLite and proof errors can contain private paths, status IDs or URLs.
    console.error(error instanceof ExportError ? error.message :
      "Export failed. Check the original queue, replay evidence and an unused private destination.");
    process.exitCode = 1;
  }
}

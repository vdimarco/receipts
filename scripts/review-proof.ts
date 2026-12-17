// Private, offline reconciliation. Never modify the source export, live
// decisions or the queue. A different chart can corroborate a value but
// cannot authenticate a missing original response.
import { Database } from "bun:sqlite";
import { readFileSync, writeFileSync } from "node:fs";
import { PUBLIC_BASE } from "../src/coingecko.ts";
import { inboxPath } from "../src/contributions.ts";
import type { CallRecord } from "../src/ledger.ts";
import { keyOf, MarketLibrary, validateChart } from "../src/market-library.ts";
import { reviewSheet } from "../src/release.ts";
import { archivedComparison, coins, compare } from "../src/review.ts";
import { reservedIds } from "./release.ts";
import { loadMarkets } from "./review-markets.ts";

type Rows = Parameters<typeof reviewSheet>[0];
type Reading = Rows[number]["checks"][number];
type Current = { handle: string; checked: number; evidence: string };

export function proveReview(path: string, input: Rows, library: MarketLibrary | undefined,
                            reserved: Set<string>, now = Date.now()) {
  const rows = input.filter(r => r.outcome === "review");
  if (!rows.length) throw new Error("Empty review set");
  const sheet = reviewSheet(rows, reserved);
  const db = new Database(path, { readonly: true });
  try {
    // One consistent snapshot for this proof, including quarantines and expiry.
    db.exec("BEGIN");
    const query = db.query<Current, [string, number]>(`
      SELECT s.handle,p.checked,p.evidence FROM suggestions s JOIN preflight p
        ON s.id=p.id AND s.received=p.received
      WHERE s.id=? AND s.handle IS NOT NULL AND s.received>? AND p.outcome='review'`);
    const cache = db.query<{record: string},[string]>("SELECT record FROM review_charts WHERE url=?");
    // Exports from before this feature may lack a proof table.
    const evidence = db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='review_proofs'").get()
      ? db.query<{record:string},[string]>("SELECT record FROM review_proofs WHERE source=?") : null;
    const invalid = new Set<string>();
    const original = new Map<string, CallRecord | undefined>();
    const totals = { exact: 0, corroborated: 0, missing: 0, mismatch: 0, invalid: 0, changedPosts: 0, reproducedPosts: 0 };
    const days = new Map<string, number[]>();
    for (const [i, d] of sheet.entries()) {
      const key = d.url.split("/")[3].toLowerCase() + "/" + d.postedAt.slice(0,10);
      days.set(key, [...(days.get(key) ?? []), i+1]);
    }
    function proof(c: Reading, date: Date) {
      const key = keyOf(c.source);
      if (!original.has(key)) {
        let rec = library?.records.get(key);
        if (!rec) {
          const local = evidence?.get(key) ?? cache.get(c.source.url);
          if (local) {
            try {
              const stored = JSON.parse(local.record);
              // A later fetch of the same URL is a different source.
              if (keyOf(stored) === key) {
                rec = validateChart(stored, new Set([key]), now)?.record;
                if (!rec) invalid.add(key);
              }
            } catch { invalid.add(key); }
          }
        }
        original.set(key, rec);
      }
      const rec = original.get(key);
      const claim = { kind:c.kind, cmp:c.cmp, value:c.value, window:c.window, raw:"", anchor:"", index:0,
        token:{ ref:c.token, kind:"ticker" as const, index:0 } };
      const coin = coins.get(c.token);
      const usable = rec && coin && rec.url.startsWith(PUBLIC_BASE + "/coins/" + coin + "/") &&
        Date.parse(rec.fetchedAt) >= +date && +date <= Number(new URL(rec.url).searchParams.get("to"))*1000+999;
      const result = rec ? (usable ? compare(claim,rec,date) : undefined) :
        library && archivedComparison(library,claim,date,now);
      const status = invalid.has(key) ? "invalid" : !result ? (rec ? "mismatch" : "missing") :
        result.at !== c.at || result.actual !== c.actual || result.match !== c.match ? "mismatch" :
        rec ? "exact" : "corroborated";
      totals[status]++;
      return { status, token:c.token, kind:c.kind, originalSha256:c.source.responseSha256,
        replaySource:result?.source, observedAt:result?.at, actual:result?.actual, match:result?.match };
    }
    const posts = rows.map((row,i) => {
      const { digest, postedAt, url } = sheet[i];
      const [, , , handle, , id] = url.split("/");
      const entry = query.get(id, now - 30 * 86400000);
      const current = !!entry && entry.handle === handle && entry.checked === Date.parse(row.checkedAt) &&
        entry.checked <= now && entry.checked >= Date.parse(postedAt) &&
        entry.evidence === JSON.stringify(row.checks);
      const figures = current ? row.checks.map(c => proof(c,new Date(postedAt))) : [];
      if (!current) totals.changedPosts++;
      if (current && figures.every(f => f.status === "exact" || f.status === "corroborated")) totals.reproducedPosts++;
      return { entry:i+1, url, digest, current, figures };
    });
    const sameAuthorDay = [...days.values()].filter(g => g.length > 1);
    return { asOf:new Date(now).toISOString(), posts, totals, sameAuthorDay, published:false };
  } finally { db.close(); }
}

if (import.meta.main) {
  const [input, output, ...rest] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || !input || !output || rest.length) throw new Error("Usage: bun run review:proof export.jsonl proof.json");
  const rows = readFileSync(input, "utf8").split(/\r?\n/).filter(Boolean).map(s=>JSON.parse(s));
  const audit = proveReview(path, rows, loadMarkets(path), reservedIds());
  writeFileSync(output, JSON.stringify(audit,null,2)+"\n", { mode:0o600, flag:"wx" });
  console.log(JSON.stringify({ ...audit.totals, posts:audit.posts.length, duplicateDays:audit.sameAuthorDay.length }));
}

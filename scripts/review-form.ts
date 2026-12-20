// Generate a private, offline operator file. The public site never sees this
// data. Only the release command can stage a completed set of decisions.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { proveReview, replayPins, type ReviewProof } from "../src/review-proof.ts";
import { inboxPath } from "../src/contributions.ts";
import { loadMarkets } from "./review-markets.ts";
import { isBinanceSource, replayBinanceCheck } from "../src/binance-review.ts";
import { PUBLIC_BASE } from "../src/coingecko.ts";
import { reviewSheet } from "../src/release.ts";
import { coins } from "../src/review.ts";
import { reservedIds } from "./release.ts";

type Rows = Parameters<typeof reviewSheet>[0];
const iso = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;

export function reviewForm(rows: Rows, reserved: Set<string>, proof?: ReviewProof,
                           audit?: { batch:string; proposed:number; excluded:number; author?: string }) {
  const results = rows.filter(r => r.outcome === "review");
  const decisions = reviewSheet(results, reserved);
  if (!decisions.length) throw new Error("No review candidates in this export.");
  // Whitelist display fields, including URLs. Ignore all extra fields, even
  // if the operator accidentally exports the full text or local metadata.
  if (proof && proof.posts.length !== results.length) throw new Error("Wrong proof length");
  const readings = results.map((row, index) => {
    const record = proof?.posts[index];
    if (proof) {
      if (!record?.current || record.url !== row.url || record.digest !== decisions[index].digest ||
          record.figures.length !== row.checks.length) throw new Error("Submission changed. Export the current inbox.");
    }
    return row.checks.map((c, i) => {
      const { token, kind, cmp, window, value, actual, at, match } = c;
      const { url, fetchedAt, responseSha256 } = c.source;
      const prefix = PUBLIC_BASE + "/coins/" + coins.get(token) + "/market_chart/range?vs_currency=usd&from=";
      const archive = isBinanceSource(url);
      // An archive pin must name exactly the files for its minute. The public
      // replay checks that, the pins and the stated rule in one place.
      if (archive) {
        try { replayBinanceCheck(c as Parameters<typeof replayBinanceCheck>[0], Date.parse(decisions[index].postedAt), Date.parse(row.checkedAt)); }
        catch { throw new Error("Invalid market evidence or untrusted chart URL."); }
      }
      if (!coins.has(token) || !["price", "market_cap", "volume", "change"].includes(kind) ||
          !["eq", "lte", "gte"].includes(cmp) || (window !== undefined && !["24h", "7d", "30d"].includes(window)) ||
          !Number.isFinite(value) || !Number.isFinite(actual) || typeof match !== "boolean" || !iso(at) || !iso(fetchedAt) ||
          typeof responseSha256 !== "string" || !/^[a-f0-9]{64}$/.test(responseSha256) ||
          typeof url !== "string" || (!archive && (!url.startsWith(prefix) || !/^\d{10}&to=\d{10}$/.test(url.slice(prefix.length))))) {
        throw new Error("Invalid market evidence or untrusted chart URL.");
      }
      const basis = archive && c.basis ? { actual: c.basis.actual, url: c.basis.url, responseSha256: c.basis.responseSha256 } : undefined;
      const reading = { actual, at, match, fetchedAt, responseSha256, ...(basis ? { basis } : {}) };
      if (!record) return reading;
      const f = record.figures[i];
      if (!f.replaySource || (f.status !== "exact" && f.status !== "corroborated")) return { ...reading, proof: "hold" };
      const source = f.replaySource;
      if (f.token !== token || f.kind !== kind || f.observedAt !== at || f.match !== match || f.actual !== actual ||
          !iso(source.fetchedAt) || !/^[a-f0-9]{64}$/.test(source.responseSha256) ||
          (archive ? source.url !== url || source.responseSha256 !== responseSha256 :
            !source.url.startsWith(prefix) || !/^\d{10}&to=\d{10}$/.test(source.url.slice(prefix.length)))) {
        throw new Error("Invalid replay source");
      }
      return { ...reading, proof:f.status, support: f.status === "corroborated" ?
        { url:source.url, fetchedAt:source.fetchedAt, responseSha256:source.responseSha256 } : undefined };
    });
  });
  if (proof) for (const [i,d] of decisions.entries()) {
    const record = proof.posts[i];
    Object.assign(d, { replayPins: replayPins(record) ?? [], earlierOutsideSet: record.earlierOutsideSet });
  }
  const template = readFileSync(new URL("./review-form.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const script = template.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if (!script) throw new Error("Missing review script.");
  const pin = createHash("sha256").update(script).digest("base64");
  const payload = JSON.stringify({ decisions, readings, audit }).replaceAll("<", "\\u003c");
  return template.replace("SCRIPT_DIGEST", pin).replace("REVIEW_DATA", () => payload);
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const verify = args[0] === "--verify";
  const [input, output, proof, ...rest] = args.slice(verify ? 1 : 0);
  if (!input || !output || rest.length || !/\.html$/i.test(output) ||
      (proof !== undefined && (!verify || !/\.json$/i.test(proof)))) {
    throw new Error("Usage: bun run scripts/review-form.ts [--verify] export.jsonl out.html [proof.json with --verify]");
  }
  const rows = readFileSync(input, "utf8").split(/\r?\n/).filter(s => s.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error("Invalid JSON on line " + (index + 1)); }
  });
  const reserved = reservedIds();
  const path = inboxPath(process.env);
  if (verify && !path) throw new Error("Open the original queue for evidence verification.");
  const audit = verify ? proveReview(path!, rows, loadMarkets(path!), reserved) : undefined;
  const html = reviewForm(rows, reserved, audit);
  if (proof && audit) writeFileSync(proof, JSON.stringify(audit,null,2) + "\n", {flag:"wx", mode:0o600});
  writeFileSync(output, html, { flag: "wx", mode: 0o600 });
  console.log("Private review form created. Open locally, keep downloads private and use the same export for staging.");
}

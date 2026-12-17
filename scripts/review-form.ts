// Generate a private, offline operator file. The public site never sees this
// data. Only the release command can stage a completed set of decisions.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PUBLIC_BASE } from "../src/coingecko.ts";
import { reviewSheet } from "../src/release.ts";
import { coins } from "../src/review.ts";
import { reservedIds } from "./release.ts";

type Rows = Parameters<typeof reviewSheet>[0];
const iso = (s: string) => typeof s === "string" && Number.isFinite(Date.parse(s)) && new Date(s).toISOString() === s;

export function reviewForm(rows: Rows, reserved: Set<string>) {
  const results = rows.filter(r => r.outcome === "review");
  const decisions = reviewSheet(results, reserved);
  if (!decisions.length) throw new Error("No review candidates in this export.");
  // Whitelist display fields, including URLs. Ignore all extra fields, even
  // if the operator accidentally exports the full text or local metadata.
  const readings = results.map(row => row.checks.map(c => {
    const { token, kind, cmp, window, value, actual, at, match, source } = c;
    const { url, fetchedAt, responseSha256 } = source;
    const prefix = PUBLIC_BASE + "/coins/" + coins.get(token) + "/market_chart/range?vs_currency=usd&from=";
    if (!coins.has(token) || !["price", "market_cap", "volume", "change"].includes(kind) ||
        !["eq", "lte", "gte"].includes(cmp) || (window !== undefined && !["24h", "7d", "30d"].includes(window)) ||
        !Number.isFinite(value) || !Number.isFinite(actual) || typeof match !== "boolean" || !iso(at) || !iso(fetchedAt) ||
        typeof responseSha256 !== "string" || !/^[a-f0-9]{64}$/.test(responseSha256) ||
        typeof url !== "string" || !url.startsWith(prefix) || !/^\d{10}&to=\d{10}$/.test(url.slice(prefix.length))) {
      throw new Error("Invalid market evidence or untrusted chart URL.");
    }
    return { actual, at, match, fetchedAt, responseSha256 };
  }));
  const template = readFileSync(new URL("./review-form.html", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  const script = template.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if (!script) throw new Error("Missing review script.");
  const pin = createHash("sha256").update(script).digest("base64");
  const payload = JSON.stringify({ decisions, readings }).replaceAll("<", "\\u003c");
  return template.replace("SCRIPT_DIGEST", pin).replace("REVIEW_DATA", () => payload);
}

if (import.meta.main) {
  const [input, output, ...rest] = Bun.argv.slice(2);
  if (!input || !output || rest.length || !/\.html$/i.test(output)) {
    throw new Error("Usage: bun run scripts/review-form.ts export.jsonl out.html");
  }
  const rows = readFileSync(input, "utf8").split(/\r?\n/).filter(s => s.trim()).map((line, index) => {
    try { return JSON.parse(line); }
    catch { throw new Error("Invalid JSON on line " + (index + 1)); }
  });
  const html = reviewForm(rows, reservedIds());
  writeFileSync(output, html, { flag: "wx", mode: 0o600 });
  console.log("Private review form created. Open locally, keep downloads private and use the same export for staging.");
}

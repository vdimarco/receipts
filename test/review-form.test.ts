import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewForm } from "../scripts/review-form.ts";
import { reviewSheet } from "../src/release.ts";

const at = "2026-12-02T08:00:00.000Z";
const id = String(BigInt(Date.parse(at) + 5000 - 1288834974657) << 22n);
const checkedAt = "2026-12-09T00:00:00.000Z";
const url = "https://x.com/fixture/status/" + id;
const chart = "https://api.coingecko.com/api/v3/coins/bitcoin/market_chart/range?vs_currency=usd&from=1794528000&to=1796611200";
const row = { url, outcome: "review", checkedAt, text: "</script><p>raw private text",
  checks: [{ token: "BTC", kind: "price" as const, cmp: "lte" as const, value: 52000, actual: 52210, match: true, at,
    source: { url: chart, responseSha256: "2".repeat(64), fetchedAt: checkedAt, ignored: "private metadata" } }] };

test("private review form includes only pending decisions, source references and measured fields", () => {
  const html = reviewForm([row, { ...row, url: "not a post", outcome: "unscored" }], new Set());
  expect(html).not.toContain("raw private text");
  expect(html).not.toContain("private metadata");
  expect(html).not.toContain("not a post");
  const { decisions, readings } = JSON.parse(html.match(/type="application\/json">(.+?)<\/script>/)![1]);
  expect(decisions).toEqual(JSON.parse(JSON.stringify(reviewSheet([row], new Set()))));
  expect(decisions[0].decision).toBe("pending");
  expect(readings[0][0].actual).toBe(52210);
  const script = html.match(/<script>([\s\S]+?)<\/script>/)![1];
  expect(html).toContain("script-src 'sha256-" + createHash("sha256").update(script).digest("base64") + "'");
  expect(html).toContain("default-src 'none'");
});

test("review form rejects reserved posts, malformed evidence and unexpected link destinations", () => {
  expect(() => reviewForm([row], new Set([id]))).toThrow("published");
  expect(() => reviewForm([row, row], new Set())).toThrow("Duplicate");
  expect(() => reviewForm([], new Set())).toThrow("No review candidates");
  expect(() => reviewForm([{ ...row, url: "https://example.org" }], new Set())).toThrow();
  for (const bad of ["javascript:void(0)", chart + "&tracking=1", chart.replace("coingecko.com", "coingecko.com.invalid")]) {
    const first = row.checks[0];
    expect(() => reviewForm([{ ...row, checks: [{ ...first, source: { ...first.source, url: bad } }] }], new Set())).toThrow();
  }
});

test("the form CLI creates an operator-only file and refuses to overwrite it", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-form-test-"));
  try {
    const input = join(dir, "review.jsonl"), output = join(dir, "out.html");
    writeFileSync(input, JSON.stringify(row) + "\n");
    const run = () => Bun.spawnSync([process.execPath, "scripts/review-form.ts", input, output]);
    expect(run().exitCode).toBe(0);
    expect(statSync(output).mode & 0o777).toBe(0o600);
    expect(readFileSync(output, "utf8")).toContain("Private review");
    expect(run().exitCode).not.toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

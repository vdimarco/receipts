// The operator selects an existing directory of public CoinGecko ledger
// records. Only the response bodies pinned by the repository may be reused.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { inboxPath } from "../src/contributions.ts";
import { MarketLibrary, keyOf } from "../src/market-library.ts";
import type { CallRecord } from "../src/ledger.ts";
import expansion from "../examples/expansion-counts.json";

const filename = (path: string) => join(dirname(path), "review-markets.json");
export function loadMarkets(path: string) {
  const file = filename(path);
  if (!existsSync(file)) return;
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error("Unexpected review market file");
  return new MarketLibrary(JSON.parse(readFileSync(file, "utf8")), expansion.sources);
}

export function importMarkets(path: string, dir: string) {
  const records: CallRecord[] = [];
  const trusted = new Set(expansion.sources.map(keyOf));
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/^[A-Z0-9]{2,12}-\d+\.json$/.test(entry.name)) continue;
    const file = join(dir, entry.name);
    if (lstatSync(file).size > 512 * 1024) throw new Error("Oversized ledger record");
    const rec = JSON.parse(readFileSync(file, "utf8"));
    if (rec && trusted.has(keyOf(rec))) records.push(rec);
  }
  const library = new MarketLibrary(records, expansion.sources);
  if (!library.records.size) throw new Error("No pinned charts in this directory");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(filename(path), JSON.stringify([...library.records.values()]), { mode: 0o600, flag:"wx" });
  return { pinned: library.records.size, published: false };
}

if (import.meta.main) {
  const [directory, ...rest] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!directory || rest.length || !path) throw new Error("Usage: bun run review:markets path-to-ledger-directory");
  console.log(JSON.stringify(importMarkets(path, directory)));
}

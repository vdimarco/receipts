// A separately timed copy can support a missing reading. Never recreate
// a historical fetch time or turn a recovered chart into a live cache hit.
import { Database } from "bun:sqlite";
import { lstatSync, readFileSync } from "node:fs";
import { inboxPath } from "../src/contributions.ts";
import { Ledger, realDeps, type CallRecord, type Deps } from "../src/ledger.ts";
import { keyOf, validateChart, type MarketLibrary } from "../src/market-library.ts";
import { replayCommunityCheck } from "../src/release.ts";
import { ReviewCache } from "../src/review-cache.ts";
import { isBinanceSource } from "../src/binance-review.ts";
import { compare } from "../src/review.ts";
import { postedFromId } from "../src/grade.ts";
import { proveReview } from "../src/review-proof.ts";
import { loadMarkets } from "./review-markets.ts";
import { reservedIds } from "./release.ts";

type Rows = Parameters<typeof proveReview>[1];

export async function recoverChart(path: string, input: Rows, entry: number, figure: number,
  library: MarketLibrary | undefined, reserved: Set<string>, saved?: CallRecord, deps: Deps = realDeps) {
  const rows = input.filter(r => r.outcome === "review");
  const row = rows[entry - 1], check = row?.checks?.[figure - 1];
  if (!Number.isSafeInteger(entry) || !Number.isSafeInteger(figure) || !row || !check ||
      isBinanceSource(check.source?.url)) throw new Error("Choose one missing CoinGecko figure");
  const { url, fetchedAt, responseSha256 } = check.source;
  const posted = postedFromId(row.url.split("/").at(-1)!);
  if (!posted) throw new Error("Invalid status ID");
  const date = new Date(posted);
  // Restrict the request to the original public USD chart and supported asset.
  // Never accept a URL from the command line or forward a credential.
  replayCommunityCheck(check, +date, Date.parse(row.checkedAt));
  const params = new URL(url).searchParams;
  const span = Number(params.get("to")) - Number(params.get("from"));
  if (span <= 0 || span > 90 * 86400) throw new Error("Invalid chart window");
  function missing(now: number) {
    const target = proveReview(path, rows, library, reserved, now).posts[entry - 1];
    if (!target.current || target.earlierOutsideSet || target.figures[figure - 1]?.status !== "missing") {
      throw new Error("Expected a current, missing chart without earlier unresolved reports");
    }
  }
  missing(+deps.now());
  const db = new Database(path, { create: false });
  try {
    const cache = new ReviewCache(db);
    let rec = saved;
    if (!rec) {
      const now = +deps.now();
      cache.assertRecoverySpace();
      if (cache.reserveOrWait("chart", now)) throw new Error("Chart budget unavailable. Wait for the next window.");
      const ledger = new Ledger({ ...deps, fetch: ((u, init) =>
        deps.fetch(u, { ...init, redirect: "error", credentials: "omit" })) as typeof fetch });
      rec = await ledger.request({ kind:"coingecko", label:"review recovery", method:"GET", auth:"none", url, maxAttempts:1 });
      if (rec.status === 429) cache.throttle(+deps.now());
    }
    const now = +deps.now();
    const validated = validateChart(rec, new Set([keyOf(rec)]), now)?.record;
    if (!validated || validated.url !== url || validated.responseSha256 !== responseSha256 ||
        Date.parse(validated.fetchedAt) <= Date.parse(fetchedAt) ||
        Date.parse(validated.fetchedAt) <= now - 30 * 86400000) {
      throw new Error("The later public response does not reproduce the pinned chart");
    }
    const replay = compare({ ...check, raw:"", anchor:"", index:0,
      token:{ kind:"ticker", ref:check.token, index:0 } }, validated, date);
    if (!replay || replay.at !== check.at || replay.actual !== check.actual || replay.match !== check.match) {
      throw new Error("The reading could not be reproduced");
    }
    db.transaction(() => {
      // A withdrawal or replacement during the fetch cancels recovery.
      missing(now);
      cache.saveRecovery(validated);
    }).immediate();
    return { entry, figure, fetchedAt: validated.fetchedAt, responseSha256, requests: saved ? 0 : 1, published:false };
  } finally { db.close(); }
}

if (import.meta.main) {
  const [input, entry, figure, flag, file, ...extra] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || !input || !/^[1-9]\d*$/.test(entry ?? "") || !/^[1-9]\d*$/.test(figure ?? "") ||
      (flag !== undefined && (flag !== "--record" || !file)) || extra.length) {
    throw new Error("Usage: bun run review:recover export.jsonl entry figure [--record later-call.json]");
  }
  const rows = readFileSync(input, "utf8").split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  let saved: CallRecord | undefined;
  if (file) {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 512 * 1024) throw new Error("Unexpected private chart file");
    saved = JSON.parse(readFileSync(file, "utf8"));
    if (!saved) throw new Error("Missing chart record");
  }
  console.log(JSON.stringify(await recoverChart(path, rows, Number(entry), Number(figure),
    loadMarkets(path), reservedIds(), saved)));
}

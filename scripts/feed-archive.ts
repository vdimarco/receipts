// An independent historical leaderboard. Its handles and providers never enter
// the active watchlist or the December sample's scoring store.
import { readFileSync } from "node:fs";
import { emptyStore, MIN_POSTS, scoreAccounts, validHandle } from "../src/scores.ts";
import { postedFromId } from "../src/grade.ts";
import { verify } from "../src/verify.ts";
import { fig } from "../src/fig.ts";
import type { leaderboardSnapshot } from "./build-leaderboard.ts";

type Board = ReturnType<typeof leaderboardSnapshot>;
type Input = {
  sources: { url: string; fetchedAt: string; responseSha256: string }[];
  accounts: Record<string, [string, number, number, number][]>;
};

export function feedArchive(current: Board, batch: Input = JSON.parse(readFileSync("examples/feeds-2022.json", "utf8"))) {
  const handles = new Set(current.accounts.map(a => a.handle.toLowerCase()));
  const ids = new Set(current.accounts.flatMap(a => a.evidence.map(p => p.key)));
  const store = emptyStore();
  const evidence = new Map<string, Board["accounts"][number]["evidence"]>();
  const sources = batch.sources.map(source => {
    const u = new URL(source.url);
    const start = Date.parse(u.searchParams.get("start") ?? "");
    const end = Date.parse(u.searchParams.get("end") ?? "");
    if (u.origin + u.pathname !== "https://api.exchange.coinbase.com/products/BTC-USD/candles" ||
        u.searchParams.get("granularity") !== "60" || u.searchParams.size !== 3 || !(end > start) ||
        !/^[a-f0-9]{64}$/.test(source.responseSha256) || !(Date.parse(source.fetchedAt) > end)) {
      throw new Error("Invalid BTC-USD candle reference");
    }
    return { ...source, start, end };
  });
  for (const [handle, rows] of Object.entries(batch.accounts)) {
    const lower = handle.toLowerCase();
    if (!validHandle(handle) || handles.has(lower)) throw new Error("Duplicate or invalid archived handle " + handle);
    handles.add(lower);
    const items: Board["accounts"][number]["evidence"] = [];
    const periods = new Set<number>(), quotes = new Set<number>();
    for (const [key, value, actual, index] of rows) {
      const postedAt = postedFromId(key);
      if (!postedAt || postedAt < "2022-01-01" || postedAt >= "2022-01-08" || ids.has(key)) {
        throw new Error("Duplicate or out-of-sample status " + key);
      }
      const time = Date.parse(postedAt);
      const period = Math.floor(time / 43200000);
      // Coinbase timestamps candles by their START. Use only the prior
      // completed minute and label its close at the end boundary.
      const cutoff = Math.floor(time / 60000) * 60000;
      const source = sources[index];
      if (!source || cutoff - 60000 < source.start || cutoff - 60000 > source.end ||
          !Number.isFinite(actual) || !Number.isFinite(value) || !(value > 0 && actual > 0) ||
          periods.has(period) || quotes.has(value)) throw new Error("Invalid or repeated price observation " + key);
      periods.add(period); quotes.add(value); ids.add(key);
      const at = new Date(cutoff).toISOString();
      const { status } = verify({ kind: "price", cmp: "eq", value, raw: "", anchor: "", index: 0 },
        { id: "bitcoin", ref: "BTC", history: { at, price: fig("BTC-USD close", actual, []) } }, true);
      if (status !== "checks" && status !== "off") throw new Error("Unscorable archived price " + key);
      const match = status === "checks";
      const counts = { held: Number(match), off: Number(!match), olderData: 0, unknown: 0, opinion: 0 };
      store.posts[lower + "/" + key] = { handle, key, postedAt, checkedAt: source.fetchedAt, ...counts };
      items.push({ key, date: postedAt.slice(0, 10), postedAt, ...counts,
        checks: [{ token: "BTC", kind: "price", cmp: "eq", value, actual, match, at, reviewed: true, source: source.url }] });
    }
    if (items.length < MIN_POSTS) throw new Error("Incomplete historical feed sample " + handle);
    evidence.set(handle, items.sort((a,b) => b.key.localeCompare(a.key)));
  }
  const accounts = scoreAccounts(store).map(score => {
    const posts = evidence.get(score.handle)!;
    const deltas = posts.map(p => {
      const c = p.checks![0];
      return Math.abs(c.value - c.actual) / c.actual * 100;
    }).sort((a,b) => a - b);
    const mid = Math.floor(deltas.length / 2);
    return {
      handle: score.handle, name: "", group: "Market feeds", reach: undefined,
      evidence: posts, checked: score.checkedPosts, clean: score.cleanPosts,
      held: score.held, off: score.off, olderData: 0, unknown: 0, opinion: 0,
      rank: score.rank, score: score.rankScore,
      medianGap: (deltas[mid] + deltas[Math.floor((deltas.length - 1) / 2)]) / 2,
    };
  });
  return { archive: true, minimum: MIN_POSTS, accounts, historical: true };
}

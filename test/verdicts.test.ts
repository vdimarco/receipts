import { describe, expect, test } from "bun:test";
import { check } from "../src/check.ts";
import { parseClaims } from "../src/claims.ts";
import { parseHistory, parseMarkets, parsePool, pickCoin } from "../src/coingecko.ts";
import type { CallRecord, Deps } from "../src/ledger.ts";
import { changeOk, findDataTime, scoreCounts } from "../src/verify.ts";

// A current SOL quote plus enough historical observations for two distinct move windows.
const now = new Date("2026-12-12T12:00:00Z");
const H = 3_600_000;
const postedAt = "2026-12-10T12:00:00Z";
const t = Date.parse(postedAt);
const history = {
  prices: [[t - 174 * H, 75], [t - 168 * H, 80], [t - 30 * H, 100], [t - 24 * H, 100], [t - 6 * H, 120], [t, 150]],
  market_caps: [[t - 3 * H, 2e9]],
  total_volumes: [[t + H, 1e9]],
};
const market = {
  id: "solana", name: "Solana", symbol: "SOL", current_price: 240, market_cap: 2e9, total_volume: 1e9,
  market_cap_rank: 4, fully_diluted_valuation: 3e9, ath: 240, ath_change_percentage: 0,
  price_change_percentage_24h_in_currency: -32,
};
function fixture(opts: { balances?: unknown[]; chart?: unknown } = {}): Deps {
  return {
    now: () => now, sleep: async () => {},
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/search")) {
        const symbol = url.searchParams.get("query");
        return Response.json({ coins: [{ id: symbol === "SOL" ? "solana" : "bitcoin", symbol }] });
      }
      if (url.pathname.endsWith("/coins/markets")) return Response.json([market, { ...market, id: "bitcoin", name: "Bitcoin", symbol: "BTC" }]);
      if (url.pathname.endsWith("/market_chart/range")) return Response.json(opts.chart ?? history);
      if (init?.method === "POST") {
        const { method } = JSON.parse(String(init.body));
        if (method === "getTokenSupply") return Response.json({ result: { value: { uiAmountString: "100" } } });
        if (method === "getTokenLargestAccounts") {
          const value = (opts.balances ?? ["30", "20", "10"]).map((uiAmountString) => ({ uiAmountString }));
          return Response.json({ result: { value } });
        }
      }
      return Response.json({}, { status: 404 });
    }) as typeof fetch,
  };
}
const run = async (text: string, date?: string, deps = fixture()) => (await check({ text, postedAt: date }, { cg: {}, deps })).result;
const rec = { id: 1 } as CallRecord;

describe("evidence quality", () => {
  test("missing chart fields and current-only metrics do not count, even with a valid historical price", async () => {
    const r = await run("$SOL $150. $SOL FDV $3B. $SOL market cap $2B. $SOL volume $1B. $SOL #4 by market cap. $SOL just hit a new ATH. $SOL liquidity $12M. $SOL top 5 holders own 20%.", postedAt);
    expect(r.counts).toEqual({ checks: 1, off: 0, unknown: 7, vague: 0 });
    expect(r.verdicts.every((v) => v.token === "$SOL")).toBe(true);
    expect(r.verdicts[0]).toMatchObject({ status: "checks", sources: [3] });
    expect(scoreCounts(r)).toMatchObject({ held: 1, off: 0, unknown: 7 });
    expect(r.sources.map((s) => s.label)).toEqual(["search SOL", "markets", "history solana"]);
  });

  test("a missing chart does not turn today's price or move into a historical verdict or signed receipt", async () => {
    const { result, receipt } = await check({ text: "$SOL $240. $SOL down 32% today", postedAt }, {
      cg: {}, deps: fixture({ chart: {} }), receipt: { keypairPath: "unused" },
    });
    expect(result.counts).toEqual({ checks: 0, off: 0, unknown: 2, vague: 0 });
    expect(result.verdicts[0]).toMatchObject({ currentData: true, sources: [2] });
    expect(receipt).toBeUndefined();
  });

  test("older data applies only to claims actually seen at the same earlier instant", async () => {
    const r = await run("$SOL $120 | +20% 24h | +2% 7d", postedAt);
    expect(r.verdicts.map((v) => [v.status, !!v.olderData])).toEqual([["off", true], ["off", true], ["off", false]]);
    expect(scoreCounts(r)).toMatchObject({ off: 3, olderData: 2 });
    const duplicate = await run("$SOL +20% 24h | +20% 24h", postedAt);
    expect(scoreCounts(duplicate).olderData).toBe(0);
  });

  test("unsorted and incomplete series retain the original source positions", () => {
    const chart = { prices: [null, [t, 150], [t - 6 * H, 120], [t + H, 180], [t - 30 * H, 100], [t - H, false]] };
    const h = parseHistory(chart, rec, new Date(postedAt))!;
    expect(h.price?.v).toBe(150);
    const snapshot = findDataTime(h, parseClaims("$SOL $120 | +20% 24h"), new Date(postedAt), "Solana")!;
    expect(snapshot.figs.flatMap((f) => f.refs.map((ref) => ref.kind === "call" && ref.path))).toEqual([
      "prices[2][1]", "prices[4][1]", "prices[2][1]",
    ]);
  });

  test("a known equity ETF and an annual return do not become wins for a matching quote", async () => {
    const spy = await run("CALL signal printed on the $SPY. Heavy positive gamma today with $740 as the magnet.");
    expect(spy.sources).toHaveLength(0);
    expect(spy.counts.vague).toBe(1);
    const annual = await run("Stretch ($STRC) returned 13% over the past year. The S&P 500 ETF gained 9%, while Bitcoin fell 32%.");
    expect(annual.verdicts.find((v) => v.anchor === "fell 32%")).toMatchObject({ token: "$BTC", status: "unknown" });
    expect(scoreCounts(annual)).toMatchObject({ held: 0, off: 0 });
  });

  test("opinion-only, forecast and claim-free posts make no provider requests", async () => {
    for (const text of ["$SOL looks great", "$SOL is undervalued", "$SOL could reach $1T market cap", "$SOL will be a top 10 coin"]) {
      const r = await run(text);
      expect(r.sources).toHaveLength(0);
      expect(r.verdicts.every((v) => v.status === "vague")).toBe(true);
    }
  });

  test("unrelated cashtags cannot consume the ten-token allowance", async () => {
    const r = await run("$AA $BB $CC $DD $EE $FF $GG $HH $II $JJ. $SOL at $240");
    expect(r.counts.checks).toBe(1);
    expect(r.sources.map((s) => s.label)).toEqual(["search SOL", "markets"]);
  });

  test("bad and future timestamps cannot silently select today's data", async () => {
    for (const date of ["not a date", "2027-01-01T00:00:00Z"]) {
      await expect(run("$SOL $240", date)).rejects.toThrow("postedAt");
    }
  });
});

describe("claim boundaries", () => {
  test("timeframes before and after numbers stay inside their own clauses", () => {
    for (const text of ["$SOL 24h +2% | 7d +3%", "$SOL +2% 24h | +3% 7d", "$SOL +2% 24h, +3% 7d"]) {
      expect(parseClaims(text).map((c) => c.window)).toEqual(["24h", "7d"]);
    }
    expect(parseClaims("$SOL 1h +2% | 7d +3%")[0].windowAssumed).toBe(true);
    expect(changeOk(0.2, -0.3)).toBe(false);
    expect(changeOk(-0.2, 0.3)).toBe(false);
  });

  test("a comma after a price starts the next metric, and #rank is distinct from dollars", () => {
    const text = "$SOL price $2,300, market cap $1.5B. $SOL #4 market cap. $ETH at $2022";
    const claims = parseClaims(text);
    expect(claims.map((c) => [c.kind, c.value])).toEqual([["price", 2300], ["market_cap", 1.5e9], ["rank", 4], ["price", 2022]]);
    for (const c of claims) expect(text.slice(c.index, c.index + c.anchor.length)).toBe(c.anchor);
  });

  test("a burn amount and unknown money suffix are not token prices", () => {
    const claims = parseClaims("$VVV burn just landed: $543k. $BTC market estimated at $1.7trn.");
    expect(claims.some((c) => c.kind === "price")).toBe(false);
  });

  test("explicit multi-day volume never compares against the 24-hour total", async () => {
    const r = await run("$SOL 7d volume $1B. $SOL 90d volume $5B. $SOL volume $1B.");
    expect(r.verdicts.map((v) => v.status)).toEqual(["unknown", "unknown", "checks"]);
  });
});

describe("upstream data", () => {
  test("multiple holder groups use distinct sums and the same two RPC calls", async () => {
    const r = await run("$SOL top 1 holders own 30%. Top 3 holders own over 50%. Top 2 holders own 30%.");
    expect(r.verdicts.map((v) => v.status)).toEqual(["checks", "checks", "off"]);
    expect(r.sources.slice(2).map((s) => s.label)).toEqual(["getTokenSupply", "getTokenLargestAccounts"]);
  });

  test("malformed or inconsistent balances cannot count as misses", async () => {
    for (const balances of [["bad"], ["1000"], [null]]) {
      const r = await run("$SOL top 1 holders own 40%", undefined, fixture({ balances }));
      expect(r.verdicts[0].status).toBe("unknown");
      expect(r.verdicts[0].text).not.toContain("NaN");
    }
  });

  test("a rank tie, invalid quote or single pool cannot establish identity, price or total liquidity", () => {
    const tied = pickCoin({ coins: [market, { ...market, id: "other-sol" }] }, "SOL");
    expect(tied.id).toBeUndefined();
    expect(tied.note).toContain("$SOL");
    const [m] = parseMarkets([null, { id: "solana", current_price: true, market_cap: " ", total_volume: -1, market_cap_rank: 0 }], rec);
    expect([m.price, m.marketCap, m.volume24h, m.rank]).toEqual([undefined, undefined, undefined, undefined]);
    const pool = parsePool({
      data: { relationships: { top_pools: { data: [{ id: "a" }] } } },
      included: [{ type: "pool", id: "a", attributes: { reserve_in_usd: "123" } }],
    }, rec);
    expect(pool.liquidity).toBeUndefined();
  });

  test("a provider error or malformed JSON remains visible even on HTTP 200", async () => {
    for (const body of ["html error page", '{"error":{"message":"service unavailable"}}']) {
      const r = await run("$SOL $240", undefined, { ...fixture(), fetch: (async (_input: string | URL | Request) => new Response(body)) as typeof fetch });
      expect(r.sources[0]).toMatchObject({ failed: true, status: 200 });
      expect(r.counts.unknown).toBe(1);
    }
  });

  test("a partial outage cannot publish a weaker replacement for the same post", async () => {
    const deps = fixture();
    const base = deps.fetch;
    deps.fetch = (async (input: string | URL | Request, init?: RequestInit) =>
      String(input).endsWith("/global") ? Response.json({}, { status: 503 }) : base(input, init)) as typeof fetch;
    const { result, receipt } = await check(
      { text: "$SOL $240. Total market cap $2T", url: "https://x.com/user/status/123456" },
      { cg: {}, deps, receipt: { keypairPath: "unused" } },
    );
    expect(result.counts).toEqual({ checks: 1, off: 0, unknown: 1, vague: 0 });
    expect(receipt?.signature).toBeUndefined();
    expect(receipt?.error).toContain("provider");
  });
});

test("payout amounts such as bug bounties get no mark, even when a coin is named later", () => {
  const bounty = "Up to $200,000 bug bounty (2x boost) 🔥\n\n🥇 Critical: $100K–$200K\n\n🥈 High: $20K–$100K\n\n" +
    "Find vulnerabilities in Jump Crypto's Firedancer validator client for Solana and submit through their bounty portal.\n\n" +
    "Paid in USDC on Solana. 2x rewards apply through Jan 15.";
  expect(parseClaims(bounty)).toEqual([]);
  for (const t of ["Win $5,000 building on Solana", "Earn $200,000 finding bugs in the Solana validator",
    "$200,000 in USDC for Solana developers", "Solana fund raised $20,000", "Up to $200,000 for Solana security research"])
    expect([t, parseClaims(t)]).toEqual([t, []]);
  // Real prices survive beside a payout, and beside words like "funding" or "wins".
  const prices = (t: string) => parseClaims(t).filter(c => c.kind === "price").map(c => [c.token?.ref, c.value]);
  expect(prices("$50K prize pool for the hackathon, $SOL at $250")).toEqual([["SOL", 250]]);
  expect(prices("BTC wins back $97,000")).toEqual([["BTC", 97000]]);
  expect(prices("Bitcoin at $97,000 as funding turns negative")).toEqual([["BTC", 97000]]);
  expect(parseClaims("$SOL at $250").map(c => [c.kind, c.value])).toEqual([["price", 250]]);
});

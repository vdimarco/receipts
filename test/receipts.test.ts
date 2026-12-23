// Tests run offline. The CoinGecko and Solana responses below are HAND-WRITTEN
// fixtures shaped like the documented responses. They are not live data and
// no figure in them is presented as a real market value.

import { describe, expect, test } from "bun:test";
import { createPublicKey, verify as edVerify } from "node:crypto";
import { findTokens, parseClaims } from "../src/claims.ts";
import { check } from "../src/check.ts";
import { b58decode, b58encode, canonical, compactU16, keypairFromSecret, keypairFromSeed, MEMO_PROGRAM, memoTransaction, resultHash } from "../src/receipt.ts";
import type { Deps } from "../src/ledger.ts";

const NOW = new Date("2026-12-12T15:00:00Z");

// ---------- fixtures (hand-written) ----------
const SEARCH: Record<string, any> = {
  WIF: { coins: [{ id: "dogwifcoin", symbol: "WIF", name: "dogwifhat", market_cap_rank: 60 }, { id: "wif-clone", symbol: "WIF", name: "WIF clone", market_cap_rank: null }] },
  BONK: { coins: [{ id: "bonk", symbol: "BONK", name: "Bonk", market_cap_rank: 70 }] },
  SOL: { coins: [{ id: "solana", symbol: "SOL", name: "Solana", market_cap_rank: 5 }] },
  NOPE: { coins: [] },
};
const MARKETS: Record<string, any> = {
  dogwifcoin: { id: "dogwifcoin", symbol: "wif", name: "dogwifhat", current_price: 2.0, market_cap: 2_000_000_000, fully_diluted_valuation: 2_000_000_000, total_volume: 300_000_000, market_cap_rank: 60, ath: 4.8, ath_change_percentage: -58.3, ath_date: "2024-03-31T00:00:00Z", price_change_percentage_24h_in_currency: 38.0, price_change_percentage_7d_in_currency: 10.0, price_change_percentage_30d_in_currency: -5.0 },
  bonk: { id: "bonk", symbol: "bonk", name: "Bonk", current_price: 0.00002, market_cap: 1_500_000_000, fully_diluted_valuation: 1_700_000_000, total_volume: 90_000_000, market_cap_rank: 70, ath: 0.00006, ath_change_percentage: -66.7, ath_date: "2024-11-20T00:00:00Z", price_change_percentage_24h_in_currency: -3.0, price_change_percentage_7d_in_currency: 195.0, price_change_percentage_30d_in_currency: 250.0 },
  solana: { id: "solana", symbol: "sol", name: "Solana", current_price: 240, market_cap: 115_000_000_000, total_volume: 5_000_000_000, market_cap_rank: 5, ath: 245, ath_change_percentage: -2.0, ath_date: "2026-12-10T00:00:00Z", price_change_percentage_24h_in_currency: 1.0 },
};
function chart(startPrice: number, endPrice: number, endMs: number) {
  const prices: [number, number][] = [];
  const caps: [number, number][] = [];
  const vols: [number, number][] = [];
  const n = 31 * 24;
  for (let i = 0; i <= n; i++) {
    const t = endMs - (n - i) * 3600_000;
    const p = startPrice + ((endPrice - startPrice) * i) / n;
    prices.push([t, p]);
    caps.push([t, p * 1e9]);
    vols.push([t, 1e8]);
  }
  return { prices, market_caps: caps, total_volumes: vols };
}

function fakeFetch(): typeof fetch {
  return (async (input: any, init?: any) => {
    const url = new URL(String(input));
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url.pathname.endsWith("/search")) return json(SEARCH[url.searchParams.get("query")!.toUpperCase()] ?? { coins: [] });
    if (url.pathname.endsWith("/coins/markets")) return json(url.searchParams.get("ids")!.split(",").flatMap((id) => (MARKETS[id] ? [MARKETS[id]] : [])));
    const range = url.pathname.match(/\/coins\/([^/]+)\/market_chart\/range$/);
    if (range) return json(chart(1.0, 1.5, Number(url.searchParams.get("to")) * 1000 - 3600_000));
    if (url.pathname.endsWith("/global")) return json({ data: { total_market_cap: { usd: 1.75e12, btc: 1 }, market_cap_change_percentage_24h_usd: 0.6, updated_at: 1765550000 } });
    if (url.pathname.endsWith("/global/market_cap_chart")) {
      const end = NOW.getTime();
      const cap = Array.from({ length: 49 }, (_, i) => [end - (48 - i) * 3600_000, 1.7e12 + i * 1e9]);
      return json({ market_cap_chart: { market_cap: cap, volume: [] } });
    }
    if (url.pathname.endsWith("/coins/bonk")) return json({ id: "bonk", platforms: { solana: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" } });
    if (init?.method === "POST") {
      const body = JSON.parse(init.body);
      if (body.method === "getTokenSupply") return json({ jsonrpc: "2.0", id: 1, result: { value: { uiAmountString: "1000" } } });
      if (body.method === "getTokenLargestAccounts") {
        return json({ jsonrpc: "2.0", id: 1, result: { value: Array.from({ length: 20 }, (_, i) => ({ uiAmountString: String(i < 10 ? 30 : 5) })) } });
      }
    }
    return json({ error: "not in fixtures" }, 404);
  }) as typeof fetch;
}
const deps: Deps = { fetch: fakeFetch(), now: () => NOW, sleep: async () => {} };
const run = (text: string, postedAt?: string, apiKey?: string) => check({ text, postedAt }, { cg: { apiKey }, deps });

// ---------- parser ----------
describe("parseClaims", () => {
  test("finds moves, metrics, prices and opinion", () => {
    const c = parseClaims("$WIF up 40% today and still undervalued. Market cap just hit $3B");
    expect(c.map((x) => x.kind)).toEqual(["change", "vague", "market_cap"]);
    expect(c[0]).toMatchObject({ value: 40, window: "24h", windowAssumed: false, anchor: "up 40%" });
    expect(c[2].value).toBe(3e9);
  });
  test("a number in a metric is not read as a price", () => {
    const c = parseClaims("$BONK $1.2B mcap, $400M volume");
    expect(c.map((x) => [x.kind, x.value])).toEqual([["market_cap", 1.2e9], ["volume", 4e8]]);
  });
  test("price with a comparison word", () => {
    const c = parseClaims("$SOL broke $250. $JUP at $1.20, -12% on the day");
    expect(c.filter((x) => x.kind === "price").map((x) => [x.token!.ref, x.value, x.cmp])).toEqual([["SOL", 250, "gte"], ["JUP", 1.2, "eq"]]);
    expect(c.find((x) => x.kind === "change")).toMatchObject({ value: -12, window: "24h", windowAssumed: false });
  });
  test("multiples become percent moves; predictions are not checked as facts", () => {
    const c = parseClaims("$BONK 3x this week. Next 100x is $PENGU. New ATH incoming");
    expect(c[0]).toMatchObject({ kind: "change", value: 200, window: "7d" });
    expect(c.filter((x) => x.kind === "change")).toHaveLength(1);
    expect(c.find((x) => x.kind === "ath")).toBeUndefined();
    expect(c.filter((x) => x.kind === "vague").map((x) => x.anchor)).toEqual(["Next 100x", "New ATH incoming"]);
  });
  test("holder concentration and rank", () => {
    const c = parseClaims("$BONK top 10 holders own 60%, still a top 50 coin");
    expect(c.map((x) => [x.kind, x.value])).toEqual([["holders", 60], ["rank", 50]]);
    expect(c[0].topN).toBe(10);
  });
  test("a claim attaches to the nearest token before it", () => {
    const c = parseClaims("$WIF up 40%, $BONK down 5%");
    expect(c.map((x) => x.token!.ref)).toEqual(["WIF", "BONK"]);
  });
});

// ---------- verdicts ----------
describe("check", () => {
  test("current post: checks, off, opinion, and every number has a source", async () => {
    const { result } = await run("$WIF up 40% today and undervalued. Market cap just hit $3B. $BONK 3x this week");
    const by = Object.fromEntries(result.verdicts.map((v) => [v.anchor, v]));
    expect(by["up 40%"].status).toBe("checks"); // 38% vs 40%
    expect(by["Market cap just hit $3B"].status).toBe("off"); // $2B vs $3B
    expect(by["undervalued"].status).toBe("vague");
    expect(by["3x"].status).toBe("checks"); // 195% vs 200% over 7d
    for (const v of result.verdicts) if (v.status === "checks" || v.status === "off") expect(v.sources.length).toBeGreaterThan(0);
    const ids = new Set(result.sources.map((s) => s.id));
    for (const v of result.verdicts) for (const s of v.sources) expect(ids.has(s)).toBe(true);
    expect(result.counts).toEqual({ checks: 2, off: 1, unknown: 0, vague: 1 });
  });

  test("no timeframe: even a close match is context only", async () => {
    const { result } = await run("$BONK pumped 200%");
    expect(result.verdicts[0].status).toBe("unknown");
    expect(result.verdicts[0].text).toContain("7 days");
  });

  test("a shared ticker uses the highest-ranked coin", async () => {
    const { result } = await run("$WIF at $2");
    expect(result.verdicts[0].status).toBe("checks");
    expect(result.context[0].text).toStartWith("dogwifhat now:");
  });

  test("unknown ticker and missing key are reported, not guessed", async () => {
    const { result } = await run("$NOPE up 50% today. $WIF liquidity $40M");
    expect(result.verdicts.map((v) => v.status)).toEqual(["unknown", "unknown"]);
    expect(result.verdicts[1].text).toContain("API key");
  });

  test("an old post is judged by the data at the time of the post", async () => {
    // Fixture chart rises linearly from 1.0 to 1.5 over 31 days, so the 24h move into the post is small.
    const { result } = await run("$WIF at $1.50, up 40% today", "2026-12-01T12:00:00Z");
    const [price, move] = result.verdicts;
    expect(price.status).toBe("checks");
    expect(price.text).toContain("at the time of the post");
    expect(move.status).toBe("off");
    expect(result.sources.some((s) => s.label.startsWith("history"))).toBe(true);
  });

  test("holder share is read from Solana RPC", async () => {
    const { result } = await run("$BONK top 10 holders own 30%");
    // Fixture: 10 accounts × 30 of 1000 supply = 30%.
    expect(result.verdicts[0].status).toBe("checks");
    expect(result.verdicts[0].text).toContain("30.0%");
    expect(result.sources.map((s) => s.label)).toContain("getTokenLargestAccounts");
  });

  test("the API key never appears in the recorded calls", async () => {
    const out = await run("$WIF up 40% today", undefined, "CG-test-not-a-real-key");
    expect(JSON.stringify(out.ledger.calls)).not.toContain("CG-test-not-a-real-key");
    expect(JSON.stringify(out.result)).not.toContain("CG-test-not-a-real-key");
  });
});

// ---------- receipts ----------
describe("receipt", () => {
  const seed = Uint8Array.from({ length: 32 }, (_, i) => i + 1);
  const kp = keypairFromSecret(Uint8Array.from([...seed, ...keypairFromSeed(seed).publicKey]));

  test("a keypair file whose halves do not match is refused", () => {
    expect(() => keypairFromSecret(Uint8Array.from([...seed, ...new Uint8Array(32)]))).toThrow();
  });

  test("base58 round trip, including leading zeros", () => {
    const bytes = Uint8Array.from([0, 0, 1, 2, 255, 128]);
    expect(b58decode(b58encode(bytes))).toEqual(bytes);
    expect(b58decode(MEMO_PROGRAM)).toHaveLength(32);
  });

  test("compact-u16", () => {
    expect(compactU16(0)).toEqual([0]);
    expect(compactU16(127)).toEqual([0x7f]);
    expect(compactU16(128)).toEqual([0x80, 0x01]);
    expect(compactU16(16384)).toEqual([0x80, 0x80, 0x01]);
  });

  test("memo transaction layout and signature", () => {
    const blockhash = b58encode(new Uint8Array(32).fill(7));
    const memo = "receipts:v1:" + "ab".repeat(32);
    const { tx, signature } = memoTransaction(kp, memo, blockhash);
    expect(tx[0]).toBe(1);
    const sig = tx.slice(1, 65);
    const msg = tx.slice(65);
    expect(Array.from(msg.slice(0, 4))).toEqual([1, 0, 1, 2]);
    expect(msg.slice(4, 36)).toEqual(Uint8Array.from(kp.publicKey));
    expect(b58encode(msg.slice(36, 68))).toBe(MEMO_PROGRAM);
    expect(new TextDecoder().decode(msg.slice(msg.length - memo.length))).toBe(memo);
    expect(b58encode(sig)).toBe(signature);
    const spki = Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(kp.publicKey)]);
    expect(edVerify(null, Buffer.from(msg), createPublicKey({ key: spki, format: "der", type: "spki" }), Buffer.from(sig))).toBe(true);
  });

  test("the result hash ignores key order", () => {
    expect(canonical({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
    expect(resultHash({ x: 1, y: 2 })).toBe(resultHash({ y: 2, x: 1 }));
  });
});

describe("parseClaims on post shapes seen on X (12 December 2026)", () => {
  test("X splits cashtags onto their own lines; each number still finds its token and window", () => {
    const c = parseClaims("$SOL\n $57.76\n24h +0.9% | 7d +0.0%\nHolding above $55");
    expect(c.map((x) => [x.kind, x.token?.ref, x.value, x.window ?? x.cmp])).toEqual([
      ["price", "SOL", 57.76, "eq"], ["change", "SOL", 0.9, "24h"], ["change", "SOL", 0, "7d"], ["price", "SOL", 55, "gte"],
    ]);
  });
  test("ratios, ranges and forecasts are not read as facts", () => {
    const c = parseClaims("sol has 30.5x more holders than hype. $ETH stuck between $1,450 and $1,469. that puts us at $1,000 per $HYPE");
    expect(c.filter((x) => x.kind === "change" || x.kind === "price")).toHaveLength(0);
    expect(c.find((x) => x.anchor === "$1,000")?.kind).toBe("vague");
  });
  test("a bare ticker right before a price counts", () => {
    expect(parseClaims("BTC $47,880 | 24h +2.34%")[0]).toMatchObject({ kind: "price", token: { ref: "BTC" } });
  });
});

// Shapes found in the first live run (posts on X, 12 Dec 2026), shortened.
describe("live-run fixes", () => {
  test("a new paragraph does not inherit the token above it", () => {
    const c = parseClaims("🟣 $SOL $57.76\n24h +0.9% | 7d +0.0%\nHolding above $55\n\n🌡 Sentiment\nTotal market cap: $1.76T (+0.5% 24h)");
    expect(c.find((x) => x.anchor === "$55")?.token?.ref).toBe("SOL");
    expect(c.find((x) => x.kind === "market_cap")?.token).toBeUndefined();
    expect(c.find((x) => x.anchor === "+0.5%")?.token).toBeUndefined();
  });
  test("support and resistance levels, $0 flows and past entries are not price claims", () => {
    const c = parseClaims("$SOL $57.76\nSOL: $55 support | $59.2 resistance\nETF flows SOL: $0\nI publicly called for buying $HYPE at $14.");
    expect(c.filter((x) => x.kind === "price").map((x) => x.anchor)).toEqual(["$57.76"]);
    expect(c.find((x) => x.anchor === "$14")?.kind).toBe("vague");
  });
  test("change tolerance is tighter for a 24h move than for 30d", async () => {
    const { changeOk } = await import("../src/verify.ts");
    expect(changeOk(5.1, 1.7, "24h")).toBe(false);
    expect(changeOk(2.7, 2.34, "24h")).toBe(true);
    expect(changeOk(10.8, 10.48, "7d")).toBe(true);
    expect(changeOk(11.9, 6.1, "7d")).toBe(false);
    expect(changeOk(14, 10, "30d")).toBe(true);
  });
});

describe("spot headlines with historical comparisons", () => {
  test("checks only the current threshold before a dated comparison", () => {
    for (const [headline, ref, cmp, price] of [
      ["Bitcoin falls below $53,000, its lowest level since August 2024", "BTC", "lte", 53000],
      ["Bitcoin breaks below $70,000 for the first time since Aug 20", "BTC", "lte", 70000],
      ["🚨 JUST IN: $ETH breaks above $4,500 for the first time since Feb 12, 2025.", "ETH", "gte", 4500],
      ["A separate sentence. Solana trades at $240, its highest price since 2023.", "SOL", "eq", 240],
      ["*BITCOIN FALLS BELOW $60,000 FIRST TIME SINCE JULY", "BTC", "lte", 60000],
      ["#Bitcoin breaks below $70,000 for first time since Aug 20 https://t.co/abc12", "BTC", "lte", 70000],
      ["Bitcoin falls below $74,000, hitting lowest price since August $BTC https://t.co/abc12", "BTC", "lte", 74000],
      ["Bitcoin drops to $81K", "BTC", "eq", 81000],
      ["Bitcoin falls to $76,000 in Sunday night trade", "BTC", "eq", 76000],
      ["Bitcoin climbs to $68,000, Circle leads crypto stocks higher", "BTC", "eq", 68000],
      ["BITCOIN FALLS TO 4.5-MONTH LOW OF $61,225 - LSEG", "BTC", "eq", 61225],
    ] as const) {
      const claims = parseClaims(headline);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toMatchObject({ kind: "price", token: { ref }, cmp, value: price });
      expect(headline.slice(claims[0].index)).toStartWith(claims[0].anchor);
    }
  });
  test("keeps probabilities, hypotheticals, trading levels and historical headlines unscored", () => {
    for (const text of [
      "59% chance Bitcoin falls below $50,000 by the end of this month.",
      "59% odds Bitcoin falls below $50,000.", "Bitcoin falls below $50,000 by month-end",
      "Bitcoin falls below $53,000 for the first time since Aug 20?",
      "If Bitcoin falls below $53,000 for the first time since Aug 20.",
      "Bitcoin fell below $53,000 for the first time since August 2024.",
      "In 2025 Bitcoin falls below $53,000, its lowest level since August 2024.",
      "Bitcoin falls below $53,000 support, its lowest level since August 2024.",
      "Bitcoin falls below $53,000 for the first time since August 2024 if the index drops.",
      "Bitcoin falls below $53,000 for the first time since August and could test $45,000.",
      "Bitcoin dominance drops below $53,000, its lowest level since August 2024.",
      "Bitcoin drops to $81K by August", "Bitcoin fell to $76,000 in Sunday night trade",
      "Bitcoin climbs to $68,000 if ETF flows rebound", "Bitcoin drops to $81K, analyst predicts",
      "Bitcoin cost basis drops to $81K", "Bitcoin drops to $81K in realized losses",
      "Bitcoin breaks below $70,000 for first time since Aug 20 $ETH",
      "Unless Bitcoin $BTC drops below $8,000", "BTC hit $61,946 at 8:45 PM EST Saturday",
      "Bitcoin 24h low of $43,666", "BITCOIN GAINS $500", "BITCOIN WITH $400 IN FEES",
    ]) {
      expect(parseClaims(text).filter((c) => c.kind !== "vague")).toEqual([]);
    }
  });
  test("distinguishes bare connective words from explicit cashtags", () => {
    for (const word of ["WITH", "GAINS", "PAST", "OF"]) {
      expect(findTokens(word + " $100")).toEqual([]);
      expect(findTokens("$" + word + " $100")[0]?.ref).toBe(word);
    }
  });
  test("a later clause cannot reassign an earlier market change or an unattributed volume", () => {
    const [change] = parseClaims("Total market cap lost 5.4% in 24h while ETH, SOL and XRP barely moved");
    expect(change).toMatchObject({ kind: "change", scope: "market", value: -5.4, window: "24h" });
    expect(change.token).toBeUndefined();
    const [volume, price] = parseClaims("Spot volume hits $1.36B as a short squeeze wipes out $8.05M in shorts while #Bitcoin breaks $80K.");
    expect(volume.kind).toBe("volume");
    expect(volume.token).toBeUndefined();
    expect(price).toMatchObject({ kind: "price", token: { ref: "BTC" } });
    expect(parseClaims("Total market cap rose. $ETH +3% in 24h")[0].token?.ref).toBe("ETH");
  });
});

describe("single-asset price bulletins", () => {
  test("a labeled USD price belongs to the header without borrowing lows, highs or market-cap moves", () => {
    const text = "$BTC Bitcoin Price Update 🚀 16:17 UTC\n\n💰 Price: $44689 USD\n  \n📉 24h Change: -4.73335%  \n📊 24h Low:  $43666 | High: $47205 \n\n💵 Market Cap 24h: -4.73335%\n📈 7d Change: -4.34396%\n\n#Bitcoin #BTC #CryptoNews";
    const facts = parseClaims(text).filter((c) => c.kind !== "vague");
    expect(facts).toHaveLength(1);
    expect(facts[0]).toMatchObject({ kind: "price", token: { ref: "BTC" }, value: 44689, cmp: "eq", anchor: "$44689", index: text.indexOf("$44689") });
  });
  test("handles blank lines containing whitespace and preserves the price offset", async () => {
    const text = "Solana Price Update\r\n \t\r\nPrice: $240.00\r\n24h Low: $211 | High: $260";
    const { result } = await run(text);
    expect(result.verdicts).toHaveLength(1);
    expect(result.verdicts[0]).toMatchObject({ kind: "price", token: "$SOL", status: "checks", anchor: "$240.00", index: text.indexOf("$240.00") });
    expect(parseClaims("$ETH Price Update\n\nPrice:$2,150.25 USD")[0]).toMatchObject({ kind: "price", value: 2150.25, token: { ref: "ETH" } });
  });
  test("does not cross paragraphs for ambiguous headers, unrelated figures or forecasts", () => {
    for (const text of [
      "$BTC Forecast Price Update\n\nPrice: $44000", "$BTC Price Update next week\n\nPrice: $44000",
      "$BTC Ethereum Price Update\n\nPrice: $44000", "$BTC Price Update\n\nPrice: $44000\n#ETH",
      "$BTC Price Update\n\nGold\nPrice: $44000", "$BTC Price Update\n\nTarget Price: $44000",
      "$BTC Price Update\n\nPrice: $44000 by Friday", "$BTC Price Update\n\nPrice: $44000 if it holds",
      "$BTC Price Update\n \n24h Low: $43666 | High: $47205", "$BTC Price Update\n\nPrice: $0",
      "$BTC Price Update\n\nPrice: $44000 market cap", "$BTC Price Update\n\nMarket Cap 24h: -4.7%",
    ]) {
      expect(parseClaims(text).filter((c) => c.token && c.kind !== "vague")).toEqual([]);
    }
  });
});

// Market-wide figures: one live post on 12 Dec 2026 quoted the total market cap and its move.
describe("total market cap", () => {
  test("a total market cap line is about the whole market, not the token above it", () => {
    const c = parseClaims("$SOL $57.76 +0.9%\nTotal market cap: $1.76T (+0.5% 24h)\nCrypto market cap now $1.7 trillion");
    expect(c.filter((x) => x.kind === "market_cap").map((x) => x.scope)).toEqual(["market", "market"]);
    expect(c.find((x) => x.anchor === "+0.5%")?.scope).toBe("market");
    expect(c.find((x) => x.anchor === "+0.9%")?.scope).toBeUndefined();
    expect(c.find((x) => x.anchor === "+0.9%")?.token?.ref).toBe("SOL");
  });
  test("market cap crossings retain their units, direction and scope", () => {
    for (const apostrophe of ["’", "'"]) {
      const text = `Bitcoin${apostrophe}s market cap officially falls below $1 trillion.`;
      const claims = parseClaims(text);
      expect(claims).toHaveLength(1);
      expect(claims[0]).toMatchObject({ kind: "market_cap", cmp: "lte", value: 1e12, token: { ref: "BTC" } });
      expect(text.slice(claims[0].index)).toStartWith(claims[0].anchor);
    }
    expect(parseClaims("JUST IN: Bitcoin falls below $1 trillion market cap.")[0])
      .toMatchObject({kind:"market_cap",cmp:"lte",value:1e12,token:{ref:"BTC"}});
    expect(parseClaims("Ethereum climbs above $200 billion market cap.")[0])
      .toMatchObject({kind:"market_cap",cmp:"gte",value:2e11,token:{ref:"ETH"}});
    for (const text of ["Bitcoin briefly crosses $49,000", "BTC crosses $44K", "BTC momentarily above $55K"]) {
      expect(parseClaims(text).some(c=>c.kind==="price")).toBe(false);
    }
    const both = parseClaims("Bitcoin rises above $50,000 and officially reclaims the $1 trillion market cap threshold.");
    expect(both).toHaveLength(2);
    expect(both[0]).toMatchObject({ kind: "price", cmp: "gte", value: 50_000, token: { ref: "BTC" } });
    expect(both[1]).toMatchObject({ kind: "market_cap", cmp: "gte", value: 1e12, token: { ref: "BTC" } });
    const [total] = parseClaims("$BTC news: Total crypto market cap officially falls below $1 trillion.");
    expect(total).toMatchObject({ kind: "market_cap", scope: "market", cmp: "lte", value: 1e12 });
    expect(total.token).toBeUndefined();
    expect(parseClaims("Bitcoin has a $1 trillion market cap.")[0]?.cmp).toBe("eq");
  });
  test("hypothetical caps and unrelated trillion-dollar figures never become a price or cap verdict", () => {
    for (const text of [
      "If Bitcoin’s market cap officially falls below $1 trillion, watch ETH.",
      "What are the odds Bitcoin reclaims the $1 trillion market cap threshold?",
      "Bitcoin's market cap falls below $1 trillion tomorrow?",
      "Bitcoin's market cap officially falls below $1 trillion in 2023.",
      "Bitcoin sees $1 trillion in transfers.",
    ]) expect(parseClaims(text).filter(c => c.kind !== "vague")).toEqual([]);
  });
  test("a token's own market cap stays the token's", () => {
    const c = parseClaims("$WIF market cap $2B");
    expect(c[0].scope).toBeUndefined();
    expect(c[0].token?.ref).toBe("WIF");
  });
  test("checked against CoinGecko's global data, with a source", async () => {
    const { result } = await run("Total market cap: $1.74T (+0.5% 24h)\nTotal crypto market cap $2.5T");
    const [a, b, c] = result.verdicts;
    expect(a.status).toBe("checks");
    expect(a.text).toContain("$1.75T");
    expect(b.status).toBe("checks");
    expect(c.status).toBe("off");
    for (const x of result.verdicts) expect(x.sources.length).toBeGreaterThan(0);
    expect(result.sources.filter((s) => s.url.endsWith("/global")).length).toBe(1);
  });
  test("an old post uses the total at the post time when the key allows it", async () => {
    const { result } = await run("Total market cap: $1.745T (+1.4% 24h)", "2026-12-12T12:00:00Z", "test-key");
    expect(result.verdicts[0].status).toBe("checks");
    expect(result.verdicts[0].text).toContain("at the time of the post");
    expect(result.verdicts[1].text).toContain("into the post");
  });
  test("an old post without a key gets current market context only", async () => {
    const { result } = await run("Total market cap: $1.75T", "2026-12-12T12:00:00Z");
    expect(result.verdicts[0]).toMatchObject({ status: "unknown", currentData: true });
    expect(result.verdicts[0].text).toContain("$1.75T now");
  });
  test("a 7-day move of the total is not guessed", async () => {
    const { result } = await run("Total market cap: $1.75T, up 4% 7d");
    expect(result.verdicts.find((v) => v.kind === "change")?.status).toBe("unknown");
  });
});

// Found checking the Dusts Capital post of 12 Dec 2026: its BTC and ETH figures were CoinGecko's from
// about six hours earlier. The series below is hand-written to have that shape.
describe("older data in a post", () => {
  test("off moves say when the post's figures were true", async () => {
    const H = 3600_000;
    const post = Date.parse("2026-12-12T15:46:00Z");
    const prices: [number, number][] = [];
    for (let i = 8 * 24 + 6; i >= 0; i--) {
      const t = post - 40 * 60_000 - i * H; // hourly points at hh:06
      const hoursBack = (post - t) / H;
      // 100 a week ago, 101 a day before 10:00, 102.7 at 10:00, 108 at the post.
      let v = 100 + (8 * 24 - hoursBack) * (1 / (7 * 24));
      if (hoursBack <= 6.5) v = 108;
      else if (hoursBack <= 30.6 && hoursBack > 29.6) v = 101;
      else if (Math.abs(hoursBack - 5.66) < 0.5) v = 102.7;
      prices.push([t, v]);
    }
    // the point that is 6h before the post (10:06) carries the price the post quotes
    const k = prices.findIndex(([t]) => Math.abs(post - t - 5.66 * H) < 0.6 * H);
    prices[k][1] = 102.7;
    const { findDataTime } = await import("../src/verify.ts");
    const claims = parseClaims("$WIF $102.70 +1.7% 24h");
    const dt = findDataTime({ at: "", points: prices, call: 1 }, claims, new Date(post), "dogwifhat");
    expect(dt).toBeDefined();
    expect(dt!.hoursBefore).toBe(6);
    expect(dt!.text).toContain("about 6 hours before the post");
    expect(dt!.figs.every((f) => f.refs.length > 0)).toBe(true);
  });
  test("an older post checked against today's data is not scored for or against the account", async () => {
    // A rate-limited history call leaves today's price as context only.
    const base = fakeFetch();
    const limited = (async (input: any, init?: any) =>
      /\/market_chart\/range$/.test(new URL(String(input)).pathname) ? new Response("{}", { status: 429 }) : base(input, init)) as typeof fetch;
    const url = "https://x.com/acct/status/2131777748506919223";
    const out = await check({ text: "$WIF $2.00", postedAt: "2026-12-10T15:00:00Z", url }, { cg: {}, deps: { ...deps, fetch: limited } });
    const v = out.result.verdicts[0];
    expect(v.status).toBe("unknown");
    expect(v.text).toContain("$2.00 now");
    expect(v.currentData).toBe(true);
    const { scoreCounts } = await import("../src/verify.ts");
    expect(scoreCounts(out.result)).toMatchObject({ held: 0, off: 0, unknown: 1 });
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    S.recordCheck(st, { url, result: out.result });
    expect(S.scoreAccounts(st)[0]).toMatchObject({ held: 0, numbers: 0 });
    // With the history read, the same number is scored.
    const ok = await check({ text: "$WIF $1.50", postedAt: "2026-12-10T15:00:00Z", url }, { cg: {}, deps });
    expect(ok.result.verdicts[0].currentData).toBeUndefined();
    expect(scoreCounts(ok.result).held + scoreCounts(ok.result).off).toBe(1);
  });
  test("one reader vote reads as 1 vote", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    const url = "https://x.com/acct/status/100001";
    S.recordCheck(st, { url, result: { version: 1, checkedAt: "", textSha256: "", counts: { checks: 1, off: 0, unknown: 0, vague: 0 }, context: [], sources: [], verdicts: [{ status: "checks" }] } as any });
    expect(S.recordVote(st, url, "voter-0001", "agree")).toBe(true);
    expect(S.describe(S.scoreAccounts(st)[0])).toContain("100% of 1 vote");
    expect(S.describe(S.scoreAccounts(st)[0])).not.toContain("1 votes");
  });
  test("no note when nothing earlier matches", async () => {
    const { findDataTime } = await import("../src/verify.ts");
    const prices: [number, number][] = Array.from({ length: 200 }, (_, i) => [Date.parse("2026-12-04T00:00:00Z") + i * 3600_000, 50]);
    const dt = findDataTime({ at: "", points: prices, call: 1 }, parseClaims("$WIF $102.70 +40% 24h"), new Date("2026-12-12T07:00:00Z"), "dogwifhat");
    expect(dt).toBeUndefined();
  });
});

// Account scores. Counts below are hand-written.
describe("account scores", () => {
  const counts = (checks: number, off: number) => ({ checks, off, unknown: 0, vague: 0 });
  const result = (checks: number, off: number, olderOff = 0): any => ({
    version: 1, checkedAt: "", textSha256: "", counts: counts(checks, off), context: [], sources: [],
    verdicts: Array.from({ length: off }, (_, i) => ({ kind: "change", anchor: "", index: i, status: "off", text: "", sources: [], olderData: i < olderOff || undefined })),
  });
  test("the status link names the account; other links are not saved", async () => {
    const { parseStatusUrl } = await import("../src/scores.ts");
    expect(parseStatusUrl("https://x.com/DustsCapital/status/2131777748506919223")).toEqual({ handle: "DustsCapital", id: "2131777748506919223" });
    expect(parseStatusUrl("https://twitter.com/a_b/status/123456?s=20")?.handle).toBe("a_b");
    expect(parseStatusUrl("https://x.com/i/status/123456")).toBeUndefined();
    expect(parseStatusUrl("https://evil.example/x.com/a/status/123456")).toBeUndefined();
  });
  test("each checked post contributes once and ten posts are required for ranking", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    // A single chart with 100 numbers is still just one post.
    S.recordCheck(st, { url: "https://x.com/chart/status/100001", result: result(100, 0) });
    for (let i = 0; i < 9; i++) {
      S.recordCheck(st, { url: `https://x.com/new/status/${200000 + i}`, result: result(2, 0) });
    }
    const unclear = result(0, 0);
    unclear.counts.unknown = 3;
    unclear.counts.vague = 1;
    S.recordCheck(st, { url: "https://x.com/new/status/299999", result: unclear });
    const [newcomer, chart] = S.scoreAccounts(st);
    expect(newcomer).toMatchObject({ checkedPosts: 9, cleanPosts: 9, posts: 10, unknown: 3, opinion: 1, ranked: false });
    expect(newcomer.rankScore).toBeUndefined();
    expect(chart).toMatchObject({ checkedPosts: 1, numbers: 100, ranked: false });
    expect(chart.rank).toBeUndefined();
    expect(S.describe(newcomer)).toContain("1 more checked post to rank");
    S.recordCheck(st, { url: "https://x.com/new/status/299998", result: result(20, 0) });
    for (let i = 0; i < 21; i++) {
      S.recordCheck(st, { url: `https://x.com/steady/status/${300000 + i}`, result: result(1, i === 0 ? 1 : 0) });
    }
    const [a, b] = S.scoreAccounts(st);
    expect(a).toMatchObject({ handle: "steady", rank: 1, cleanRate: 20 / 21, accuracy: 21 / 22 });
    expect(b).toMatchObject({ handle: "new", rank: 2, checkedPosts: 10, cleanRate: 1, accuracy: 1, rankScore: 0.787 });
    expect(a.rankScore!).toBeGreaterThan(b.rankScore!);
    expect(S.scoreFor(st, "new")!.rank).toBeUndefined(); // Ordinal ranks are board-specific.
  });
  test("equal displayed scores share a rank, including when raw Wilson bounds differ", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    let id = 100000;
    for (const [handle, clean, total] of [["a", 11, 12], ["b", 15, 17], ["c", 0, 10], ["d", 9, 9]] as const) {
      for (let i = 0; i < total; i++) {
        S.recordCheck(st, { url: `https://x.com/${handle}/status/${id++}`, result: result(1, i < clean ? 0 : 1) });
      }
    }
    const board = S.scoreAccounts(st);
    expect(board.map(a => [a.handle, a.rank, a.rankScore])).toEqual([
      ["b", 1, 0.699], ["a", 1, 0.699], ["c", 3, 0], ["d", undefined, undefined],
    ]);
  });
  test("a recheck replaces its contribution and never reuses a different result's receipt", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    const url = "https://x.com/acct/status/100001";
    S.recordCheck(st, { url, result: result(3, 1), hash: "one", receipt: "first" });
    const old = S.scoreFor(st, "ACCT")!;
    expect(S.recordCheck(st, { url, result: result(3, 1), hash: "one" })!.receipt).toBe("first");
    const rec = S.recordCheck(st, { url, result: result(4, 0), hash: "two" })!;
    expect(rec.receipt).toBeUndefined();
    expect(old).toMatchObject({ numbers: 4, cleanPosts: 0 });
    expect(S.scoreFor(st, "ACCT")).toMatchObject({ posts: 1, numbers: 4, checkedPosts: 1, cleanPosts: 1 });
    const evidence = S.postsFor(st, "AcCt");
    expect(evidence).toEqual([rec]);
    evidence[0].off++;
    expect(st.posts["acct/100001"].off).toBe(0);
    expect(S.postsFor(st, "missing")).toEqual([]);
  });
  test("empty or failed refreshes preserve evidence but successful corrections replace it", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    const url = "https://x.com/acct/status/100001";
    S.recordCheck(st, { url, result: result(1, 1), hash: "first" });
    expect(S.recordCheck(st, { url, result: result(0, 0) })).toBeUndefined();
    const partial = result(1, 0);
    partial.counts.unknown = 1;
    partial.sources.push({ label: "history", url: "https://example.com", status: 429 });
    expect(S.recordCheck(st, { url, result: partial })).toBeUndefined();
    expect(S.postsFor(st, "acct")[0].hash).toBe("first");
    expect(S.scoreFor(st, "acct")!.cleanPosts).toBe(0);
    partial.sources.push({ label: "history", url: "https://example.com", status: 200, failed: true });
    expect(S.recordCheck(st, { url, result: partial })).toBeUndefined();
    partial.sources.push({ label: "history", url: "https://example.com", status: 200 });
    expect(S.recordCheck(st, { url, result: partial, hash: "second" })!.hash).toBe("second");
    expect(S.scoreFor(st, "acct")).toMatchObject({ cleanPosts: 1, unknown: 1 });
  });
  test("stale misses are counted once and feedback never changes the score", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    const url = "https://x.com/acct/status/100001";
    S.recordCheck(st, { url, result: result(6, 4, 4) });
    expect(S.scoreFor(st, "acct")).toMatchObject({ accuracy: 0.6, olderData: 4, cleanPosts: 0 });
    for (let i = 0; i < 9; i++) {
      S.recordCheck(st, { url: `https://x.com/acct/status/${200000 + i}`, result: result(1, 0) });
    }
    const before = S.scoreFor(st, "acct")!;
    expect(before.cleanRate).toBe(0.9);
    expect(S.recordNote(st, url)).toBe(true);
    expect(S.recordNote(st, url)).toBe(true);
    expect(S.recordVote(st, url, "reader-0001", "disagree")).toBe(true);
    expect(S.recordVote(st, url, "reader-0001", "agree")).toBe(true);
    expect(S.recordVote(st, url, "reader-0001", "agree")).toBe(true);
    expect(S.scoreFor(st, "acct")).toMatchObject({
      notes: 1, agree: 1, disagree: 0, communityAgree: 1, rankScore: before.rankScore, accuracy: before.accuracy,
    });
    const other = "https://x.com/other/status/900000";
    expect(S.recordNote(st, other)).toBe(true);
    expect(S.recordVote(st, other, "reader-0001", "agree")).toBe(false);
    expect(S.scoreFor(st, "other")!.accuracy).toBeUndefined();
    S.recordCheck(st, { url: other, result: result(1, 0) });
    expect(S.scoreFor(st, "other")).toMatchObject({ posts: 1, notes: 1, checkedPosts: 1, cleanPosts: 1 });
    expect(S.scoreAccounts(st)).toEqual(S.scoreAccounts(structuredClone(st)));
  });
  test("loadStore initializes missing files and rejects damaged score data", async () => {
    const S = await import("../src/scores.ts");
    const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const dir = mkdtempSync(`${tmpdir()}/receipts-`);
    const path = `${dir}/scores.json`;
    try {
      const st = S.loadStore(path);
      expect(st).toEqual(S.emptyStore());
      S.recordCheck(st, { url: "https://x.com/acct/status/100001", result: result(3, 1) });
      S.saveStore(path, st);
      expect(S.scoreAccounts(S.loadStore(path))).toEqual(S.scoreAccounts(st));
      st.posts["acct/100001"].off = -1;
      for (const invalid of ["{", "[]", '{"posts":[]}', JSON.stringify(st)]) {
        writeFileSync(path, invalid);
        expect(() => S.loadStore(path)).toThrow();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  test("one vote per reader per post, only on checked posts", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    S.recordCheck(st, { url: "https://x.com/acct/status/100001", result: result(5, 0) });
    expect(S.recordVote(st, "https://x.com/acct/status/100001", "reader-aaaa-1", "agree")).toBe(true);
    expect(S.recordVote(st, "https://x.com/acct/status/100001", "reader-aaaa-1", "disagree")).toBe(true);
    expect(S.recordVote(st, "https://x.com/acct/status/100001", "reader-bbbb-2", "agree")).toBe(true);
    expect(S.recordVote(st, "https://x.com/other/status/100009", "reader-bbbb-2", "agree")).toBe(false);
    expect(S.recordVote(st, "https://x.com/acct/status/100001", "x", "agree")).toBe(false);
    const a = S.scoreFor(st, "acct")!;
    expect([a.agree, a.disagree, a.communityAgree]).toEqual([1, 1, 0.5]);
  });
  test("a reason is kept only from a reader who disagreed, and never in the account line", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    const url = "https://x.com/acct/status/100001";
    S.recordCheck(st, { url, result: result(5, 0) });
    expect(S.recordReason(st, url, "reader-aaaa-1", "wrong number")).toBe(false); // no vote yet
    S.recordVote(st, url, "reader-aaaa-1", "agree");
    expect(S.recordReason(st, url, "reader-aaaa-1", "wrong number")).toBe(false); // agreed, not disagreed
    S.recordVote(st, url, "reader-aaaa-1", "disagree");
    expect(S.recordReason(st, url, "reader-aaaa-1", "  The price was from the wrong day  ")).toBe(true);
    expect(st.reasons!["acct/100001"]["reader-aaaa-1"]).toBe("The price was from the wrong day");
    expect(S.recordReason(st, url, "reader-aaaa-1", "   ")).toBe(false);
    expect(S.recordReason(st, url, "reader-aaaa-1", "x".repeat(501))).toBe(false);
    expect(S.describe(S.scoreFor(st, "acct")!)).not.toContain("wrong day");
    expect(S.scoreFor(st, "acct")!.reasons).toBe(1);
    expect(S.recordReason(st, url, "reader-aaaa-1", "a second, replacing text")).toBe(true);
    expect(S.scoreFor(st, "acct")!.reasons).toBe(1); // a reader's reason replaces, not adds
    S.recordVote(st, url, "reader-bbbb-2", "disagree");
    expect(S.recordReason(st, url, "reader-bbbb-2", "another reader")).toBe(true);
    expect(S.scoreFor(st, "acct")!.reasons).toBe(2);
    expect(S.scoreAccounts(st)[0].reasons).toBe(2);
    S.recordVote(st, url, "reader-bbbb-2", "agree"); // changing the vote withdraws the reason
    expect(st.reasons!["acct/100001"]["reader-bbbb-2"]).toBeUndefined();
    expect(S.scoreFor(st, "acct")!.reasons).toBe(1);
    expect(S.scoreFor(structuredClone(st), "acct")!.reasons).toBe(1); // a fresh index agrees
  });
  test("votes on an account with no checked numbers show a count, not a percentage", async () => {
    const S = await import("../src/scores.ts");
    const st = S.emptyStore();
    const url = "https://x.com/acct/status/100001";
    st.posts["acct/100001"] = { handle: "acct", key: "100001", url, checkedAt: "2026-12-01T00:00:00Z", held: 0, off: 0, olderData: 0, unknown: 1, opinion: 0 };
    S.recordVote(st, url, "reader-aaaa-1", "disagree");
    expect(S.describe(S.scoreFor(st, "acct")!)).toBe("@acct · No checked numbers yet · 1 reader vote, not scored");
  });
  test("a check of an X post is saved under its account by check() itself", async () => {
    const S = await import("../src/scores.ts");
    const { result } = await check({ text: "$WIF up 38% today", url: "https://x.com/wifguy/status/123456789" }, { cg: {}, deps });
    const st = S.emptyStore();
    S.recordCheck(st, { url: "https://x.com/wifguy/status/123456789", result });
    expect(S.scoreFor(st, "wifguy")!.held).toBe(1);
  });
});

describe("account scores on Solana", () => {
  const H = "a".repeat(64);
  test("the v2 memo names the account and counts, and reads back", async () => {
    const R = await import("../src/receipt.ts");
    const memo = R.memoV2(H, "DustsCapital", "2131777748506919223", 5, 6, 6);
    expect(memo).toBe(`receipts:v2:${H}:DustsCapital:2131777748506919223:5:6:6`);
    expect(new TextEncoder().encode(memo).length).toBeLessThan(200);
    expect(R.parseMemos(`[120] ${memo}`)[0]).toMatchObject({ version: 2, handle: "DustsCapital", held: 5, off: 6, olderData: 6 });
    expect(R.parseMemos(`receipts:v1:${H}`)[0]).toMatchObject({ version: 1, hash: H });
    expect(() => R.memoV2(H, "bad handle!", "123456", 1, 0, 0)).toThrow();
  });
  test("scores rebuild from the memos of checker wallets; the newest receipt for a post wins", async () => {
    const { readChain } = await import("../src/chain.ts");
    const { scoreAccounts } = await import("../src/scores.ts");
    const W = "7ThZ5kh2kru5nRT3rYzKWvxeXpaHFzNTEPshmvti3gmd";
    const sigs = [
      { signature: "s3", blockTime: 300, err: null, memo: `[100] receipts:v2:${H}:acct:100001:9:1:0` },
      { signature: "s2", blockTime: 200, err: null, memo: `[100] receipts:v2:${H}:acct:100001:1:9:0` },
      { signature: "s1", blockTime: 100, err: { InstructionError: [0, "x"] }, memo: `[100] receipts:v2:${H}:acct:100002:0:9:0` },
      { signature: "s0", blockTime: 50, err: null, memo: "something else" },
    ];
    const f = (async (_u: any, init: any) => {
      const body = JSON.parse(init.body);
      expect(body.method).toBe("getSignaturesForAddress");
      expect(body.params[0]).toBe(W);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: sigs }));
    }) as typeof fetch;
    const read = await readChain([W, "not-an-address"], { fetch: f });
    expect(read.wallets).toEqual([{ address: W, receipts: 2 }, { address: "not-an-address", receipts: 0, error: "not a Solana address" }]);
    const [a] = scoreAccounts(read.store);
    expect([a.handle, a.held, a.off, a.posts]).toEqual(["acct", 9, 1, 1]);
  });
  test("a check of an X post writes the v2 memo", async () => {
    const { memoTransaction } = await import("../src/receipt.ts");
    expect(typeof memoTransaction).toBe("function");
    const { check: chk } = await import("../src/check.ts");
    const calls: any[] = [];
    const f = (async (input: any, init?: any) => {
      if (String(input).includes("devnet")) {
        const body = JSON.parse(init.body);
        calls.push(body);
        if (body.method === "getLatestBlockhash") return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: { blockhash: "11111111111111111111111111111111" } } }));
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: b58encode(Buffer.from(body.params[0], "base64").subarray(1, 65)) }));
      }
      return (deps.fetch as any)(input, init);
    }) as typeof fetch;
    const { mkdtempSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { keypairFromSeed } = await import("../src/receipt.ts");
    const dir = mkdtempSync(join(tmpdir(), "rcpt-"));
    const seed = new Uint8Array(32).fill(7);
    const kp = keypairFromSeed(seed);
    writeFileSync(join(dir, "k.json"), JSON.stringify([...seed, ...kp.publicKey]));
    const { receipt } = await chk(
      { text: "$WIF up 38% today", url: "https://x.com/wifguy/status/123456789" },
      { cg: {}, deps: { ...deps, fetch: f }, receipt: { keypairPath: join(dir, "k.json"), rpcUrl: "https://api.devnet.solana.com" } },
    );
    expect(receipt?.signature).toBeDefined();
    expect(receipt?.memo).toMatch(/^receipts:v2:[0-9a-f]{64}:wifguy:123456789:1:0:0$/);
  });
});

// Batch grading of known accounts. Post texts below are hand-written.
describe("batch grader", () => {
  test("reads plain 'link, then text' files and JSON Lines; skips posts without a status link", async () => {
    const { parsePosts } = await import("../src/grade.ts");
    const plain = parsePosts(
      "https://x.com/alpha/status/2131777748506919223\n$WIF up 38% today\nmore text\n\nhttps://x.com/beta/status/2131777748506919224?s=20\n$BONK $0.00002\nhttps://x.com/alpha/status/2131777748506919223\n$WIF up 38% today\n",
    );
    expect(plain.posts.map((p) => p.url)).toEqual(["https://x.com/alpha/status/2131777748506919223", "https://x.com/beta/status/2131777748506919224"]);
    expect(plain.posts[0].text).toBe("$WIF up 38% today\nmore text");
    expect(plain.skipped).toBe(1);
    const jsonl = parsePosts('{"url":"https://x.com/alpha/status/123456789","text":"$SOL $240"}\n{"url":"https://example.com/x","text":"$SOL $240"}\n');
    expect(jsonl.posts.length).toBe(1);
    expect(jsonl.skipped).toBe(1);
    const repeated = parsePosts('{"url":"https://twitter.com/ALPHA/status/123456789","text":"first"}\n{"url":"https://x.com/alpha/status/123456789?s=20","text":"second"}');
    expect(repeated.posts).toHaveLength(1);
    expect(repeated.posts[0]).toMatchObject({ url: "https://x.com/ALPHA/status/123456789", text: "first" });
    expect(repeated.skipped).toBe(1);
    const broken = parsePosts('bad line\n{"url":"https://x.com/alpha/status/123456789","text":"$SOL $240"}');
    expect(broken.posts).toHaveLength(1);
    expect(broken.skipped).toBe(1);
    expect(parsePosts("https://x.com/i/status/123456789\n$SOL $240").skipped).toBe(1);
  });
  test("a post's time comes from its status ID", async () => {
    const { postedFromId } = await import("../src/grade.ts");
    // 2131777748506919223 >> 22 = 508245717405 ms after 2010-11-04T01:42:54.657Z
    expect(postedFromId("2131777748506919223")).toBe(new Date(Number((2131777748506919223n >> 22n) + 1288834974657n)).toISOString());
    expect(postedFromId("12")).toBeUndefined();
  });
  test("grades each post, saves it under its account and writes a report that states the method", async () => {
    const { gradePosts, batchScores, reportMarkdown } = await import("../src/grade.ts");
    const S = await import("../src/scores.ts");
    const store = S.emptyStore();
    const posts = [
      { url: "https://x.com/alpha/status/100001", text: "$WIF up 38% today. $WIF market cap $2B", postedAt: NOW.toISOString() },
      { url: "https://x.com/alpha/status/100002", text: "$SOL $240 and $BONK $0.00002", postedAt: NOW.toISOString() },
      { url: "https://x.com/beta/status/100003", text: "$WIF up 90% today", postedAt: NOW.toISOString() },
    ];
    const slept: number[] = [];
    const lines = await gradePosts(posts, store, { cg: {}, deps }, { delayMs: 10, sleep: async (ms) => void slept.push(ms) });
    expect(slept).toEqual([10, 10]);
    expect(lines.map((l) => [l.handle, l.held, l.off])).toEqual([["alpha", 2, 0], ["alpha", 2, 0], ["beta", 0, 1]]);
    const accounts = S.scoreAccounts(store);
    await gradePosts([{ ...posts[0], url: "https://x.com/alpha/status/100004" }], store, { cg: {}, deps });
    expect(batchScores(store, lines)).toEqual(accounts);
    expect(batchScores(store, [{ ...lines[0], held: 0, recorded: false, error: "missing response" }])).toEqual([]);
    expect(accounts[0].handle).toBe("alpha");
    expect(accounts[0].numbers).toBe(4);
    const md = reportMarkdown(accounts, lines, NOW);
    expect(md).toContain("[@alpha](https://x.com/alpha)");
    expect(md).toContain("only the posts in this batch");
    expect(md).toContain("0 of 2 accounts qualified");
    expect(md).toContain("2 of 2 | – | 4 of 4 | 100%");
    expect(md).toContain("10 checked posts");
  });
});

// The live-run examples, scored offline from their saved CoinGecko responses.
describe("example leaderboard", () => {
  test("the archived 37-account sample is too thin to rank anyone", async () => {
    const { scoreAccounts, loadStore } = await import("../src/scores.ts");
    const accounts = scoreAccounts(loadStore("examples/kol-results.json"));
    expect(accounts).toHaveLength(37);
    expect(accounts.filter(a => a.ranked)).toHaveLength(0);
    expect(accounts[0].checkedPosts).toBe(3);
    expect(accounts.reduce((total, a) => total + a.checkedPosts, 0)).toBe(17);
    expect(accounts.reduce((total, a) => total + a.cleanPosts, 0)).toBe(16);
    expect(accounts.reduce((total, a) => total + a.numbers, 0)).toBe(19);
  });
  test("scores the four live-run accounts the same way every time", async () => {
    const { exampleStore } = await import("../src/example-scores.ts");
    const { scoreAccounts } = await import("../src/scores.ts");
    const { store } = exampleStore();
    const rows = scoreAccounts(store).map((a) => [a.handle, a.held, a.numbers, a.olderData, a.ranked]);
    expect(rows).toEqual([
      ["DustsCapital", 5, 11, 4, false],
      ["Havochl_", 1, 2, 0, false],
      ["pranaycrypto", 2, 2, 0, false],
      ["ScarlettMetaX", 22, 22, 0, false],
    ]);
  });
});

// Bulk import through the official X API. Responses below are hand-written, shaped like the documented ones.
describe("X API import", () => {
  test("reads handles, skips comments and duplicates", async () => {
    const { readHandles } = await import("../src/x-import.ts");
    expect(readHandles("# list\n@alpha|Alpha\nbeta\nALPHA\nnot a handle!\n")).toEqual(["alpha", "beta"]);
  });
  test("keeps only posts with something to check, uses long-post text, and builds status links", async () => {
    const { importPosts } = await import("../src/x-import.ts");
    const seen: string[] = [];
    const f = (async (url: any, init: any) => {
      const u = new URL(String(url));
      seen.push(u.pathname + u.search);
      expect(init.headers.authorization).toBe("Bearer t0k");
      const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s });
      if (u.pathname === "/2/users/by/username/alpha") return json({ data: { id: "11", username: "Alpha" } });
      if (u.pathname === "/2/users/by/username/gone") return json({ errors: [{ title: "Not Found Error" }] }, 404);
      if (u.pathname === "/2/users/11/tweets" && !u.searchParams.get("pagination_token"))
        return json({ data: [{ id: "101", text: "$SOL $240 today", created_at: "2026-12-12T10:00:00.000Z" }, { id: "102", text: "gm" }], meta: { next_token: "p2" } });
      if (u.pathname === "/2/users/11/tweets") return json({ data: [{ id: "103", text: "short…", note_post: { text: "BTC up 5% this week, full thread" }, created_at: "2026-12-11T10:00:00.000Z" }], meta: {} });
      return json({}, 500);
    }) as typeof fetch;
    const r = await importPosts(["alpha", "gone"], { token: "t0k", mode: "timeline", fetch: f, now: NOW, sleep: async () => {} });
    expect(r.posts).toEqual([
      { url: "https://x.com/Alpha/status/101", text: "$SOL $240 today", postedAt: "2026-12-12T10:00:00.000Z" },
      { url: "https://x.com/Alpha/status/103", text: "BTC up 5% this week, full thread", postedAt: "2026-12-11T10:00:00.000Z" },
    ]);
    expect(r.accounts.map((a) => [a.handle, a.found, a.read, a.kept])).toEqual([["alpha", true, 3, 2], ["gone", false, 0, 0]]);
    expect(r.requests).toBe(4);
    expect(seen[1]).toContain("exclude=replies%2Cretweets");
    expect(seen[1]).toContain("start_time=2026-11-12T15%3A00%3A00Z");
  });
  test("waits on a rate limit and tries again", async () => {
    const { importPosts } = await import("../src/x-import.ts");
    let n = 0;
    const waits: number[] = [];
    const f = (async (url: any) => {
      n++;
      if (n === 1) return new Response("{}", { status: 429, headers: { "x-rate-limit-reset": String(Math.floor(Date.now() / 1000) + 5) } });
      const u = new URL(String(url));
      if (u.pathname.startsWith("/2/users/by/")) return new Response(JSON.stringify({ data: { id: "11", username: "alpha" } }));
      return new Response(JSON.stringify({ data: [], meta: {} }));
    }) as typeof fetch;
    const r = await importPosts(["alpha"], { token: "t", mode: "timeline", fetch: f, sleep: async (ms) => void waits.push(ms) });
    expect(waits.length).toBe(1);
    expect(r.accounts[0].found).toBe(true);
  });
});

describe("X API budget", () => {
  test("stops before the run could cost more than the budget", async () => {
    const { importPosts, maxCost } = await import("../src/x-import.ts");
    expect(maxCost(115, 50, "timeline")).toBeCloseTo(115 * 0.01 + 115 * 50 * 0.005);
    const asked: number[] = [];
    const f = (async (url: any) => {
      const u = new URL(String(url));
      if (u.pathname.startsWith("/2/users/by/")) return new Response(JSON.stringify({ data: { id: "1", username: u.pathname.split("/").pop() } }));
      const n = Number(u.searchParams.get("max_results"));
      asked.push(n);
      return new Response(JSON.stringify({ data: Array.from({ length: n }, (_, i) => ({ id: String(1000 + i), text: "$SOL $240" })), meta: {} }));
    }) as typeof fetch;
    const r = await importPosts(["a", "b", "c"], { token: "t", mode: "timeline", fetch: f, perAccount: 100, budgetUsd: 1, sleep: async () => {} });
    expect(r.costUsd).toBeLessThanOrEqual(1);
    expect(r.stoppedAtBudget).toBe(true);
    expect(asked[0]).toBe(100);
  });
});

describe("X API out of credits", () => {
  test("stops at HTTP 402 and names the account to start at next", async () => {
    const { importPosts } = await import("../src/x-import.ts");
    let calls = 0;
    const f = (async (url: any) => {
      calls++;
      const u = new URL(String(url));
      if (u.pathname.endsWith("/username/b")) return new Response(JSON.stringify({ title: "CreditsDepleted" }), { status: 402 });
      if (u.pathname.startsWith("/2/users/by/")) return new Response(JSON.stringify({ data: { id: "1", username: "a" } }));
      return new Response(JSON.stringify({ data: [{ id: "10", text: "$SOL $240" }], meta: {} }));
    }) as typeof fetch;
    const r = await importPosts(["a", "b", "c"], { token: "t", mode: "timeline", fetch: f, perAccount: 5, budgetUsd: 5, sleep: async () => {} });
    expect(r.outOfCredits).toBe(true);
    expect(r.nextHandle).toBe("b");
    expect(r.posts.length).toBe(1);
    expect(r.accounts.map((a) => a.handle)).toEqual(["a"]);
    expect(calls).toBe(3);
  });
});

describe("X API search mode", () => {
  test("asks search for matching posts only and needs no user lookups", async () => {
    const { importPosts, maxCost } = await import("../src/x-import.ts");
    expect(maxCost(10, 20)).toBeCloseTo(1);
    const urls: URL[] = [];
    const f = (async (url: any) => {
      const u = new URL(String(url));
      urls.push(u);
      return new Response(JSON.stringify({ data: [{ id: "7", text: "$BTC up 4% today", created_at: "2026-12-10T12:00:00Z" }, { id: "8", text: "bitcoin is great" }], meta: {} }));
    }) as typeof fetch;
    const r = await importPosts(["alice", "bob"], { token: "t", fetch: f, perAccount: 20, budgetUsd: 5, sleep: async () => {} });
    expect(urls.every((u) => u.pathname === "/2/tweets/search/all")).toBe(true);
    expect(urls[0].searchParams.get("query")).toStartWith("from:alice -is:retweet -is:reply (has:cashtags");
    expect(urls[0].searchParams.get("query")!.length).toBeLessThanOrEqual(1024);
    expect(r.posts.map((p) => p.url)).toEqual(["https://x.com/alice/status/7", "https://x.com/bob/status/7"]);
    expect(r.costUsd).toBeCloseTo(4 * 0.005);
  });
});

describe("coin names and bare tickers", () => {
  test("ties numbers to coins named without a cashtag", () => {
    const a = parseClaims("Bitcoin is up 12% this month and now trades at $94,000.");
    expect(a.map((c) => [c.kind, c.token?.ref])).toEqual([["change", "BTC"], ["price", "BTC"]]);
    expect(parseClaims("Solana market cap just passed $100B")[0]).toMatchObject({ kind: "market_cap", value: 100e9, token: { ref: "SOL" } });
    expect(parseClaims("ETH up 4% today")[0]).toMatchObject({ kind: "change", value: 4, token: { ref: "ETH" } });
  });
  test("lower-case words that are also tickers are not coins", () => {
    expect(findTokens("link in bio, sol is the sun")).toEqual([]);
  });
  test("a purchase price per coin is not a market price claim", () => {
    const c = parseClaims("Strategy has acquired 10,624 BTC for ~$962.7 million at $90,615 per bitcoin.");
    expect(c.some((x) => x.kind === "price")).toBe(false);
  });
});

describe("grader skips posts with nothing to check", () => {
  test("no CoinGecko call and no wait for a post without claims", async () => {
    const { gradePosts } = await import("../src/grade.ts");
    const { emptyStore } = await import("../src/scores.ts");
    const waits: number[] = [];
    let calls = 0;
    const cfg: any = { cg: { fetch: async () => { calls++; throw new Error("no network in tests"); } }, deps: { fetch: async () => { calls++; throw new Error("no network"); } } };
    const lines = await gradePosts([{ url: "https://x.com/alice/status/1866000000000000001", text: "gm, great week everyone" }, { url: "https://x.com/alice/status/1866000000000000002", text: "thanks all" }], emptyStore(), cfg, { delayMs: 8000, sleep: async (ms) => void waits.push(ms) });
    expect(lines.every((l) => l.nothingToCheck)).toBe(true);
    expect(waits).toEqual([]);
    expect(calls).toBe(0);
  });
});

describe("percentages that are not price moves", () => {
  test("a move from a reference point or about another figure is not checked as a 24h move", () => {
    for (const text of [
      "Bitcoin is down 30% from the top.",
      "ETH up 50% this year",
      "SOL up 120% YTD",
      "$BTC dominance is up 2% to 58%",
      "Bitcoin ETFs saw $500M of inflows, up 40% from last week",
      "BTC is down 8% since Monday",
    ]) {
      const c = parseClaims(text);
      expect(c.some((x) => x.kind === "change")).toBe(false);
    }
  });
  test("a plain move still counts", () => {
    expect(parseClaims("$SOL up 6% today")[0]).toMatchObject({ kind: "change", value: 6, window: "24h" });
    expect(parseClaims("Bitcoin down 4% this week")[0]).toMatchObject({ kind: "change", value: -4, window: "7d" });
  });
});

describe("Receipts doesn't count a number as a miss when it can't tell what the number means", () => {
  const fig = (v: number) => ({ label: "x", v, refs: [] });
  const btc: any = { ref: "BTC", id: "bitcoin", name: "Bitcoin", market: { price: fig(90000), change: { "24h": fig(1), "7d": fig(-3), "30d": fig(-10) } } };
  test("a move with no timeframe that matches no window is can't-check, not off", async () => {
    const { verify } = await import("../src/verify.ts");
    const [c] = parseClaims("Bitcoin is dead right now. It fell 56%.");
    expect(verify(c, btc, false).status).toBe("unknown");
    const [d] = parseClaims("$BTC down 10% this month");
    expect(verify(d, btc, false).status).toBe("checks");
    const [e] = parseClaims("$BTC down 25% this month");
    expect(verify(e, btc, false).status).toBe("off");
  });
  test("a price five times away from the coin's is another asset, not a miss", async () => {
    const { verify } = await import("../src/verify.ts");
    const ant: any = { ref: "ANT", id: "aragon", name: "Aragon", market: { price: fig(0.8) } };
    const [c] = parseClaims("$ANT at $95");
    expect(verify(c, ant, false).status).toBe("unknown");
    const [d] = parseClaims("$BTC at $70,000");
    expect(verify(d, btc, false).status).toBe("off");
  });
  test("forecasts, levels, history and stock posts are not checked", () => {
    for (const text of [
      "$BTC likely to go above $200,000 within the next 24 months",
      "Floors are probably around $3,000 in gold, maybe $30 in silver, and $10,000 in Bitcoin.",
      "In 2022, the dollar rose more than 8% and Bitcoin fell 64%.",
      "a range that is $4,000 wide",
      "Anthropic surges 9% to $127.70 at the open. $ANT is now just less than $1 away from breaking its ALL-TIME HIGH of $128.30.",
      "$ETH = $2800",
      "$ETH to $3400+",
      "I had a friend who bought $ETH at $700 in 2018",
      "you don't see a 20-30% move above the highs",
      "I've chosen $ETH and $XRP here because they both made new all time highs within the last 2 years.",
    ]) {
      const kinds = parseClaims(text).filter((c) => c.kind !== "vague");
      expect(kinds.map((c) => [c.kind, c.anchor])).toEqual([]);
    }
  });
  test("plain claims about now still count", () => {
    expect(parseClaims("Now Bitcoin is at $42k")[0]).toMatchObject({ kind: "price", value: 42000 });
    expect(parseClaims("$SOL just hit a new ATH")[0]).toMatchObject({ kind: "ath" });
  });
});

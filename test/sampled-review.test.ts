import { expect, test } from "bun:test";
import { audited, figures, judge, type Claim, type ProofPost } from "../src/sampled-review.ts";

const url = "https://x.com/WatcherGuru/status/2010751863994585102";
const btc = (value: number, cmp = "lte"): Claim => ({ token: "BTC", kind: "price", cmp, value });
const proof = (n = 1, status = "exact"): ProofPost =>
  ({ url, current: true, earlierOutsideSet: false, figures: Array.from({ length: n }, () => ({ status })) });
const post = (text: string, handle = "WatcherGuru") => ({ url, handle, text });

test("figures reads money, magnitudes and percents but not bare counts", () => {
  expect(figures("Bitcoin falls under $45,000")).toEqual([45000]);
  expect(figures("BTC above $71k today")).toEqual([71000]);
  expect(figures("$745 million liquidated in 24 hours")).toEqual([745e6]);
  expect(figures("up 1.4% on Dec 6")).toEqual([1.4]);
  expect(figures("8 red hourly candles")).toEqual([]);
  expect(figures("back over $65,000 to recover")).toEqual([65000]);
  expect(figures("back above $1T market cap")).toEqual([1e12]);
});

test("a clean level report with an exact replay is included", () => {
  expect(judge(url, [btc(90000)], post("JUST IN: Bitcoin falls under $90,000"), proof()).decision).toBe("include");
  expect(judge(url, [btc(46000, "gte")], post("JUST IN: Bitcoin reclaims $46K."), proof()).decision).toBe("include");
  expect(judge(url, [{ token: "BTC", kind: "market_cap", cmp: "gte", value: 1e12 }],
    post("Bitcoin is back above $1T Market Cap"), proof()).decision).toBe("include");
  expect(judge(url, [btc(65000, "gte")], post("Bitcoin bounces back over $65,000 to recover from the dip"),
    proof()).decision).toBe("include");
  expect(judge(url, [btc(46000), { token: "ETH", kind: "price", cmp: "lte", value: 1400 }],
    post("$BTC falls below $46,000 and $ETH below $1,400"), proof(2)).decision).toBe("include");
});

test("the holds made in manual review are held by rule", () => {
  const held = (text: string, claims = [btc(45000)]) => judge(url, claims, post(text), proof(claims.length)).decision;
  expect(held("Bitcoin falls below $45,000. $500 million in longs liquidated")).toBe("ambiguous");
  expect(held("BTC is trading at around $45,000 right now")).toBe("ambiguous");
  expect(held("Bitcoin collapses further near $45,000")).toBe("ambiguous");
  expect(held("BITCOIN DROPS UNDER $45,000 8 RED HOURLY CANDLES IN A ROW")).toBe("ambiguous");
  expect(held("Bitcoin plunges below $45,000, dropping more than 13% in a day")).toBe("ambiguous");
  expect(held("If Bitcoin drops below $45,000 I will sell")).toBe("ambiguous");
  expect(held("Bitcoin falls below $45K. Is this the start of a correction?")).toBe("ambiguous");
});

test("matching dollar amounts in stale exports cannot turn targets, gaps or deltas into prices", () => {
  for (const text of ["Bitcoin pumped $45,000+", "Bitcoin CME gap at $45k", "BTC eyes $45K"]) {
    expect(judge(url, [btc(45000,"eq")], post(text), proof()).decision).toBe("ambiguous");
    expect(judge(url, [btc(45000,"eq")], post(text), proof(1,"missing")).decision).toBe("pending");
  }
  expect(judge(url, [btc(45000,"gte")], post("BTC up above $45,000"), proof()).decision).toBe("include");
});

test("missing evidence or a different author is never decided by rule", () => {
  expect(judge(url, [btc(45000)], post("Bitcoin falls below $45,000", "someoneelse"), proof()).decision).toBe("pending");
  expect(judge(url, [btc(45000)], { url, error: "gone" }, proof()).decision).toBe("pending");
  expect(judge(url, [btc(45000)], post("Bitcoin falls below $45,000"), proof(1, "missing")).decision).toBe("pending");
  expect(judge(url, [btc(45000)], post("Bitcoin falls below $45,000"), { ...proof(), current: false }).decision).toBe("pending");
  expect(judge(url, [btc(45000)], post("Bitcoin falls below $44,000"), proof()).decision).toBe("ambiguous");
});

test("the audit draw is stable per salt and near the requested rate", () => {
  expect(audited("abc", "s1")).toBe(audited("abc", "s1"));
  let hits = 0;
  for (let i = 0; i < 4000; i++) if (audited("d" + i, "batch")) hits++;
  expect(hits).toBeGreaterThan(120);
  expect(hits).toBeLessThan(280);
});

test("a checked fall such as 'down 5%' is not mistaken for an unchecked figure", () => {
  const url = "https://x.com/Fixture_1/status/2034284599434441212";
  const claims = [{ token: "BTC", kind: "price", cmp: "lte", value: 71000 }, { token: "BTC", kind: "change", cmp: "eq", value: -5, window: "24h" }];
  const post = { url, handle: "Fixture_1", text: "JUST IN: Bitcoin crashes under $71,000, down 5% today." };
  const proof = { url, current: true, earlierOutsideSet: false, figures: [{ status: "exact" }, { status: "exact" }] };
  expect(judge(url, claims, post, proof).decision).toBe("include");
  expect(judge(url, claims.slice(0, 1), post, { ...proof, figures: proof.figures.slice(1) }).decision).toBe("ambiguous");
});

test("case-insensitive magnitudes keep their scale, but asset rankings require separate evidence", () => {
  expect(figures("$190.34 BILLION, $55 Million and $64 THOUSAND")).toEqual([190340000000,55000000,64000]);
  const cap = {token:"ETH",kind:"market_cap",value:190340000000,cmp:"eq"};
  expect(judge(url,[cap],post("ETH market cap: $190.34 BILLION"),proof()).decision).toBe("include");
  expect(judge(url,[cap],post("ETH ranks #105 in global asset rankings. Market cap: $190.34 BILLION"),proof()).decision).toBe("ambiguous");
});

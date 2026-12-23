// Turns the text of a post into checkable claims.
// Plain pattern matching: no language model reads or writes a number here.

export type Window = "24h" | "7d" | "30d";

export type ClaimKind =
  | "price" // "$SOL at $250", "$JUP broke $1"
  | "change" // "$WIF up 40% today", "$BONK 3x this week"
  | "market_cap"
  | "fdv"
  | "volume"
  | "liquidity"
  | "rank" // "top 50 coin", "#12"
  | "ath" // "new ATH", "all-time high"
  | "holders" // "top 10 holders own 60%"
  | "vague"; // claims market data cannot settle: "whales are accumulating"

export interface TokenRef {
  /** Cashtag without "$", upper case, or a Solana mint address. */
  ref: string;
  kind: "ticker" | "mint";
  index: number;
  /** Length of the matched text ("$BTC", "Bitcoin", "BTC"). */
  len?: number;
}

export interface Claim {
  kind: ClaimKind;
  /** The token the claim is about, if one could be tied to it. */
  token?: TokenRef;
  /** The full matched phrase. */
  raw: string;
  /** The part to highlight: the number or phrase itself, which sits in one text node on X. */
  anchor: string;
  /** Character offset of raw in the post. */
  index: number;
  value?: number;
  /** For price claims: "at" (about equal), "above", "below". For change: sign is in value. */
  cmp?: "eq" | "gte" | "lte";
  window?: Window;
  /** True when the post named no timeframe and one was assumed. */
  windowAssumed?: boolean;
  /** For holder claims: how many top holders. */
  topN?: number;
  /** "market": about the whole crypto market ("Total market cap: $1.76T"), not one token. */
  scope?: "market";
}

const UNIT: Record<string, number> = {
  k: 1e3, thousand: 1e3,
  m: 1e6, mm: 1e6, mil: 1e6, million: 1e6,
  b: 1e9, bn: 1e9, billion: 1e9,
  t: 1e12, trillion: 1e12,
};

export function num(s: string, unit?: string): number {
  const n = Number(s.replace(/,/g, ""));
  const u = unit ? UNIT[unit.toLowerCase()] ?? 1 : 1;
  return n * u;
}

// $TICKER: a letter first, so "$50M" is not a ticker.
const TICKER = /\$([A-Za-z][A-Za-z0-9]{1,9})\b/g;
const BARE = /(?<!\$)\b([A-Z]{2,6})(?=\s+\$\d)/g;
const LABEL = /^(?:FDV|MCAP|MC|CAP|VOL|VOLUME|LIQ|LP|ATH|PRICE|AT|NOW|IS|HIT|HITS|OVER|ABOVE|BELOW|UNDER|TO|USD|WITH|GAINS|PAST|OF)$/;
// Coin names and the big tickers written without "$": "Bitcoin at $94,000", "ETH up 4%".
// Names match in any case; bare tickers only in capitals, so "link in bio" or "sol" in a sentence are not coins.
const COIN_NAMES: Record<string, string> = {
  bitcoin: "BTC", ethereum: "ETH", ether: "ETH", solana: "SOL", ripple: "XRP", dogecoin: "DOGE",
  cardano: "ADA", chainlink: "LINK", avalanche: "AVAX", polkadot: "DOT", toncoin: "TON",
};
const NAME = new RegExp(String.raw`\b(` + Object.keys(COIN_NAMES).join("|") + String.raw`)\b`, "gi");
const MAJOR = /(?<![$\w])(BTC|ETH|SOL|XRP|BNB|DOGE|ADA|AVAX|LINK|TRX|DOT|TON|HYPE|SUI)\b/g;
// Base58, 32 to 44 chars: a Solana mint address.
const MINT = /\b[1-9A-HJ-NP-Za-km-z]{32,44}\b/g;

export function findTokens(text: string): TokenRef[] {
  const out: TokenRef[] = [];
  for (const m of text.matchAll(TICKER)) out.push({ ref: m[1].toUpperCase(), kind: "ticker", index: m.index!, len: m[0].length });
  for (const m of text.matchAll(MINT)) out.push({ ref: m[0], kind: "mint", index: m.index!, len: m[0].length });
  // A bare upper-case ticker right before a price: "BTC $47,880".
  for (const m of text.matchAll(BARE)) {
    if (!LABEL.test(m[1])) out.push({ ref: m[1], kind: "ticker", index: m.index!, len: m[1].length });
  }
  for (const m of text.matchAll(NAME)) out.push({ ref: COIN_NAMES[m[1].toLowerCase()], kind: "ticker", index: m.index!, len: m[0].length });
  for (const m of text.matchAll(MAJOR)) out.push({ ref: m[1], kind: "ticker", index: m.index!, len: m[1].length });
  // One token per position: BARE and MAJOR can both find "BTC $47,880".
  const seen = new Set<number>();
  return out.sort((a, b) => a.index - b.index).filter((t) => (seen.has(t.index) ? false : (seen.add(t.index), true)));
}

function windowAt(s: string): Window | undefined {
  const t = s.toLowerCase();
  if (/\b(today|24h|24 ?hours?|overnight|in a day|1d|on the day|daily)\b/.test(t)) return "24h";
  if (/\b(this week|last week|past week|on the week|7d|7 ?days?|a week|weekly|1w)\b/.test(t)) return "7d";
  if (/\b(this month|last month|past month|30d|30 ?days?|a month|monthly|(?<![$.])1m)\b/.test(t)) return "30d";
  return undefined;
}

/** Keep each timeframe within its own clause, including when labels come after the move. */
function windowNear(s: string, start: number, end: number): Window | undefined {
  const before = s.slice(0, start).split(/[|•,;]/).at(-1)!;
  const lastBefore = before.match(/(?<![$.])\b(24h|24 ?hours?|1d|7d|1w|30d|1m)\s*[:(]?\s*$/i);
  if (lastBefore) return windowAt(lastBefore[0]);
  const after = s.slice(end).split(/[|•,;]/)[0];
  return windowAt(after.split("%")[0]) ?? (before.includes("%") ? undefined : windowAt(before));
}

/** Use the conventional 24h volume unless an explicit interval says otherwise. */
function volumeWindow(s: string, start: number, end: number): Window | undefined {
  const explicit = windowNear(s, start, end);
  if (explicit) return explicit;
  const interval = /\b\d+\s*(?:hours?|h|days?|d|weeks?|w|months?|minutes?|mins?)\b/i;
  return interval.test(s.slice(0, start).split(/[|•,;]/).at(-1)! + " " + s.slice(end).split(/[|•,;]/)[0]) ? undefined : "24h";
}

const MONEY = String.raw`\$?(\d+(?:,\d{3})*(?:\.\d+)?)\s*(k|mm|m|mil|million|bn|b|billion|t|trillion|thousand)?\b(?![.,]\d|%)`;
const METRIC: Record<string, ClaimKind> = {
  "market cap": "market_cap", marketcap: "market_cap", mcap: "market_cap", mc: "market_cap",
  fdv: "fdv",
  volume: "volume", vol: "volume",
  liquidity: "liquidity", liq: "liquidity", lp: "liquidity",
};
const METRIC_WORDS = String.raw`(market ?cap|mcap|mc|fdv|volume|vol|liquidity|liq|lp)`;

const VAGUE = [
  /\bwhales? (?:are )?(?:buying|accumulating|loading)\b/i,
  /\binsiders? (?:are )?(?:buying|loading)\b/i,
  /\bsmart money\b/i,
  /\bguaranteed\b/i,
  /\bnext 100x\b/i,
  /\b(?:massively )?undervalued\b/i,
  /\b(?:binance|coinbase) listing (?:soon|incoming|confirmed)\b/i,
  /\bpartnership (?:soon|incoming|confirmed)\b/i,
  /\bcan'?t go (?:down|lower)\b/i,
  /\bsend(?:ing)? it to \$?\d/i,
  /\b(?:new\s+)?(?:ATH|all[- ]time high) (?:incoming|soon|loading|next)\b/i,
];

// A percentage measured from a reference point or about another figure is not a price move over a window:
// "down 30% from the top", "up 50% this year", "dominance up 2%", "inflows up 40%".
const MOVE_REFERENCE_AFTER = /^\s*(?:(?:from|off|below|above|since|vs\.?|versus|compared)\b|ytd\b|year[- ]to[- ]date|this (?:year|cycle|quarter)\b|in (?:20\d\d|q[1-4])\b|over the (?:past|last)\s+(?:\d+\s+)?(?:years?|months?|quarters?)\b|(?:of|in) (?:the )?(?:supply|holders|dominance)\b|of (?:their|its|the) value\b|(?:apy|apr|yield|annual(?:ly)?|a year|per year|yoy)\b)/i;
const MOVE_OTHER_FIGURE_BEFORE = /\b(?:dominance|inflows?|outflows?|flows?|volume|vol|apy|apr|yield|funding|open interest|oi|tvl|supply|fees|revenue|users|addresses|transactions|holders|hash ?rate|staked|staking|etfs?|stablecoins?|odds|probability|chance|allocation|portfolio|position)\b[^.!?\n]{0,24}$/i;

// A sentence that forecasts, plans or looks back is not a claim about the market now:
// "likely to test $1,000 this cycle", "retest of $41,000", "In 2022 Bitcoin fell 64%", "bought ETH at $700".
// Receipts would rather call such a number "can't check" than mark a person wrong for it.
// A sampled price cannot establish a momentary print or the direction of a crossing.
export const TRANSIENT_LEVEL = /\b(?:briefly|momentarily|for a moment|cross(?:es|ed|ing)?(?!-)|touch(?:es|ed|ing)?)\b/i;
export const FORECAST_OR_HISTORY = /\b(?:targets?|retest|tests?|testing|floors?|ceilings?|bottom(?:s|ed)?|supports?|resistance|ranges?|reclaim|likely|could|would|will|might|may|maybe|potential(?:ly)?|probably|expect(?:s|ed)?|predict(?:s|ion|ions)?|forecast|next|send|back to|rally|bought|sold|entry|realized price|cost basis|average|ago|previous|prior|was|were|had|so far|drawdowns?|correction|if|when|until|once|cycle|years?|since|selling|sell|buying|buy|wanted|want|bear market|bull market|(?<![$.,])(?:19|20)\d\d)\b/i;
// A post about shares, not coins: "$META falling 1.29% at the open", "Anthropic IPO".
const STOCK_POST = /\b(?:shares?|stocks?|ipo|nasdaq|nyse|s&p|opening bell|at the open|open for|wall street|price target|earnings|underwriters?)\b/i;
const MAJOR_SET = new Set(["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "ADA", "AVAX", "LINK", "TRX", "DOT", "TON", "HYPE", "SUI"]);
// Words between a coin and a price that mean the price is about something else: "$4,000 in gold", "range that is $4,000 wide".
const NOT_THIS_COIN_BETWEEN = /[$=,;]|\b(?:reserves?|holdings|balances?|assets|in|of|for|from|to|with|gains|past|worth|gold|silver|stocks?|shares|pairing|range|level|target|wide|away|burns?|burned|burnt|inflows?|outflows?|fees|revenue|profits?)\b/i;
const NOT_A_PRICE_AFTER = /^\s*(?:away|price target|target|worth|for every|per\b|wide|range|level|zone|support|resistance|in (?:gold|silver|market value|value|fees|revenue|volume|losses|profits?)\b)/i;
// "Up to $200,000 bug bounty", "$50K prize pool": money being paid out, not a market price.
const PAYOUT = /\b(?:bount(?:y|ies)|prizes?|rewards? pool|grants?|giveaways?|payouts?|salar(?:y|ies)|hackathon)\b/i;
// "Win $5,000 building on Solana", "Solana fund raised $20,000": the verb must sit right before the figure.
const PAID_BEFORE = /\b(?:earn(?:s|ed|ing)?|win|wins|won|award(?:s|ed|ing)?|rais(?:es|ed|ing)|donat(?:es?|ed|ing)|pa(?:ys|id)(?: out)?)\s+(?:up to\s+|over\s+|more than\s+|a\s+)?$/i;
const PAID_AFTER = /^\s*(?:in (?:usdc|usdt|prizes?|rewards?|grants?)\b|for\s+(?:\S+\s+)?(?:developers|devs|builders|creators|finding|building)\b)/i;
const NONSPOT_PRICE =/\b(?:chances?|odds|probabilit(?:y|ies)|predictions?|bets?|betting|unless|tomorrow|yesterday|by (?:the )?(?:end|month[- ]end|year[- ]end)|(?:at|as of) \d{1,2}:\d{2})\b|\?/i;
// The amount following these phrases is a futures gap, a price objective
// or the size of a move. Keep "up above $X" and "drops to $X" distinct.
export const NONSPOT_AMOUNT = /\b(?:CME\s+(?:futures\s+)?gap(?:\s+is)?(?:\s+at)?|eyes|eyeing|approach(?:es|ed|ing)?|target(?:s|ing|ed)?|should\s+be|(?:up|down|pumps?|pumped|gains?|gained|loses?|lost|drops?|dropped|falls?|fell|rises?|rose|rallies|rallied|plunges?|plunged)(?:\s+by)?)\s*:?\s*\$\d/i;

// "Bitcoin falls below $53,000, its lowest level since August 2024" reports a
// current price threshold. The historical comparison itself is not checked.
function spotHeadline(c: Claim, text: string, at: number): boolean {
  if (c.kind !== "price" || !c.token || c.token.index < at) return false;
  const lead = text.slice(at, c.token.index);
  if (!/^[ \t*#\p{Extended_Pictographic}\uFE0F]*(?:(?:breaking|just in|just now):[ \t*#]*)?$/iu.test(lead)) return false;
  const action = text.slice(c.token.index + (c.token.len ?? c.token.ref.length), c.index).trim();
  const toPrice = /^(?:falls|drops|dips|slips|slides|plunges|rises|climbs|jumps|surges) to$/i.test(action);
  const toLow = /^(?:falls|drops|slips) to (?:a )?\d+(?:\.\d+)?[- ](?:day|week|month) low of$/i.test(action);
  if (!toPrice && !toLow && !/^(?:(?:falls|drops|slips|dips|breaks) below|(?:rises|climbs|breaks) above|trades at|hits|reaches)$/i.test(action)) return false;
  // Read the rest of the line because the sentence splitter stops at the dot in t.co.
  let after = text.slice(c.index + c.raw.length).split("\n", 1)[0].trimEnd().replace(/\s+https:\/\/t\.co\/[a-z0-9]+$/i, "");
  const tag = after.match(/\s+\$([a-z0-9]+)$/i);
  if (tag && tag[1].toUpperCase() === c.token.ref) after = after.slice(0, tag.index);
  if (toLow) return /^(?: [-–—] [A-Z]{2,8})?[.!]?$/.test(after);
  // A bare "to $X" is usually a target. Require a present-tense move and a
  // complete headline, trading-session label or separate market-news clause.
  if (toPrice && !FORECAST_OR_HISTORY.test(after)) {
    // A complete present-tense headline may end with a reaction. Restrict
    // the suffix to this small set so a question, target, flag for another
    // currency or the rest of a marketing pitch cannot complete a price.
    if (/^[.!]?(?:[ \t]*(?:👀|🚀|📈|📉|🔴|🟢)\uFE0F?){0,3}$/u.test(after)) return true;
    if (/^ in (?:(?:mon|tues|wednes|thurs|fri|satur|sun)day )?(?:(?:early|late|morning|afternoon|evening|night) )?(?:trade|trading)[.!]?$/i.test(after)) return true;
    if (/^, [a-z][\w&'-]*(?: [a-z][\w&'-]*){0,2} (?:leads|lifts|drags|pushes|sends|rises|falls|gains|rallies|drops|climbs)\b[^$%?;]*$/i.test(after)) return true;
  }
  const comparison = /^(?:,?\s+(?:for (?:the )?)?first time|,\s+(?:hitting )?(?:its |the )?(?:lowest|highest)(?: level| price)?)\s+since\s+/i.exec(after);
  if (!comparison) return false;
  const date = after.slice(comparison[0].length).trim();
  return /^(?:(?:19|20)\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?: \d{1,2}(?:st|nd|rd|th)?,?)?(?: (?:19|20)\d{2})?)[.!]?$/i.test(date);
}

/** True when a percentage next to "up"/"down" is not a price move that a 24h, 7d or 30d change can settle. */
function notAMove(s: string, start: number, end: number): boolean {
  return MOVE_REFERENCE_AFTER.test(s.slice(end, end + 40)) || MOVE_OTHER_FIGURE_BEFORE.test(s.slice(Math.max(0, start - 40), start));
}

/** Split into sentences, keeping offsets. */
function sentences(text: string): { s: string; at: number }[] {
  const out: { s: string; at: number }[] = [];
  const re = /[^.!?\n]+(?:\.(?=\d)[^.!?\n]*)*[.!?\n]*/g;
  for (const m of text.matchAll(re)) if (m[0].trim()) out.push({ s: m[0], at: m.index! });
  return out;
}

// Only the first labeled price in a single-coin "Price Update" can cross a paragraph.
// The header may name the same asset twice ("$BTC Bitcoin") and end with a UTC clock.
function bulletinPrice(text: string, tokens: TokenRef[]): Claim | undefined {
  const token = tokens[0];
  if (!token || token.kind !== "ticker" || tokens.some((t) => t.ref !== token.ref)) return;
  let end = 0;
  for (const t of tokens) {
    if (!/^[ \t]*$/.test(text.slice(end, t.index))) break;
    end = t.index + (t.len ?? t.ref.length);
  }
  if (!end) return;
  const header = /^[ \t]+price[ \t]+update[ \t\p{Extended_Pictographic}\uFE0F]*(?:\d{1,2}:\d{2}[ \t]+UTC)?[ \t]*\r?\n(?:[ \t]*\r?\n)+/iu.exec(text.slice(end));
  if (!header) return;
  const at = end + header[0].length;
  const label = /^[ \t\p{Extended_Pictographic}\uFE0F]*price:[ \t]*(\$(\d+(?:,\d{3})*(?:\.\d+)?))(?:[ \t]+USD)?[ \t]*(?:\r?\n|$)/iu.exec(text.slice(at));
  if (!label || num(label[2]) <= 0) return;
  const anchor = label[1];
  return { kind: "price", raw: anchor, anchor, index: at + label[0].indexOf(anchor), value: num(label[2]), cmp: "eq", token };
}

export function parseClaims(text: string): Claim[] {
  const tokens = findTokens(text);
  const claims: Claim[] = [];
  const taken: [number, number][] = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && b > x);
  const add = (c: Claim) => {
    const end = c.index + c.raw.length;
    if (!free(c.index, end) || (c.value !== undefined && !Number.isFinite(c.value))) return;
    taken.push([c.index, end]);
    claims.push(c);
  };
  // A claim is about the nearest token before it in the same sentence,
  // else the first token after it in the sentence, else the last token named earlier in the post,
  // else the only token in the post.
  const tokenFor = (at: number, sent: { s: string; at: number }): TokenRef | undefined => {
    const inSent = tokens.filter((t) => t.index >= sent.at && t.index < sent.at + sent.s.length);
    const before = inSent.filter((t) => t.index <= at);
    if (before.length) return before[before.length - 1];
    // "Spot volume hits $1B while Bitcoin ..." does not describe BTC volume.
    if (inSent.length) return /\b(?:as|while|whereas|but|although)\b/i.test(text.slice(at, inSent[0].index)) ? undefined : inSent[0];
    // No token in this sentence: the post is still talking about the last token it named,
    // but only within the same paragraph. A blank line starts a new section ("Sentiment",
    // "Key stories"), and its numbers are not about the token above it.
    const earlier = tokens.findLast((t) => t.index < at);
    if (/\n[ \t\r]*\n/.test(text.slice(earlier?.index ?? 0, at))) return undefined;
    if (earlier) return earlier;
    const distinct = new Set(tokens.map((t) => t.ref));
    return distinct.size === 1 ? tokens[0] : undefined;
  };

  const bulletin = bulletinPrice(text, tokens);
  if (bulletin) add(bulletin);
  for (const sent of sentences(text)) {
    const { s, at } = sent;
    if (TRANSIENT_LEVEL.test(s)) continue;
    const first = claims.length;
    let m: RegExpExecArray | null;

    // Metric first ("$50M mcap", "market cap hit $1.2B"), so its number is not read as a price.
    const metricAfter = new RegExp(/(?<![#\d.,$])/.source + MONEY + String.raw`\s*(?:in\s+)?` + METRIC_WORDS + String.raw`\b`, "gi");
    while ((m = metricAfter.exec(s))) {
      const kind = METRIC[m[3].toLowerCase().replace(/\s+/g, " ")] ?? METRIC[m[3].toLowerCase().replace(/\s/g, "")];
      if (!kind) continue;
      const idx = at + m.index;
      const reclaimed = kind === "market_cap" && /\breclaims\s+the\s+$/i.test(s.slice(0, m.index)) &&
        /^\s+threshold\b/i.test(s.slice(metricAfter.lastIndex));
      const crossing = kind === "market_cap" && /\b(above|below|over|under)(?:\s+the)?\s+$/i.exec(s.slice(0, m.index));
      const cmp = crossing ? (/below|under/i.test(crossing[1]) ? "lte" : "gte") : reclaimed ? "gte" : "eq";
      add({ kind, raw: m[0], anchor: m[0], index: idx, value: num(m[1], m[2]), cmp, token: tokenFor(idx, sent), window: kind === "volume" ? volumeWindow(s, m.index, metricAfter.lastIndex) : undefined });
    }
    // Read a reported cap crossing as a threshold, keeping the unit with the figure.
    const capCrossing = new RegExp(String.raw`\bmarket ?cap\s+(?:officially\s+)?(falls\s+below|rises\s+above)\s+(?=\$)` + MONEY, "gi");
    while ((m = capCrossing.exec(s))) {
      const idx = at + m.index;
      add({ kind: "market_cap", raw: m[0], anchor: m[0], index: idx, value: num(m[2], m[3]),
        cmp: /below/i.test(m[1]) ? "lte" : "gte", token: tokenFor(idx, sent) });
    }
    const metricBefore = new RegExp(METRIC_WORDS + String.raw`(?:\s*(?:of|at|is|now|currently|sits|=|:|hit|hits|just|crossed|reached|passed|topped|surpassed|tops|above|over|below|under))*\s*` + MONEY, "gi");
    while ((m = metricBefore.exec(s))) {
      const kind = METRIC[m[1].toLowerCase().replace(/\s+/g, " ")] ?? METRIC[m[1].toLowerCase().replace(/\s/g, "")];
      if (!kind || !/\d/.test(m[0])) continue;
      const idx = at + m.index;
      const cmp = /\b(above|over|crossed)\b/i.test(m[0]) ? "gte" : /\b(below|under)\b/i.test(m[0]) ? "lte" : "eq";
      add({ kind, raw: m[0], anchor: m[0], index: idx, value: num(m[2], m[3]), cmp, token: tokenFor(idx, sent), window: kind === "volume" ? volumeWindow(s, m.index, metricBefore.lastIndex) : undefined });
    }

    // Percentage moves.
    const pctA = /\b(up|down|pumped|dumped|rallied|ripped|surged|soared|mooned|fell|dropped|dumping|pumping|gained|lost|bled)\s+(?:over\s+|by\s+|another\s+)?(\d+(?:\.\d+)?)\s*%/gi;
    while ((m = pctA.exec(s))) {
      const neg = /^(down|dumped|fell|dropped|dumping|lost|bled)$/i.test(m[1]);
      const idx = at + m.index;
      if (notAMove(s, m.index, m.index + m[0].length)) {
        add({ kind: "vague", raw: m[0], anchor: m[0], index: idx, token: tokenFor(idx, sent) });
        continue;
      }
      const wn = windowNear(s, m.index, m.index + m[0].length);
      add({ kind: "change", raw: m[0], anchor: m[0], index: idx, value: (neg ? -1 : 1) * Number(m[2]), window: wn ?? "24h", windowAssumed: !wn, token: tokenFor(idx, sent) });
    }
    const pctB = /(?<![\d\w%])([+\-−])\s?(\d+(?:\.\d+)?)\s*%/g;
    while ((m = pctB.exec(s))) {
      const idx = at + m.index;
      if (notAMove(s, m.index, m.index + m[0].length)) {
        add({ kind: "vague", raw: m[0], anchor: m[0], index: idx, token: tokenFor(idx, sent) });
        continue;
      }
      const wn = windowNear(s, m.index, m.index + m[0].length);
      add({ kind: "change", raw: m[0], anchor: m[0], index: idx, value: (m[1] === "+" ? 1 : -1) * Number(m[2]), window: wn ?? "24h", windowAssumed: !wn, token: tokenFor(idx, sent) });
    }
    const mult = /\b(\d+(?:\.\d+)?)\s?x\b(?!\s*(?:leverage|lev))/gi;
    while ((m = mult.exec(s))) {
      const x = Number(m[1]);
      if (x <= 1 || x > 10000) continue;
      const idx = at + m.index;
      // "next 100x" is a prediction, not a claim about the past.
      if (/next\s*$/i.test(s.slice(0, m.index))) continue;
      if (FORECAST_OR_HISTORY.test(s) || notAMove(s, m.index, m.index + m[0].length)) {
        add({ kind: "vague", raw: m[0], anchor: m[0], index: idx, token: tokenFor(idx, sent) });
        continue;
      }
      // "30.5x more holders", "16x trade": a ratio or a hope, not a price move.
      const after = s.slice(m.index + m[0].length, m.index + m[0].length + 24);
      const before = s.slice(Math.max(0, m.index - 16), m.index);
      if (/^\s*(more|higher|lower|less|cheaper|bigger|smaller|trade|potential|upside|from here|leverage|lev|the|as|of|bigger)\b/i.test(after)) continue;
      const moveWords = /\b(did|ran|run|pumped|went|up|already|since|from|this week|today|in a (day|week|month)|in (24h|7d|30d)|overnight|gain)\b/i;
      if (!/\$[A-Za-z][A-Za-z0-9]*\s*$/.test(before) && !moveWords.test(before) && !moveWords.test(after)) continue;
      const wn = windowNear(s, m.index, m.index + m[0].length);
      add({ kind: "change", raw: m[0], anchor: m[0], index: idx, value: (x - 1) * 100, window: wn ?? "7d", windowAssumed: !wn, token: tokenFor(idx, sent) });
    }

    // Holder concentration: "top 10 holders own 60%".
    const hold = /\btop\s+(\d{1,2})\s+(?:holders|wallets)\s+(?:hold|own|control|have)\s+(?:over\s+|about\s+|~)?(\d+(?:\.\d+)?)\s*%/gi;
    while ((m = hold.exec(s))) {
      const idx = at + m.index;
      add({ kind: "holders", raw: m[0], anchor: m[0], index: idx, topN: Number(m[1]), value: Number(m[2]), cmp: /\bover\b/i.test(m[0]) ? "gte" : "eq", token: tokenFor(idx, sent) });
    }

    // Rank: "top 50 coin", "#12 by market cap".
    const rank = /(?:\btop\s+(\d{1,4})\s+(?:coin|token|crypto|asset)s?|#(\d{1,4})\s+(?:by\s+)?(?:market cap|mcap|coin|token))\b/gi;
    while ((m = rank.exec(s))) {
      const idx = at + m.index;
      const n = Number(m[1] ?? m[2]);
      add({ kind: "rank", raw: m[0], anchor: m[0], index: idx, value: n, cmp: m[1] ? "lte" : "eq", token: tokenFor(idx, sent) });
    }

    // All-time high.
    const ath = /\b(?:new\s+)?(?:all[- ]time high|ATH)s?\b/g;
    while ((m = ath.exec(s))) {
      if (/\b(from|below|off|under|since)\s+(the\s+)?(its\s+)?$/i.test(s.slice(0, m.index))) continue;
      // "ATH incoming" and "ATH soon" are predictions.
      if (/^\s*(incoming|soon|next|loading|coming|is coming|by)\b/i.test(s.slice(m.index + m[0].length))) continue;
      const idx = at + m.index;
      // "made new all time highs within the last 2 years" looks back; "BTC just hit a new ATH" is about now.
      const now = /\b(?:just|now|today|again|hits?|hitting|breaks?|breaking|printing|prints|reached|reaches|at)\b/i.test(s);
      if (!now || /\b(?:made|within the last|since|their|its prior)\b/i.test(s)) {
        add({ kind: "vague", raw: m[0], anchor: m[0], index: idx, token: tokenFor(idx, sent) });
        continue;
      }
      add({ kind: "ath", raw: m[0], anchor: m[0], index: idx, token: tokenFor(idx, sent) });
    }

    // Price: "$SOL at $250", "$JUP broke $1.20", "$BONK $0.00003".
    const price = /(?:\b(at|hit|hits|reached|is|trading at|above|over|below|under|broke|flipped|to)\s+|(?:[<>]=?|[≥≤])\s*|^|\s)\$(\d+(?:,\d{3})*(?:\.\d+)?)(k)?\b(?![\d.,]*\d)(?!\s*(?:k|m|mm|b|bn|t|million|billion|thousand)?\s*(?:market ?cap|mcap|mc|fdv|volume|vol|liquidity|liq|lp)\b)(?!\s*(?:m|mm|b|bn|t|million|billion|trillion)\b)/gi;
    while ((m = price.exec(s))) {
      const lead = m[0].match(/^\s*/)![0].length;
      const idx = at + m.index + lead;
      const raw = m[0].slice(lead);
      const word = (m[1] ?? "").toLowerCase();
      const cmp = ["above", "over", "broke", "flipped"].includes(word) ? "gte" : ["below", "under"].includes(word) ? "lte" : "eq";
      const tok = tokenFor(idx, sent);
      if (!tok) continue;
      const dollarAt = m.index + lead + raw.indexOf("$");
      const pre = s.slice(Math.max(0, dollarAt - 34), dollarAt);
      // "between $1,450 and $1,469" is a range, not a price; skip both ends.
      if (/\bbetween\s*$/i.test(pre) || /\bbetween\s+\$[\d,.]+k?\s+and\s*$/i.test(pre)) continue;
      // A payout amount is not about any coin's price, so it gets no mark at all.
      const rest = s.slice(m.index + m[0].length);
      const clause = s.slice(0, dollarAt).split(/[,;]\s/).pop()! + s.slice(dollarAt, m.index + m[0].length) + rest.split(/[,;]\s/)[0];
      if (PAYOUT.test(clause) || PAID_BEFORE.test(pre) || PAID_AFTER.test(rest)) continue;
      // "Up to $200,000" with the coin named only later is not about that coin.
      if (/\bup to\s*$/i.test(pre) && tok.index >= at + dollarAt) continue;
      const anchor = raw.slice(raw.indexOf("$"));
      const value = num(m[2], m[3]);
      const candidate: Claim = { kind: "price", raw: anchor, anchor, index: at + dollarAt, value, cmp, token: tok };
      const after = s.slice(m.index + m[0].length, m.index + m[0].length + 16);
      // "$46K support | $51.1K resistance": a chart level, not a claim about the price.
      if (/^\s*(support|resistance|level|zone)\b/i.test(after)) continue;
      // Count a price only when the coin is named just before it ("Bitcoin at $94,000", "$ETH $3,100"),
      // the sentence is about now, and the number is not about something else.
      const tokEnd = tok.index + (tok.len ?? tok.ref.length);
      // A coin named in an earlier line ("$SOL\n $57.76\n…\nHolding above $55") counts from the start of this sentence.
      const between = tok.index < at + dollarAt ? text.slice(Math.max(tokEnd, at), at + dollarAt) : "";
      // Only an explicit move by the named asset supports a directional
      // comparison. "past" on its own also occurs in historical references.
      const cleared = /^(?:(?:has|just|has just)\s+)?(?:surpass(?:es|ed)|surg(?:es|ed) past|reclaims|reclaimed|breaks)$/i.test(between.trim());
      if (cleared || /^(?:>=?|≥)$/.test(between.trim())) candidate.cmp = "gte";
      if (/^(?:<=?|≤)$/.test(between.trim())) candidate.cmp = "lte";
      const symbolic = /^(?:[<>]=?|[≥≤])$/.test(between.trim());
      if (
        tok.index >= at + dollarAt ||
        NONSPOT_AMOUNT.test(pre.slice(pre.lastIndexOf("$") + 1) + anchor) ||
        between.length > 60 || (/[<>≥≤]/.test(between) && !symbolic) ||
        // A timed arrow such as "BTC → $100K by November" is a future target.
        (between.includes("→") && /^\s*(?:by|before|within)\b/i.test(s.slice(m.index + m[0].length))) ||
        (NOT_THIS_COIN_BETWEEN.test(between) && !cleared && !symbolic && !(/\bto\b/i.test(between) && spotHeadline(candidate, text, at))) ||
        NOT_A_PRICE_AFTER.test(s.slice(m.index + lead + raw.length))
      ) {
        add({ kind: "vague", raw: anchor, anchor, index: idx + raw.indexOf("$"), token: tok });
        continue;
      }
      // "SOL: $0" under ETF flows: a price of zero is never a price claim.
      if (value <= 0) continue;
      // "I called buying $HYPE at $14": a past entry, not today's price; data can't date it.
      // "acquired 10,624 BTC at ~$90,615 per bitcoin", "average cost $74,696": a purchase price, not the market price.
      if (/\b(called|calling|bought|buying|entry|entered|got in|loaded|accumulated|acquired|purchased|sold|average|avg|cost basis)\b/i.test(pre) || /^\s*(per|a|each)\s+(bitcoin|btc|coin|token|eth|ether|share)\b/i.test(after)) {
        add({ kind: "vague", raw: anchor, anchor, index: idx + raw.indexOf("$"), token: tok });
        continue;
      }
      // "puts us at $1,000", "target $5": a forecast, which data can't check.
      if (NONSPOT_PRICE.test(s) || /\b(would|could|will|might|target|tp\d?|puts? (us|it) at|going to|gonna|heading to|eoy|end of year)\b/i.test(pre)) {
        add({ kind: "vague", raw: anchor, anchor, index: idx + raw.indexOf("$"), token: tok });
        continue;
      }
      add(candidate);
    }

    // Apply the same forecast and historical context to every claim kind in this sentence.
    const forecast = FORECAST_OR_HISTORY.test(s);
    if (forecast || NONSPOT_PRICE.test(s)) {
      for (const c of claims.slice(first)) {
        if (forecast ? !spotHeadline(c, text, at) : c.kind === "market_cap") asVague(c);
      }
    }
    for (const re of VAGUE) {
      const g = new RegExp(re.source, "gi");
      while ((m = g.exec(s))) {
        const idx = at + m.index;
        add({ kind: "vague", raw: m[0], anchor: m[0], index: idx, token: tokenFor(idx, sent) });
      }
    }
  }
  const stocks = STOCK_POST.test(text);
  for (const c of claims) {
    if (c.token?.ref === "SPY" || (stocks && !(c.token && MAJOR_SET.has(c.token.ref)))) asVague(c);
  }
  markMarketWide(text, claims);
  for (const c of claims) {
    if (c.kind === "change" && !c.token && c.scope !== "market") asVague(c);
  }
  return claims.sort((a, b) => a.index - b.index);
}

function asVague(c: Claim): void {
  c.kind = "vague";
  delete c.value;
  delete c.cmp;
  delete c.window;
  delete c.windowAssumed;
  delete c.topN;
}

// "Total market cap", "crypto market cap", "global mcap": the whole market, not one token.
const MARKET_WIDE = /\b(?:total\s+(?:crypto\s+)?(?:market\s*cap|mcap|mc)|(?:global|overall|crypto|cryptocurrency)\s+(?:market\s*cap|mcap)|total\s+crypto\s+market)\b/gi;

/** A market cap or move that follows a market-wide phrase on the same line is about the whole market. */
function markMarketWide(text: string, claims: Claim[]): void {
  for (const c of claims) {
    if (c.kind !== "market_cap" && c.kind !== "change") continue;
    const lineStart = text.lastIndexOf("\n", c.index - 1) + 1;
    const before = text.slice(lineStart, c.index + (c.kind === "market_cap" ? c.raw.length : 0));
    let last: RegExpMatchArray | undefined;
    for (const m of before.matchAll(MARKET_WIDE)) last = m;
    if (!last) continue;
    const phraseAt = lineStart + last.index!;
    // A token named between the phrase and the number ("total market cap … $SOL +3%") keeps the claim.
    if (c.token && c.token.index > phraseAt && c.token.index < c.index) continue;
    c.scope = "market";
    c.token = undefined;
    if (c.kind === "change" && c.windowAssumed) c.window = "24h";
  }
}

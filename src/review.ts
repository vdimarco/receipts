// Preflight explicitly contributed public links. No paid credentials, visitor checks,
// raw post text, or automatic updates to either leaderboard.
import { Database } from "bun:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { BinanceDays, binanceReading, dayFor, GUARD_PAIR, PAIRS, type StoredDay } from "./binance-review.ts";
import { FORECAST_OR_HISTORY, TRANSIENT_LEVEL, findTokens, parseClaims, type Claim } from "./claims.ts";
import { parseHistory, PUBLIC_BASE } from "./coingecko.ts";
import { postedFromId } from "./grade.ts";
import { MAX_READS, ReviewCache } from "./review-cache.ts";
import { Ledger, realDeps, type CallRecord, type Deps } from "./ledger.ts";
import type { MarketLibrary } from "./market-library.ts";
import { publicPost } from "./public-post.ts";
import { MIN_POSTS } from "./scores.ts";
import { verify } from "./verify.ts";

export const coins = new Map(Object.entries({
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", XRP: "ripple", BNB: "binancecoin",
  DOGE: "dogecoin", HYPE: "hyperliquid", SUI: "sui", LINK: "chainlink", AVAX: "avalanche-2",
}));
const day = 86400000;
const unsupported = /\b(?:giveaway|airdrop|promo|presale|pump|mooning|positioned|coming|guaranteed|to the moon|referral|signup|join|discount|sign up|sponsored|register|leverag(?:e|ed|ing)|liquidat(?:ed?|ions?|ing)|positions?|scenario|hypothetical|example|bet|shorts?|longs?|odds|potential|stop loss|take profit)\b|[?…]|\.\.\./i;
// Scan the entire excerpt. A spot-looking opening sentence can be part of
// a forecast, a mining cost comparison or an investment exercise.
const nonspot = /\b(?:going to|gonna|towards?|wish(?:es|ed|ing)?|portfolio|asset rankings?|ranked #?\d+|says?|said|chances?|probabilit(?:y|ies)|tomorrow|this (?:week|month|quarter|year)|terminal value|cost(?:s)? to mine|mining costs?|cost of mining|to mine (?:one|a|1)\b|investment (?:exercise|scenario))\b/i;
// A dollar sign can refer to another currency. A non-USD quote needs
// a different reference series and cannot be silently graded against USD.
const otherCurrency = /[£€¥₹₩₽₺₱฿]|\b(?:MXN|CAD|AUD|NZD|HKD|SGD|TWD|ARS|CLP|COP|BRL|CNY|JPY|EUR|GBP|INR|RUB|KRW|TRY|IDR|pesos?|reais|rupees?|dólares mexicanos|Canadian dollars?|Australian dollars?)\b|\b(?:R|CA|C|AU|A|HK|NZ|S|MX)\$\d/iu;
// A listing's network label doesn't identify the asset being priced.
const networkLabel = /(?:^|[^\w-])(?:chain|blockchain|network)\s*[:：]\s*#?$/i;
// A recurring index score and current-price label can be a feed or a
// parody of one. The market comparison cannot verify the index score.
const sentimentFeed = /\bfear(?:\s+and\s+|\s*&\s*)greed\s+index\s*(?:is\b|[:：])?\s*(?:at\s+)?[-−]?\d{1,3}\b[\s\S]{0,64}?\bcurrent\s+price\s*(?:[:：]|is\b)?\s*\$\d/i;
// A chart neckline is a pattern level, even when another figure is spot.
const necklineLevel = /\bneckline(?:\s+(?:is|sits|stands))?(?:\s+(?:at|near|around|of))?\s*[:：]?\s*\$\d|\$\d+(?:,\d{3})*(?:\.\d+)?k?\s+neckline\b/i;
// A second price without a currency sign is invisible to the USD parser.
// Match a named asset's price action and a stand-alone amount, excluding
// percentages and quantities with a unit such as "hits 500 transactions".
const barePrice = /^\s+(?:just\s+)?(?:hits?|reach(?:es|ed)?|trades? at|(?:falls?|drops?|rises?|breaks?) (?:to|above|below))\s+(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?k?(?=\s*(?:USD\b|[.,;!](?!\d)|$))/i;
type AssetClaim = Claim & { token: NonNullable<Claim["token"]>; value: number };
export function eligible(text: string) {
  if (otherCurrency.test(text) || unsupported.test(text) || nonspot.test(text) || TRANSIENT_LEVEL.test(text) || FORECAST_OR_HISTORY.test(text)) return [];
  if (sentimentFeed.test(text) || necklineLevel.test(text)) return [];
  // A bare arrow is often a target. A comparison sign only defines a
  // direction on a simple untimed price, never a market-cap estimate.
  if (/[→↗↘⇒⟶➜]|[-=]>/.test(text) || /\$[\d,.]+k?\s+(?:by|before|within|in|on)\b/i.test(text)) return [];
  const parsed = parseClaims(text);
  if (!parsed.length) return [];
  if (parsed.some(c => c.token && networkLabel.test(text.slice(0, c.token.index)))) return [];
  // An earlier move cannot be checked using the price at posting time.
  if (parsed.some(c => c.kind === "price" && /^\s+mid[- ]?week\b/i.test(text.slice(c.index + c.raw.length)))) return [];
  if (findTokens(text).some(t => barePrice.test(text.slice(t.index + (t.len ?? t.ref.length))))) return [];
  if (/[<>≥≤]/.test(text)) {
    const headline = text.trim().replace(/^(?:(?:just in|breaking|now|update)\s*:\s*)/i, "");
    const m = /^[$#]?[a-z]{2,12}\s*(?:[<>]=?|[≥≤])\s*\$(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?k?(?:\s+[$#]([a-z]{2,8}))?\s*[.!]*$/i.exec(headline);
    if (!m || parsed.length !== 1 || parsed[0].kind !== "price" || parsed[0].cmp === "eq" ||
        (m[1] && m[1].toUpperCase() !== parsed[0].token?.ref)) return [];
  }
  // On high-value USD assets a lone dot followed by three digits can
  // indicate a thousands separator. Never treat an ambiguous price as a miss.
  if (parsed.some(c => c.kind === "price" && (c.token?.ref === "BTC" || c.token?.ref === "ETH") &&
      /\$[1-9]\d{0,2}\.\d{3}\b/.test(c.raw))) return [];
  const claims = parsed.filter((c): c is AssetClaim =>
    !!c.token && coins.has(c.token.ref) && c.token.kind === "ticker" && Number.isFinite(c.value) &&
    !c.scope && ["price", "market_cap", "change", "volume"].includes(c.kind) && !c.windowAssumed &&
    (c.kind !== "change" || !!c.window) && (c.kind !== "volume" || c.window === "24h"));
  if (claims.length !== parsed.length || claims.length > 12 || new Set(claims.map(c => c.token.ref)).size > 3) return [];
  return claims;
}

// Group by ISO week, retaining 31 prior days for percentage changes. Cutoffs
// are still applied independently to every post inside the shared response.
export function chartUrl(coin: string, posted: number, now: number) {
  const week = Math.floor((posted + 3 * day) / (7 * day)) * 7 * day - 3 * day;
  const from = Math.max(week - 31 * day, now - 364 * day);
  const to = Math.min(week + 7 * day, now);
  if (from > posted || posted > now) return;
  return PUBLIC_BASE + "/coins/" + coin + "/market_chart/range?vs_currency=usd&from=" +
    Math.floor(from / 1000) + "&to=" + Math.floor(to / 1000);
}

export function compare(c: AssetClaim, rec: CallRecord, date: Date) {
  const history = parseHistory(rec.response, rec, date);
  if (!history) return;
  const asset = c.token.ref;
  const v = verify(c, { ref: asset, id: coins.get(asset), history }, true);
  if (v.status !== "off" && v.status !== "checks") return;
  const actual = v.figs[0]?.v;
  if (!Number.isFinite(actual)) return;
  if (c.kind === "market_cap" || c.kind === "volume") {
    const field = c.kind === "market_cap" ? "market_caps" : "total_volumes";
    const pairs = (rec.response as Record<string, unknown>)[field];
    if (!Array.isArray(pairs) || !pairs.some(p => p?.[0] === Date.parse(history.at) && Number(p[1]) === actual)) return;
  }
  const { url, fetchedAt, responseSha256 } = rec;
  return { token: asset, kind: c.kind, cmp: c.cmp ?? "eq", window: c.window, value: c.value,
    actual, at: history.at, match: v.status === "checks", source: { url, fetchedAt, responseSha256 } };
}

export function archivedComparison(library: MarketLibrary, claim: AssetClaim, date: Date, now: number) {
  const coin = coins.get(claim.token.ref);
  if (!coin) return;
  const prior = claim.kind === "change" && claim.window ? { "24h": 24, "7d": 168, "30d": 720 }[claim.window] : 0;
  for (const rec of library.covering(coin, date.getTime(), now, prior)) {
    const result = compare(claim, rec, date);
    if (result) return result;
  }
}

type Options = {
  library?: MarketLibrary;
  path: string; signal: AbortSignal; published: Set<string>; progress: Map<string, number>;
  publishedDays?: ReadonlyMap<string, ReadonlySet<string>>;
  deps?: Deps; read?: typeof publicPost;
  /** Try Binance's public minute archive for price claims before spending a CoinGecko chart. */
  binance?: boolean;
};

export type ReviewCheck = NonNullable<ReturnType<typeof compare>> | NonNullable<ReturnType<typeof binanceReading>>;

type Suggestion = {
  id: string; handle: string; received: number;
  outcome: string | null; checked: number | null; attempts: number | null;
};

// Input order is received time then status ID. Keep that order for the oldest
// slots and use it to break ties between authors with equal progress.
function selectBatch(rows: Suggestion[], progress: Map<string, number>, publishedDays: Options["publishedDays"]) {
  const authors = new Map<string, Suggestion[]>();
  const ranked = rows.map(row => {
    const handle = row.handle.toLowerCase();
    const group = authors.get(handle) ?? [];
    const turn = group.length;
    group.push(row);
    authors.set(handle, group);
    const checked = progress.get(handle) ?? 0;
    return { handle, turn, checked: checked < MIN_POSTS ? checked : 0 };
  }).sort((a, b) => a.turn - b.turn || b.checked - a.checked);

  // A single day already gets its turn in the diverse ordering. For larger
  // samples, prefer the first post of each UTC day, regardless of upload order.
  // Only pending links count toward this scheduling estimate, never results.
  const priority: Suggestion[] = [], extras: Suggestion[] = [];
  const dayKey = new Map<Suggestion, string>();
  for (const { handle, turn } of ranked) {
    if (turn) break;
    const group = authors.get(handle)!;
    const needed = MIN_POSTS - (progress.get(handle) ?? 0);
    if (needed <= 0 || group.length < Math.max(needed, 2)) continue;
    const first = new Map<string, Suggestion>();
    for (const row of group) {
      const date = postedFromId(row.id)!.slice(0, 10);
      const key = handle + "/" + date;
      dayKey.set(row, key);
      if (row.checked !== null || publishedDays?.get(handle)?.has(date)) continue;
      const prior = first.get(key);
      if (!prior || BigInt(row.id) < BigInt(prior.id)) first.set(key, row);
    }
    if (first.size < Math.max(needed, 2)) continue;
    const daily = [...first.values()].sort((a, b) => dayKey.get(a)!.localeCompare(dayKey.get(b)!));
    // Give each qualifying author a chance to reach the minimum before
    // spending leftover priority slots on additional dates.
    priority.push(...daily.slice(0, needed));
    extras.push(...daily.slice(needed));
    authors.set(handle, daily.concat(group.filter(row => first.get(dayKey.get(row)!) !== row)));
  }
  const candidates = priority.concat(extras);
  const takenDays = new Set<string>();
  const selected = new Set<Suggestion>();
  const limit = Math.min(rows.length, MAX_READS);
  let next = 0, oldest = 0, candidate = 0;
  while (selected.size < limit) {
    let row: Suggestion | undefined;
    const slot = selected.size % 4;
    if (slot === 3) {
      while (selected.has(rows[oldest])) oldest++;
      row = rows[oldest++];
    } else if (slot === 2 && selected.size + 1 < limit) {
      while (candidate < candidates.length && takenDays.has(dayKey.get(candidates[candidate])!)) candidate++;
      if (candidate < candidates.length) row = candidates[candidate++];
    }
    // Never idle a slot when the distinct-day candidates run out.
    while (!row || selected.has(row)) {
      const { handle, turn } = ranked[next++];
      row = authors.get(handle)![turn];
    }
    selected.add(row);
    const key = dayKey.get(row);
    if (key) takenDays.add(key);
  }
  return selected;
}

export class ReviewQueue {
  private readonly db: Database;
  private readonly cache: ReviewCache;
  private readonly days?: BinanceDays;
  private running = false;
  private lastPass: { cacheHits: number; throttled: boolean; archiveReadings?: number } = { cacheHits: 0, throttled: false };
  constructor(private readonly opts: Options) {
    if (opts.binance) this.days = BinanceDays.besideInbox(opts.path);
    this.db = new Database(opts.path, { strict: true });
    this.db.exec(`
      PRAGMA busy_timeout = 1000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS preflight (
        id TEXT PRIMARY KEY, received INTEGER NOT NULL, attempts INTEGER NOT NULL,
        checked INTEGER NOT NULL, outcome TEXT NOT NULL, evidence TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS review_lease (
        singleton INTEGER PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS expire_preflight AFTER DELETE ON suggestions
        BEGIN DELETE FROM preflight WHERE id=old.id; END;
      CREATE TRIGGER IF NOT EXISTS quarantine_preflight AFTER UPDATE OF handle ON suggestions WHEN new.handle IS NULL
        BEGIN DELETE FROM preflight WHERE id=old.id; END;
    `);
    this.cache = new ReviewCache(this.db);
  }
  close() { this.db.close(); }

  private inspect(now: number) {
    const counts = { awaitingReview: 0, retrying: 0, pending: 0, unscored: 0, exhausted: 0, ignored: 0 };
    const candidates: Suggestion[] = [];
    const rows = this.db.query<Suggestion, [number]>(`
      SELECT s.id,s.handle,s.received,p.outcome,p.checked,p.attempts FROM suggestions s
      LEFT JOIN preflight p ON p.id=s.id AND p.received=s.received
      WHERE s.handle IS NOT NULL AND s.received>? ORDER BY s.received,s.id
    `).all(now - 30 * day);
    for (const row of rows) {
      if (this.opts.published.has(row.id)) counts.ignored++;
      else if (row.outcome === "review") counts.awaitingReview++;
      else if (row.outcome === "unscored") counts.unscored++;
      else if ((row.attempts ?? 0) >= 3) counts.exhausted++;
      else if (!(Date.parse(postedFromId(row.id)!) >= now - 364 * day)) counts.ignored++;
      else if (row.checked === null) {
        counts.pending++;
        candidates.push(row);
      } else {
        counts.retrying++;
        if (row.checked <= now - 3_600_000) candidates.push(row);
      }
    }
    return { counts, candidates };
  }

  counts(now = Date.now()) { return this.inspect(now).counts; }
  summary(now = Date.now()) {
    const { awaitingReview, retrying } = this.counts(now);
    return { awaitingReview, retrying };
  }

  get passMetrics() { return { ...this.lastPass }; }

  // The operator must review attribution, full context and duplicated reports.
  // Join against the live inbox so deleted or conflicting links never surface.
  results(now = Date.now()) {
    return this.db.query<{ id: string; handle: string; checked: number; outcome: string; evidence: string }, [number]>(`
      SELECT s.id,s.handle,p.checked,p.outcome,p.evidence FROM suggestions s
      JOIN preflight p ON p.id=s.id AND p.received=s.received
      WHERE s.handle IS NOT NULL AND s.received>? ORDER BY p.checked,s.id
    `).all(now - 30 * day).filter(row => !this.opts.published.has(row.id)).map(({id,handle,checked,outcome,evidence}) => ({
      url: "https://x.com/" + handle + "/status/" + id, checkedAt: new Date(checked).toISOString(),
      outcome, checks: JSON.parse(evidence),
    }));
  }

  // Explicit, operator-only recovery after a parser improvement. Reuse
  // the normal lease and rolling budgets, without editing the intake date,
  // re-enrolling withdrawals, or reopening any existing market comparison.
  async run(onlyUnscored?: readonly string[]) {
    if (this.running) return;
    // A CLI pass can overlap the hosted timer. Never read a batch twice
    // concurrently. A crash releases the lease before the next hourly pass.
    const now = (this.opts.deps ?? realDeps).now().getTime(), owner = crypto.randomUUID();
    const lease = this.db.query(`INSERT INTO review_lease(singleton,owner,expires) VALUES (1,?,?)
      ON CONFLICT(singleton) DO UPDATE SET owner=excluded.owner,expires=excluded.expires WHERE expires<=?`)
      .run(owner, now + 30 * 60_000, now);
    if (!lease.changes) return;
    this.running = true;
    try { return await this.batch(onlyUnscored); }
    finally {
      this.running = false;
      this.db.query("DELETE FROM review_lease WHERE owner=?").run(owner);
    }
  }

  private reconsider(urls: readonly string[], now: number) {
    if (!Array.isArray(urls) || !urls.length || urls.length > 25)
      throw new Error("Reconsider 1 to 25 distinct original links at a time.");
    const found = this.db.query<Suggestion, [string, string, number]>(`SELECT s.id,s.handle,s.received,p.outcome,p.checked,p.attempts
      FROM suggestions s JOIN preflight p ON p.id=s.id AND p.received=s.received
      WHERE s.id=? AND s.handle=? COLLATE NOCASE AND s.received>?
        AND p.attempts=1 AND p.outcome='unscored' AND p.evidence='[]'`);
    const seen = new Set<string>();
    return urls.map(url => {
      const m = typeof url === "string" && /^https:\/\/x\.com\/(\w{1,15})\/status\/([1-9]\d{14,19})$/.exec(url);
      const row = m && found.get(m[2], m[1], now - 30 * day);
      if (!row || seen.has(row.id) || this.opts.published.has(row.id) ||
          !(Date.parse(postedFromId(row.id)!) >= now - 364 * day))
        throw new Error("Require distinct, active, once-unscored X links with their original authors.");
      seen.add(row.id);
      return row;
    });
  }

  private async batch(onlyUnscored?: readonly string[]) {
    const { signal, progress, deps = realDeps, read = publicPost } = this.opts;
    const now = deps.now().getTime();
    this.cache.expire(now);
    const rows = onlyUnscored ? this.reconsider(onlyUnscored, now) : this.inspect(now).candidates;
    const incoming = selectBatch(rows, progress, this.opts.publishedDays);
    const sleep = (ms: number) => deps.sleep !== realDeps.sleep ? deps.sleep(ms)
      : delay(ms, undefined, { signal }).catch(e => { if (!signal.aborted) throw e; });
    // Reserve at dispatch, not at the beginning of a possibly long pass. A
    // little slack avoids losing the next hour to ordinary timer jitter.
    let slack = 120_000;
    const reserve = async (kind: "read" | "chart") => {
      if (signal.aborted) return false;
      const wait = this.cache.reserveOrWait(kind, deps.now().getTime());
      if (wait === 0) return true;
      if (wait > slack) return false;
      slack -= wait;
      await sleep(wait);
      return !signal.aborted && this.cache.reserveOrWait(kind, deps.now().getTime()) === 0;
    };
    const save = this.db.query(`INSERT INTO preflight(id,received,attempts,checked,outcome,evidence)
      SELECT id,received,1,?,?,? FROM suggestions WHERE id=? AND received=? AND handle=?
      ON CONFLICT(id) DO UPDATE SET attempts=attempts+1,checked=excluded.checked,
        outcome=excluded.outcome,evidence=excluded.evidence`);
    // A failed recheck stays unscored. Never replace another pass's newer
    // proof, even if the lease expired during a slow provider response.
    const revise = this.db.query(`UPDATE preflight SET attempts=attempts+1,checked=?,outcome=?,evidence=?
      WHERE id=? AND received=? AND attempts=1 AND outcome='unscored' AND evidence='[]'
        AND EXISTS (SELECT 1 FROM suggestions s WHERE s.id=preflight.id AND s.received=preflight.received AND s.handle=?)`);
    const charts = new Map<string, CallRecord>();
    const ledger = new Ledger({ ...deps, fetch: ((url, init) => deps.fetch(url, {
      ...init, credentials: "omit", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })) as typeof fetch });
    let considered = 0, ready = 0, requests = 0, cacheHits = 0, archiveReadings = 0, downloads = 0;
    // One verified file per pair and UTC day serves every post in this pass.
    // Missing, unpublished, failed or over-budget days fall back to CoinGecko.
    const days = new Map<string, StoredDay | undefined>();
    const archiveFetch = (url: string) => deps.fetch(url, { credentials: "omit", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
    const loadDay = async (store: BinanceDays, pair: string, date: string) => {
      const key = pair + "/" + date;
      if (days.has(key)) return days.get(key);
      const time = deps.now().getTime();
      let found = store.load(pair, date, time);
      // Binance publishes a day only after it ends. Never wait on the budget.
      if (!found && Date.parse(date) + day <= time && !signal.aborted &&
          this.cache.reserveOrWait("archive", time) === 0) {
        if (downloads++) await sleep(250);
        const got = await store.download(pair, date, archiveFetch, deps.now().getTime());
        if (typeof got !== "string") found = got;
      }
      days.set(key, found);
      return found;
    };
    const binance = async (claim: AssetClaim, posted: number) => {
      const pair = PAIRS.get(claim.token.ref);
      if (!this.days || !pair || claim.kind !== "price") return;
      const date = dayFor(posted);
      const quote = await loadDay(this.days, pair, date);
      const guard = quote && await loadDay(this.days, GUARD_PAIR, date);
      return quote && guard ? binanceReading(claim, [quote, guard], posted) : undefined;
    };
    this.days?.expire(now);
    batch: for (const row of incoming) {
      if (considered) await sleep(1250);
      if (!await reserve("read")) break;
      considered++;
      let outcome = "unscored";
      const checks: ReviewCheck[] = [];
      let stop = false;
      try {
        const post = await read("https://x.com/" + row.handle + "/status/" + row.id, (url, init) => deps.fetch(url, {
          ...init, signal: AbortSignal.any([signal, init.signal ?? AbortSignal.timeout(8000)]),
        }));
        const date = new Date(post.postedAt);
        const claims = eligible(post.text);
        for (const claim of claims) {
          const url = chartUrl(coins.get(claim.token.ref)!, date.getTime(), now);
          if (!url) continue;
          const archived = this.opts.library && archivedComparison(this.opts.library, claim, date, now);
          if (archived) {
            checks.push(archived);
            cacheHits++;
            continue;
          }
          let rec = charts.get(url);
          if (!rec) {
            rec = this.cache.get(url, now);
            if (rec) {
              cacheHits++;
              charts.set(url, rec);
            }
          }
          if (!rec) {
            // A chart already in hand costs nothing. Otherwise a decisive
            // archive reading saves one of the twelve hourly chart requests.
            const reading = await binance(claim, date.getTime());
            if (reading) {
              checks.push(reading);
              archiveReadings++;
              continue;
            }
            // An exhausted budget is not a provider failure. Leave the
            // entire post pending, including any figures already checked.
            if (requests) await sleep(3000);
            if (!await reserve("chart")) break batch;
            requests++;
            rec = await ledger.request({ kind: "coingecko", method: "GET", label: "review",
              auth: "none", url, maxAttempts: 1 });
            this.cache.put(rec, deps.now().getTime());
            charts.set(url, rec);
          }
          if (!rec.ok) { outcome = "retry"; stop = rec.status === 429; break; }
          const check = compare(claim, rec, date);
          if (check) checks.push(check);
        }
        // A post cannot reach review with a partial score. This also prevents
        // a missing comparison from turning a potential miss into a clean post.
        if (checks.length !== claims.length) checks.length = 0;
      } catch (e) {
        checks.length = 0;
        const message = e instanceof Error ? e.message : "";
        outcome = message.startsWith("This embed is incomplete") ? "unscored" : "retry";
        stop = message.startsWith("X is busy");
      }
      if (signal.aborted) return;
      if (outcome === "retry") checks.length = 0;
      else if (checks.length) outcome = "review";
      if (onlyUnscored && outcome === "retry") outcome = "unscored";
      const saved = (onlyUnscored ? revise : save).run(deps.now().getTime(), outcome, JSON.stringify(checks),
        row.id, row.received, row.handle);
      if (saved.changes && outcome === "review") ready++;
      if (stop) { this.cache.throttle(deps.now().getTime()); break; }
    }
    this.lastPass = { cacheHits, throttled: this.cache.throttled(deps.now().getTime()),
      ...(this.days ? { archiveReadings } : {}) };
    return { considered, ready, charts: requests };
  }
}

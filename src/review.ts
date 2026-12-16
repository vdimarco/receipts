// Preflight explicitly contributed public links. No paid credentials, visitor checks,
// raw post text, or automatic updates to either leaderboard.
import { Database } from "bun:sqlite";
import { FORECAST_OR_HISTORY, parseClaims, type Claim } from "./claims.ts";
import { parseHistory, PUBLIC_BASE } from "./coingecko.ts";
import { postedFromId } from "./grade.ts";
import { reviewLinks } from "./contributions.ts";
import { Ledger, realDeps, type CallRecord, type Deps } from "./ledger.ts";
import { publicPost } from "./public-post.ts";
import { verify } from "./verify.ts";

const coins = new Map(Object.entries({
  BTC: "bitcoin", ETH: "ethereum", SOL: "solana", XRP: "ripple", BNB: "binancecoin",
  DOGE: "dogecoin", HYPE: "hyperliquid", SUI: "sui", LINK: "chainlink", AVAX: "avalanche-2",
}));
const day = 86400000;
const unsupported = /\b(?:giveaway|airdrop|promo|presale|pump|mooning|positioned|coming|guaranteed|to the moon|referral|signup|join|discount|sign up|sponsored|register|leverage|liquidation|scenario|hypothetical|example|bet|shorts?|longs?|odds|potential|stop loss|take profit)\b|[?…]|\.\.\./i;
type AssetClaim = Claim & { token: NonNullable<Claim["token"]>; value: number };
function eligible(text: string) {
  if (unsupported.test(text) || FORECAST_OR_HISTORY.test(text)) return [];
  const claims = parseClaims(text).filter((c): c is AssetClaim =>
    !!c.token && coins.has(c.token.ref) && c.token.kind === "ticker" && Number.isFinite(c.value) &&
    !c.scope && ["price", "market_cap", "change", "volume"].includes(c.kind) && !c.windowAssumed &&
    (c.kind !== "change" || !!c.window) && (c.kind !== "volume" || c.window === "24h"));
  return claims.length > 12 || new Set(claims.map(c => c.token.ref)).size > 3 ? [] : claims;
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

function compare(c: AssetClaim, rec: CallRecord, date: Date) {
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

type Options = {
  path: string; signal: AbortSignal; published: Set<string>; progress: Map<string, number>;
  deps?: Deps; read?: typeof publicPost;
};

export class ReviewQueue {
  private readonly db: Database;
  private running = false;
  constructor(private readonly opts: Options) {
    this.db = new Database(opts.path, { strict: true });
    this.db.exec(`
      PRAGMA busy_timeout = 1000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS preflight (
        id TEXT PRIMARY KEY, received INTEGER NOT NULL, attempts INTEGER NOT NULL,
        checked INTEGER NOT NULL, outcome TEXT NOT NULL, evidence TEXT NOT NULL
      );
      CREATE TRIGGER IF NOT EXISTS expire_preflight AFTER DELETE ON suggestions
        BEGIN DELETE FROM preflight WHERE id=old.id; END;
      CREATE TRIGGER IF NOT EXISTS quarantine_preflight AFTER UPDATE OF handle ON suggestions WHEN new.handle IS NULL
        BEGIN DELETE FROM preflight WHERE id=old.id; END;
    `);
  }
  close() { this.db.close(); }

  summary(now = Date.now()) {
    return this.db.query<{ awaitingReview: number; retrying: number }, [number]>(`
      SELECT count(*) FILTER (WHERE outcome='review') AS awaitingReview,
        count(*) FILTER (WHERE outcome='retry' AND attempts<3) AS retrying
      FROM preflight p JOIN suggestions s ON s.id=p.id AND s.received=p.received
      WHERE s.handle IS NOT NULL AND s.received>?
    `).get(now - 30 * day)!;
  }

  // The operator must review attribution, full context and duplicated reports.
  // Join against the live inbox so deleted or conflicting links never surface.
  results(now = Date.now()) {
    return this.db.query<{ id: string; handle: string; checked: number; outcome: string; evidence: string }, [number]>(`
      SELECT s.id,s.handle,p.checked,p.outcome,p.evidence FROM suggestions s
      JOIN preflight p ON p.id=s.id AND p.received=s.received
      WHERE s.handle IS NOT NULL AND s.received>? ORDER BY p.checked,s.id
    `).all(now - 30 * day).map(({id,handle,checked,outcome,evidence}) => ({
      url: "https://x.com/" + handle + "/status/" + id, checkedAt: new Date(checked).toISOString(),
      outcome, checks: JSON.parse(evidence),
    }));
  }

  async run() {
    if (this.running) return;
    this.running = true;
    try { return await this.batch(); } finally { this.running = false; }
  }

  private async batch() {
    const { path, signal, progress, published, deps = realDeps, read = publicPost } = this.opts;
    const now = deps.now().getTime();
    const seen = new Set(this.db.query<{id: string}, [number]>(
      "SELECT id FROM preflight WHERE outcome <> 'retry' OR attempts >= 3 OR checked > ?"
    ).all(now - 3600000).map(r => r.id));
    const priority = (handle: string) => progress.get(handle.toLowerCase()) ?? 0;
    const incoming = reviewLinks(path, now).filter(p => !seen.has(p.id) && !published.has(p.id)
      && Date.parse(postedFromId(p.id)!) >= now - 364 * day)
      .sort((a,b) => priority(b.handle) - priority(a.handle)).slice(0, 60);
    const save = this.db.query(`INSERT INTO preflight(id,received,attempts,checked,outcome,evidence)
      SELECT id,received,1,?,?,? FROM suggestions WHERE id=? AND received=? AND handle=?
      ON CONFLICT(id) DO UPDATE SET attempts=attempts+1,checked=excluded.checked,
        outcome=excluded.outcome,evidence=excluded.evidence`);
    const charts = new Map<string, CallRecord>();
    const ledger = new Ledger({ ...deps, fetch: ((url, init) => deps.fetch(url, {
      ...init, credentials: "omit", redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    })) as typeof fetch });
    let considered = 0, ready = 0;
    for (const row of incoming) {
      if (signal.aborted || charts.size >= 12) break;
      if (considered++) await deps.sleep(1250);
      if (signal.aborted) break;
      let outcome = "unscored";
      const checks: NonNullable<ReturnType<typeof compare>>[] = [];
      let stop = false;
      try {
        const post = await read(row.url, (url, init) => deps.fetch(url, {
          ...init, signal: AbortSignal.any([signal, init.signal ?? AbortSignal.timeout(8000)]),
        }));
        const date = new Date(post.postedAt);
        for (const claim of eligible(post.text)) {
          const url = chartUrl(coins.get(claim.token.ref)!, date.getTime(), now);
          if (!url) continue;
          let rec = charts.get(url);
          if (!rec) {
            if (charts.size >= 12) { outcome = "retry"; break; }
            if (charts.size) await deps.sleep(3000);
            if (signal.aborted) return;
            rec = await ledger.request({ kind: "coingecko", method: "GET", label: "review",
              auth: "none", url, maxAttempts: 1 });
            charts.set(url, rec);
          }
          if (!rec.ok) { outcome = "retry"; stop = rec.status === 429; break; }
          const check = compare(claim, rec, date);
          if (check) checks.push(check);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : "";
        outcome = message.startsWith("This embed is incomplete") ? "unscored" : "retry";
        stop = message.startsWith("X is busy");
      }
      if (signal.aborted) return;
      if (outcome === "retry") checks.length = 0;
      else if (checks.length) { ready++; outcome = "review"; }
      save.run(deps.now().getTime(), outcome, JSON.stringify(checks), row.id, Date.parse(row.receivedAt), row.handle);
      if (stop) break;
    }
    return { considered, ready, charts: charts.size };
  }
}

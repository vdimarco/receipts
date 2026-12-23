// A separate, append-only board for the live worker. No post bodies or provider URLs on disk.
import { Database } from "bun:sqlite";
import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { CheckResult } from "./check.ts";
import { parseClaims, type Claim } from "./claims.ts";
import { MIN_POSTS, parseStatusUrl, wilsonLower } from "./scores.ts";
import { scoreCounts, type Status } from "./verify.ts";
import type { StreamPost } from "./x-stream.ts";

interface Totals {
  scanned: number;
  checked: number;
  held: number;
  off: number;
  ranked: number;
  accounts: number;
}
interface Account {
  authorId: string;
  handle: string;
  checked: number;
  clean: number;
  held: number;
  off: number;
}
export interface Evidence {
  kind: Claim["kind"];
  token?: string;
  claim?: number;
  observed?: number;
  observedAt?: string;
  cmp?: Claim["cmp"];
  window?: Claim["window"];
  status: Status;
  // These times describe retrieval, not necessarily the time of a market reading.
  sources: { id: number; fetchedAt: string; responseSha256: string }[];
}
interface EventRow {
  id: string;
  authorId: string;
  handle: string;
  postedAt: string;
  checkedAt: string | null;
  held: number;
  off: number;
  unknown: number;
  opinion: number;
  evidence: string;
}

function matches(post: StreamPost, url?: string): boolean {
  const parsed = parseStatusUrl(url);
  return parsed?.id === post.id && parsed.handle.toLowerCase() === post.handle.toLowerCase();
}

function evidenceFor(post: StreamPost, result: CheckResult): Evidence[] {
  const text = post.text.slice(0, 2000); // Same window as check().
  if (!matches(post, result.url) || Date.parse(result.postedAt ?? "") !== Date.parse(post.postedAt)
    || !Number.isFinite(Date.parse(result.checkedAt)) || Date.parse(result.checkedAt) < Date.parse(post.postedAt)
    || result.textSha256 !== createHash("sha256").update(text).digest("hex")) {
    throw new Error("Check does not match the stream post");
  }
  const claims = parseClaims(text);
  const counts = { checks: 0, off: 0, unknown: 0, vague: 0 };
  const sources = new Map(result.sources.map(s => [s.id, s]));
  if (claims.length !== result.verdicts.length || sources.size !== result.sources.length) throw new Error("Inconsistent check");
  const evidence = result.verdicts.map((v, i): Evidence => {
    const c = claims[i];
    if (c.kind !== v.kind || c.index !== v.index || c.anchor !== v.anchor || !Object.hasOwn(counts, v.status)) {
      throw new Error("Mismatched verdict");
    }
    counts[v.status]++;
    const refs = v.sources.flatMap(id => {
      const s = sources.get(id);
      if (!s || !Number.isSafeInteger(id) || id < 1 || s.failed || !(s.status >= 200 && s.status < 300)
        || !Number.isFinite(Date.parse(s.fetchedAt)) || !/^[0-9a-f]{64}$/.test(s.responseSha256)) return [];
      return [{ id, fetchedAt: new Date(s.fetchedAt).toISOString(), responseSha256: s.responseSha256 }];
    });
    // A context-only or untraceable number must never count toward a rank.
    const verified = !v.currentData && refs.length > 0 && refs.length === v.sources.length;
    const status = !verified && (v.status === "checks" || v.status === "off") ? "unknown" : v.status;
    return {
      kind: c.kind, token: c.token?.kind === "ticker" ? "$" + c.token.ref : undefined,
      claim: c.value, cmp: c.cmp, window: c.window, status, sources: refs,
      observed: verified && Number.isFinite(v.observed) ? v.observed : undefined,
      observedAt: verified && v.observedAt && Number.isFinite(Date.parse(v.observedAt))
        ? new Date(v.observedAt).toISOString() : undefined,
    };
  });
  for (const k of Object.keys(counts) as Status[]) {
    if (counts[k] !== result.counts[k]) throw new Error("Mismatched verdict counts");
  }
  return evidence;
}

function bounded(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("Expected a non-negative integer limit");
  return Math.min(limit, 100);
}

export class LiveStore {
  private readonly db: Database;
  private readonly append;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const db = this.db = new Database(path, { create: true, strict: true });
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS live_events (
        id TEXT PRIMARY KEY, authorId TEXT NOT NULL, handle TEXT NOT NULL, postedAt TEXT NOT NULL,
        checkedAt TEXT, held INTEGER, off INTEGER, unknown INTEGER, opinion INTEGER, evidence TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS live_accounts (
        authorId TEXT PRIMARY KEY, handle TEXT NOT NULL, lastPost TEXT NOT NULL,
        checked INTEGER, clean INTEGER, held INTEGER, off INTEGER, score REAL
      );
      CREATE INDEX IF NOT EXISTS live_ranks ON live_accounts
        (score DESC, checked DESC, handle COLLATE NOCASE, authorId) WHERE score IS NOT NULL;
      CREATE TABLE IF NOT EXISTS live_totals (
        singleton INTEGER PRIMARY KEY CHECK(singleton=1), scanned INTEGER, checked INTEGER,
        held INTEGER, off INTEGER, ranked INTEGER, accounts INTEGER
      );
      INSERT OR IGNORE INTO live_totals VALUES (1,0,0,0,0,0,0);
    `);

    const insert = db.query("INSERT INTO live_events VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING");
    const account = db.query<Account & { lastPost: string }, [string]>("SELECT * FROM live_accounts WHERE authorId=?");
    const save = db.query("INSERT OR REPLACE INTO live_accounts VALUES (?,?,?,?,?,?,?,?)");
    const update = db.query(`UPDATE live_totals SET scanned=scanned+1, checked=checked+?, held=held+?, off=off+?,
      ranked=ranked+?, accounts=accounts+? WHERE singleton=1`);
    // A crash cannot leave the event, aggregate and ranking out of sync.
    this.append = db.transaction((row: EventRow) => {
      const { id, authorId, handle, postedAt, checkedAt, held, off, unknown, opinion, evidence } = row;
      if (!insert.run(id, authorId, handle, postedAt, checkedAt, held, off, unknown, opinion, evidence).changes) return false;
      const prev = account.get(authorId);
      const delta = Number(held + off > 0);
      const checked = (prev?.checked ?? 0) + delta;
      const clean = (prev?.clean ?? 0) + Number(held > 0 && off === 0);
      const score = checked < MIN_POSTS ? null : Math.max(0, Math.round(1000 * wilsonLower(clean, checked)) / 1000);
      const older = prev && prev.lastPost > postedAt;
      save.run(authorId, older ? prev.handle : handle, older ? prev.lastPost : postedAt,
        checked, clean, (prev?.held ?? 0) + held, (prev?.off ?? 0) + off, score);
      update.run(delta, held, off, Number(checked === MIN_POSTS && delta === 1), Number(!prev));
      return true;
    });
  }

  has(id: string): boolean {
    return this.db.query("SELECT 1 FROM live_events WHERE id=?").get(id) !== null;
  }

  record(post: StreamPost, result?: CheckResult): boolean {
    if (!/^[1-9]\d{4,24}$/.test(post.id) || !/^[1-9]\d{0,24}$/.test(post.authorId)
      || !matches(post, post.url) || !Number.isFinite(Date.parse(post.postedAt))) throw new Error("Invalid stream post");
    const evidence = result ? evidenceFor(post, result) : [];
    const counts = { checks: 0, off: 0, unknown: 0, vague: 0 };
    for (const v of evidence) counts[v.status]++;
    const { held, off, unknown, opinion } = scoreCounts({ counts, verdicts: evidence });
    return this.append.immediate({
      id: post.id, authorId: post.authorId, handle: post.handle, postedAt: new Date(post.postedAt).toISOString(),
      checkedAt: result ? new Date(result.checkedAt).toISOString() : null,
      held, off, unknown, opinion, evidence: JSON.stringify(evidence),
    });
  }

  summary(): Totals {
    return this.db.query<Totals, []>("SELECT scanned, checked, held, off, ranked, accounts FROM live_totals").get()!;
  }

  leaderboard(limit = 20): (Account & { rank: number; score: number })[] {
    const rows = this.db.query<Account & { score: number }, [number]>(`
      SELECT authorId, handle, checked, clean, held, off, score FROM live_accounts WHERE score IS NOT NULL
      ORDER BY score DESC, checked DESC, handle COLLATE NOCASE, authorId LIMIT ?
    `).all(bounded(limit));
    let rank = 0;
    return rows.map((row, i) => {
      if (!i || rows[i - 1].score !== row.score) rank = i + 1;
      return { ...row, rank };
    });
  }

  recent(limit = 20) {
    return this.db.query<EventRow, [number]>("SELECT * FROM live_events ORDER BY rowid DESC LIMIT ?")
      .all(bounded(limit)).map(row => ({
        ...row, url: `https://x.com/${row.handle}/status/${row.id}`, evidence: JSON.parse(row.evidence) as Evidence[],
      }));
  }

  close(): void {
    this.db.close();
  }
}

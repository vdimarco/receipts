// Account scores: how often the numbers an X account posts hold up against CoinGecko.
// Plain counting over saved checks. Nothing here reads or writes a market number.

import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CheckResult } from "./check.ts";
import { scoreCounts } from "./verify.ts";

/** Require evidence from separate posts before putting an account in the ranking. */
export const MIN_POSTS = 10;

export interface PostRecord {
  handle: string;
  /** X status ID. */
  key: string;
  url?: string;
  postedAt?: string;
  checkedAt: string;
  hash?: string;
  held: number;
  off: number;
  /** Off marks whose figures matched CoinGecko a few hours before the post. */
  olderData: number;
  unknown: number;
  opinion: number;
  /** X showed a Community Note on this post. */
  note?: boolean;
  /** Receipt transaction on Solana, when one was written. */
  receipt?: string;
}

/** After reading scores, use the record functions below to keep the in-memory index current. */
export interface Store {
  posts: Record<string, PostRecord>;
  /** votes[postKey][voterId] = 1 (the marks look right) or -1 (they don't). */
  votes: Record<string, Record<string, 1 | -1>>;
  /** reasons[postKey][voterId] = what a reader said is wrong after a disagree vote. Kept local, never exported. */
  reasons?: Record<string, Record<string, string>>;
}

interface Totals {
  handle: string;
  posts: number;
  /** Distinct posts with at least one checked number. */
  checkedPosts: number;
  /** Checked posts with no misses. Unchecked claims never count either way. */
  cleanPosts: number;
  held: number;
  off: number;
  olderData: number;
  unknown: number;
  opinion: number;
  notes: number;
  agree: number;
  disagree: number;
  /** Written reasons from readers who disagreed. Local only; the text itself is never shown here. */
  reasons: number;
}

export interface AccountScore extends Totals {
  numbers: number;
  /** Held / (held + off). Stale numbers are off, with a separate count. */
  accuracy?: number;
  cleanRate?: number;
  ranked: boolean;
  /** Lower end of a 90% Wilson interval on the clean post rate, to 0.1 percentage points. */
  rankScore?: number;
  /** Competition rank within a particular board. Absent on individual lookups. */
  rank?: number;
  /** Feedback about the marks, independent of the account's score. */
  communityAgree?: number;
}

export const emptyStore = (): Store => ({ posts: {}, votes: {} });

const HANDLE = /^[A-Za-z0-9_]{1,15}$/;

/** "@handle" and status ID from an x.com or twitter.com status link. */
export function parseStatusUrl(url: unknown): { handle: string; id: string } | undefined {
  if (typeof url !== "string") return undefined;
  const m = url.match(/^https:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/(\d{5,25})(?:[/?#]|$)/);
  if (!m || ["i", "home", "search", "explore"].includes(m[1].toLowerCase())) return undefined;
  return { handle: m[1], id: m[2] };
}

export function validHandle(h: unknown): h is string {
  return typeof h === "string" && HANDLE.test(h);
}

const keyOf = (handle: string, id: string) => `${handle.toLowerCase()}/${id}`;

/** Use only each request's final status. A 429 followed by a successful retry is complete. */
export function hasFailedSource(result: CheckResult): boolean {
  const failed = new Set<string>();
  for (const s of result.sources) {
    const key = `${s.label}\n${s.url}`;
    if (s.failed || s.status < 200 || s.status >= 300) failed.add(key);
    else failed.delete(key);
  }
  return failed.size > 0;
}

/** Save one check under the account that posted it. Failed refreshes cannot erase stronger evidence. */
export function recordCheck(
  store: Store,
  input: { url?: string; result: CheckResult; hash?: string; receipt?: string; now?: Date },
): PostRecord | undefined {
  const s = parseStatusUrl(input.url);
  if (!s) return undefined;
  const r = input.result;
  const key = keyOf(s.handle, s.id);
  const prev = store.posts[key];
  const counts = scoreCounts(r);
  if (!counts.held && !counts.off && !counts.unknown && !counts.opinion) return undefined;
  if (prev && counts.unknown && counts.held + counts.off < prev.held + prev.off && hasFailedSource(r)) return undefined;
  const rec: PostRecord = {
    handle: s.handle,
    key: s.id,
    url: input.url,
    postedAt: r.postedAt,
    checkedAt: (input.now ?? new Date()).toISOString(),
    hash: input.hash,
    ...counts,
    note: prev?.note,
    receipt: input.receipt ?? (input.hash && input.hash === prev?.hash ? prev.receipt : undefined),
  };
  replacePost(store, key, rec);
  return rec;
}

/** X showed a Community Note on this post. */
export function recordNote(store: Store, url: unknown): boolean {
  const s = parseStatusUrl(url);
  if (!s) return false;
  const key = keyOf(s.handle, s.id);
  const prev = store.posts[key];
  if (prev?.note) return true;
  replacePost(store, key, prev
    ? { ...prev, note: true }
    : { handle: s.handle, key: s.id, url: url as string, checkedAt: new Date().toISOString(), held: 0, off: 0, olderData: 0, unknown: 0, opinion: 0, note: true });
  return true;
}

/** One vote per voter per post; a new vote replaces the old one. */
export function recordVote(store: Store, url: unknown, voter: unknown, vote: unknown): boolean {
  const s = parseStatusUrl(url);
  if (!s || typeof voter !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(voter) || (vote !== "agree" && vote !== "disagree")) return false;
  const key = keyOf(s.handle, s.id);
  const post = store.posts[key];
  if (!post || !(post.held + post.off + post.unknown + post.opinion)) return false;
  const votes = (store.votes[key] ??= {});
  const before = votes[voter];
  const after = vote === "agree" ? 1 : -1;
  if (before === after) return true;
  votes[voter] = after;
  // A reason explains a disagree vote, so it goes when the reader changes their mind.
  const reasons = store.reasons?.[key];
  const withdrawn = after === 1 && !!reasons && Object.hasOwn(reasons, voter);
  if (withdrawn) delete reasons[voter];
  const totals = indexes.get(store)?.get(s.handle.toLowerCase())?.totals;
  if (totals) {
    if (before === 1 || before === -1) totals[before === 1 ? "agree" : "disagree"]--;
    totals[after === 1 ? "agree" : "disagree"]++;
    if (withdrawn) totals.reasons--;
  }
  return true;
}

/** Optional text a reader gives after disagreeing. Only a voter who disagreed may add one. */
export function recordReason(store: Store, url: unknown, voter: unknown, reason: unknown): boolean {
  const s = parseStatusUrl(url);
  if (!s || typeof voter !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(voter)) return false;
  if (typeof reason !== "string" || !reason.trim() || reason.trim().length > 500) return false;
  const key = keyOf(s.handle, s.id);
  if (!store.posts[key] || store.votes[key]?.[voter] !== -1) return false;
  const reasons = (store.reasons ??= {});
  const byVoter = (reasons[key] ??= {});
  const isNew = !Object.hasOwn(byVoter, voter);
  byVoter[voter] = reason.trim();
  const totals = indexes.get(store)?.get(s.handle.toLowerCase())?.totals;
  if (totals && isNew) totals.reasons++;
  return true;
}

/** Lower bound of the Wilson score interval. z = 1.645 is a 90% two-sided interval. */
export function wilsonLower(successes: number, n: number, z = 1.645): number {
  if (n <= 0) return 0;
  const p = successes / n;
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}

// Build once after opening a store. Post replacements and vote changes then touch one account.
// Keep the derived data out of the saved JSON, and return snapshots rather than mutable totals.
interface IndexedAccount {
  totals: Totals;
  posts: Map<string, PostRecord>;
}
const indexes = new WeakMap<Store, Map<string, IndexedAccount>>();

function countPost(by: Map<string, IndexedAccount>, p: PostRecord, delta: 1 | -1): Totals {
  const id = p.handle.toLowerCase();
  let account = by.get(id);
  if (!account) {
    account = {
      totals: {
        handle: p.handle, posts: 0, checkedPosts: 0, cleanPosts: 0, held: 0, off: 0,
        olderData: 0, unknown: 0, opinion: 0, notes: 0, agree: 0, disagree: 0, reasons: 0,
      },
      posts: new Map(),
    };
    by.set(id, account);
  }
  const a = account.totals;
  if (delta === 1) account.posts.set(p.key, p);
  a.posts += delta;
  if (p.held + p.off > 0) {
    a.checkedPosts += delta;
    if (!p.off) a.cleanPosts += delta;
  }
  a.held += delta * p.held;
  a.off += delta * p.off;
  a.olderData += delta * p.olderData;
  a.unknown += delta * p.unknown;
  a.opinion += delta * p.opinion;
  if (p.note) a.notes += delta;
  return a;
}

function replacePost(store: Store, key: string, post: PostRecord) {
  const by = indexes.get(store);
  if (by) {
    if (store.posts[key]) countPost(by, store.posts[key], -1);
    countPost(by, post, 1);
  }
  store.posts[key] = post;
}

function indexFor(store: Store): Map<string, IndexedAccount> {
  const existing = indexes.get(store);
  if (existing) return existing;
  const by = new Map<string, IndexedAccount>();
  for (const [key, p] of Object.entries(store.posts)) {
    const a = countPost(by, p, 1);
    for (const vote of Object.values(store.votes[key] ?? {})) a[vote === 1 ? "agree" : "disagree"]++;
    a.reasons += Object.keys(store.reasons?.[key] ?? {}).length;
  }
  indexes.set(store, by);
  return by;
}

function score(a: Totals): AccountScore {
  const numbers = a.held + a.off;
  const out: AccountScore = { ...a, numbers, ranked: a.checkedPosts >= MIN_POSTS };
  if (numbers) out.accuracy = a.held / numbers;
  if (a.checkedPosts) out.cleanRate = a.cleanPosts / a.checkedPosts;
  if (out.ranked) out.rankScore = Math.max(0, Math.round(1000 * wilsonLower(a.cleanPosts, a.checkedPosts)) / 1000);
  if (a.agree + a.disagree) out.communityAgree = a.agree / (a.agree + a.disagree);
  return out;
}

export function scoreAccounts(store: Store): AccountScore[] {
  const board = Array.from(indexFor(store).values(), a => score(a.totals)).sort(
    (x, y) => (y.rankScore ?? -1) - (x.rankScore ?? -1) || y.checkedPosts - x.checkedPosts || x.handle.localeCompare(y.handle, "en"),
  );
  // Equal displayed scores share a place, e.g. 1, 1, 3. Provisional rows have no place.
  for (let i = 0; i < board.length && board[i].ranked; i++) {
    const prev = board[i - 1];
    board[i].rank = prev && prev.rankScore === board[i].rankScore ? prev.rank : i + 1;
  }
  return board;
}

export function scoreFor(store: Store, handle: string): AccountScore | undefined {
  const account = indexFor(store).get(handle.toLowerCase());
  return account && score(account.totals);
}

export function postsFor(store: Store, handle: string): PostRecord[] {
  const account = indexFor(store).get(handle.toLowerCase());
  return account ? Array.from(account.posts.values(), p => ({ ...p })) : [];
}

/** Distinguish the ranking statistic from observed accuracy, which is a percentage. */
export function rankPoints(a: AccountScore): string {
  return a.rankScore === undefined ? "–" : (a.rankScore * 100).toFixed(1);
}

/** One plain line for an account, as the extension shows it. */
export function describe(a: AccountScore): string {
  const parts = [`@${a.handle}`];
  if (!a.numbers) parts.push("No checked numbers yet");
  else {
    parts.push(`${a.held}/${a.numbers} checked ${a.numbers === 1 ? "number" : "numbers"} held up`, `${a.cleanPosts}/${a.checkedPosts} clean ${a.checkedPosts === 1 ? "post" : "posts"}`);
    const left = MIN_POSTS - a.checkedPosts;
    if (!a.ranked) parts.push(`${left} more checked ${left === 1 ? "post" : "posts"} to rank`);
  }
  if (a.olderData) parts.push(`${a.olderData} used older data`);
  if (a.notes) parts.push(`${a.notes} Community Note${a.notes === 1 ? "" : "s"}`);
  const votes = a.agree + a.disagree;
  // Votes never affect the score. Beside "No checked numbers yet" a percentage reads like one, so give only the count.
  if (votes && a.numbers) parts.push(`readers agreed with ${Math.round(a.communityAgree! * 100)}% of ${votes} ${votes === 1 ? "vote" : "votes"}`);
  else if (votes) parts.push(`${votes} reader ${votes === 1 ? "vote" : "votes"}, not scored`);
  return parts.join(" · ");
}

// ---- saved on disk, so scores outlast a server restart ----

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export function loadStore(path: string): Store {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return emptyStore();
    throw error;
  }
  // Never silently replace a corrupt file with an empty store on the next save.
  const data = JSON.parse(raw);
  const invalid = () => new Error(`Invalid score data in ${path}. Restore the file before starting Receipts.`);
  if (!isRecord(data) || !isRecord(data.posts) || ("votes" in data && !isRecord(data.votes))) throw invalid();
  const store = { posts: data.posts, votes: data.votes ?? {}, reasons: data.reasons ?? {} } as Store;
  for (const [key, p] of Object.entries(store.posts)) {
    if (!p || !validHandle(p.handle) || typeof p.checkedAt !== "string") throw invalid();
    if (typeof p.key !== "string" || !/^\d{5,25}$/.test(p.key) || key !== keyOf(p.handle, p.key)) throw invalid();
    const counts = [p.held, p.off, p.olderData, p.unknown, p.opinion];
    if (!counts.every(n => Number.isSafeInteger(n) && n >= 0) || p.olderData > p.off) throw invalid();
  }
  for (const [key, votes] of Object.entries(store.votes)) {
    if (!Object.hasOwn(store.posts, key) || !isRecord(votes) || !Object.values(votes).every(v => v === 1 || v === -1)) throw invalid();
  }
  if (!isRecord(store.reasons)) throw invalid();
  for (const [key, reasons] of Object.entries(store.reasons)) {
    if (!Object.hasOwn(store.posts, key) || !isRecord(reasons)) throw invalid();
    if (!Object.values(reasons).every(t => typeof t === "string" && t.length > 0 && t.length <= 500)) throw invalid();
  }
  return store;
}

export function saveStore(path: string, store: Store): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(store));
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

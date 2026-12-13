// Account scores: how often the numbers an X account posts hold up against CoinGecko.
// Plain counting over saved checks. Nothing here reads or writes a market number.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { CheckResult } from "./check.ts";

/** A checked number needs this many siblings before an account is ranked: one bad post should not sink anyone. */
export const MIN_NUMBERS = 5;
/** A number that matched CoinGecko a few hours before the post counts as this much of a miss. */
export const OLDER_DATA_WEIGHT = 0.5;
/** Each Community Note shown on one of the account's posts lowers the rank score by this much. */
export const NOTE_PENALTY = 0.05;

export interface PostRecord {
  handle: string;
  /** X status ID, or the text hash when there is no status link. */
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

export interface Store {
  posts: Record<string, PostRecord>;
  /** votes[postKey][voterId] = 1 (the marks look right) or -1 (they don't). */
  votes: Record<string, Record<string, 1 | -1>>;
}

export interface AccountScore {
  handle: string;
  posts: number;
  /** Checked numbers: held plus off. */
  numbers: number;
  held: number;
  off: number;
  olderData: number;
  /** Share of checked numbers that held up, with older-data misses counted as half a miss. */
  accuracy?: number;
  /** Lower bound of the 90% Wilson interval on accuracy: a small sample cannot rank high by luck. */
  rankScore?: number;
  notes: number;
  agree: number;
  disagree: number;
  /** Share of community votes that agreed with the marks on this account's posts. */
  communityAgree?: number;
  ranked: boolean;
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

/** Save one check under the account that posted it. Checking the same post again replaces its record. */
export function recordCheck(
  store: Store,
  input: { url?: string; result: CheckResult; hash?: string; receipt?: string; now?: Date },
): PostRecord | undefined {
  const s = parseStatusUrl(input.url);
  if (!s) return undefined;
  const r = input.result;
  const key = keyOf(s.handle, s.id);
  const prev = store.posts[key];
  const rec: PostRecord = {
    handle: s.handle,
    key: s.id,
    url: input.url,
    postedAt: r.postedAt,
    checkedAt: (input.now ?? new Date()).toISOString(),
    hash: input.hash,
    held: r.counts.checks,
    off: r.counts.off,
    olderData: r.verdicts.filter((v) => v.status === "off" && v.olderData).length,
    unknown: r.counts.unknown,
    opinion: r.counts.vague,
    note: prev?.note,
    receipt: input.receipt ?? prev?.receipt,
  };
  store.posts[key] = rec;
  return rec;
}

/** X showed a Community Note on this post. */
export function recordNote(store: Store, url: unknown): boolean {
  const s = parseStatusUrl(url);
  if (!s) return false;
  const key = keyOf(s.handle, s.id);
  const prev = store.posts[key];
  store.posts[key] = prev
    ? { ...prev, note: true }
    : { handle: s.handle, key: s.id, url: url as string, checkedAt: new Date().toISOString(), held: 0, off: 0, olderData: 0, unknown: 0, opinion: 0, note: true };
  return true;
}

/** One vote per voter per post; a new vote replaces the old one. */
export function recordVote(store: Store, url: unknown, voter: unknown, vote: unknown): boolean {
  const s = parseStatusUrl(url);
  if (!s || typeof voter !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(voter) || (vote !== "agree" && vote !== "disagree")) return false;
  const key = keyOf(s.handle, s.id);
  if (!store.posts[key]) return false; // only posts Receipts has checked can be voted on
  (store.votes[key] ??= {})[voter] = vote === "agree" ? 1 : -1;
  return true;
}

/** Lower bound of the Wilson score interval. z = 1.645 is a 90% two-sided interval. */
export function wilsonLower(successes: number, n: number, z = 1.645): number {
  if (n <= 0) return 0;
  const p = successes / n;
  const z2 = z * z;
  return (p + z2 / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
}

export function scoreAccounts(store: Store): AccountScore[] {
  const by = new Map<string, AccountScore>();
  for (const [key, p] of Object.entries(store.posts)) {
    const id = p.handle.toLowerCase();
    const a =
      by.get(id) ??
      ({ handle: p.handle, posts: 0, numbers: 0, held: 0, off: 0, olderData: 0, notes: 0, agree: 0, disagree: 0, ranked: false } as AccountScore);
    a.posts++;
    a.held += p.held;
    a.off += p.off;
    a.olderData += p.olderData;
    if (p.note) a.notes++;
    for (const v of Object.values(store.votes[key] ?? {})) v === 1 ? a.agree++ : a.disagree++;
    by.set(id, a);
  }
  for (const a of by.values()) {
    a.numbers = a.held + a.off;
    // An older-data miss is half a miss: the figure was true, just hours stale.
    const misses = a.off - a.olderData * (1 - OLDER_DATA_WEIGHT);
    const n = a.held + misses;
    if (n > 0) a.accuracy = a.held / n;
    a.ranked = a.numbers >= MIN_NUMBERS;
    if (a.ranked) a.rankScore = Math.max(0, wilsonLower(a.held, n) - NOTE_PENALTY * a.notes);
    if (a.agree + a.disagree > 0) a.communityAgree = a.agree / (a.agree + a.disagree);
  }
  return [...by.values()].sort(
    (x, y) => Number(y.ranked) - Number(x.ranked) || (y.rankScore ?? 0) - (x.rankScore ?? 0) || y.numbers - x.numbers || x.handle.localeCompare(y.handle),
  );
}

export function scoreFor(store: Store, handle: string): AccountScore | undefined {
  return scoreAccounts(store).find((a) => a.handle.toLowerCase() === handle.toLowerCase());
}

/** One plain line for an account, as the extension shows it. */
export function describe(a: AccountScore): string {
  const parts: string[] = [];
  if (!a.numbers) parts.push(`@${a.handle}: no checked numbers yet`);
  else if (!a.ranked) parts.push(`@${a.handle}: ${a.held} of ${a.numbers} checked numbers held up, not enough to rank yet (needs ${MIN_NUMBERS})`);
  else parts.push(`@${a.handle}: ${Math.round(a.accuracy! * 100)}% of ${a.numbers} checked numbers held up across ${a.posts} post${a.posts === 1 ? "" : "s"}`);
  if (a.olderData) parts.push(`${a.olderData} used older data`);
  if (a.notes) parts.push(`${a.notes} Community Note${a.notes === 1 ? "" : "s"}`);
  if (a.communityAgree !== undefined) parts.push(`readers agreed with ${Math.round(a.communityAgree * 100)}% of ${a.agree + a.disagree} votes`);
  return parts.join(" · ");
}

// ---- saved on disk, so scores outlast a server restart ----

export function loadStore(path: string): Store {
  try {
    if (!existsSync(path)) return emptyStore();
    const s = JSON.parse(readFileSync(path, "utf8"));
    return { posts: s.posts ?? {}, votes: s.votes ?? {} };
  } catch {
    return emptyStore();
  }
}

export function saveStore(path: string, store: Store): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(store, null, 1));
  renameSync(tmp, path);
}

// One ranking per publication window. Search and presentation order cannot award a new rank.
import {
  describe, emptyStore, postsFor, scoreAccounts, scoreFor, validHandle,
  type AccountScore, type PostRecord, type Store,
} from "./scores.ts";

const statuses = ["all", "ranked", "qualifying", "unchecked", "misses"] as const;
const sorts = ["rank", "checked", "accuracy", "misses", "handle"] as const;
const postFilters = ["checked", "misses", "all"] as const;

type Sort = typeof sorts[number];
type Page = { days: number; offset: number; limit: number };
type BoardQuery = Page & { kind: "board"; q: string; status: typeof statuses[number]; sort: Sort };
type AccountQuery = Page & { kind: "account"; handle: string; posts: boolean; postFilter: typeof postFilters[number] };

export function recordQuery(params: URLSearchParams, isAccount: boolean): BoardQuery | AccountQuery | { error: string } {
  const offset = params.get("offset") ?? "0";
  const limit = params.get("limit") ?? (isAccount ? "10" : "50");
  const days = params.get("days") ?? "0";
  if (!/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)) ||
      !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100) {
    return { error: "offset must be nonnegative and limit must be 1–100" };
  }
  if (!["0", "7", "30", "90"].includes(days)) return { error: "days must be 0, 7, 30 or 90" };
  const page = { offset: Number(offset), limit: Number(limit), days: Number(days) };
  if (isAccount) {
    const handle = params.get("handle");
    if (!validHandle(handle)) return { error: "bad handle" };
    const posts = params.get("posts") ?? "0";
    if (posts !== "0" && posts !== "1") return { error: "posts must be 0 or 1" };
    const postFilter = postFilters.find(v => v === (params.get("postFilter") ?? "checked"));
    if (!postFilter) return { error: "bad postFilter" };
    return { kind: "account", ...page, handle, posts: posts === "1", postFilter };
  }
  const q = (params.get("q") ?? "").trim().replace(/^@/, "").toLowerCase();
  const status = statuses.find(v => v === (params.get("status") ?? "all"));
  const sort = sorts.find(v => v === (params.get("sort") ?? "rank"));
  if (!status || !sort) return { error: "bad status or sort" };
  return { kind: "board", ...page, q, status, sort };
}

// The subset is read-only and short-lived. Keep votes and notes attached to the same posts.
// A rolling window can change without any writes, so track the very next membership change.
function publicationWindow(store: Store, days: number, now: number, handle?: string) {
  if (!days) return { store, expires: Infinity };
  const subset = emptyStore();
  const span = days * 86_400_000;
  let expires = Infinity;
  function visit(key: string, post: PostRecord) {
    if (!post.postedAt) return;
    const time = Date.parse(post.postedAt);
    if (!Number.isFinite(time) || time < now - span) return;
    if (time > now) {
      expires = Math.min(expires, time);
      return;
    }
    expires = Math.min(expires, time + span + 1); // Both endpoints are inclusive.
    subset.posts[key] = post;
    if (store.votes[key]) subset.votes[key] = store.votes[key];
  }
  if (handle) {
    for (const post of postsFor(store, handle)) visit(handle.toLowerCase() + "/" + post.key, post);
  } else {
    for (const key in store.posts) visit(key, store.posts[key]);
  }
  return { store: subset, expires };
}

const stage = (a: AccountScore) => a.ranked ? "ranked" : a.checkedPosts ? "qualifying" : "unchecked";

function snapshot(store: Store, days: number, now: number) {
  const window = publicationWindow(store, days, now);
  const accounts = scoreAccounts(window.store);
  const summary = { accounts: accounts.length, ranked: 0, checkedPosts: 0, numbers: 0 };
  const counts = { ranked: 0, qualifying: 0, unchecked: 0, misses: 0 };
  for (const a of accounts) {
    counts[stage(a)]++;
    if (a.off) counts.misses++;
    summary.checkedPosts += a.checkedPosts;
    summary.numbers += a.numbers;
  }
  summary.ranked = counts.ranked;
  const orders = new Map<Sort, AccountScore[]>([["rank", accounts]]);
  return { summary, counts, orders, created: now, expires: window.expires };
}

const by = {
  checked: (a, b) => b.checkedPosts - a.checkedPosts,
  accuracy: (a, b) => (b.accuracy ?? -1) - (a.accuracy ?? -1),
  misses: (a, b) => b.off - a.off,
  handle: (a, b) => a.handle.localeCompare(b.handle, "en"),
} satisfies Record<Exclude<Sort, "rank">, (a: AccountScore, b: AccountScore) => number>;

// A reader lives for one version of a store. Cache only four windows and five orderings,
// never individual searches or pages. Stable sorts keep the original rank order on ties.
export function boardReader(store: Store) {
  const windows = new Map<number, ReturnType<typeof snapshot>>();
  return ({ days, offset, limit, q, status, sort }: BoardQuery, now: number) => {
    let data = windows.get(days);
    if (!data || now < data.created || now >= data.expires) {
      data = snapshot(store, days, now);
      windows.set(days, data);
    }
    const { orders, summary, counts } = data;
    if (sort !== "rank" && !orders.has(sort)) orders.set(sort, [...orders.get("rank")!].sort(by[sort]));
    const accounts = orders.get(sort)!;
    const filtered = !q && status === "all" ? accounts : accounts.filter(a =>
      (!q || a.handle.toLowerCase().includes(q)) &&
      (status === "all" || (status === "misses" ? a.off > 0 : stage(a) === status)));
    return {
      days, offset, limit, status, sort, summary, counts, total: filtered.length,
      accounts: filtered.slice(offset, offset + limit).map(a => ({ ...a, line: describe(a) })),
    };
  };
}

export function account(store: Store, handle: string) {
  const a = scoreFor(store, handle);
  return a ? { ...a, line: describe(a) } : { handle, line: `@${handle}: no checked numbers yet` };
}

export function readAccount(store: Store, query: AccountQuery, now: number) {
  const { handle, days, offset, limit, postFilter } = query;
  const window = publicationWindow(store, days, now, handle);
  const data = account(window.store, handle);
  if (!query.posts) return data;
  const posts = postsFor(window.store, handle)
    .filter(p => postFilter === "all" || (postFilter === "misses" ? p.off > 0 : p.held + p.off > 0))
    .sort((x, y) => y.checkedAt.localeCompare(x.checkedAt) || y.key.localeCompare(x.key));
  const recent = posts.slice(offset, offset + limit).map(p => ({
    url: `https://x.com/${p.handle}/status/${p.key}`, held: p.held, off: p.off, olderData: p.olderData,
    postedAt: p.postedAt, checkedAt: p.checkedAt, unknown: p.unknown, opinion: p.opinion,
  }));
  return { ...data, days, offset, limit, postFilter, recentTotal: posts.length, recent };
}

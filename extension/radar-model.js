// URLs identify leads only. They do not establish who wrote a post or affect scores.
(() => {
  const reserved = new Set(["i", "home", "search", "explore", "messages", "notifications", "settings",
    "compose", "login", "logout", "signup", "bookmarks", "hashtag", "intent", "account", "share", "tos", "privacy"]);
  const profile = /^https:\/\/x\.com\/([A-Za-z0-9_]{1,15})$/;
  const status = /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\/([1-9]\d{14,19})\/?(?:[?#][^\s]*)?$/;

  function entry(url, seenAt) {
    if (typeof url !== "string" || url.length > 2048 || typeof seenAt !== "string") return;
    const match = status.exec(url) || profile.exec(url);
    if (!match || reserved.has(match[1].toLowerCase())) return;
    const [, handle, id = null] = match;
    const when = Date.parse(seenAt);
    if (!Number.isFinite(when) || (id && Number((BigInt(id) >> 22n) + 1288834974657n) > when)) return;
    const canonical = "https://x.com/" + handle + (id ? "/status/" + id : "");
    return { handle, id, url: canonical, seenAt: new Date(when).toISOString() };
  }

  function newest(a, b) {
    const left = a.id ?? "", right = b.id ?? "";
    return b.seenAt.localeCompare(a.seenAt) || right.length - left.length || right.localeCompare(left) ||
      a.handle.localeCompare(b.handle);
  }

  const capacity = 2000;
  function merge(previous, urls, roster, nowIso, snapshot, includeTracked = false, limit = capacity) {
    const known = new Set(roster.map(h => h.toLowerCase()));
    const published = new Set(snapshot?.ids);
    const unranked = new Set(snapshot?.accounts.filter(a => a.checked < snapshot.minimum).map(a => a.handle.toLowerCase()));
    const savedIds = new Set();
    const byId = new Map(), profiles = new Map();
    function add(row) {
      if (!row) return;
      if (!row.id) {
        const key = row.handle.toLowerCase();
        const previous = profiles.get(key);
        if (!previous || row.seenAt < previous.seenAt) profiles.set(key, row);
        return;
      }
      const old = byId.get(row.id);
      // Quarantine ambiguous IDs for this merge, including conflicts with a
      // tracked author. Never pick the first or last of two different authors.
      if (old === null || (old && old.handle.toLowerCase() !== row.handle.toLowerCase())) {
        byId.set(row.id, null);
      } else if (!old || row.seenAt < old.seenAt) {
        byId.set(row.id, row);
      }
    }
    for (const saved of Array.isArray(previous) ? previous : []) {
      const row = entry(saved?.url, saved?.seenAt);
      if (row && row.id === saved.id && typeof saved.handle === "string" && row.handle.toLowerCase() === saved.handle.toLowerCase()) {
        add(row);
        if (row.id) savedIds.add(row.id);
      }
    }
    for (const url of urls) add(entry(url, nowIso));
    // Radar can expose only the author's profile until a result is opened.
    // Once a status is available, keep just its evidence for this author.
    // Never assign a published ID to a new author. Known profiles already
    // exist on the watchlist, so keep only additional unranked status links.
    // Switching capture off leaves explicitly saved links intact.
    const posts = [...byId.values()].filter(row => {
      if (!row || published.has(row.id)) return false;
      const key = row.handle.toLowerCase();
      return !known.has(key) || (unranked.has(key) && (includeTracked || savedIds.has(row.id)));
    });
    for (const post of posts) profiles.delete(post.handle.toLowerCase());
    for (const [key, row] of profiles) if (!known.has(key)) posts.push(row);
    return posts.sort(newest).slice(0, limit);
  }

  function group(rows) {
    const accounts = new Map();
    for (const row of merge(rows, [], [])) {
      const key = row.handle.toLowerCase();
      if (!accounts.has(key)) accounts.set(key, { handle: row.handle, posts: [], seenAt: row.seenAt });
      if (row.id) accounts.get(key).posts.push(row);
    }
    return [...accounts.values()].sort((a, b) => b.posts.length - a.posts.length || b.seenAt.localeCompare(a.seenAt));
  }

  function lists(rows, roster, snapshot) {
    // Reconcile old local storage on extension updates before showing/exporting
    // links. The snapshot alone determines progress, never local post counts.
    const saved = merge(rows, [], roster, undefined, snapshot);
    const groups = group(saved);
    const known = new Set(roster.map(h => h.toLowerCase()));
    const discovery = groups.filter(a => !known.has(a.handle.toLowerCase()));
    const byHandle = new Map(groups.map(g => [g.handle.toLowerCase(), g.posts]));
    const watchlist = snapshot.accounts.filter(a => a.checked < snapshot.minimum).map(a => ({
      ...a, posts: byHandle.get(a.handle.toLowerCase()) ?? [],
      needed: snapshot.minimum - a.checked,
    })).sort((a, b) => a.needed - b.needed || a.archive - b.archive ||
      (b.followers ?? 0) - (a.followers ?? 0) || a.handle.localeCompare(b.handle));
    return { saved, groups, discovery, watchlist };
  }

  const day = 86400000;
  const publishedAt = id => Number((BigInt(id) >> 22n) + 1288834974657n);
  // Operate on reconciled lists. No outcome data, no change to saved links,
  // and no second chance for a more favorable report later on the same day.
  function newDates(groups, snapshot, now = Date.now()) {
    const covered = new Map(snapshot.days);
    return groups.flatMap(group => {
      const reserved = new Set(covered.get(group.handle.toLowerCase()));
      const first = new Map();
      for (const post of group.posts) {
        const at = publishedAt(post.id);
        if (at > now || at < now - 364 * day) continue;
        const date = new Date(at).toISOString().slice(0, 10);
        if (reserved.has(date)) continue;
        const prior = first.get(date);
        if (!prior || BigInt(post.id) < BigInt(prior.id)) first.set(date, post);
      }
      if (!first.size) return [];
      return [{ ...group, posts: [...first.values()].sort(newest) }];
    });
  }

  // Search suggestions only. A person chooses when and where to run a query.
  function searchPlan(groups, page, period, now = Date.now()) {
    const start = page * 5;
    const block = groups.slice(start, start + 5);
    const end = Math.floor(now / day) - period * 28;
    const date = n => new Date(n * day).toISOString().slice(0, 10);
    const authors = block.map(a => "from:" + a.handle).join(" OR ");
    return {
      first: start + 1, last: start + block.length, since: date(end - 28), through: date(end - 1),
      query: "(" + authors + ") (BTC OR ETH OR SOL OR XRP OR BNB OR DOGE OR $HYPE OR SUI OR $LINK OR AVAX OR Bitcoin OR Ethereum OR Solana OR Dogecoin OR Chainlink OR Avalanche)" +
        " since:" + date(end - 28) + " until:" + date(end) + " -filter:retweets",
    };
  }

  globalThis.ReceiptsRadar = { capacity, merge, group, lists, publishedAt, newDates, searchPlan };
})();

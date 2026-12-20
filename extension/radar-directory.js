// A directory row is a local search lead only. It is never a post or a vote.
(() => {
  "use strict";
  const columns = ["handle", "collection", "followers", "measured", "lastPost", "postsPerWeek",
    "niches", "profile", "manualSearch", "credit", "source"];
  const reserved = new Set(["i", "home", "search", "explore", "messages", "notifications", "settings",
    "compose", "login", "logout", "signup", "bookmarks", "hashtag", "intent", "account", "share", "tos", "privacy"]);
  const source = "Data: TopKOLs, https://topkols.com";
  const limit = 2 * 1024 * 1024;
  const maxAge = 30 * 86400000;

  // Quoted fields may contain inserted commas, escaped quotes and newlines.
  // Reject a broken file as a whole, without echoing its contents.
  function records(text) {
    const invalid = () => { throw new Error("Choose an unmodified Account-prospects.csv file."); };
    if (typeof text !== "string" || !text) invalid();
    if (text.length > limit || new TextEncoder().encode(text).length > limit) {
      throw new Error("Choose a directory up to 2 MiB.");
    }
    let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const rows = [];
    let row = [];
    for (;;) {
      if (row.length >= columns.length) invalid();
      if (text[i] === '"') {
        const start = ++i;
        for (;;) {
          i = text.indexOf('"', i);
          if (i < 0) invalid();
          if (text[i + 1] !== '"') break;
          i += 2;
        }
        row.push(text.slice(start, i++).replaceAll('""', '"'));
      } else {
        const start = i;
        while (i < text.length && !',"\r\n'.includes(text[i])) i++;
        row.push(text.slice(start, i));
      }
      const sep = text[i++];
      if (sep === ",") continue;
      if (sep !== undefined && sep !== "\n" && sep !== "\r") invalid();
      if (sep === "\r" && text[i] === "\n") i++;
      if (row.length !== columns.length) invalid();
      if (!rows.length && row.some((v, n) => v !== columns[n])) invalid();
      rows.push(row);
      if (rows.length > 5001) throw new Error("Choose a directory with up to 5,000 accounts.");
      if (i >= text.length) return rows.slice(1);
      row = [];
    }
  }

  function stamp(value) {
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return;
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) return;
    const iso = new Date(ms).toISOString();
    if (iso === value || iso.replace(".000Z", "Z") === value) return ms;
  }

  function read(text, now = Date.now()) {
    if (!Number.isSafeInteger(now)) throw new Error("Invalid directory reference time.");
    const stats = { total: 0, accepted: 0, duplicate: 0, conflict: 0, stale: 0, invalid: 0 };
    const groups = new Map(), rows = [];
    for (const fields of records(text)) {
      stats.total++;
      const handle = fields[0], key = handle.toLowerCase();
      if (!/^[A-Za-z0-9_]{1,15}$/.test(handle) || reserved.has(key)) {
        stats.invalid++;
        continue;
      }
      // Never pick a winner between conflicting observations, even when
      // one would fail the age or attribution checks below. Ignore manualSearch.
      const prior = groups.get(key);
      if (prior) {
        prior.count++;
        if (fields.some((v, n) => n !== 0 && n !== 8 && v !== prior.fields[n])) prior.conflict = true;
      } else groups.set(key, { fields, count: 1, conflict: false });
    }
    for (const [key, { fields, count, conflict }] of groups) {
      if (conflict) { stats.conflict += count; continue; }
      const [handle, collection, number, observed, last, frequency, niches, url, , citation, origin] = fields;
      const followers = Number(number), measured = stamp(observed), lastPost = stamp(last);
      const profile = "https://topkols.com/kol/" + key;
      if ((collection !== "priority" && collection !== "explore") ||
          !/^[1-9]\d{5,15}$/.test(number) || !Number.isSafeInteger(followers) || followers < 100000 ||
          measured === undefined || lastPost === undefined ||
          (frequency && (!/^\d+(?:\.\d+)?$/.test(frequency) || !Number.isFinite(Number(frequency)))) ||
          (niches && !/^[a-z0-9_-]+(?: [a-z0-9_-]+)*$/.test(niches)) ||
          origin !== source || url !== profile || citation !== "Data: TopKOLs, " + profile) {
        stats.invalid += count;
        continue;
      }
      if ([measured, lastPost].some(t => t > now || now - t > maxAge)) {
        stats.stale += count;
        continue;
      }
      stats.duplicate += count - 1;
      rows.push({ handle, collection, followers, measured: new Date(measured).toISOString(),
        lastPost: new Date(lastPost).toISOString(), profile, credit: "Data: TopKOLs, " + profile });
    }
    stats.accepted = rows.length;
    return { rows, stats };
  }

  globalThis.ReceiptsDirectory = Object.freeze({ read });
})();

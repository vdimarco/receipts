// Local candidate selection only. Neither the supplied handle nor the archive
// proves authorship, completeness or public visibility. Recheck each original.
(() => {
  "use strict";
  const names = new Map(Object.entries({ bitcoin: "BTC", ethereum: "ETH", ether: "ETH", solana: "SOL",
    dogecoin: "DOGE", ripple: "XRP", avalanche: "AVAX", chainlink: "LINK" }));
  const tickers = new Set(["BTC", "ETH", "SOL", "XRP", "BNB", "DOGE", "HYPE", "SUI", "LINK", "AVAX"]);
  const units = new Map([["", 1], ["k", 1e3], ["m", 1e6], ["million", 1e6], ["b", 1e9],
    ["billion", 1e9], ["t", 1e12], ["trillion", 1e12]]);
  const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
  const validId = x => typeof x === "string" && /^[1-9]\d{14,19}$/.test(x);
  const timeOf = id => Number((BigInt(id) >> 22n) + 1288834974657n);
  const blank = x => x === undefined || x === null || x === false || x === "false" || (Array.isArray(x) && !x.length);

  function entries(source) {
    const invalid = () => { throw new Error("Expected an X tweets.js file or its JSON array of tweet records."); };
    if (typeof source !== "string") invalid();
    let text = source.trim().replace(/^window\.YTD\.tweets\.part(?:0|[1-9]\d*)\s*=\s*/, "");
    if (text.endsWith(";")) text = text.slice(0, -1).trimEnd();
    if (!text.startsWith("[") || !text.endsWith("]")) invalid();
    let rows;
    try { rows = JSON.parse(text); } catch { invalid(); }
    if (!Array.isArray(rows) || !rows.every(row => object(row) && Object.keys(row).length === 1 && object(row.tweet))) invalid();
    return rows;
  }

  function createdAt(s) {
    if (typeof s !== "string" || s.length > 40) return NaN;
    const m = /^([A-Z][a-z]{2}) ([A-Z][a-z]{2}) (\d\d) (\d\d:\d\d:\d\d) \+0000 (\d{4})$/.exec(s);
    if (m) {
      const utc = m[1] + ", " + m[3] + " " + m[2] + " " + m[5] + " " + m[4] + " GMT";
      const ms = Date.parse(utc);
      return new Date(ms).toUTCString() === utc ? ms : NaN;
    }
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(s)) return NaN;
    const ms = Date.parse(s);
    const iso = s.length === 20 ? s.slice(0, -1) + ".000Z" : s;
    return Number.isFinite(ms) && new Date(ms).toISOString() === iso ? ms : NaN;
  }

  // Require the entire headline, not a spot-shaped prefix followed by a
  // promotion, another claim, a conditional, a different currency or a link.
  function level(raw) {
    if (typeof raw !== "string" || raw.length > 280) return;
    const text = raw.trim().replace(/\s+/g, " ").replace(/^(?:🚨|📈|📉|⚡️?|🔴|🟢) ?/u, "")
      .replace(/^(?:just in|breaking(?: news)?|update|now|alert|price alert): /i, "");
    const m = /^([$#]?)([a-z]{2,12})(?: \([$#]?([A-Z]{2,6})\))?(?=[: ])([^$]*)\$((?:[1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*)(?:\.\d{1,12})?)( ?(?:million|billion|trillion|[mbt])|k)?(?: USD)?[.!]?$/i.exec(text);
    if (!m || !m[4].endsWith(" ")) return;
    const asset = names.get(m[2].toLowerCase()) ?? (m[1] === "$" ? m[2].toUpperCase() : m[2]);
    if (!tickers.has(asset) || (m[1] === "$" && asset !== m[2].toUpperCase()) || (m[3] && m[3] !== asset)) return;
    const phrase = m[4].trim().toLowerCase().replace(/:$/, "");
    const cap = /^market cap(?: is)?(?: now| currently)?(?: at)?$/.test(phrase);
    const unit = (m[6] || "").trim().toLowerCase();
    // An asset next to a number alone may be a target, joke or label.
    // Require a literal price report or an explicit current comparison.
    const price = /^(?:(?:spot )?price(?: is)?|is|is now|now|currently|hits|just hit|rises to|falls to|drops to|jumps to|surges to|reclaims|surpasses|breaks)$/.test(phrase) ||
      /^(?:(?:spot )?price )?(?:is )?(?:(?:now|currently|back) )?(?:(?:trades|trading) )?(?:at|above|below|over|under)$/.test(phrase) ||
      /^(?:(?:falls|drops|dips|just dropped|slips) (?:below|under)|(?:rises|climbs|surges) (?:above|over)|(?:breaks|just broke) (?:above|below))$/.test(phrase);
    if (!cap && (!price || (unit && unit !== "k"))) return;
    // A period can group thousands on BTC and ETH, or an unscaled
    // capitalization. Preserve fractional quotes and scaled cap reports.
    if (/^[1-9]\d{0,2}\.\d{3}$/.test(m[5]) &&
        (cap ? !unit : asset === "BTC" || asset === "ETH")) return;
    const value = Number(m[5].replaceAll(",", "")) * units.get(unit);
    if (!(value > 0 && value <= Number.MAX_SAFE_INTEGER)) return;
    return asset + (cap ? "/cap/" : "/price/") + value;
  }

  // level() has already checked the entire text, including any ticker in
  // parentheses. X can also describe those same tags in its entity metadata.
  function assetTags(text, tags) {
    if (!Array.isArray(tags)) return false;
    const matches = [...text.matchAll(/#[A-Za-z]+/g)];
    if (matches.length !== tags.length) return false;
    return matches.every((m, i) => {
      const tag = tags[i];
      if (!object(tag) || tag.text !== m[0].slice(1) || !Array.isArray(tag.indices) ||
          tag.indices.length !== 2 || Object.keys(tag).some(k => k !== "text" && k !== "indices")) return false;
      // X exports use both integer and decimal-string indices. A leading
      // emoji changes the offset between Unicode code points and UTF-16.
      const at = n => tag.indices.every((x, j) => {
        const index = n + j * m[0].length;
        return x === index || x === String(index);
      });
      return at(m.index) || at(Array.from(text.slice(0, m.index)).length);
    });
  }

  function standalone(t, handle) {
    if (t.text !== undefined && t.text !== t.full_text) return false;
    if (t.display_text_range !== undefined) {
      const range = t.display_text_range;
      if (!Array.isArray(range) || range.length !== 2 || (range[0] !== "0" && range[0] !== 0) ||
          !(Number.isSafeInteger(range[1]) || (typeof range[1] === "string" && /^[1-9]\d{0,2}$/.test(range[1]))) ||
          ![t.full_text.length, Array.from(t.full_text).length].includes(Number(range[1]))) return false;
    }
    for (const author of [t, t.user, t.author]) {
      if (author === undefined) continue;
      if (typeof author === "string") {
        if (author.replace(/^@/, "").toLowerCase() !== handle) return false;
        continue;
      }
      if (!object(author) || ["protected", "is_protected", "withheld", "withheld_in_countries", "is_private", "private"]
        .some(key => !blank(author[key]))) return false;
      const bylines = [author.screen_name, author.username, author.handle, author.author_handle, author.author_username, author.author_screen_name]
        .filter(x => x !== undefined);
      if (author !== t && !bylines.length) return false;
      if (bylines.some(x => typeof x !== "string" || x.replace(/^@/, "").toLowerCase() !== handle)) return false;
    }
    // Unedited tweets can still have an "initial" edit record.
    if (t.edit_info !== undefined) {
      const ids = t.edit_info?.initial?.editTweetIds;
      if (t.edit_info?.edit || !Array.isArray(ids) || ids.length !== 1 || ids[0] !== (t.id_str ?? t.id)) return false;
    }
    for (const [key, value] of Object.entries(t)) {
      if (key !== "edit_info" && /^(?:in_reply_to|quoted_status|retweeted_status|edit_|promoted|withheld|community_|note_tweet|media_|video_|photo_)/.test(key) && !blank(value)) return false;
    }
    if (["truncated", "retweeted", "is_retweet", "is_repost", "is_quote_status", "is_quote", "is_reply",
      "is_promoted", "is_sponsored", "sponsored", "is_ad", "quote", "reply", "repost", "retweet", "possibly_sensitive", "extended_tweet", "attachments", "media",
      "photos", "videos", "card", "restricted", "edited", "quoted_tweet", "referenced_tweets",
      "reply_settings", "visibility", "urls", "links"].some(key => !blank(t[key]))) return false;
    for (const values of [t.entities, t.extended_entities]) {
      if (values !== undefined && (!object(values) || Object.entries(values).some(([key, v]) =>
        key !== "symbols" && !blank(v) && !(key === "hashtags" && assetTags(t.full_text, v))))) return false;
    }
    return true;
  }

  function scan(handle, now, excludedIds = [], sampledDays = []) {
    if (typeof handle !== "string" || !/^@?[A-Za-z0-9_]{1,15}$/.test(handle) ||
        /^@?(?:i|home|search|explore)$/i.test(handle)) throw new Error("Enter a valid X handle.");
    handle = handle.replace(/^@/, "");
    if (!Number.isSafeInteger(now)) throw new Error("Invalid archive reference time.");
    if (!(excludedIds instanceof Set || Array.isArray(excludedIds))) throw new Error("Invalid excluded status IDs.");
    const excluded = new Set(excludedIds);
    for (const id of excluded) if (!validId(id)) throw new Error("Invalid excluded status IDs.");
    const stats = { total: 0, excluded: 0, repeated: 0, unsuitable: 0, chosen: 0 };
    const leads = new Map(), blocked = new Set(), days = new Set(sampledDays), levels = new Set();
    function consider({tweet: t}) {
      stats.total++;
      const id = t.id_str ?? t.id;
      if (!validId(id) || (t.id !== undefined && t.id !== id) || (t.id_str !== undefined && t.id_str !== id)) {
        for (const key of [t.id_str, t.id]) if (validId(key)) blocked.add(key);
        return;
      }
      const ms = timeOf(id);
      // Other copies of this ID will have the same timestamp. Old posts
      // need no text parsing or retained conflict keys.
      if (ms > now || ms < now - 364 * 86400000) return;
      const key = level(t.full_text);
      const valid = key && Math.abs(createdAt(t.created_at) - ms) <= 1200 && standalone(t, handle.toLowerCase());
      if (excluded.has(id)) {
        stats.excluded++;
        if (valid) {
          levels.add(key);
          days.add(new Date(ms).toISOString().slice(0, 10));
        }
      } else if (!valid) blocked.add(id);
      else if (leads.has(id)) {
        if (leads.get(id).text !== t.full_text) blocked.add(id);
        else leads.get(id).copies++;
      } else leads.set(id, { id, ms, key, text: t.full_text, copies: 0 });
    }
    // Keep just candidate records and conflict keys across files. A later
    // part can still invalidate a candidate or supply an earlier report.
    return { add: text => entries(text).forEach(consider), finish: () => select(handle, stats, leads, blocked, days, levels) };
  }

  function select(handle, stats, leads, blocked, days, levels) {
    const posts = [];
    const ordered = [...leads.values()].sort((a, b) => a.ms - b.ms || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const { id, ms, key, text, copies } of ordered) {
      if (blocked.has(id)) continue;
      stats.repeated += copies;
      const postedAt = new Date(ms).toISOString();
      const day = postedAt.slice(0, 10);
      if (days.has(day) || levels.has(key)) { stats.repeated++; continue; }
      days.add(day);
      levels.add(key);
      posts.push({ url: "https://x.com/" + handle + "/status/" + id, id, postedAt, text });
    }
    stats.chosen = posts.length;
    stats.unsuitable = stats.total - stats.chosen - stats.excluded - stats.repeated;
    return { stats, posts };
  }
  function screen(source, handle, now = Date.now(), excludedIds, sampledDays) {
    const run = scan(handle, now, excludedIds, sampledDays);
    if (Array.isArray(source) && source.length) source.forEach(run.add);
    else run.add(source);
    return run.finish();
  }

  async function screenFile(file, handle, now = Date.now(), excludedIds, sampledDays) {
    const run = scan(handle, now, excludedIds, sampledDays);
    if (/\.zip$/i.test(file.name)) await ReceiptsZip.postFiles(file, run.add);
    else run.add(new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer()));
    return run.finish();
  }
  globalThis.ReceiptsArchive = Object.freeze({ screen, screenFile });
})();

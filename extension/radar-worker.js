// The shortlist lives on this device. This module never makes network requests
// and does not feed the local scoring server or the hosted leaderboard.
importScripts("radar-model.js", "radar-roster.js");
(() => {
  const page = chrome.runtime.getURL("radar.html");
  const isRadar = url => /^https:\/\/x\.com\/i\/radar(?:\/\d+)?\/?(?:[?#]|$)/.test(url);
  const defaults = { enabled: true, radarEnabled: false, radarWatch: false, radarPosts: [] };
  const tracked = new Set(receiptsRadarRoster);
  const opening = new Map();
  let writes = Promise.resolve();
  const invalid = { ok: false, error: "Expected a Radar result or a public X link." };

  function canonical(url) {
    if (typeof url !== "string" || url.length > 2048) return;
    const match = /^https:\/\/(?:(?:www|mobile)\.)?(?:x|twitter)\.com\/(\w{1,15})(\/status\/[1-9]\d{14,19})?\/?(?:[?#][^\s]*)?$/.exec(url);
    if (match) return "https://x.com/" + match[1] + (match[2] || "");
  }

  async function apply(msg, sender) {
    const manual = sender.url === page;
    if (msg.type === "radar-clear" && manual) {
      opening.clear();
      await chrome.storage.local.set({ radarPosts: [], radarEnabled: false, radarWatch: false });
      return { ok: true };
    }
    if (msg.type === "radar-arrival" && !opening.size) return invalid;
    const { enabled, radarEnabled, radarWatch, radarPosts } = await chrome.storage.local.get(defaults);
    let urls;
    if (manual && msg.type === "radar-import") {
      if (!Array.isArray(msg.urls) || msg.urls.length > ReceiptsRadar.capacity) return { ok: false, error: "Add up to 2,000 links at a time." };
      urls = msg.urls.map(canonical);
      if (urls.some(url => !url)) return invalid;
    } else {
      if (!enabled || !radarEnabled || sender.frameId !== 0 || !sender.tab) return invalid;
      const tab = sender.tab;
      if (msg.type === "radar-visible" && isRadar(sender.url)) {
        if (!Array.isArray(msg.urls) || msg.urls.length > 100) return invalid;
        urls = msg.urls.map(canonical).filter(Boolean);
      } else if (msg.type === "radar-open" && isRadar(sender.url)) {
        // Relate a user's click to a newly opened status tab only for a few seconds.
        const profile = canonical(msg.url);
        if (!profile || profile.includes("/status/")) return invalid;
        const intent = { profile, window: tab.windowId, until: Date.now() + 15000 };
        opening.set(tab.id, intent);
        setTimeout(() => { if (opening.get(tab.id) === intent) opening.delete(tab.id); }, 15000);
        return { ok: true };
      } else if (msg.type === "radar-arrival") {
        const url = canonical(sender.url);
        if (!url?.includes("/status/")) return invalid;
        const source = [tab.openerTabId, tab.id].find(id => opening.has(id));
        const intent = opening.get(source);
        if (!intent || intent.window !== tab.windowId || intent.until < Date.now() ||
            !url.toLowerCase().startsWith(intent.profile.toLowerCase() + "/status/")) return invalid;
        opening.delete(source);
        urls = [url];
      } else return invalid;
    }
    // Check the reconciled size, since duplicates and profile replacements
    // need no extra slots. Never evict existing work for a manual paste.
    const rows = ReceiptsRadar.merge(radarPosts, urls, receiptsRadarRoster, new Date().toISOString(),
      receiptsRadarSnapshot, manual || radarWatch === true, ReceiptsRadar.capacity + (manual ? 1 : 0));
    if (rows.length > ReceiptsRadar.capacity) return { ok: false,
      error: "This would exceed 2,000 saved links. Nothing changed. Export your list or paste fewer links." };
    const old = new Set(radarPosts.map(p => p.url.toLowerCase()));
    const added = rows.filter(row => !old.has(row.url.toLowerCase()));
    if (added.length || rows.length !== radarPosts.length) await chrome.storage.local.set({ radarPosts: rows });
    return { ok: true, added: added.length, tracked: added.filter(row => tracked.has(row.handle.toLowerCase())).length };
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && (changes.enabled || changes.radarEnabled || changes.radarWatch)) opening.clear();
  });
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (!msg?.type?.startsWith("radar-")) return;
    writes = writes.then(() => apply(msg, sender)).catch(() => ({ ok: false, error: "Couldn’t save Radar leads." }));
    writes.then(reply);
    return true;
  });
})();

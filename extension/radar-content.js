// Observe rendered results when the reader visits X Radar. No search automation,
// background loading, account requests or access to X credentials.
(() => {
  const onRadar = () => location.hostname === "x.com" && /^\/i\/radar(?:\/\d+)?\/?$/.test(location.pathname);
  const onPost = () => /^\/\w{1,15}\/status\/[1-9]\d{14,19}\/?$/.test(location.pathname);
  const crypto = /\$[a-z][a-z0-9]{1,14}\b|\b(?:crypto|bitcoin|ethereum|solana|btc|eth|sol|xrp|bnb|doge|dogecoin|hype|sui|chainlink|avalanche|avax|usdt|usdc|defi|altcoins?|memecoins?|fdv)\b/i;
  const profilePath = /^\/(\w{1,15})\/?$/;
  const seen = new Set();
  let enabled = true, discovery = false, timer, route;
  let candidates = [];
  const send = message => chrome.runtime.sendMessage(message).catch(() => null);
  const visible = node => {
    const rect = node.getBoundingClientRect();
    return rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight && rect.left < innerWidth &&
      rect.right > 0 && node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };

  // Radar's compact cards can expose just a linked avatar and a printed @handle.
  // Require the matching byline and crypto context in the same result.
  function result(anchor) {
    const handle = profilePath.exec(anchor.pathname)?.[1];
    if (!handle || anchor.origin !== location.origin || !visible(anchor) ||
        anchor.closest('article article, blockquote, [data-testid="quoteTweet"]')) return;
    const byline = new RegExp("(^|\\s)@\\s*" + handle + "(?!\\w)", "i");
    let header;
    for (let card = anchor.parentElement, depth = 0; card && card.tagName !== "MAIN" && depth < 5; card = card.parentElement, depth++) {
      const text = card.innerText;
      if (!byline.test(text)) continue;
      if (card.querySelector('[data-testid="icon-lock"],[aria-label*="protected" i]')) return;
      const profiles = [...card.querySelectorAll("a[href]")].filter(a => a.origin === location.origin && profilePath.test(a.pathname));
      if (profiles.some(a => a.pathname.toLowerCase() !== anchor.pathname.toLowerCase())) return;
      // Do not treat the display name, handle or date as the claim itself.
      if (!header) { header = text; continue; }
      const body = text.replace(header, "");
      if (!(crypto.test(body) || /\bLINK\s+(?:is |at |trades at )?\$\d/.test(body)) || !/\d/.test(body)) continue;
      const profile = "https://x.com/" + handle;
      const status = [...card.querySelectorAll("a[href]")].find(a => a.origin === location.origin &&
        a.pathname.toLowerCase().startsWith("/" + handle.toLowerCase() + "/status/") &&
        /^\/\w+\/status\/[1-9]\d{14,19}$/.test(a.pathname) && visible(a));
      return { card, profile, url: status ? location.origin + status.pathname : profile };
    }
  }

  function inspect() {
    timer = null;
    if (!enabled || !discovery) return;
    if (route !== location.pathname) {
      route = location.pathname;
      seen.clear();
      candidates = [];
      if (onPost()) send({ type: "radar-arrival" });
    }
    if (!onRadar() || document.hidden) return;
    candidates = [...document.querySelectorAll("main a[href]")].map(result).filter(Boolean);
    const batch = [...new Set(candidates.map(x => x.url))].filter(url => !seen.has(url)).slice(0, 100);
    if (!batch.length) return;
    for (const url of batch) seen.add(url);
    while (seen.size > 2000) seen.delete(seen.values().next().value);
    send({ type: "radar-visible", urls: batch }).then(r => {
      if (!r?.ok) for (const url of batch) seen.delete(url);
    });
  }

  function schedule() {
    if (enabled && discovery && !timer && (onRadar() || route !== location.pathname)) timer = setTimeout(inspect, 140);
  }
  const observer = new MutationObserver(schedule);
  function update() {
    observer.disconnect();
    clearTimeout(timer);
    timer = null;
    seen.clear();
    candidates = [];
    if (!enabled || !discovery) return;
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["href"] });
    inspect();
  }
  chrome.storage.local.get({ enabled: true, radarEnabled: false }).then(v => {
    enabled = v.enabled;
    discovery = v.radarEnabled;
    update();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || (!changes.radarEnabled && !changes.enabled && !changes.radarWatch)) return;
    if (changes.enabled) enabled = changes.enabled.newValue;
    if (changes.radarEnabled) discovery = changes.radarEnabled.newValue;
    update();
  });
  addEventListener("scroll", schedule, { capture: true, passive: true });
  addEventListener("resize", schedule);
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("click", e => {
    if (!enabled || !discovery || !onRadar() || !e.isTrusted || e.button !== 0 || document.hidden) return;
    const target = candidates.find(x => x.card.contains(e.target) && visible(x.card));
    if (target) send({ type: "radar-open", url: target.profile });
  }, true);
})();

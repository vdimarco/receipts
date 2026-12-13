// Finds posts on X, asks the local Receipts server to check their numbers,
// and marks each claim in place. All page changes use text nodes, never HTML from the server.
(() => {
  const LABEL = { checks: "Checks out", off: "Off", unknown: "Can't check", vague: "Opinion, not data" };
  const ICON = { checks: "✓", off: "✗", unknown: "?", vague: "~" };
  const WORTH = /\$[A-Za-z]|\d\s*%|\d+(?:\.\d+)?x\b|market ?cap|mcap|\bfdv\b|\bATH\b|all[- ]time high|liquidity|volume|top \d+ holders/i;
  const queue = [];
  let busy = false;
  let enabled = true;

  chrome.storage.local.get({ enabled: true }, (v) => {
    enabled = v.enabled;
    if (enabled) scan();
  });
  chrome.storage.onChanged.addListener((c) => {
    if (c.enabled) enabled = c.enabled.newValue;
  });

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // ---- tooltip ----
  let tip;
  function showTip(target, v, sources) {
    hideTip();
    tip = el("div", "rcpt-tip");
    tip.append(el("div", "rcpt-h", `${ICON[v.status]} ${LABEL[v.status]}${v.token ? ` · ${v.token}` : ""}`), el("div", "", v.text));
    for (const id of v.sources) {
      const s = sources.get(id);
      if (s) tip.append(el("div", "rcpt-src", `Source ${id}: ${s.label}, ${host(s.url)}, fetched ${hhmm(s.fetchedAt)} UTC`));
    }
    document.body.append(tip);
    const r = target.getBoundingClientRect();
    const top = r.bottom + 8 + tip.offsetHeight > innerHeight ? r.top - tip.offsetHeight - 8 : r.bottom + 8;
    tip.style.top = `${Math.max(8, top)}px`;
    tip.style.left = `${Math.min(innerWidth - tip.offsetWidth - 8, Math.max(8, r.left))}px`;
  }
  function hideTip() {
    tip?.remove();
    tip = undefined;
  }
  const host = (u) => {
    try {
      const h = new URL(u).hostname;
      return h.includes("coingecko") ? "CoinGecko" : h.includes("solana") ? "Solana RPC" : h;
    } catch {
      return "source";
    }
  };
  const hhmm = (iso) => (iso || "").slice(11, 16);

  // ---- marking ----
  function mark(root, anchor, v, sources) {
    const texts = [];
    const collect = (node) => {
      for (const ch of node.childNodes) ch.nodeType === 3 ? texts.push(ch) : collect(ch);
    };
    collect(root);
    for (const n of texts) {
      if (n.parentElement?.closest(".rcpt")) continue;
      const i = n.nodeValue.indexOf(anchor);
      if (i < 0) continue;
      const after = n.splitText(i);
      after.splitText(anchor.length);
      const span = el("span", `rcpt rcpt-${v.status}`);
      span.setAttribute("aria-label", `${LABEL[v.status]}: ${v.text}`);
      after.replaceWith(span);
      span.append(after);
      span.addEventListener("mouseenter", () => showTip(span, v, sources));
      span.addEventListener("mouseleave", hideTip);
      return true;
    }
    return false;
  }

  function render(textEl, body) {
    const { result, receipt } = body;
    // A post with a cashtag but no number to check (often a quoted post) gets no bar.
    if (!result.verdicts.length) return;
    const sources = new Map(result.sources.map((s) => [s.id, s]));
    for (const v of result.verdicts) mark(textEl, v.anchor, v, sources);
    const bar = el("div", "rcpt-bar");
    const c = result.counts;
    const head = el("div");
    head.append(el("b", "", "Receipts "), document.createTextNode(`✓ ${c.checks} checks out · ✗ ${c.off} off · ? ${c.unknown} can't check · ~ ${c.vague} opinion`));
    bar.append(head);
    if (result.postedAt && Date.now() - Date.parse(result.postedAt) > 3600_000) {
      bar.append(el("div", "rcpt-row", "Older post: prices and moves are checked against the data at the time it was posted."));
    }
    for (const x of result.context) bar.append(el("div", "rcpt-row", x.text));
    if (receipt?.signature && receipt.explorer?.startsWith("https://explorer.solana.com/")) {
      const row = el("div", "rcpt-row", "Receipt on Solana: ");
      const a = el("a", "", `${receipt.signature.slice(0, 8)}…`);
      a.href = receipt.explorer;
      a.target = "_blank";
      a.rel = "noopener";
      row.append(a);
      bar.append(row);
    }
    if (result.sources.length) {
      const d = el("details");
      d.append(el("summary", "", `${result.sources.length} sources`));
      const ul = el("ul");
      for (const s of result.sources) ul.append(el("li", "", `${s.id}. ${s.label} · ${s.url} · ${s.fetchedAt} · HTTP ${s.status}`));
      d.append(ul);
      bar.append(d);
    }
    bar.addEventListener("click", (e) => e.stopPropagation());
    textEl.after(bar);
  }

  // ---- finding posts ----
  function scan() {
    if (!enabled) return;
    // X serves two markups: the older one with data-testid hooks and <time>, and a newer one
    // (seen Dec 2026) with neither, where the text is a div[lang] and the time is only in the status ID.
    for (const art of document.querySelectorAll("article:not([data-rcpt])")) {
      art.setAttribute("data-rcpt", "1");
      const own = (sel) => [...art.querySelectorAll(sel)].find((n) => n.closest("article") === art);
      const textEl = own('[data-testid="tweetText"]') ?? own("div[lang]");
      if (!textEl) continue;
      const text = textEl.innerText;
      if (!WORTH.test(text)) continue;
      const time = own("time[datetime]");
      const url = time?.closest("a")?.href ?? statusUrl(art, own);
      queue.push({ textEl, text, postedAt: time?.getAttribute("datetime") || postedFromUrl(url), url });
    }
    pump();
  }

  // The post's own status link; for the post a status page is about, the page URL.
  function statusUrl(art, own) {
    const a = own('a[href*="/status/"]');
    const page = location.pathname.match(/^\/[^/]+\/status\/\d+/);
    if (page && art === document.querySelector("article")) return location.origin + page[0];
    const m = a?.getAttribute("href")?.match(/^\/[^/]+\/status\/\d+/);
    return m ? location.origin + m[0] : undefined;
  }
  // X status IDs are snowflakes: the top bits are milliseconds since 2010-11-04T01:42:54.657Z.
  function postedFromUrl(url) {
    const id = url?.match(/\/status\/(\d{15,20})/)?.[1];
    if (!id) return undefined;
    return new Date(Number((BigInt(id) >> 22n) + 1288834974657n)).toISOString();
  }

  function pump() {
    if (busy || !queue.length) return;
    busy = true;
    const job = queue.shift();
    chrome.runtime.sendMessage({ type: "check", text: job.text, postedAt: job.postedAt, url: job.url }, (res) => {
      busy = false;
      if (res?.ok && res.body?.result && job.textEl.isConnected) render(job.textEl, res.body);
      pump();
    });
  }

  new MutationObserver(() => scan()).observe(document.body, { childList: true, subtree: true });
})();

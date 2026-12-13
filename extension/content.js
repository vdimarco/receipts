// Finds posts on X, asks the local Receipts server to check their numbers,
// and marks each claim in place. All page changes use text nodes, never HTML from the server.
(() => {
  const LABEL = { checks: "Checks out", off: "Off", unknown: "Can't check", vague: "Opinion, not data" };
  const ICON = { checks: "✓", off: "✗", unknown: "?", vague: "~" };
  const WORTH = /\$[A-Za-z]|\d\s*%|\d+(?:\.\d+)?x\b|market ?cap|mcap|\bfdv\b|\bATH\b|all[- ]time high|liquidity|volume|top \d+ holders/i;
  const queue = [];
  // One entry per post text: { id, state: "pending" | "done" | "failed", body }. X re-renders posts and throws away
  // what we drew, so every scan redraws from here instead of drawing once.
  const results = new Map();
  let nextId = 1;
  let busy = false;
  let enabled = true;
  // What the status pill shows.
  const stat = { checked: 0, marked: 0, server: "unknown" };

  chrome.storage.local.get({ enabled: true }, (v) => {
    enabled = v.enabled;
    pill();
    health();
    if (enabled) scan();
  });
  chrome.storage.onChanged.addListener((c) => {
    if (!c.enabled) return;
    enabled = c.enabled.newValue;
    pill();
    if (enabled) scan();
  });

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  // ---- status pill: always on screen, so it's clear Receipts is running ----
  let pillEl;
  function pill() {
    if (!document.body) return;
    if (!pillEl) {
      pillEl = el("div", "rcpt-pill");
      pillEl.setAttribute("role", "status");
      pillEl.title = "Receipts checks the numbers in crypto posts against CoinGecko. Click to shrink or expand.";
      pillEl.addEventListener("click", () => pillEl.classList.toggle("rcpt-pill-min"));
      document.body.append(pillEl);
    }
    const pending = queue.length + (busy ? 1 : 0);
    let state, text;
    if (!enabled) [state, text] = ["off", "Paused"];
    else if (stat.server === "down") [state, text] = ["down", "Server offline · run: bun run src/server.ts"];
    else if (pending) [state, text] = ["busy", `Checking ${pending} post${pending === 1 ? "" : "s"}…`];
    else if (stat.checked) [state, text] = ["ok", `${stat.checked} checked · ${stat.marked} with numbers`];
    else [state, text] = ["ok", "On · watching for crypto posts"];
    // Touch the page only when something changed: every change wakes the MutationObserver, which calls scan(),
    // which calls pill() again, and an unconditional write would loop forever and freeze the tab.
    if (pillEl.dataset.state === state && pillEl.dataset.text === text) return;
    pillEl.dataset.state = state;
    pillEl.dataset.text = text;
    pillEl.replaceChildren(el("span", "rcpt-dot"), el("b", "", "Receipts"), el("span", "rcpt-pill-text", text));
  }
  function health() {
    chrome.runtime.sendMessage({ type: "health" }, (res) => {
      const was = stat.server;
      stat.server = res?.ok ? "up" : "down";
      // Server came back: retry the posts that failed.
      if (was === "down" && stat.server === "up") {
        for (const [text, r] of results) if (r.state === "failed") results.delete(text);
        document.querySelectorAll(".rcpt-failed").forEach((n) => n.remove());
        scan();
      }
      pill();
    });
  }
  setInterval(() => stat.server === "down" && health(), 15000);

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

  // A "checking" card goes under the post as soon as it is queued, so you can see the work happen.
  function placeholder(textEl, id) {
    const card = el("div", "rcpt-bar rcpt-wait");
    card.dataset.rcptId = String(id);
    card.append(el("span", "rcpt-spin"), el("b", "", "Receipts"), el("span", "rcpt-dim", " checking the numbers against CoinGecko…"));
    card.addEventListener("click", (e) => e.stopPropagation());
    textEl.after(card);
  }

  function failedCard(textEl) {
    const card = el("div", "rcpt-bar rcpt-failed");
    card.append(el("b", "", "Receipts"), el("span", "rcpt-dim", " couldn't reach the local server, so this post wasn't checked. It will retry when the server is back."));
    card.addEventListener("click", (e) => e.stopPropagation());
    textEl.after(card);
  }

  const chip = (status, n) => el("span", `rcpt-chip rcpt-chip-${status}`, `${ICON[status]} ${n} ${LABEL[status].toLowerCase()}`);

  function render(textEl, body) {
    const { result, receipt } = body;
    const sources = new Map(result.sources.map((s) => [s.id, s]));
    for (const v of result.verdicts) mark(textEl, v.anchor, v, sources);
    const bar = el("div", "rcpt-bar");
    const c = result.counts;
    const head = el("div", "rcpt-head");
    head.append(el("b", "rcpt-brand", "Receipts"));
    for (const st of ["checks", "off", "unknown", "vague"]) if (c[st]) head.append(chip(st, c[st]));
    bar.append(head);
    if (result.postedAt && Date.now() - Date.parse(result.postedAt) > 3600_000) {
      bar.append(el("div", "rcpt-row rcpt-dim", `Older post: prices and moves are checked against the data at ${result.postedAt.slice(0, 16).replace("T", " ")} UTC, when it was posted.`));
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
      d.append(el("summary", "", `${result.sources.length} sources · hover a marked number for its own`));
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
    for (const art of document.querySelectorAll("article")) {
      const own = (sel) => [...art.querySelectorAll(sel)].find((n) => n.closest("article") === art);
      const textEl = own('[data-testid="tweetText"]') ?? own("div[lang]");
      if (!textEl) continue;
      const text = textEl.innerText;
      if (!WORTH.test(text)) continue;
      // Already drawn (and X hasn't thrown it away): nothing to do.
      if (textEl.nextElementSibling?.classList.contains("rcpt-bar")) continue;
      let r = results.get(text);
      if (!r) {
        const time = own("time[datetime]");
        const url = time?.closest("a")?.href ?? statusUrl(art, own);
        r = { id: nextId++, state: "pending" };
        results.set(text, r);
        queue.push({ text, postedAt: time?.getAttribute("datetime") || postedFromUrl(url), url });
      }
      if (r.state === "pending") placeholder(textEl, r.id);
      else if (r.state === "failed") failedCard(textEl);
      // A post with a cashtag but no number to check (often a quoted post) gets no card.
      else if (r.body.result.verdicts.length) render(textEl, r.body);
    }
    pump();
    pill();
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
    if (busy || !queue.length) return pill();
    busy = true;
    const job = queue.shift();
    pill();
    chrome.runtime.sendMessage({ type: "check", text: job.text, postedAt: job.postedAt, url: job.url }, (res) => {
      busy = false;
      const r = results.get(job.text);
      if (res?.ok && res.body?.result) {
        stat.server = "up";
        stat.checked++;
        if (res.body.result.verdicts.length) stat.marked++;
        Object.assign(r, { state: "done", body: res.body });
      } else {
        stat.server = "down";
        r.state = "failed";
      }
      // Swap this post's "checking" cards for the result; scan() draws it wherever the post is now.
      document.querySelectorAll(`.rcpt-wait[data-rcpt-id="${r.id}"]`).forEach((n) => n.remove());
      scan();
      pump();
    });
  }

  new MutationObserver(() => scan()).observe(document.body, { childList: true, subtree: true });
})();

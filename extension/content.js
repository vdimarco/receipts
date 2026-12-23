// Finds posts on X, asks the selected Receipts server to check their numbers,
// and marks each claim in place. All page changes use text nodes, never HTML from the server.
(() => {
  const LABEL = { checks: "Checks out", off: "Off", unknown: "Can't check", vague: "Opinion, not data" };
  const ICON = { checks: "✓", off: "✗", unknown: "?", vague: "~" };
  const WORTH = /\$[A-Za-z]|\$\s*\d|\d\s*%|\d+(?:\.\d+)?x\b|market ?cap|mcap|\bfdv\b|\bATH\b|all[- ]time high|liquidity|volume|top \d+ holders/i;
  const queue = [];
  // One entry per post, timestamp and text: { id, state: "pending" | "done" | "failed", body }. X re-renders posts and throws away
  // what we drew, so every scan redraws from here instead of drawing once.
  const results = new Map();
  const drawn = new WeakMap();
  const MAX_QUEUE = 40;
  const MAX_RESULTS = 300;
  let nextId = 1;
  let busy = false;
  let enabled = false;
  // What the status pill shows.
  const stat = { checked: 0, marked: 0, server: "unknown" };

  const onRadar = () => location.hostname === "x.com" && /^\/i\/radar(?:\/|$)/.test(location.pathname);
  let hosted = false, radarEnabled = false, generation = 0;
  chrome.storage.local.get({ enabled: true, hosted: false, radarEnabled: false }, v => {
    enabled = v.enabled;
    hosted = v.hosted;
    radarEnabled = v.radarEnabled;
    pill();
    if (enabled) { health(); scan(); }
  });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c.radarEnabled) { radarEnabled = !!c.radarEnabled.newValue; pill(); }
    if (!c.enabled && !c.hosted) return;
    if (c.enabled) enabled = c.enabled.newValue;
    if (c.hosted) hosted = !!c.hosted.newValue;
    // Invalidate callbacks and discard queued work before changing destinations.
    generation++;
    busy = false;
    queue.length = 0;
    for (const [key, r] of results) if (c.hosted || r.state === "pending") results.delete(key);
    if (c.hosted) Object.assign(stat, { checked: 0, marked: 0, server: "unknown" });
    hideTip();
    document.querySelectorAll(".rcpt-bar,.rcpt-badge").forEach(n => n.remove());
    document.querySelectorAll(".rcpt").forEach(n => n.replaceWith(...n.childNodes));
    if (enabled) { health(); scan(); }
    pill();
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
      pillEl = el("button", "rcpt-pill");
      pillEl.type = "button";
      pillEl.setAttribute("aria-live", "polite");
      pillEl.title = "Receipts checks the numbers in crypto posts against CoinGecko. Click to shrink or expand.";
      pillEl.addEventListener("click", () => pillEl.classList.toggle("rcpt-pill-min"));
      document.body.append(pillEl);
    }
    const pending = queue.length + (busy ? 1 : 0);
    let state, text;
    if (!enabled) [state, text] = ["off", "Paused"];
    else if (onRadar()) [state, text] = radarEnabled ? ["ok", "Radar discovery on · local only"] : ["off", "Radar discovery off"];
    else if (stat.server === "down") [state, text] = ["down", hosted ? "Hosted checker unavailable" : "Server offline · run: bun run src/server.ts"];
    else if (pending) [state, text] = ["busy", `Checking ${pending} post${pending === 1 ? "" : "s"}…`];
    else if (stat.checked) [state, text] = ["ok", `${stat.checked} checked · ${stat.marked} with numbers`];
    else [state, text] = ["ok", "On · watching for crypto posts"];
    if (hosted && enabled && !onRadar()) text = "Hosted · " + text;
    // Touch the page only when something changed: every change wakes the MutationObserver, which calls scan(),
    // which calls pill() again, and an unconditional write would loop forever and freeze the tab.
    if (pillEl.dataset.state === state && pillEl.dataset.text === text) return;
    pillEl.setAttribute("aria-label", "Receipts · " + text);
    pillEl.dataset.state = state;
    pillEl.dataset.text = text;
    pillEl.replaceChildren(el("span", "rcpt-dot"), el("b", "", "Receipts"), el("span", "rcpt-pill-text", text));
  }
  function connected() {
    if (stat.server === "down") {
      for (const [key, r] of results) if (r.state === "failed" && !r.error) results.delete(key);
      document.querySelectorAll(".rcpt-offline").forEach((n) => n.remove());
    }
    stat.server = "up";
  }
  function health() {
    if (onRadar()) return;
    const current = generation;
    chrome.runtime.sendMessage({ type: hosted ? "hosted-health" : "health" }, (res) => {
      if (current !== generation) return;
      if (!chrome.runtime.lastError && res?.ok) {
        connected();
        scan();
      } else stat.server = "down";
      pill();
    });
  }
  setInterval(() => enabled && stat.server === "down" && health(), 15000);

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
      span.tabIndex = 0;
      span.setAttribute("aria-label", `${anchor} · ${LABEL[v.status]}. ${v.text}`);
      span.addEventListener("focus", () => showTip(span, v, sources));
      span.addEventListener("blur", hideTip);
      span.addEventListener("keydown", (e) => { if (e.key === "Escape") hideTip(); });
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

  function failedCard(textEl, error, retryKey) {
    const card = el("div", "rcpt-bar rcpt-failed" + (error ? "" : " rcpt-offline"));
    card.append(el("b", "", "Receipts"), el("span", "rcpt-dim", error ? " · " + error : " couldn't reach the local server, so this post wasn't checked. It will retry when the server is back."));
    card.addEventListener("click", (e) => e.stopPropagation());
    if (retryKey) {
      const retry = el("button", "rcpt-btn", "Retry");
      retry.type = "button";
      retry.addEventListener("click", () => {
        results.delete(retryKey);
        card.remove();
        scan();
      });
      card.append(" ", retry);
    }
    textEl.after(card);
  }

  const chip = (status, n) => el("span", `rcpt-chip rcpt-chip-${status}`, `${ICON[status]} ${n} ${LABEL[status].toLowerCase()}`);

  // ---- account score, votes and the badge next to the handle ----
  const handleOf = (url) => url?.match(/^https:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\//)?.[1];

  function accountRows(bar, r) {
    if (!r.url || !handleOf(r.url)) return;
    const line = el("div", "rcpt-row rcpt-account", r.body.account?.line ?? `@${handleOf(r.url)}: first checked post`);
    line.dataset.handle = handleOf(r.url).toLowerCase();
    const ask = el("div", "rcpt-row rcpt-vote");
    // role="status" makes the saved or failed result announced and visible right where the click happened.
    const said = el("span", "rcpt-dim");
    said.setAttribute("role", "status");
    said.textContent = r.voted ? `Saved: you said the marks look ${r.voted === "agree" ? "right" : "wrong"}. ` : "Do these marks look right? ";
    ask.append(said);
    const buttons = [];
    for (const [vote, label] of [["agree", "Agree"], ["disagree", "Disagree"]]) {
      const b = el("button", `rcpt-btn${r.voted === vote ? " rcpt-btn-on" : ""}`, label);
      b.type = "button";
      b.setAttribute("aria-pressed", String(r.voted === vote));
      buttons.push(b);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        e.preventDefault();
        // Show the click at once; the server answer replaces this text.
        said.textContent = "Saving your vote…";
        buttons.forEach((x) => (x.disabled = true));
        sendOrExplain({ type: "vote", url: r.url, vote }, (res, stale) => {
          buttons.forEach((x) => (x.disabled = false));
          if (!res?.ok) {
            said.textContent = stale || "Couldn’t save your vote. Click again to retry. ";
            return;
          }
          r.voted = vote;
          // Changing the vote withdraws the reason. Disagreeing again reopens the box to replace it.
          r.reasonSent = false;
          if (vote === "agree") r.draft = "";
          syncAccount(res.body.account);
          said.textContent = `Saved: you said the marks look ${vote === "agree" ? "right" : "wrong"}. `;
          buttons.forEach((x) => {
            x.classList.toggle("rcpt-btn-on", x === b);
            x.setAttribute("aria-pressed", String(x === b));
          });
          reasonBox(ask, r);
        });
      });
      ask.append(b);
    }
    bar.append(line, ask);
    reasonBox(ask, r);
  }

  // Reloading the extension orphans tabs that are already open: sendMessage then throws instead of calling back.
  function sendOrExplain(message, done) {
    try {
      chrome.runtime.sendMessage(message, (res) => done(chrome.runtime.lastError ? undefined : res));
    } catch {
      done(undefined, "Receipts was updated. Reload this page. ");
    }
  }

  // After Disagree: an optional box for what is wrong. Only the text is sent, and only to the local server.
  // The draft and sent state live on r, because X can recreate the card at any time.
  function reasonBox(ask, r) {
    ask.parentElement?.querySelector(".rcpt-reason")?.remove();
    if (r.voted !== "disagree") return;
    const box = el("form", "rcpt-row rcpt-reason");
    const status = el("span", "rcpt-dim");
    status.setAttribute("role", "status");
    if (r.reasonSent) {
      status.textContent = "Thanks, sent. ";
      box.append(status);
      ask.after(box);
      return;
    }
    const label = el("label", "rcpt-dim", "What’s wrong? Optional.");
    const text = el("textarea");
    text.maxLength = 500;
    text.rows = 2;
    text.value = r.draft ?? "";
    label.append(text);
    const send = el("button", "rcpt-btn", "Send");
    send.type = "submit";
    send.disabled = !text.value.trim();
    text.addEventListener("input", () => {
      r.draft = text.value;
      send.disabled = !text.value.trim();
    });
    // Keep typing away from X's single-key shortcuts.
    for (const type of ["keydown", "keypress", "keyup"]) box.addEventListener(type, (e) => e.stopPropagation());
    box.addEventListener("submit", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const reason = text.value.trim();
      if (!reason) return;
      text.disabled = send.disabled = true;
      status.textContent = "Sending…";
      sendOrExplain({ type: "reason", url: r.url, reason }, (res, stale) => {
        if (!res?.ok) {
          text.disabled = send.disabled = false;
          status.textContent = stale || "Couldn’t send. Try again. ";
          return;
        }
        if (r.voted !== "disagree") return;
        r.reasonSent = true;
        r.draft = "";
        status.textContent = "Thanks, sent. ";
        send.remove();
        label.remove();
      });
    });
    box.append(label, send, " ", status);
    ask.after(box);
  }

  function badge(art, r) {
    const a = r.body.account;
    const handle = handleOf(r.url);
    if (!a || !handle) return;
    const link = [...art.querySelectorAll(`a[href="/${handle}" i]`)].find((x) => x.closest("article") === art && /^@/.test(x.textContent.trim()));
    if (!link || link.nextElementSibling?.classList.contains("rcpt-badge")) return;
    if (!a.numbers) return;
    const b = el("span", "rcpt-badge");
    b.dataset.handle = handle.toLowerCase();
    paintBadge(b, a);
    link.after(b);
  }

  function paintBadge(b, a) {
    b.hidden = !a.numbers;
    b.textContent = a.ranked ? `${a.cleanPosts}/${a.checkedPosts} clean posts` : `${a.held}/${a.numbers} held up · unranked`;
    b.classList.toggle("rcpt-badge-good", a.ranked && a.cleanRate >= 0.8);
    b.classList.toggle("rcpt-badge-bad", a.ranked && a.cleanRate < 0.5);
    b.title = a.line;
  }

  // Keep all visible records for the same author in sync as each post settles.
  function syncAccount(account) {
    if (!account?.handle) return;
    const id = account.handle.toLowerCase();
    for (const r of results.values()) {
      if (r.body && handleOf(r.url)?.toLowerCase() === id) r.body.account = account;
    }
    for (const n of document.querySelectorAll(".rcpt-badge, .rcpt-account")) {
      if (n.dataset.handle !== id) continue;
      if (n.classList.contains("rcpt-badge")) paintBadge(n, account);
      else n.textContent = account.line;
    }
  }

  // Forecast state belongs to this post's preview, outside the signed spot result.
  const utc = iso => iso.slice(0, 19).replace("T", " ") + " UTC";
  const outcomes = { hit: "Hit", miss: "Miss", pending: "Pending", inconclusive: "Unscorable" };
  const readings = { baseline: "Starting price", hit: "First observed hit", closest: "Closest", last: "Last sample" };
  function forecastRow(bar, r, hint) {
    const row = el("div", "rcpt-forecast");
    const sign = hint.direction === "down" ? (hint.strict ? "<" : "≤") : (hint.strict ? ">" : "≥");
    const label = `${hint.token} ${sign} ${hint.anchor}`;
    const button = el("button", "rcpt-btn");
    button.type = "button";
    function action(text) {
      button.textContent = text;
      button.setAttribute("aria-label", text + " " + label);
    }
    const status = el("div");
    status.setAttribute("role", "status");
    row.append(el("b", "", label), " by " + utc(hint.deadline), " ", button, status);
    bar.append(row);

    function paint() {
      button.disabled = !!hint.running;
      button.hidden = !!hint.unavailable;
      if (hint.running) {
        action("Checking…");
        status.textContent = "Reading CoinGecko prices…";
        return;
      }
      const result = hint.reply?.forecast;
      if (!result) {
        status.textContent = hint.unavailable || hint.error || "Uses CoinGecko history. Excluded from account scores.";
        action(hint.error ? "Retry forecast" : "Check forecast");
        return;
      }
      button.hidden = result.status === "hit" || result.status === "miss";
      action(result.status === "pending" ? "Update forecast" : "Retry forecast");
      const { source, checkedAt } = hint.reply;
      status.replaceChildren(el("b", "", outcomes[result.status]), " · " + result.text);
      const details = el("details");
      const samples = result.sampleCount === 1 ? "1 sample" : result.sampleCount + " samples";
      details.append(el("summary", "", `Forecast evidence · ${samples} after publication`));
      details.append(el("div", "", "Posted " + utc(r.body.result.postedAt) + " · Checked " + utc(checkedAt)));
      for (const point of result.observations) {
        details.append(el("div", "", `${readings[point.role]} · $${point.price} · ${utc(point.at)}`));
      }
      if (source?.history?.startsWith("https://www.coingecko.com/en/coins/")) {
        const link = el("a", "", "CoinGecko price history ↗");
        link.href = source.history;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        details.append(link, el("div", "rcpt-dim", source.url + " · HTTP " + source.status));
      }
      status.append(details, el("div", "rcpt-dim", "Excluded from account scores."));
    }
    button.addEventListener("click", event => {
      if (!event.isTrusted || !enabled || button.hidden || hint.running || !row.isConnected) return;
      const request = { type: "forecast", text: r.text, postedAt: r.body.result.postedAt, url: r.url, index: hint.index };
      hint.running = chrome.runtime.sendMessage(request).then(res => {
        hint.reply = res?.ok ? res.body : undefined;
        hint.error = hint.reply ? undefined : res?.body?.error || "Forecast checker unavailable.";
      }).catch(() => {
        hint.reply = undefined;
        hint.error = "Couldn’t reach the local forecast checker.";
      }).finally(() => { hint.running = undefined; });
      paint();
      hint.running.then(paint);
    });
    // X can recreate the card while a check is running.
    if (hint.running) hint.running.then(paint);
    paint();
  }

  // Credit the data behind the visible figures. A token lookup alone doesn't
  // make CoinGecko the source of a holder count returned by Solana RPC.
  function providerCredits(bar, { result, forecasts }) {
    const used = new Set([...result.verdicts, ...result.context].flatMap(item => item.sources));
    const market = result.sources.filter(s => used.has(s.id) && /^https:\/\/(?:pro-)?api\.coingecko\.com\/api\/v3\//.test(s.url));
    if (!market.length && !forecasts?.some(hint => !hint.unavailable)) return;
    const credits = el("div", "rcpt-credits");
    const add = (label, url) => {
      const link = el("a", "", label);
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      credits.append(link);
    };
    add("Powered by CoinGecko API", "https://www.coingecko.com/en/api");
    if (market.some(s => s.url.includes("/api/v3/onchain/"))) {
      add("On-chain data by GeckoTerminal", "https://www.geckoterminal.com/");
    }
    bar.append(credits);
  }

  // The public link stays in a fragment until the reader confirms sharing
  // on Receipts. Never attach local results, text, votes or browser data.
  function publicRecord(bar, textEl, url) {
    const handle = handleOf(url);
    const score = handle && globalThis.receiptsRanked?.get(handle.toLowerCase());
    if (!score || privateSurface(textEl) || textEl.closest('article article, blockquote, [data-testid="quoteTweet"]')) return;
    const [rank, clean, checked] = score;
    const line = el("div", "rcpt-credits rcpt-public");
    const link = el("a", "", "@" + handle + " · #" + rank + " · " + clean + "/" + checked + " clean posts ↗");
    link.href = "https://receipts-blush.vercel.app/leaderboard.html?account=" + encodeURIComponent(handle);
    link.rel = "noopener noreferrer";
    link.target = "_blank";
    line.append(el("span", "rcpt-dim", "Dec 2026 sample"), link);
    bar.append(line);
  }

  function contribution(bar, textEl, url) {
    const post = /^https:\/\/(?:x|twitter)\.com\/(\w{1,15})\/status\/([1-9]\d{14,19})$/.exec(url);
    if (!post || post[1].toLowerCase() === "i" || privateSurface(textEl) ||
        textEl.closest('article article, blockquote, [data-testid="quoteTweet"]')) return;
    const canonical = "https://x.com/" + post[1] + "/status/" + post[2];
    const row = el("div", "rcpt-credits rcpt-contribute");
    const link = el("a", "", "Contribute this post ↗");
    link.href = "https://receipts-blush.vercel.app/live.html#contribute=" + encodeURIComponent(canonical);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    row.append(link, el("span", "rcpt-dim", "Review the public link before sending."));
    bar.append(row);
  }

  function render(textEl, body, r) {
    const { result, receipt } = body;
    const sources = new Map(result.sources.map((s) => [s.id, s]));
    // X can split a number across several styled text nodes. Keep any verdict
    // that couldn't be marked inline readable below the post.
    const unplaced = result.verdicts.filter((v) => !mark(textEl, v.anchor, v, sources));
    const bar = el("div", "rcpt-bar");
    const c = result.counts;
    const head = el("div", "rcpt-head");
    head.append(el("b", "rcpt-brand", "Receipts"));
    for (const st of ["checks", "off", "unknown", "vague"]) if (c[st]) head.append(chip(st, c[st]));
    bar.append(head);
    for (const v of unplaced) bar.append(el("div", "rcpt-row", `${ICON[v.status]} ${v.anchor} · ${v.text}`));
    if (result.postedAt && Date.parse(result.checkedAt) - Date.parse(result.postedAt) > 3600_000) {
      bar.append(el("div", "rcpt-row rcpt-dim", `Historical check · using observations at or before ${result.postedAt.slice(0, 16).replace("T", " ")} UTC.`));
    }
    for (const x of result.context) bar.append(el("div", "rcpt-row", x.text));
    if (receipt?.error) bar.append(el("div", "rcpt-row", "Solana receipt could not be submitted."));
    if (receipt?.signature && !receipt.explorer) bar.append(el("div", "rcpt-row", "Submitted to Solana · " + receipt.signature));
    if (receipt?.signature && receipt.explorer?.startsWith("https://explorer.solana.com/")) {
      const row = el("div", "rcpt-row", "Submitted to Solana · ");
      const a = el("a", "", `${receipt.signature.slice(0, 8)}…`);
      a.href = receipt.explorer;
      a.target = "_blank";
      a.rel = "noopener";
      row.append(a);
      bar.append(row);
    }
    if (result.sources.length) {
      const d = el("details");
      d.append(el("summary", "", `${result.sources.length} sources · hover or focus a marked number`));
      const ul = el("ul");
      for (const s of result.sources) ul.append(el("li", "", `${s.id}. ${s.label} · ${s.url} · ${s.fetchedAt} · HTTP ${s.status}`));
      d.append(ul);
      bar.append(d);
    }
    if (body.previousKept) bar.append(el("div", "rcpt-row", "Data was incomplete. The account record keeps the previous check."));
    if (r && result.verdicts.length) accountRows(bar, r);
    for (const hint of body.forecasts ?? []) forecastRow(bar, r, hint);
    providerCredits(bar, body);
    publicRecord(bar, textEl, r?.url);
    if (c.checks || c.off) contribution(bar, textEl, r?.url);
    bar.addEventListener("click", (e) => e.stopPropagation());
    textEl.after(bar);
  }

  // A hosted result is for a public status ID. Its excerpt may differ from the
  // DOM, so show the comparison under the post without attaching marks to text.
  const cryptoTerms = /\$[a-z][a-z0-9]{1,14}\b|\b(?:crypto|bitcoin|ethereum|solana|btc|eth|sol|xrp|bnb|doge|hype|usdt|usdc|defi|altcoins?|memecoins?|fdv)\b/i;
  function privateSurface(textEl) {
    return /^\/(?:messages|i\/chat|chat)(?:\/|$)/.test(location.pathname) ||
      textEl.closest('article')?.querySelector('[data-testid="icon-lock"],[aria-label*="protected" i]');
  }
  function canShare(textEl, text, url) {
    if (!url || !/\/status\/[1-9]\d{14,19}$/.test(url) || !/\d/.test(text) || !cryptoTerms.test(text)) return false;
    if (document.hidden || privateSurface(textEl)) return false;
    const rect = textEl.getBoundingClientRect();
    return rect.height > 0 && rect.width > 0 && rect.bottom > 0 && rect.top < innerHeight &&
      rect.left < innerWidth && rect.right > 0 && getComputedStyle(textEl).visibility === "visible";
  }

  function renderHosted(textEl, { mode, record }, url) {
    const bar = el("div", "rcpt-bar rcpt-hosted");
    const head = el("div", "rcpt-head");
    head.append(el("b", "rcpt-brand", "Receipts"), el("span", "rcpt-dim", mode === "archive" ? "Archived post" : "Public post"));
    if (record.held) head.append(el("span", "rcpt-chip rcpt-chip-checks", "✓ " + record.held + " matched"));
    if (record.off) head.append(chip("off", record.off));
    bar.append(head);
    const labels = { price: "price", market_cap: "market cap", volume: "volume", change: "move" };
    const numeric = n => n.toLocaleString("en-US", { maximumSignificantDigits: 7 });
    const times = new Set();
    for (const e of record.evidence) {
      if (!["off", "checks"].includes(e.status) || !Number.isFinite(e.claim) || !Number.isFinite(e.observed)) continue;
      const value = n => e.kind === "change" ? numeric(n) + "%" : "$" + numeric(n);
      const metric = [e.token, e.window, labels[e.kind] || e.kind].filter(Boolean).join(" ");
      const direction = e.cmp === "gte" ? "≥" : e.cmp === "lte" ? "≤" : "";
      const row = el("div", "rcpt-row");
      row.append(el("b", "", ICON[e.status] + " " + metric + " "), direction + value(e.claim) + " claimed · " + value(e.observed) + " observed");
      if (e.shorthand) row.append(" · USD assumed");
      if (e.reviewed) row.append(" · reviewed");
      bar.append(row);
      if (e.observedAt) times.add(utc(e.observedAt));
    }
    const skipped = record.unknown + record.opinion;
    if (skipped) bar.append(el("div", "rcpt-row rcpt-dim", skipped + (skipped === 1 ? " claim" : " claims") + " unscored"));
    const credits = el("div", "rcpt-credits");
    const source = el("a", "", "CoinGecko");
    source.href = "https://www.coingecko.com/en/api";
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    credits.append(source, el("span", "rcpt-dim", [...times].join(" · ")));
    if (times.size) bar.append(credits);
    publicRecord(bar, textEl, url);
    if (mode === "public" && (record.held || record.off)) contribution(bar, textEl, url);
    bar.addEventListener("click", event => event.stopPropagation());
    textEl.after(bar);
  }

  // ---- finding posts ----
  function scan() {
    if (!enabled) return;
    if (onRadar()) return pill();
    // X serves two markups: the older one with data-testid hooks and <time>, and a newer one
    // (seen Dec 2026) with neither, where the text is a div[lang] and the time is only in the status ID.
    for (const art of document.querySelectorAll("article")) {
      const own = (sel) => [...art.querySelectorAll(sel)].find((n) => n.closest("article") === art);
      const textEl = own('[data-testid="tweetText"]') ?? own("div[lang]");
      if (!textEl) continue;
      const text = textEl.innerText;
      const time = own("time[datetime]");
      const link = time?.closest("a")?.href ?? statusUrl(own);
      const url = link?.match(/^https:\/\/(?:x|twitter)\.com\/[a-zA-Z0-9_]{1,15}\/status\/\d{5,25}/)?.[0];
      const postedAt = time?.getAttribute("datetime") || postedFromUrl(url);
      const key = JSON.stringify([url, postedAt, text]);
      // X can recycle the same article for another post, even with identical text.
      if (drawn.has(textEl) && drawn.get(textEl) !== key) {
        if (textEl.nextElementSibling?.classList.contains("rcpt-bar")) textEl.nextElementSibling.remove();
        textEl.querySelectorAll(".rcpt").forEach((n) => n.replaceWith(...n.childNodes));
        art.querySelectorAll(".rcpt-badge").forEach((n) => n.remove());
      }
      if (!WORTH.test(text)) continue;
      let r = results.get(key);
      if (!hosted && r?.url && !r.noted && /Readers added context/i.test(art.textContent)) {
        r.noted = true;
        chrome.runtime.sendMessage({ type: "note", url: r.url }, (res) => {
          if (!chrome.runtime.lastError && res?.ok) syncAccount(res.body.account);
        });
      }
      if (textEl.nextElementSibling?.classList.contains("rcpt-bar")) continue;
      drawn.set(textEl, key);
      if (!r) {
        // In hosted mode admit one visible link at a time. Re-evaluate the
        // viewport after each result, never upload an offscreen backlog.
        if (hosted && (busy || queue.length || !canShare(textEl, text, url))) continue;
        if (text.length > 2000) {
          failedCard(textEl, "This post exceeds the 2,000 character limit. No check was saved.");
          continue;
        }
        if (queue.length >= MAX_QUEUE) continue;
        r = { id: nextId++, state: "pending", url };
        results.set(key, r);
        queue.push(hosted ? { key, url } : { key, text, postedAt, url });
      }
      if (r.state === "pending") placeholder(textEl, r.id);
      else if (r.state === "failed") failedCard(textEl, r.error, r.retryable ? key : undefined);
      else if (hosted) renderHosted(textEl, r.body, r.url);
      // A post with a cashtag but no number to check (often a quoted post) gets no card.
      else if (r.body.result.verdicts.length || r.body.forecasts?.length) {
        render(textEl, r.body, r);
        badge(art, r);
      }
    }
    pump();
    pill();
  }

  // The post's own status link; for the post a status page is about, the page URL.
  function statusUrl(own) {
    const path = /^\/(\w{1,15})\/status\/(\d{5,25})(?:[/?#]|$)/;
    const link = own('a[href*="/status/"]:not(div[lang] a, [data-testid=tweetText] a, .rcpt-bar a)');
    const m = link?.pathname.match(path);
    if (m) return location.origin + "/" + m[1] + "/status/" + m[2];
    // A conversation can start with a parent. Use the page URL only for a
    // single post with the same visible author, never the first reply by default.
    const page = location.pathname.match(path);
    if (page && document.querySelectorAll("article").length === 1 && own(`a[href="/${page[1]}" i]`)) {
      return location.origin + "/" + page[1] + "/status/" + page[2];
    }
    return undefined;
  }
  // X status IDs are snowflakes: the top bits are milliseconds since 2010-11-04T01:42:54.657Z.
  function postedFromUrl(url) {
    const id = url?.match(/\/status\/(\d{15,20})/)?.[1];
    if (!id) return undefined;
    return new Date(Number((BigInt(id) >> 22n) + 1288834974657n)).toISOString();
  }

  function pump() {
    if (!enabled || busy || !queue.length) return pill();
    busy = true;
    const job = queue.shift();
    pill();
    const current = generation;
    const message = hosted ? { type: "hosted-check", url: job.url }
      : { type: "check", text: job.text, postedAt: job.postedAt, url: job.url };
    chrome.runtime.sendMessage(message, (res) => {
      const failed = chrome.runtime.lastError;
      if (current !== generation) return;
      busy = false;
      const r = results.get(job.key);
      const record = res?.body?.record;
      if (hosted && !failed && res?.ok && ["archive", "public"].includes(res.body.mode) &&
          record?.id === job.url.split("/").pop() && record.handle?.toLowerCase() === handleOf(job.url)?.toLowerCase()) {
        connected();
        stat.checked++;
        if (record.held + record.off) stat.marked++;
        Object.assign(r, { state: "done", body: res.body });
      } else if (!hosted && !failed && res?.ok && res.body?.result) {
        connected();
        stat.checked++;
        if (res.body.result.verdicts.length) stat.marked++;
        Object.assign(r, { state: "done", body: res.body });
        if (res.body.forecasts?.length) r.text = job.text;
        syncAccount(res.body.account);
      } else {
        r.error = res?.body?.error || (hosted ? "Couldn’t confirm this public post." : undefined);
        r.retryable = (hosted && !res?.status) || res?.status === 429 || res?.status >= 500;
        if (r.error) connected();
        else stat.server = "down";
        r.state = "failed";
      }
      if (results.size > MAX_RESULTS) {
        for (const [key, entry] of results) {
          if (entry.state !== "pending") results.delete(key);
          if (results.size <= MAX_RESULTS) break;
        }
      }
      // Swap this post's "checking" cards for the result; scan() draws it wherever the post is now.
      document.querySelectorAll(`.rcpt-wait[data-rcpt-id="${r.id}"]`).forEach((n) => n.remove());
      scan();
      if (!enabled) pill();
    });
  }

  let scrollTimer;
  function visibleChanged() {
    if (!hosted || !enabled) return;
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(scan, 180);
  }
  window.addEventListener("scroll", visibleChanged, { passive: true });
  document.addEventListener("visibilitychange", visibleChanged);

  // Batch X's bursts of DOM updates. Scanning reads layout through innerText.
  let scheduled = false;
  new MutationObserver(() => {
    if (scheduled || !enabled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; scan(); }, 100);
  }).observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["href", "datetime"] });
})();

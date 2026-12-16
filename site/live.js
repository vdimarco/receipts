(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const root = (window.RECEIPTS_API || "").replace(/\/$/, "");
  const result = $("result"), notice = $("notice"), hint = notice.textContent;
  const node = (tag, text, style) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (style) el.className = style;
    return el;
  };
  const link = (text, href) => {
    const a = node("a", text + " ↗");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  };
  if (window.location.protocol === "file:") {
    const online = link("Open the online checker", "https://receipts-blush.vercel.app/live.html");
    online.className = "setup";
    $("checker").replaceChildren(online);
    $("checker").parentElement.querySelector("p").textContent =
      "You’re viewing a downloaded copy. New checks need an internet connection. You can still explore the saved results offline.";
    const archive = node("a", "Browse the leaderboard →");
    archive.href = "leaderboard.html";
    const forecasts = node("a", "Browse forecasts →");
    forecasts.href = "forecasts.html";
    result.replaceChildren(node("div", "Offline edition", "byline"), node("h2", "Saved receipts"),
      node("div", null, "stamp"), archive, node("br"), forecasts, node("div", null, "source"), node("div", null, "barcode"));
    $("monitor").closest("section").hidden = true;
    return;
  }
  const date = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    second: "2-digit", timeZone: "UTC"
  });
  const timestamp = value => date.format(new Date(value)) + " UTC";
  const numbers = value => value.toLocaleString("en-US");
  const metrics = {
    price: "Price", change: "Move", market_cap: "Mkt cap", fdv: "FDV", volume: "Volume",
    liquidity: "Liquidity", rank: "Rank", holders: "Holders", ath: "vs. ATH", vague: "Opinion"
  };
  const modes = { replay: "Saved replay", archive: "Archived post", public: "Public X post", claim: "Pasted claim", stream: "Watchlist" };

  function amount(value, kind, exact = false) {
    if (!Number.isFinite(value)) return "—";
    const pct = ["change", "holders", "ath"].includes(kind);
    const prefix = pct ? "" : kind === "rank" ? "#" : "$";
    const compact = Math.abs(value) >= 1000000;
    const n = value.toLocaleString("en-US", exact ? { maximumSignificantDigits: 15 } :
      { maximumSignificantDigits: compact ? 4 : 6, notation: compact ? "compact" : "standard" });
    return prefix + n + (pct ? "%" : "");
  }

  function comparison(item) {
    const { kind, token, cmp, window, claim, observed, observedAt, status, sources } = item;
    const direction = cmp === "gte" ? "≥" : cmp === "lte" ? "≤" : "";
    const metric = [window, metrics[kind] || kind].filter(Boolean).join(" ");
    const details = node("details");
    const summary = node("summary");
    const asset = node("b", token || metric);
    if (token) asset.append(node("small", metric));
    const verdict = status === "checks" ? node("span", "Match", "match") :
      status === "off" ? node("span", "Off", "miss") : node("span", "N/A");
    summary.append(asset, node("b", kind === "ath" ? "ATH" : direction + amount(claim, kind)),
      node("b", amount(observed, kind)), verdict);
    details.append(summary);
    if (Number.isFinite(observed)) {
      const actual = amount(observed, kind, true);
      const stated = kind === "ath" ? "an all-time high" : direction + amount(claim, kind, true);
      const provider = kind === "holders" ? "Solana" : "CoinGecko";
      const reading = observedAt ? " at " + timestamp(observedAt) : " (observation time unavailable)";
      details.append(node("p", "Claimed " + stated + ". " + provider + " reported " + actual + reading + "."));
      if (status === "checks" && ((cmp === "gte" && observed < claim) || (cmp === "lte" && observed > claim))) {
        details.append(node("p", "The reading fell within tolerance without crossing the stated threshold."));
      }
      if (item.shorthand) details.append(node("p", "The archived check assumes US dollars."));
      if (item.reviewed) details.append(node("p", "A reviewer identified this claim."));
      details.append(link("See tolerances", "https://github.com/vdimarco/receipts/tree/codex/long-tail-2026#tolerances"));
    } else if (status === "vague") {
      details.append(node("p", "Market data can’t settle this opinion. It does not count toward the score."));
    } else if (status === "unknown") {
      details.append(node("p", "Insufficient evidence for this comparison. It does not count toward the score."));
    }
    for (const source of sources) {
      details.append(node("p", "Source " + source.id + " · Fetched " + timestamp(source.fetchedAt)),
        node("code", "SHA-256 " + source.responseSha256));
    }
    return details;
  }

  function showReceipt({ mode, record }, focus) {
    const { handle, id, postedAt, checkedAt, held, off, unknown, opinion, evidence } = record;
    const byline = node("div", modes[mode], "byline");
    if (mode !== "claim" && /^[\w]{1,15}$/.test(handle) && /^\d+$/.test(id)) {
      byline.append(link("@" + handle, "https://x.com/" + handle + "/status/" + id));
    }
    const total = held + off;
    const title = total ? held + " of " + total + " matched" : "No figures scored";
    const time = mode === "claim" ? "Checked " + timestamp(checkedAt) : "Posted " + timestamp(postedAt);
    const content = [byline, node("h2", title), node("small", time)];
    if (unknown + opinion) content.push(node("small", [
      unknown && numbers(unknown) + " unresolved",
      opinion && numbers(opinion) + (opinion === 1 ? " opinion unscored" : " opinions unscored")
    ].filter(Boolean).join(" · ")));
    if (evidence.length) {
      const labels = node("div", null, "stamp");
      labels.setAttribute("aria-hidden", "true");
      for (const text of ["Asset", "Claim", "Market", "Result"]) labels.append(node("small", text));
      content.push(labels, ...evidence.map(comparison));
    } else {
      content.push(node("p", "No market comparison is available for this post."));
    }
    const footer = node("div", null, "source");
    const barcode = node("span", null, "barcode");
    barcode.setAttribute("aria-hidden", "true");
    const attribution = node("small");
    if (total) {
      const scored = evidence.filter(e => e.status === "checks" || e.status === "off");
      if (scored.some(e => e.kind !== "holders")) {
        attribution.append(link("CoinGecko", mode === "replay"
          ? "https://github.com/vdimarco/receipts/blob/codex/long-tail-2026/examples/havochl.calls.json"
          : "https://www.coingecko.com/en/api"));
      }
      if (scored.some(e => e.kind === "holders")) attribution.append(" Solana RPC");
      const times = new Set(scored.map(e => e.observedAt));
      if (times.size === 1 && scored[0]?.observedAt) attribution.append(node("div", timestamp(scored[0].observedAt)));
    } else {
      attribution.textContent = "Unranked";
    }
    footer.append(barcode, attribution);
    result.replaceChildren(...content, footer);
    if (focus) {
      result.focus({ preventScroll: true });
      result.scrollIntoView({ block: result.offsetHeight > window.innerHeight ? "start" : "nearest" });
    }
  }

  async function api(path, options = {}) {
    const response = await fetch(root + path, { ...options, cache: "no-store", credentials: "omit" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "The check is temporarily unavailable.");
    return data;
  }

  // A private check never opts the visitor into sharing. Render the actual
  // canonical link before confirmation, dropping tracking and share parameters.
  const share = $("share"), send = $("send");
  let suggested, sending = false;
  function updateShare() {
    const match = /^https:\/\/(?:www\.)?(?:x|twitter)\.com\/(\w{1,15})\/status\/([1-9]\d{14,19})\/?(?:[?#]\S*)?$/i.exec($("url").value.trim());
    const url = !$("url").disabled && match ? "https://x.com/" + match[1] + "/status/" + match[2] : "";
    if (url === suggested) return;
    suggested = url;
    share.open = false;
    share.hidden = !url;
    $("share-url").href = $("share-url").textContent = url;
    $("sent").textContent = "";
    send.hidden = false;
    send.disabled = sending;
  }
  function clearPreview() {
    if (!result.querySelector(".preview")) return;
    notice.textContent = hint;
    result.replaceChildren(node("div", "Ready to check", "byline"), node("h2", "Your receipt"),
      node("p", "Check a link or claim to compare it with market data."), node("div", null, "source"), node("span", null, "barcode"));
  }
  $("url").addEventListener("input", () => { updateShare(); clearPreview(); });
  send.onclick = async () => {
    const url = suggested;
    updateShare();
    if (!url || suggested !== url || !share.open || sending || send.hidden) return;
    sending = send.disabled = true;
    $("sent").textContent = "Sending link…";
    try {
      const received = await api("/api/contribute", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }), signal: AbortSignal.timeout(12000),
      });
      if (!received.accepted) throw new Error("Couldn’t confirm receipt. Please try again.");
      if (url === suggested) {
        $("sent").textContent = "Received for review. Rankings stay unchanged until review.";
        send.hidden = true;
        clearPreview();
      }
    } catch (error) {
      if (url === suggested) $("sent").textContent = error.name === "Error" ? error.message : "Couldn’t send this link. Please try again.";
    } finally {
      sending = send.disabled = false;
    }
  };

  function setMode(claim) {
    $("post-mode").setAttribute("aria-pressed", String(!claim));
    $("claim-mode").setAttribute("aria-pressed", String(claim));
    $("url").disabled = $("url").hidden = claim;
    $("text").disabled = $("text").hidden = !claim;
    $("check").querySelector("span").textContent = claim ? "Check claim" : "Check post";
    notice.className = "";
    notice.textContent = hint;
    updateShare();
    clearPreview();
    $(claim ? "text" : "url").focus();
  }

  let active;
  async function run(input, initial = false) {
    active?.abort();
    const controller = active = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    const options = { signal: controller.signal };
    if (input) Object.assign(options, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input)
    });
    if (!initial) {
      notice.className = "";
      notice.textContent = input ? "Checking market data…" : "Replaying saved evidence…";
      $("post-mode").disabled = $("claim-mode").disabled = $("check").disabled = $("replay").disabled = true;
    }
    result.setAttribute("aria-busy", "true");
    try {
      const response = await api(input ? "/api/check" : "/api/replay", options);
      if (active !== controller) return;
      showReceipt(response, !initial);
      if (!initial) notice.textContent = hint;
    } catch (error) {
      if (active !== controller) return;
      const message = error.name === "Error" ? error.message : "Couldn’t reach the checker. Please try again.";
      if (initial) result.replaceChildren(node("div", "Replay unavailable", "stamp"), node("p", message));
      else {
        notice.className = "error";
        notice.textContent = message;
      }
    } finally {
      clearTimeout(timer);
      if (active === controller) {
        $("post-mode").disabled = $("claim-mode").disabled = $("check").disabled = $("replay").disabled = false;
        result.removeAttribute("aria-busy");
      }
    }
  }
  $("post-mode").onclick = () => setMode(false);
  $("claim-mode").onclick = () => setMode(true);
  $("checker").onsubmit = event => {
    event.preventDefault();
    run($("url").disabled ? { text: $("text").value.trim() } : { url: $("url").value.trim() });
  };
  $("replay").onclick = () => run();

  function recentRow(record) {
    const row = node("button", null, "entry");
    row.type = "button";
    const verdict = record.held + record.off ? record.held + " of " + (record.held + record.off) + " matched" : "Unscored";
    row.append(node("strong", "@" + record.handle), node("time", timestamp(record.postedAt)), node("span", verdict + " ↗"));
    row.onclick = () => {
      if ($("check").disabled) return;
      active?.abort();
      active = undefined;
      result.removeAttribute("aria-busy");
      showReceipt({ mode: "stream", record }, true);
      notice.className = "";
      notice.textContent = hint;
    };
    return row;
  }

  function rankRow(account) {
    const row = node("div", null, "entry");
    row.append(node("strong", "#" + account.rank + " @" + account.handle),
      node("span", account.clean + " clean posts out of " + account.checked),
      node("span", (account.score * 100).toFixed(1) + " score"));
    return row;
  }

  const states = { standby: "Monitoring off", connecting: "Connecting", paused: "Monitoring paused", streaming: "Monitoring active" };
  let lastRows;
  function showStream({ state, updatedAt, watchlist, summary, recent, leaderboard }) {
    $("state").dataset.mode = state;
    $("state").textContent = states[state];
    $("updated").textContent = "Status at " + timestamp(updatedAt);
    $("explanation").textContent = numbers(watchlist) + " accounts on the watchlist. " +
      (state === "streaming" ? "Only automatic checks appear here." : "You can still check posts and claims on demand.");
    const rows = JSON.stringify([summary, recent, leaderboard]);
    if (lastRows === rows) return;
    lastRows = rows;
    const labels = { accounts: "accounts seen", scanned: "posts scanned", checked: "posts checked", ranked: "accounts ranked" };
    $("counts").hidden = !summary.scanned;
    $("counts").replaceChildren(...Object.entries(labels).map(([key, label]) => {
      const li = node("li");
      li.append(node("strong", numbers(summary[key])), label);
      return li;
    }));
    $("recent").hidden = !recent.length;
    $("recent").replaceChildren(node("h3", "Recent posts"), ...recent.map(recentRow));
    $("ranking").hidden = !leaderboard.length;
    $("ranking").replaceChildren(node("h3", "Watchlist ranking"),
      node("p", "Accounts qualify after 10 checked posts. Scores use the lower bound of a 90% Wilson interval on the share of clean posts."),
      ...leaderboard.map(rankRow));
  }

  let polling = false, timer;
  async function refresh() {
    clearTimeout(timer);
    if (document.hidden || polling) return;
    polling = true;
    let interval = 60000;
    try {
      const data = await api("/api/live", { signal: AbortSignal.timeout(12000) });
      showStream(data);
      if (data.state === "streaming" || data.state === "connecting") interval = 15000;
    } catch {
      $("state").dataset.mode = "unknown";
      $("state").textContent = "Status unavailable";
      $("explanation").textContent = "Couldn’t refresh the watchlist. Any results below are from the last update.";
    } finally {
      polling = false;
      if (!document.hidden) timer = setTimeout(refresh, interval);
    }
  }
  document.addEventListener("visibilitychange", refresh);
  // A Radar link fills in the field locally. Only a submit sends it to the checker.
  const params = new URLSearchParams(location.hash.slice(1));
  const prefill = params.get("contribute") || params.get("post");
  if (prefill && /^https:\/\/x\.com\/\w{1,15}\/status\/[1-9]\d{14,19}$/.test(prefill)) {
    $("url").value = prefill;
    notice.textContent = "Review this link, then choose Check post. It won’t affect rankings.";
    updateShare();
    if (params.has("contribute")) {
      share.open = true;
      notice.textContent = "Confirm the link below to contribute it. Checking it is optional.";
    }
    const label = node("div", "Radar discovery", "byline preview");
    label.append(link("@" + prefill.split("/")[3], prefill));
    const source = node("div", null, "source");
    source.append(node("span", null, "barcode"), node("small", "Awaiting your check"));
    result.replaceChildren(label, node("h2", "Ready to review"), node("small", "Post " + prefill.split("/").pop()),
      node("p", "Check this public post against available market readings from the time it was published."), source);
    history.replaceState(null, "", location.pathname + location.search);
  } else run(null, true);
  refresh();
})();

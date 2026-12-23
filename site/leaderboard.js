// No server, analytics or provider calls. Ranks are computed once by src/scores.ts.
(() => {
  const historical = !!historicalFeeds && new URLSearchParams(location.search).get("sample") === "feeds";
  const { accounts, minimum, archive } = historical ? historicalFeeds : leaderboardData;
  const id = name => document.getElementById(name);
  const body = document.querySelector("#board tbody");
  const selected = new Set();
  const pageSize = 12;
  let matches = [];
  let page = 0;
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function link(text, href) {
    const a = el("a", text + " ↗");
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    return a;
  }
  const numbers = a => (a.held ?? 0) + (a.off ?? 0);
  const accuracy = a => numbers(a) ? a.held / numbers(a) : -1;
  const pct = a => numbers(a) ? Math.round(100 * accuracy(a)) + "%" : "–";
  const ratio = (n, d) => d ? n + "/" + d : "–";
  const points = a => a.rank ? (a.score * 100).toFixed(1) + " pts" : "Unranked";
  const isMajor = a => !!a.rank && a.reach?.followers >= 100_000;
  const majorCount = archive ? accounts.filter(isMajor).length : 0;
  const statuses = {
    all: ["All accounts", () => true],
    ranked: ["Ranked", a => !!a.rank],
    ...(majorCount ? { major: ["Ranked · 100K+ followers", isMajor] } : {}),
    ...(archive && !historical ? { publishers: ["Ranked without feeds", a => !!a.rank && a.group !== "Market feeds"] } : {}),
    qualifying: ["Building a record", a => !a.rank && a.checked > 0],
    misses: ["With misses", a => a.off > 0],
    unchecked: ["No verdicts", a => a.evidence.length && !a.checked],
    empty: ["No posts", a => !a.evidence.length],
  };
  const gap = a => a.medianGap.toFixed(3) + "%";
  const sorters = {
    gap: (a,b) => a.medianGap - b.medianGap,
    rank: (a, b) => (b.score ?? -1) - (a.score ?? -1),
    checked: (a, b) => b.checked - a.checked,
    numbers: (a, b) => numbers(b) - numbers(a),
    accuracy: (a, b) => accuracy(b) - accuracy(a),
    misses: (a, b) => b.off - a.off,
    posts: (a, b) => b.evidence.length - a.evidence.length,
    handle: (a, b) => a.handle.localeCompare(b.handle, "en"),
  };
  for (const [key, [label, test]] of Object.entries(statuses)) {
    id("status").add(new Option(label + " (" + accounts.filter(test).length + ")", key));
  }
  for (const group of new Set(accounts.map(a => a.group))) id("group").add(new Option(group, group));
  id("groupLabel").hidden = !archive;
  const total = fn => accounts.reduce((n, a) => n + fn(a), 0);
  const ranked = accounts.filter(statuses.ranked[1]).length;
  const stats = {
    listed: accounts.length, sampled: accounts.filter(a => a.evidence.length).length,
    posts: total(a => a.evidence.length), checked: total(a => a.checked), numbers: total(numbers), ranked,
  };
  for (const [key, value] of Object.entries(stats)) id(key).textContent = value.toLocaleString();
  if (archive) {
    id("home").href = "index.html";
    id("forecasts").hidden = false;
    id("grow").hidden = false;
    id(historical ? "feed-sources" : "sources").hidden = false;
    if (historicalFeeds) {
      id("samples").hidden = false;
      const dec = leaderboardData.accounts.filter(a => a.rank).length;
      const jan = historicalFeeds.accounts.filter(a => a.rank).length;
      id("total-ranked").textContent = historical ? "Historical sample" : "Current sample";
      id("december").textContent += " · " + dec;
      id("january").textContent += " · " + jan;
      id(historical ? "january" : "december").setAttribute("aria-current", "page");
    }
    if (historical) {
      id("provider").textContent = "Coinbase BTC-USD";
      id("provider").href = "https://docs.cdp.coinbase.com/api-reference/exchange-api/rest-api/products/get-product-candles";
      id("sort").add(new Option("Smallest median gap", "gap"));
      id("groupLabel").hidden = true;
      id("groupLabel").style.display = "none";
      document.querySelector("#board th:nth-child(4)").textContent = "Median gap";
    }
  }
  id("period").textContent = historical ? "BTC price feeds · 1–7 Jan 2022" : archive ? "Current account rankings" : "Saved checks · Offline report";
  const intro = historical ? "Historical price feeds, including automated accounts. Each has at least 10 distinct quotes. Equal scores share a rank." : (ranked ? "" : "No account has qualified yet. ") +
    "Ranking requires " + minimum + " checked posts." + (majorCount ? "" : " Open an account to see its evidence.");
  const views = {
    ...(archive ? { ranked: intro } : {}),
    ...(archive && !historical ? { publishers: "Market feeds hidden. Overall ranks shown." } : {}),
    ...(majorCount ? { major: majorCount + " with 100K+ followers · Overall ranks" } : {}),
  };
  function showView(record) {
    const description = id("intro");
    description.textContent = views[record] ?? intro;
    if (majorCount) {
      const inMajorView = record === "major";
      const shortcut = el("a", inMajorView ? "View all " + accounts.length + " accounts →"
        : majorCount + " ranked with 100K+ followers →");
      shortcut.href = inMajorView ? "leaderboard.html" : "?record=major";
      description.append(" ", shortcut);
    }
    if (archive && location.protocol.startsWith("http")) {
      const url = new URL(location.href);
      if (Object.hasOwn(views, record)) url.searchParams.set("record", record);
      else url.searchParams.delete("record");
      if (url.href !== location.href) history.replaceState(null, "", url);
    }
  }
  id("rule").textContent = "After " + minimum + " distinct checked posts, the score is the lower end of a 90% Wilson interval on the share of clean posts, out of 100. Equal displayed scores share a rank. Filtering and sorting preserve ranks across the whole sample.";
  function openMethod() { if (location.hash === "#method") id("method").open = true; }
  window.addEventListener("hashchange", openMethod);
  id("explain").addEventListener("click", () => { id("method").open = true; });
  openMethod();

  function postResult(post) {
    if (post.exclusion) return "Excluded · " + post.exclusion;
    if (post.held === undefined) return "No recorded claims";
    const parts = [];
    if (numbers(post)) parts.push(post.held + " of " + numbers(post) + " held up");
    if (post.olderData) parts.push(post.olderData + " stale");
    if (post.unknown) parts.push(post.unknown + " unverified");
    if (post.opinion) parts.push(post.opinion + " opinion, forecast or history");
    return parts.join(" · ") || "No verdict";
  }
  function figures(post) {
    const details = el("details", undefined, "figures");
    const time = iso => iso.slice(11, 16) + " UTC";
    details.append(el("summary", "View figures"));
    // Binance minute readings are USDT closes, never shown as dollars.
    const binance = c => !historical && typeof c.source === "string" &&
      c.source.startsWith("https://data.binance.vision/data/spot/daily/klines/");
    details.append(el("p", "Posted at " + time(post.postedAt) + (historical ? " · Coinbase BTC-USD" :
      post.checks.some(binance) ? " · CoinGecko and Binance observations" : " · CoinGecko observations")));
    for (const c of post.checks) {
      const change = c.kind === "change";
      const label = change ? c.window + " move" : c.kind === "market_cap" ? "market cap" : c.kind === "volume" ? "24h volume" : "price";
      const amount = (n, usdt) => {
        const digits = n.toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) < 1 ? 5 : 2 });
        return change ? digits + "%" : usdt ? digits + " USDT" : "$" + digits;
      };
      const line = el("p");
      const direction = c.cmp === "gte" ? "above " : c.cmp === "lte" ? "below " : "";
      line.append(el("strong", c.token + " " + label + " · " + (c.match ? "Held" : "Miss"), c.match ? "pass" : "fail"));
      const stamp = c.at.slice(0, 10) === post.date ? time(c.at) : c.at.slice(0, 10) + " " + time(c.at);
      line.append(el("span", "Claimed " + direction + amount(c.value) + (c.shorthand ? " (USD assumed)" : "")),
        el("span", "Observed " + amount(c.actual, binance(c)) + " at " + stamp));
      if (c.match && ((c.cmp === "gte" && c.actual < c.value) || (c.cmp === "lte" && c.actual > c.value))) {
        line.append(el("small", "Passed within tolerance. This reading did not cross the stated threshold."));
      }
      if (historical) line.append(link("Inspect minute candles", c.source));
      else if (c.source?.startsWith("https://api.coingecko.com/api/v3/coins/")) line.append(link("Inspect market chart", c.source));
      else if (binance(c)) line.append(link("Download minute archive", c.source),
        el("small", "Counted only if the verdict holds anywhere within 2% of this USDT close."));
      if (c.reviewed) line.append(el("small", "Claim identified during review"));
      details.append(line);
    }
    return details;
  }

  function evidence(a, cell) {
    const profile = el("div", undefined, "profile");
    profile.append(historical ? el("strong", "@" + a.handle) : link("@" + a.handle, "https://x.com/" + a.handle), el("span", a.group));
    cell.append(profile);
    if (archive) {
      const actions = el("div", undefined, "record-actions");
      const record = el("a", "Account link");
      record.href = "leaderboard.html?" + (historical ? "sample=feeds&" : "") + "account=" + encodeURIComponent(a.handle);
      actions.append(record);
      if (navigator.clipboard && location.protocol.startsWith("http")) {
        const copy = el("button", "Copy link");
        copy.type = "button";
        copy.setAttribute("aria-live", "polite");
        copy.onclick = async () => {
          try { await navigator.clipboard.writeText(record.href); copy.textContent = "Link copied"; }
          catch { copy.textContent = "Copy the account link manually"; }
        };
        actions.append(copy);
      }
      if (!historical) {
        const add = el("a", "Contribute posts");
        add.href = (location.protocol === "file:" ? "https://receipts-blush.vercel.app/" : "") +
          "live.html#batch&account=" + encodeURIComponent(a.handle);
        add.setAttribute("aria-label", "Contribute posts by @" + a.handle);
        actions.append(add);
      }
      cell.append(actions);
    }
    if (archive && a.reach) {
      const { followers, source, asOf, url } = a.reach;
      const audience = el("p", undefined, "reach");
      const date = el("time", asOf);
      date.dateTime = asOf;
      const credit = source === "TopKOLs" ? "" : " · " + source;
      audience.append(link(followers.toLocaleString("en-US") + " followers" + credit, url), " · ", date);
      if (source === "TopKOLs") {
        const attribution = el("small", "Data: TopKOLs, ");
        attribution.append(link("https://topkols.com", "https://topkols.com"));
        audience.append(attribution);
      }
      cell.append(audience);
    }
    if (!a.evidence.length) {
      cell.append(el("p", "On the watchlist. No posts were collected for this account."));
      return;
    }
    const facts = historical ? ["Historical ID verified in archive", "Median price gap " + gap(a)] : [a.unknown + " unverified", a.opinion + " opinion, forecast or history", a.olderData + " stale"];
    if (!a.rank) facts.push((minimum - a.checked) + " more checked posts to rank");
    const excluded = a.evidence.filter(p => p.exclusion);
    cell.append(el("p", facts.join(" · ")));
    for (const post of excluded) cell.append(el("p", "Excluded from this record · " + post.exclusion));
    const history = el("div", undefined, "history");
    const filter = el("select");
    filter.setAttribute("aria-label", "Posts for @" + a.handle);
    filter.add(new Option("All posts (" + a.evidence.length + ")", "all"));
    if (a.checked) filter.add(new Option("Checked (" + a.checked + ")", "checked", true, true));
    if (a.off) filter.add(new Option("With misses", "misses"));
    if (a.evidence.length > a.checked) filter.add(new Option("No verdict", "other"));
    const list = el("ul");
    const more = el("button", "Show more posts");
    let shown = 0;
    let posts;
    function appendPosts() {
      for (const p of posts.slice(shown, shown + 5)) {
        const row = el("li");
        const account = historical || p.archiveKind ? "i" : a.handle;
        const source = link(p.date || "Post " + p.key, "https://x.com/" + account + "/status/" + p.key);
        source.setAttribute("aria-label", source.textContent + " · Open post " + p.key + " on X");
        const outcome = el("div", postResult(p), "outcome");
        if (p.archiveKind) {
          const kind = p.archiveKind === "comment" ? "Archived comment" : "Archived post";
          outcome.append(el("p", kind + " · Author based on the saved handle only"));
        }
        if (p.checks?.length) outcome.append(figures(p));
        else if (archive && numbers(p) && !p.receipt) outcome.append(el("p", "Saved counts only · No itemized reading available"));
        row.append(source, outcome);
        if (p.receipt) row.append(link("Saved receipt", "https://github.com/vdimarco/receipts/blob/codex/long-tail-2026/examples/" + p.receipt + ".result.json"));
        list.append(row);
      }
      shown += 5;
      more.hidden = shown >= posts.length;
    }
    function reset() {
      const test = { all: () => true, checked: p => numbers(p) > 0, misses: p => p.off > 0, other: p => !numbers(p) };
      posts = a.evidence.filter(test[filter.value]);
      list.replaceChildren();
      shown = 0;
      appendPosts();
    }
    filter.onchange = reset;
    more.onclick = appendPosts;
    reset();
    history.append(filter, list, more);
    cell.append(history);
  }

  function updateSelection() {
    document.querySelector(".selection").hidden = !selected.size;
    id("selected").textContent = [...selected].map(a => "@" + a.handle).join(" · ");
    id("compare").disabled = selected.size < 2;
    for (const box of body.querySelectorAll("input")) {
      box.checked = selected.has(accountsByHandle.get(box.value));
      box.disabled = !box.checked && selected.size >= 3;
    }
  }
  const accountsByHandle = new Map(accounts.map(a => [a.handle, a]));
  const shortCount = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
  function addRow(a) {
    const row = el("tr", undefined, "account");
    const header = el("th");
    header.scope = "row";
    const detail = el("tr");
    detail.hidden = true;
    detail.id = "record-" + a.handle;
    const toggle = el("button");
    toggle.setAttribute("aria-controls", detail.id);
    toggle.setAttribute("aria-expanded", "false");
    toggle.append(el("strong", "@" + a.handle));
    const audience = id("status").value === "major" && a.reach
      ? shortCount.format(a.reach.followers) + " followers" : "";
    if (audience) toggle.append(el("small", audience));
    else if (a.group === "Market feeds") toggle.append(el("small", "Market feed"));
    else if (a.name && a.name !== a.handle) toggle.append(el("small", a.name));
    const summary = a.checked ? ratio(a.clean, a.checked) + " clean posts" :
      (a.evidence.length ? a.evidence.length + (a.evidence.length === 1 ? " post" : " posts") : "Watchlist");
    const meta = historical ? gap(a) + " gap · " + a.checked + " posts" : audience ? ratio(a.clean, a.checked) + " clean · " + audience
      : (a.group === "Market feeds" ? "Feed · " : "") + summary;
    toggle.append(el("span", meta, "compactMeta"));
    toggle.onclick = () => {
      detail.hidden = !detail.hidden;
      toggle.setAttribute("aria-expanded", String(!detail.hidden));
      if (!detail.childElementCount) {
        const cell = el("td", undefined, "detail");
        cell.colSpan = 7;
        detail.append(cell);
        evidence(a, cell);
      }
    };
    header.append(toggle);
    row.append(header);
    function metric(label, text, cls) {
      const cell = el("td", text, cls);
      cell.dataset.label = label;
      row.append(cell);
      return cell;
    }
    metric("Posts", a.evidence.length);
    metric("Clean posts", ratio(a.clean, a.checked));
    if (historical) metric("Median gap", gap(a));
    else {
      const held = metric("Numbers held", ratio(a.held, numbers(a)));
      if (numbers(a)) held.append(el("small", pct(a)));
    }
    metric("Misses", numbers(a) ? a.off : "–", a.off ? "has-misses" : "");
    const progress = metric("Score or progress", undefined, "progress");
    if (a.rank) {
      const score = el("strong", "#" + a.rank);
      score.append(el("span", " · ", "dot"), el("b", points(a)));
      progress.append(score);
    }
    else if (!a.checked) progress.append(el("small", a.evidence.length ? "No verdicts" : "No posts"));
    else {
      const bar = el("progress");
      bar.value = a.checked;
      bar.max = minimum;
      bar.setAttribute("aria-label", a.checked + " of " + minimum + " posts needed for @" + a.handle);
      progress.append(bar, el("span", a.checked + "/" + minimum));
    }
    const box = el("input");
    box.type = "checkbox";
    box.value = a.handle;
    box.setAttribute("aria-label", "Compare @" + a.handle);
    box.onchange = () => {
      if (box.checked) selected.add(a);
      else selected.delete(a);
      updateSelection();
    };
    const target = el("label");
    target.append(box);
    metric("Compare", undefined, "pick").append(target);
    body.append(row, detail);
  }

  function show(index) {
    page = index;
    const offset = page * pageSize;
    body.replaceChildren();
    for (const a of matches.slice(offset, offset + pageSize)) addRow(a);
    id("count").textContent = matches.length ?
      (offset + 1) + "–" + Math.min(offset + pageSize, matches.length) + " of " + matches.length : "No matches";
    id("page").textContent = "Page " + (page + 1) + " of " + Math.ceil(matches.length / pageSize);
    id("prev").disabled = !page;
    id("next").disabled = offset + pageSize >= matches.length;
    id("export").disabled = !matches.length;
    id("pager").hidden = matches.length <= pageSize;
    id("board").hidden = !matches.length;
    id("empty").hidden = !!matches.length;
    id("empty").textContent = id("status").value === "ranked" && !ranked
      ? "Nobody has reached " + minimum + " checked posts. Choose Building a record to see progress."
      : "No accounts match these filters. Clear the search or reset all filters.";
    updateSelection();
  }
  const refine = id("refine");
  refine.onclick = () => refine.setAttribute("aria-expanded", String(refine.getAttribute("aria-expanded") !== "true"));
  const param = new URLSearchParams(location.search).get("account")?.toLowerCase();
  let focused = archive && param ? accounts.find(a => a.handle.toLowerCase() === param) : undefined;
  function leaveProfile() {
    if (!archive || !new URLSearchParams(location.search).has("account")) return;
    focused = undefined;
    document.querySelector(".stats").hidden = false;
    document.title = "Account leaderboard · Receipts";
    document.querySelector("h1").textContent = "Account leaderboard";
    if (location.protocol.startsWith("http")) {
      const url = new URL(location.href);
      url.searchParams.delete("account");
      history.replaceState(null, "", url);
    }
  }
  function refresh() {
    const changed = [...id("filterOptions").querySelectorAll("select")].filter(select => select.selectedIndex > 0).length;
    showView(id("status").value);
    refine.firstChild.textContent = changed ? "Filters (" + changed + ") " : "Filters ";
    const query = id("search").value.trim().replace(/^@/, "").toLowerCase();
    const group = id("group").value;
    const test = statuses[id("status").value][1];
    const sort = sorters[id("sort").value];
    matches = accounts.filter(a => (!focused || a === focused) && test(a) && (!group || a.group === group) &&
      (a.handle + " " + a.name).toLowerCase().includes(query));
    matches.sort((a, b) => sort(a, b) || sorters.checked(a, b) || sorters.posts(a, b) || sorters.handle(a, b));
    show(0);
  }
  id("filters").oninput = () => { leaveProfile(); refresh(); };
  id("filters").onsubmit = event => event.preventDefault();
  // The browser restores form values after the reset event and its microtasks.
  id("filters").onreset = () => { leaveProfile(); requestAnimationFrame(refresh); };
  function navigate(direction) {
    show(page + direction);
    id("filters").scrollIntoView({ block: "start" });
    body.querySelector("button")?.focus({ preventScroll: true });
  }
  id("prev").onclick = () => navigate(-1);
  id("next").onclick = () => navigate(1);
  id("clear").onclick = () => { selected.clear(); updateSelection(); };
  id("compare").onclick = () => {
    const holder = id("comparisonBody");
    holder.replaceChildren();
    for (const a of selected) {
      const group = el("div");
      group.append(el("h3", "@" + a.handle));
      const list = el("dl");
      const stats = [
        ["Rank", a.rank ? "#" + a.rank : "Unranked"], [a.rank ? "Rank score" : "Posts toward rank", a.rank ? points(a) : a.checked + "/" + minimum + " posts"],
        ["Posts collected", a.evidence.length], ["Clean / checked", ratio(a.clean, a.checked)],
        ["Numbers held", ratio(a.held, numbers(a))], ["Accuracy", pct(a)], ["Misses", numbers(a) ? a.off : "–"],
        ["Stale", a.olderData], ["Unverified", a.unknown], ["Opinion, history or forecast", a.opinion],
      ];
      for (const [key, value] of stats) list.append(el("dt", key), el("dd", value));
      group.append(list);
      holder.append(group);
    }
    id("comparison").showModal();
  };
  id("export").onclick = () => {
    // Keep the numeric columns unformatted and omit free text from spreadsheet cells.
    const rows = [["handle","rank","points","posts","checked_posts","clean_posts","held","off","accuracy_pct","stale","unverified","opinion_or_history","followers","followers_as_of"]];
    for (const a of matches) rows.push([a.handle, a.rank, a.rank ? (a.score * 100).toFixed(1) : "",
      a.evidence.length, a.checked, a.clean, a.held, a.off, numbers(a) ? (100 * accuracy(a)).toFixed(2) : "",
      a.olderData, a.unknown, a.opinion, a.reach?.followers, a.reach?.asOf]);
    if (historical) {
      rows[0].push("median_gap_pct", "sample");
      matches.forEach((account, i) => rows[i+1].push(account.medianGap.toFixed(5), "2022-01"));
    }
    const file = new Blob([rows.map(row => row.join(",")).join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(file);
    const anchor = el("a");
    anchor.download = historical ? "receipts-btc-feeds-2022.csv" : "receipts-accounts.csv";
    anchor.href = href;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  const requested = new URLSearchParams(location.search).get("record");
  if (focused) {
    id("status").value = "all";
    id("search").value = "@" + focused.handle;
    const heading = "@" + focused.handle;
    document.querySelector("h1").textContent = heading;
    document.title = heading + " · " + focused.checked + " checked posts · Receipts";
  } else if (Object.hasOwn(views, requested)) id("status").value = requested;
  refresh();
  if (focused) {
    document.querySelector(".stats").hidden = true;
    const overview = id("intro");
    const detail = focused.checked
      ? focused.clean + " of " + focused.checked + " checked posts were within tolerance. "
      : "No checked posts yet. ";
    const rank = focused.rank ? "Rank #" + focused.rank + " · " + points(focused) + ". " :
      (minimum - focused.checked) + " more checked posts to rank. ";
    const all = el("a", "All accounts →");
    all.href = "leaderboard.html" + (historical ? "?sample=feeds" : "");
    overview.replaceChildren(detail + rank, all);
    body.querySelector("button[aria-controls]")?.click();
  }
})();

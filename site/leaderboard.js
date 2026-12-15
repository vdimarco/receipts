// No server, analytics or provider calls. Ranks are computed once by src/scores.ts.
(() => {
  const { accounts, minimum, archive } = leaderboardData;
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
  const statuses = {
    all: ["All accounts", () => true],
    ranked: ["Ranked", a => !!a.rank],
    qualifying: ["Building a record", a => !a.rank && a.checked > 0],
    misses: ["With misses", a => a.off > 0],
    unchecked: ["No verdicts", a => a.evidence.length && !a.checked],
    empty: ["No posts", a => !a.evidence.length],
  };
  const sorters = {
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
    id("study").hidden = id("sources").hidden = false;
  }
  id("period").textContent = archive ? "Archive · 14 Nov – 14 Dec 2026" : "Saved checks · Offline report";
  id("intro").textContent = (ranked ? "" : "No account has qualified yet. ") +
    "Each account needs " + minimum + " checked posts to rank. Open a record to inspect its evidence.";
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
  function evidence(a, cell) {
    const profile = el("div", undefined, "profile");
    profile.append(link("@" + a.handle, "https://x.com/" + a.handle), el("span", a.group));
    cell.append(profile);
    if (!a.evidence.length) {
      cell.append(el("p", "On the watchlist. No posts were collected for this account."));
      return;
    }
    const facts = [a.unknown + " unverified", a.opinion + " opinion, forecast or history", a.olderData + " stale"];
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
        const source = link(p.date || "Post " + p.key, "https://x.com/" + a.handle + "/status/" + p.key);
        source.setAttribute("aria-label", source.textContent + " · Open post " + p.key + " on X");
        row.append(source, el("span", postResult(p)));
        if (p.receipt) row.append(link("Saved receipt", "https://github.com/vdimarco/receipts/blob/main/examples/" + p.receipt + ".result.json"));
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
    if (a.name && a.name !== a.handle) toggle.append(el("small", a.name));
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
    const held = metric("Numbers held", ratio(a.held, numbers(a)));
    if (numbers(a)) held.append(el("small", pct(a)));
    metric("Misses", numbers(a) ? a.off : "–", a.off ? "has-misses" : "");
    const progress = metric("Score or progress", undefined, "progress");
    if (a.rank) progress.append(el("strong", "#" + a.rank + " · " + points(a)));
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
    metric("Compare", undefined, "pick").append(box);
    body.append(row, detail);
  }

  function show(index) {
    page = index;
    const offset = page * pageSize;
    body.replaceChildren();
    for (const a of matches.slice(offset, offset + pageSize)) addRow(a);
    id("count").textContent = matches.length ?
      (offset + 1) + "–" + Math.min(offset + pageSize, matches.length) + " of " + matches.length + " · Compare up to 3 accounts" : "No matches";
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
  function refresh() {
    const query = id("search").value.trim().replace(/^@/, "").toLowerCase();
    const group = id("group").value;
    const test = statuses[id("status").value][1];
    const sort = sorters[id("sort").value];
    matches = accounts.filter(a => test(a) && (!group || a.group === group) &&
      (a.handle + " " + a.name).toLowerCase().includes(query));
    matches.sort((a, b) => sort(a, b) || sorters.checked(a, b) || sorters.posts(a, b) || sorters.handle(a, b));
    show(0);
  }
  id("filters").oninput = refresh;
  id("filters").onsubmit = event => event.preventDefault();
  id("filters").onreset = () => queueMicrotask(refresh);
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
    const rows = [["handle","rank","points","posts","checked_posts","clean_posts","held","off","accuracy_pct","stale","unverified","opinion_or_history"]];
    for (const a of matches) rows.push([a.handle, a.rank, a.rank ? (a.score * 100).toFixed(1) : "",
      a.evidence.length, a.checked, a.clean, a.held, a.off, numbers(a) ? (100 * accuracy(a)).toFixed(2) : "",
      a.olderData, a.unknown, a.opinion]);
    const file = new Blob([rows.map(row => row.join(",")).join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(file);
    const anchor = el("a");
    anchor.download = "receipts-accounts.csv";
    anchor.href = href;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };
  refresh();
})();

// Display the archived adjudications. No live prices, clock-based regrading or rank changes.
(() => {
  const report = window.RECEIPTS_FORECASTS;
  const id = name => document.getElementById(name);
  function el(tag, text, cls) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  }
  function link(label, url, domain) {
    // Only allow the public post and market source domains in the archive.
    if (!URL.canParse(url)) return el("span", "Source unavailable");
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || ![domain, "www." + domain].includes(parsed.hostname)) {
      return el("span", "Source unavailable");
    }
    const node = el("a", label);
    const arrow = el("span", " ↗");
    arrow.setAttribute("aria-hidden", "true");
    node.append(arrow);
    node.href = parsed.href;
    node.target = "_blank";
    node.rel = "noopener noreferrer";
    return node;
  }
  const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  function time(iso, full = true) {
    const date = new Date(iso);
    const label = day.format(date) + (full ? " · " + date.toISOString().slice(11, 19) + " UTC" : "");
    const node = el("time", label);
    node.dateTime = iso;
    node.title = iso;
    return node;
  }
  function note(message) {
    id("empty").textContent = message;
    id("empty").hidden = !message;
  }
  const method = id("method");
  function openMethod() { if (location.hash === "#method") method.open = true; }
  openMethod();
  window.addEventListener("hashchange", openMethod);
  document.querySelector('a[href="#method"]').addEventListener("click", () => { method.open = true; });
  if (!Array.isArray(report?.rows) || !Number.isFinite(Date.parse(report.asOf))) {
    note("The forecast archive is unavailable. Open this page with forecasts-data.js in the same folder.");
    return;
  }
  id("period").replaceChildren("Snapshot · ", time(report.asOf));
  if (!report.rows.length) {
    note("No price targets were identified in this archive.");
    return;
  }

  const outcomes = {
    all: ["All", "All", ""],
    hit: ["Hits", "Hit", "hit"],
    miss: ["Misses", "Miss", "missed"],
    pending: ["Pending", "Pending", "pending"],
    unscorable: ["Unscorable", "Unscorable", "unscorable"],
  };
  const status = row => ["hit", "miss", "pending"].includes(row.status) ? row.status : "unscorable";
  const role = { baseline: "Starting price", hit: "First observed hit", closest: "Closest reading", last: "Last reading" };
  const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 15 });
  const cents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const handle = row => "@" + row.handle.replace(/^@/, "");
  const targetLabel = row => {
    if (!row.deadline) return row.asset + " " + usd.format(row.target);
    const operator = row.direction === "down" ? (row.strict ? "<" : "≤") : (row.strict ? ">" : "≥");
    return row.asset + " " + operator + " " + usd.format(row.target);
  };

  function evidence(row) {
    const box = el("div", undefined, "evidence");
    const context = el("div");
    const windowInfo = el("dl");
    function fact(label, value) {
      const info = el("dd");
      info.append(value);
      windowInfo.append(el("dt", label), info);
    }
    fact("Posted", time(row.postedAt));
    if (row.deadline) fact("Deadline", time(row.deadline));
    if (row.deadline && Date.parse(row.deadline) > Date.parse(report.asOf)) fact("Snapshot", time(report.asOf));
    const post = link("Original post on X", row.postUrl, "x.com");
    post.setAttribute("aria-label", "Original post on X by " + handle(row) + " · " + row.id);
    context.append(el("p", row.reason, "reason"), windowInfo, post);
    box.append(context);
    if (row.observations?.length) {
      const readings = el("div");
      const list = el("ul", undefined, "readings");
      for (const point of row.observations) {
        const item = el("li");
        const when = el("span", role[point.role] || "Price observation");
        const stamp = el("small");
        stamp.append(time(point.at));
        when.append(stamp);
        const price = el("span");
        const source = el("small");
        const chart = link("CoinGecko", point.url, "coingecko.com");
        chart.setAttribute("aria-label", "CoinGecko price history for " + row.asset);
        source.append(chart);
        const value = el("strong", (point.price >= 1 ? cents : usd).format(point.price));
        value.title = usd.format(point.price);
        price.append(value, source);
        item.append(when, price);
        list.append(item);
      }
      const n = row.sampleCount;
      const title = Number.isInteger(n) ? n.toLocaleString() + (n === 1 ? " sample" : " samples") + " after publication" : "Saved readings";
      readings.append(el("p", title), list);
      box.append(readings);
    }
    return box;
  }

  function entry(row) {
    const details = el("details");
    details.id = "post-" + row.id;
    const summary = el("summary", undefined, "columns");
    const author = el("span", handle(row));
    const posted = el("small");
    posted.append(time(row.postedAt, false));
    author.append(posted);
    const deadline = el("span", undefined, "deadline");
    deadline.append(row.deadline ? time(row.deadline, false) : "Unspecified");
    const [, label, cls] = outcomes[status(row)];
    const direction = row.direction === "down" ? (row.strict ? "below" : "at or below") : (row.strict ? "above" : "at or above");
    const target = row.deadline ? direction + " " + usd.format(row.target) : usd.format(row.target);
    summary.setAttribute("aria-label", [handle(row), "posted " + posted.textContent, row.asset + " " + target,
      "deadline " + deadline.textContent, label].join(", "));
    summary.append(author, el("span", targetLabel(row), "target"), deadline, el("span", label, "result " + cls));
    details.append(summary, evidence(row));
    return details;
  }

  const rows = report.rows;
  const dated = rows.filter(row => row.deadline);
  if (dated.length && dated.every(row => Number.isSafeInteger(row.sampleCount) && row.sampleCount >= 0)) {
    const checks = dated.reduce((total, row) => total + row.sampleCount, 0);
    const label = checks.toLocaleString() + (checks === 1 ? " hourly check" : " hourly checks") +
      " across " + dated.length.toLocaleString() + (dated.length === 1 ? " dated call" : " dated calls");
    id("period").append(" · ", el("span", label));
  }
  const search = id("search");
  const controls = new Map();
  let selected = "all";
  for (const [key, [title, , cls]] of Object.entries(outcomes)) {
    const n = key === "all" ? rows.length : rows.filter(row => status(row) === key).length;
    const button = el("button", undefined, cls);
    button.type = "button";
    button.append(el("strong", n.toLocaleString()), " " + title);
    button.setAttribute("aria-controls", "forecasts");
    button.addEventListener("click", () => {
      selected = key;
      applyFilters();
    });
    controls.set(key, button);
    id("outcomes").append(button);
  }

  function render() {
    for (const [key, button] of controls) button.setAttribute("aria-pressed", String(selected === key));
    const filter = search.value.trim().toLowerCase();
    const matches = rows.filter(row =>
      (selected === "all" || selected === status(row)) &&
      (handle(row).toLowerCase().includes(filter) || ("$" + row.asset).toLowerCase().includes(filter)));
    const total = rows.length + (rows.length === 1 ? " forecast" : " forecasts");
    id("count").textContent = filter || selected !== "all" ? matches.length + " of " + total : total;
    const entries = matches.map(entry);
    if (entries.length) entries[0].open = true;
    id("forecasts").replaceChildren(...entries);
    document.querySelector(".headings").hidden = !entries.length;
    note(entries.length ? "" : "No forecasts match these filters. Reset to see the full archive.");
  }

  const postHash = /^#post-\d+$/;
  function applyFilters() {
    // A filtered view can hide the linked call. Don't share a stale fragment.
    if (postHash.test(location.hash)) history.replaceState(history.state, "", location.href.split("#")[0]);
    render();
  }
  function clearFilters() {
    selected = "all";
    search.value = "";
  }
  search.addEventListener("input", applyFilters);
  id("filters").addEventListener("submit", event => event.preventDefault());
  id("filters").addEventListener("reset", event => {
    event.preventDefault();
    clearFilters();
    applyFilters();
    search.focus();
  });
  id("archive").hidden = false;
  render();
  function openLinkedForecast() {
    if (!postHash.test(location.hash)) return;
    const target = location.hash.slice(1);
    if (!id(target) && rows.some(row => "post-" + row.id === target)) {
      clearFilters();
      render();
    }
    const item = id(target);
    if (!item) return;
    for (const row of id("forecasts").children) row.open = row === item;
    item.scrollIntoView({ block: "start" });
  }
  openLinkedForecast();
  window.addEventListener("hashchange", openLinkedForecast);
})();

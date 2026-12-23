// Account summaries come from the same scoring function as the CLI. Only one page is rendered at a time.
const byId = (id) => document.getElementById(id);
const table = document.querySelector("table");
const pager = document.querySelector("nav");
const search = byId("query");
const days = byId("days");
const filter = byId("filter");
const sort = byId("sort");
const reset = byId("reset");
const labels = Array.from(filter.options, option => option.text);
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const fields = ["accounts", "checkedPosts", "numbers", "ranked"];
const limit = 10;
let source = "local";
let offset = 0;
let generation = 0;
let debounce;

function element(tag, text, cls) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}

function progress(a, minimum) {
  const label = a.checkedPosts + " of " + minimum + " checked posts needed to rank";
  const bar = element("div", undefined, "progress");
  const ticks = element("span", undefined, "ticks");
  ticks.setAttribute("aria-hidden", "true");
  for (let i = 0; i < minimum; i++) ticks.append(element("span", undefined, i < a.checkedPosts ? "filled" : ""));
  bar.append(ticks, element("span", a.checkedPosts + "/" + minimum));
  bar.title = label;
  bar.setAttribute("role", "img");
  bar.setAttribute("aria-label", label);
  return bar;
}

function postRow(post, local) {
  const match = post.url?.match(/^https:\/\/x\.com\/\w{1,15}\/status\/(\d+)$/);
  if (!match) return;
  const li = element("li");
  const date = post.postedAt?.slice(0, 10) ?? "Post " + match[1];
  const link = element("a", date + " ↗");
  link.href = post.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.setAttribute("aria-label", date + " · Open post " + match[1] + " on X");
  const numbers = post.held + post.off;
  const parts = [numbers ? post.held + " of " + numbers + " held up" : "No checked numbers"];
  if (post.olderData) parts.push(post.olderData + " stale");
  if (local && post.unknown) parts.push(post.unknown + " unverified");
  if (local && post.opinion) parts.push(post.opinion + " excluded");
  const status = !numbers ? "Unchecked" : post.off ? "Miss" : "Clean";
  li.append(link, element("span", parts.join(" · ")), element("span", status, status.toLowerCase()));
  return li;
}

function evidence(a, cell) {
  const context = { source, days: days.value, handle: a.handle };
  const local = source === "local";
  const profile = element("a", "@" + a.handle + " on X ↗");
  profile.href = "https://x.com/" + encodeURIComponent(a.handle);
  profile.target = "_blank";
  profile.rel = "noopener noreferrer";
  const facts = [];
  if (a.numbers) {
    facts.push(percent.format(a.cleanRate) + " clean posts");
    facts.push(a.off + " off (" + a.olderData + " matched earlier data)");
  } else facts.push("No checked numbers");
  if (local) {
    facts.push(a.unknown + " unverified", a.opinion + " opinion, forecast or history");
    if (a.notes) facts.push("Community Notes on " + a.notes + (a.notes === 1 ? " post" : " posts"));
    if (a.agree + a.disagree) facts.push("Reader votes on the marks — " + a.agree + " agree, " + a.disagree + " disagree");
    if (a.reasons) facts.push(a.reasons + (a.reasons === 1 ? " reader reason" : " reader reasons") + " on what's wrong");
  }
  cell.append(profile, element("p", facts.join(" · ")));

  const controls = element("div", undefined, "post-controls");
  const message = element("span", undefined, "post-title");
  message.setAttribute("role", "status");
  const select = element("select", undefined, "post-filter");
  select.setAttribute("aria-label", "Posts for @" + a.handle);
  select.add(new Option("Checked posts", "checked"));
  select.add(new Option("With misses", "misses"));
  select.add(new Option("All recorded posts", "all"));
  select.value = !a.checkedPosts ? "all" : filter.value === "misses" ? "misses" : "checked";
  controls.append(message, select);
  const list = element("ul");
  const pages = element("div", undefined, "post-pages");
  const count = element("span", undefined, "post-count");
  count.setAttribute("aria-live", "polite");
  const prev = element("button", "Previous posts", "post-prev");
  const next = element("button", "Next posts", "post-next");
  pages.append(count, prev, next);
  cell.append(controls, list, pages);

  let request = 0;
  let start = 0;
  function showPosts(index) {
    const current = ++request;
    const postFilter = select.value;
    message.textContent = "Loading posts…";
    list.replaceChildren();
    pages.hidden = true;
    chrome.runtime.sendMessage({
      type: "evidence", ...context, postFilter, offset: index, limit,
    }, response => {
      const error = chrome.runtime.lastError;
      if (request !== current || !cell.isConnected) return;
      const { recent, recentTotal } = response?.body ?? {};
      if (error || !response?.ok || !Array.isArray(recent)) {
        message.textContent = "Couldn’t load posts. Refresh the page to try again.";
        return;
      }
      if (!recent.length) {
        if (index && recentTotal) return showPosts(0);
        message.textContent = postFilter === "misses" ? "No posts with misses." :
          postFilter === "checked" ? "No checked posts." : "No posts in this period.";
        return;
      }
      message.textContent = postFilter === "checked" ? "Recently checked posts" :
        postFilter === "misses" ? "Posts with misses" : "All recorded posts";
      for (const post of recent) {
        const li = postRow(post, local);
        if (li) list.append(li);
      }
      start = index;
      count.textContent = (index + 1) + "–" + (index + recent.length) + " of " + recentTotal;
      pages.hidden = recentTotal <= limit;
      prev.disabled = !index;
      next.disabled = index + recent.length >= recentTotal;
    });
  }
  select.addEventListener("change", () => showPosts(0));
  function turnPage(delta) {
    showPosts(start + delta);
    select.focus({ preventScroll: true });
    controls.scrollIntoView({ block: "start" });
  }
  prev.addEventListener("click", () => turnPage(-limit));
  next.addEventListener("click", () => turnPage(limit));
  showPosts(0);
}

function addRecord(a, minimum) {
  const tr = element("tr", undefined, "record");
  const clean = element("td", a.checkedPosts ? a.cleanPosts + "/" + a.checkedPosts : "–");
  const handle = element("td", "@" + a.handle);
  handle.append(element("small", a.posts.toLocaleString() + (a.posts === 1 ? " post" : " posts")));
  const accuracy = element("td");
  accuracy.append(element("span", a.numbers ? percent.format(a.accuracy) : "–", "accuracy"));
  if (a.numbers) accuracy.append(element("small", a.held + "/" + a.numbers + " held"));
  const misses = element("td", a.numbers ? a.off.toLocaleString() : "–", "misses");
  const score = element("td");
  clean.dataset.label = "Clean posts";
  accuracy.dataset.label = "Accuracy";
  misses.dataset.label = "Misses";
  score.dataset.label = a.ranked ? "Rank score" : "Posts toward rank";
  score.append(a.ranked ? element("span", (a.rankScore * 100).toFixed(1) + " pts", "score") : progress(a, minimum));
  const control = element("td");
  const button = element("button");
  button.append(element("span", undefined, "arrow"));
  button.setAttribute("aria-label", "Details for @" + a.handle);
  button.setAttribute("aria-expanded", "false");
  control.append(button);
  tr.append(element("td", a.rank ?? "–"), handle, clean, accuracy, misses, score, control);

  const details = element("tr", undefined, "expanded");
  details.id = "details-" + a.handle;
  details.hidden = true;
  button.setAttribute("aria-controls", details.id);
  tr.addEventListener("click", () => {
    details.hidden = !details.hidden;
    button.setAttribute("aria-expanded", String(!details.hidden));
    if (!details.hidden && !details.childElementCount) {
      const cell = element("td");
      cell.colSpan = 7;
      details.append(cell);
      evidence(a, cell);
    }
  });
  byId("rows").append(tr, details);
}

function updateCounts(counts) {
  for (const option of filter.options) {
    const count = counts?.[option.value];
    option.text = labels[option.index] + (count === undefined ? "" : " · " + count.toLocaleString());
  }
}

function updateReset() {
  reset.disabled = !search.value && !days.selectedIndex && !filter.selectedIndex && !sort.selectedIndex;
}

function load(start = 0) {
  clearTimeout(debounce);
  const current = ++generation;
  const q = search.value.trim();
  const status = byId("status");
  const info = byId("wallets");
  offset = start;
  info.hidden = table.hidden = pager.hidden = true;
  updateReset();
  status.textContent = source === "chain" ? "Reading Solana receipts…" : "Loading records…";
  chrome.runtime.sendMessage({
    type: "leaderboard", source, q, offset, limit, status: filter.value, sort: sort.value, days: days.value,
  }, (response) => {
    const error = chrome.runtime.lastError;
    if (current !== generation) return; // A slower response belongs to a previous tab or search.
    byId("rows").replaceChildren();
    const body = response?.body;
    if (error || !response?.ok || !body?.summary || !body?.counts) {
      updateCounts();
      for (const key of fields) byId(key).textContent = "–";
      status.textContent = body?.error || (response?.ok
        ? "Update the local server and refresh this page."
        : "Can’t reach Receipts. Run bun run src/server.ts on this computer, then choose Refresh.");
      return;
    }
    const { accounts, wallets, summary, total, minPosts } = body;
    for (const key of fields) byId(key).textContent = summary[key].toLocaleString();
    updateCounts({ ...body.counts, all: summary.accounts });
    byId("minimum").textContent = minPosts;
    byId("scoreTitle").textContent = !summary.ranked ? "Posts toward rank" : summary.ranked === summary.accounts ? "Rank score" : "Score or progress";
    if (source === "chain" && wallets.length) {
      info.hidden = false;
      const counts = wallets.map((w) => w.address.slice(0, 6) + "… " + (w.error ? "unavailable" : w.receipts + " receipts"));
      info.textContent = (body.partial ? "Incomplete results. " : "") + "Up to 1,000 recent transactions per wallet. " + counts.join(" · ");
    }
    if (!accounts.length) {
      if (offset && total) return load(0);
      if (source === "chain" && !wallets.length) status.textContent = "No wallets configured. Set RECEIPTS_WALLETS on your local server and restart it.";
      else if (summary.accounts && q) status.textContent = "No matching accounts. Try another handle or reset the filters.";
      else if (summary.accounts && filter.value === "ranked") status.textContent = "No account has reached " + minPosts + " checked posts in this period.";
      else if (summary.accounts) status.textContent = "No matching accounts. Choose another group or reset the filters.";
      else if (days.value !== "0") status.textContent = "No dated posts in this period. Choose All time to include undated posts.";
      else if (source === "local") status.textContent = "No records yet. Open X with Receipts enabled and check a crypto post to add one.";
      else status.textContent = body.partial ? "No records available. Check the wallet addresses and RPC connection." : "No account receipts found in the transactions read.";
      return;
    }
    const range = total === 1 ? "1 account" :
      "Showing " + (offset + 1).toLocaleString() + "–" + (offset + accounts.length).toLocaleString() + " of " + total.toLocaleString() + " accounts";
    status.textContent = range + (days.value !== "0" ? " · Undated posts excluded" : "");
    for (const account of accounts) addRecord(account, minPosts);
    table.hidden = pager.hidden = false;
    byId("page").textContent = "Page " + (offset / limit + 1) + " of " + Math.ceil(total / limit);
    byId("prev").disabled = !offset;
    byId("next").disabled = offset + limit >= total;
  });
}

function clearFilters() {
  days.selectedIndex = filter.selectedIndex = sort.selectedIndex = 0;
  search.value = "";
}

function changePeriod() {
  for (const key of fields) byId(key).textContent = "–";
  updateCounts();
  load();
}

filter.addEventListener("change", () => load());
sort.addEventListener("change", () => load());
days.addEventListener("change", changePeriod);
reset.addEventListener("click", () => {
  clearFilters();
  changePeriod();
  search.focus();
});
for (const id of ["local", "chain"]) {
  byId(id).addEventListener("click", () => {
    if (source === id) return;
    byId(source).setAttribute("aria-pressed", "false");
    source = id;
    byId(id).setAttribute("aria-pressed", "true");
    clearFilters();
    changePeriod();
  });
}
byId("explain").addEventListener("click", () => {
  const method = byId("method");
  method.hidden = !method.hidden;
  byId("explain").setAttribute("aria-expanded", String(!method.hidden));
});
byId("refresh").addEventListener("click", () => load(offset));
for (const [id, delta] of [["prev", -limit], ["next", limit]]) {
  byId(id).addEventListener("click", () => {
    load(Math.max(0, offset + delta));
    search.focus({ preventScroll: true });
    search.scrollIntoView({ block: "center" });
  });
}
search.addEventListener("input", () => {
  generation++;
  updateReset();
  clearTimeout(debounce);
  debounce = setTimeout(() => load(), 150);
});
load();

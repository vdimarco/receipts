// Account summaries come from the same scoring function as the CLI. Only one page is rendered at a time.
const byId = (id) => document.getElementById(id);
const table = document.querySelector("table");
const pager = document.querySelector("nav");
const search = byId("query");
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

function evidence(a, cell) {
  const profile = element("a", "@" + a.handle + " on X ↗");
  profile.href = "https://x.com/" + encodeURIComponent(a.handle);
  profile.target = "_blank";
  profile.rel = "noopener noreferrer";
  const facts = [];
  if (a.numbers) {
    if (a.ranked) facts.push(Math.round(a.cleanRate * 100) + "% clean posts");
    facts.push(Math.round(a.accuracy * 100) + "% of checked numbers held up");
    facts.push(a.off + " off (" + a.olderData + " matched earlier data)");
  }
  if (source === "local") {
    facts.push(a.unknown + " unverified", a.opinion + " opinion or forecast");
    if (a.notes) facts.push("Community Notes on " + a.notes + (a.notes === 1 ? " post" : " posts"));
    if (a.agree + a.disagree) facts.push("Reader votes on the marks — " + a.agree + " agree, " + a.disagree + " disagree");
  }
  cell.append(profile, element("p", facts.join(" · ")));
  if (!a.checkedPosts) {
    cell.append(element("p", "No numbers could be checked for this account."));
    return;
  }
  const message = element("strong", "Loading recent checks…");
  cell.append(message);
  chrome.runtime.sendMessage({ type: "evidence", handle: a.handle, source }, (response) => {
    const recent = response?.body?.recent;
    if (chrome.runtime.lastError || !response?.ok || !recent?.length) {
      message.textContent = "Couldn’t load posts. Refresh the page to try again.";
      return;
    }
    message.textContent = "Recently checked posts";
    const list = element("ul");
    for (const post of recent) {
      const match = post.url?.match(/^https:\/\/x\.com\/\w{1,15}\/status\/(\d+)$/);
      if (!match) continue;
      const li = element("li");
      const date = post.postedAt?.slice(0, 10) ?? "Post " + match[1];
      const link = element("a", date + " ↗");
      link.href = post.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", date + " · Open post " + match[1] + " on X");
      li.append(link, post.held + " of " + (post.held + post.off) + " held up" + (post.olderData ? " · " + post.olderData + " stale" : ""));
      list.append(li);
    }
    cell.append(list);
  });
}

function addRecord(a, minimum) {
  const tr = element("tr", undefined, "record");
  const clean = element("td", a.checkedPosts ? a.cleanPosts + "/" + a.checkedPosts : "–");
  const held = element("td", a.numbers ? a.held + "/" + a.numbers : "–");
  const score = element("td");
  clean.dataset.label = "Clean posts";
  held.dataset.label = "Numbers held";
  score.dataset.label = a.ranked ? "Rank score" : "Posts toward rank";
  score.append(a.ranked ? element("span", (a.rankScore * 100).toFixed(1) + " pts", "score") : progress(a, minimum));
  const control = element("td");
  const button = element("button");
  button.append(element("span", undefined, "arrow"));
  button.setAttribute("aria-label", "Details for @" + a.handle);
  button.setAttribute("aria-expanded", "false");
  control.append(button);
  tr.append(element("td", a.rank ?? "–"), element("td", "@" + a.handle), clean, held, score, control);

  const details = element("tr", undefined, "expanded");
  details.id = "details-" + a.handle;
  details.hidden = true;
  button.setAttribute("aria-controls", details.id);
  tr.addEventListener("click", () => {
    details.hidden = !details.hidden;
    button.setAttribute("aria-expanded", String(!details.hidden));
    if (!details.hidden && !details.childElementCount) {
      const cell = element("td");
      cell.colSpan = 6;
      details.append(cell);
      evidence(a, cell);
    }
  });
  byId("rows").append(tr, details);
}

function load(start = 0) {
  clearTimeout(debounce);
  const current = ++generation;
  const q = search.value.trim();
  const status = byId("status");
  const info = byId("wallets");
  offset = start;
  info.hidden = table.hidden = pager.hidden = true;
  status.textContent = source === "chain" ? "Reading Solana receipts…" : "Loading records…";
  chrome.runtime.sendMessage({ type: "leaderboard", source, q, offset, limit }, (response) => {
    const error = chrome.runtime.lastError;
    if (current !== generation) return; // A slower response belongs to a previous tab or search.
    byId("rows").replaceChildren();
    const body = response?.body;
    if (error || !response?.ok || !body?.summary) {
      for (const key of fields) byId(key).textContent = "–";
      status.textContent = body?.error || (response?.ok
        ? "Update the local server and refresh this page."
        : "Can’t reach Receipts. Run bun run src/server.ts on this computer, then choose Refresh.");
      return;
    }
    const { accounts, wallets, summary, total, minPosts } = body;
    for (const key of fields) byId(key).textContent = summary[key].toLocaleString();
    byId("minimum").textContent = minPosts;
    byId("scoreTitle").textContent = !summary.ranked ? "Posts toward rank" : summary.ranked === summary.accounts ? "Rank score" : "Score or progress";
    if (source === "chain" && wallets.length) {
      info.hidden = false;
      const counts = wallets.map((w) => w.address.slice(0, 6) + "… " + (w.error ? "unavailable" : w.receipts + " receipts"));
      info.textContent = (body.partial ? "Incomplete results. " : "") + "Up to 1,000 recent transactions per wallet. " + counts.join(" · ");
    }
    status.textContent = "";
    if (!accounts.length) {
      if (offset && total) return load(0);
      if (q && summary.accounts) status.textContent = "No matching accounts. Try another handle.";
      else if (source === "local") status.textContent = "No records yet. Open X with Receipts enabled and check a crypto post to add one.";
      else if (!wallets.length) status.textContent = "No wallets configured. Set RECEIPTS_WALLETS on your local server and restart it.";
      else status.textContent = body.partial ? "No records available. Check the wallet addresses and RPC connection." : "No account receipts found in the transactions read.";
      return;
    }
    for (const account of accounts) addRecord(account, minPosts);
    table.hidden = pager.hidden = false;
    byId("page").textContent = "Page " + (offset / limit + 1) + " of " + Math.ceil(total / limit);
    byId("prev").disabled = !offset;
    byId("next").disabled = offset + limit >= total;
  });
}

for (const id of ["local", "chain"]) {
  byId(id).addEventListener("click", () => {
    if (source === id) return;
    byId(source).setAttribute("aria-pressed", "false");
    source = id;
    byId(id).setAttribute("aria-pressed", "true");
    for (const key of fields) byId(key).textContent = "–";
    search.value = "";
    load();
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
  clearTimeout(debounce);
  debounce = setTimeout(() => load(), 150);
});
load();

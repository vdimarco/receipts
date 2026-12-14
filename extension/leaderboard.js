// Draws the account leaderboard. All text goes in through textContent; nothing from the server is parsed as HTML.
const rows = document.getElementById("rows");
const table = document.getElementById("table");
const status = document.getElementById("status");
const td = (text, cls) => {
  const c = document.createElement("td");
  if (cls) c.className = cls;
  c.textContent = text;
  return c;
};
const pct = (x) => (x === undefined || x === null ? "–" : `${Math.round(x * 100)}%`);

function load(source) {
  document.getElementById("local").classList.toggle("on", source === "local");
  document.getElementById("chain").classList.toggle("on", source === "chain");
  status.textContent = source === "chain" ? "Reading Receipts memos from Solana devnet…" : "Loading…";
  table.hidden = true;
  chrome.runtime.sendMessage({ type: "leaderboard", source }, (res) => {
    if (!res?.ok) {
      status.textContent = "The local server isn't running. Start it with: bun run src/server.ts";
      return;
    }
    const { accounts, wallets } = res.body;
    const n = (k, word) => `${k} ${word}${k === 1 ? "" : "s"}`;
    const ws = (wallets || []).map((w) => (w.error ? `${w.address.slice(0, 6)}… not read` : w.receipts !== undefined ? `${w.address.slice(0, 6)}… ${n(w.receipts, "receipt")}` : `${w.address.slice(0, 6)}…`));
    status.textContent =
      source === "chain"
        ? `${n(accounts.length, "account")} from ${ws.length ? ws.join(", ") : "no checker wallets (set SOLANA_KEYPAIR or RECEIPTS_WALLETS)"}.`
        : `${n(accounts.length, "account")} checked on this computer.`;
    rows.replaceChildren();
    let rank = 0;
    for (const a of accounts) {
      const tr = document.createElement("tr");
      tr.append(td(a.ranked ? String(++rank) : "–"));
      const who = document.createElement("td");
      const link = document.createElement("a");
      link.href = `https://x.com/${encodeURIComponent(a.handle)}`;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = `@${a.handle}`;
      who.append(link);
      if (!a.ranked) who.append(document.createTextNode(" (not enough checks yet)"));
      tr.append(who);
      tr.append(td(`${a.held} of ${a.numbers}`, "n"));
      tr.append(td(pct(a.accuracy), `n ${a.accuracy >= 0.8 ? "good" : a.accuracy < 0.5 ? "bad" : ""}`));
      tr.append(td(pct(a.rankScore), "n"));
      tr.append(td(String(a.olderData), "n"));
      tr.append(td(String(a.notes), "n"));
      tr.append(td(a.communityAgree === undefined ? "–" : `${pct(a.communityAgree)} of ${a.agree + a.disagree}`, "n"));
      rows.append(tr);
    }
    table.hidden = !accounts.length;
    if (!accounts.length) status.textContent += " Browse crypto posts on X with the server running to add some.";
  });
}
document.getElementById("local").addEventListener("click", () => load("local"));
document.getElementById("chain").addEventListener("click", () => load("chain"));
load("local");

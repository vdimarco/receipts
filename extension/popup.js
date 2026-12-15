const on = document.getElementById("on");
const status = document.getElementById("status");
chrome.storage.local.get({ enabled: true }, (v) => (on.checked = v.enabled));
on.addEventListener("change", () => chrome.storage.local.set({ enabled: on.checked }));
chrome.runtime.sendMessage({ type: "health" }, (res) => {
  if (chrome.runtime.lastError || !res?.ok) {
    status.textContent = "Start the local server with bun run src/server.ts";
    return;
  }
  const b = res.body;
  status.textContent = `Connected · CoinGecko ${b.coingeckoKey ? "API" : "public API"} · ${b.receipts ? "Solana on" : "Solana off"}`;
});
document.getElementById("board").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("leaderboard.html") }));

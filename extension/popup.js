const on = document.getElementById("on");
const status = document.getElementById("status");
chrome.storage.local.get({ enabled: true }, (v) => (on.checked = v.enabled));
on.addEventListener("change", () => chrome.storage.local.set({ enabled: on.checked }));
chrome.runtime.sendMessage({ type: "health" }, (res) => {
  if (!res?.ok) {
    status.textContent = "Server not running. Start it with: bun run src/server.ts";
    return;
  }
  const b = res.body;
  status.textContent = `Server running. CoinGecko key: ${b.coingeckoKey ? "yes" : "no (public API)"}. Solana receipts: ${b.receipts ? "on" : "off"}.`;
});
document.getElementById("board").addEventListener("click", () => chrome.tabs.create({ url: chrome.runtime.getURL("leaderboard.html") }));

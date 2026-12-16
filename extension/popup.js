const on = document.getElementById("on");
const hosted = document.getElementById("hosted");
const status = document.getElementById("status");
const board = document.getElementById("board");
const access = { origins: ["https://receipts-audit-production.up.railway.app/*"] };
let revision = 0;

function busy(value) {
  if (value) revision++;
  on.disabled = hosted.disabled = board.disabled = value;
}

async function show(message) {
  const current = ++revision;
  document.getElementById("destination").textContent = hosted.checked ? "Open live checker" : "Open account records";
  busy(false);
  if (message || !on.checked) {
    status.textContent = message || "Checks on X are paused.";
    return;
  }
  status.textContent = hosted.checked ? "Checking hosted service…" : "Checking the local server…";
  const type = hosted.checked ? "hosted-health" : "health";
  const res = await chrome.runtime.sendMessage({ type }).catch(() => null);
  if (revision !== current) return;
  if (hosted.checked) {
    status.textContent = res?.ok ? "Connected · Hosted checks" : "Hosted checks unavailable. Try again later.";
  } else if (!res?.ok) {
    status.textContent = "Start the local server with bun run src/server.ts";
  } else {
    const b = res.body;
    status.textContent = `Connected · CoinGecko ${b.coingeckoKey ? "API" : "public API"} · ${b.receipts ? "Solana on" : "Solana off"}`;
  }
}

async function restore(message) {
  try {
    const prefs = await chrome.storage.local.get({ enabled: true, hosted: false });
    on.checked = prefs.enabled === true;
    hosted.checked = prefs.hosted === true && await chrome.permissions.contains(access);
    if (prefs.hosted && !hosted.checked) await chrome.storage.local.set({ hosted: false });
    show(message);
  } catch {
    status.textContent = "Couldn’t read extension settings. Reopen Receipts.";
  }
}

on.addEventListener("change", async () => {
  busy(true);
  try {
    await chrome.storage.local.set({ enabled: on.checked });
    show();
  } catch {
    restore("Couldn’t change the setting. Try again.");
  }
});

hosted.addEventListener("change", async () => {
  busy(true);
  try {
    // Request only from this gesture, after displaying the disclosure.
    if (hosted.checked && !await chrome.permissions.request(access)) {
      hosted.checked = false;
      show("Permission declined. Hosted checks are off.");
      return;
    }
    await chrome.storage.local.set({ hosted: hosted.checked });
    if (!hosted.checked && !await chrome.permissions.remove(access).catch(() => false)) {
      show("Hosted checks are off. Review any remaining site access in Chrome.");
      return;
    }
    show();
  } catch {
    restore("Couldn’t change hosted checks. Check Chrome’s site permissions.");
  }
});

chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (hosted.checked && origins?.includes(access.origins[0])) {
    hosted.checked = false;
    show("Site access removed. Hosted checks are off.");
  }
});

board.addEventListener("click", () => chrome.tabs.create({
  url: hosted.checked ? "https://receipts-blush.vercel.app/live.html" : chrome.runtime.getURL("leaderboard.html"),
}));
restore();

document.getElementById("radar").addEventListener("click", () => chrome.tabs.create({
  url: chrome.runtime.getURL("radar.html"),
}));

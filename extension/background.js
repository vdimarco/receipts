importScripts("radar-worker.js");

// Local commands always stay on loopback. Hosted checks have a separate URL-only path.
const SERVER = "http://127.0.0.1:8787";
const HOSTED = "https://receipts-audit-production.up.railway.app";
const access = { origins: [HOSTED + "/*"] };
const pending = new Set();

// A random ID for this browser, so a reader gets one vote per post. It names no person.
let voter;
function voterId() {
  return voter ??= new Promise((resolve) => {
    chrome.storage.local.get({ voter: "" }, (v) => {
      if (v.voter) return resolve(v.voter);
      const id = crypto.randomUUID();
      chrome.storage.local.set({ voter: id }, () => resolve(id));
    });
  });
}

function call(path, init, reply) {
  fetch(`${SERVER}${path}`, init)
    .then(async (r) => {
      const body = await r.json();
      reply({ ok: r.ok && !body?.error, status: r.status, body });
    })
    .catch((e) => reply({ ok: false, error: String(e) }));
}
const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

function cancelHosted() {
  for (const controller of pending) controller.abort();
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && [changes.hosted, changes.enabled].some(c => c && c.newValue !== true)) cancelHosted();
});
chrome.permissions.onRemoved.addListener(({ origins }) => {
  if (!origins?.includes(access.origins[0])) return;
  cancelHosted();
  chrome.storage.local.set({ hosted: false });
});

async function hostedCall(msg) {
  const fail = (status, error) => ({ ok: false, status, body: { error } });
  const check = msg.type === "hosted-check";
  let init;
  if (check) {
    const match = typeof msg.url === "string" &&
      /^https:\/\/(?:x|twitter)\.com\/([a-zA-Z0-9_]{1,15})\/status\/([1-9]\d{14,19})$/.exec(msg.url);
    if (!match || Object.keys(msg).length !== 2) return fail(400, "Expected a public X post link.");
    init = post({ url: `https://x.com/${match[1]}/status/${match[2]}` });
  }
  const controller = new AbortController();
  pending.add(controller);
  const timeout = setTimeout(() => controller.abort(), 28_000);
  try {
    const prefs = await chrome.storage.local.get({ enabled: true, hosted: false });
    if (prefs.enabled !== true || prefs.hosted !== true || !await chrome.permissions.contains(access) || controller.signal.aborted) {
      return fail(403, "Hosted checks are off or site access is missing.");
    }
    const response = await fetch(HOSTED + (check ? "/api/check" : "/api/health"), {
      ...init, credentials: "omit", referrerPolicy: "no-referrer", redirect: "error", cache: "no-store", signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!body) return fail(response.status, "The hosted checker returned an invalid response.");
    return { ok: response.ok && !body?.error, status: response.status, body };
  } catch {
    return fail(0, "Couldn’t reach the hosted checker.");
  } finally {
    clearTimeout(timeout);
    pending.delete(controller);
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "hosted-check" || msg?.type === "hosted-health") {
    hostedCall(msg).then(reply);
    return true;
  }
  if (msg?.type === "check") {
    call("/check", post({ text: msg.text, postedAt: msg.postedAt, url: msg.url }), reply);
    return true;
  }
  if (msg?.type === "forecast") {
    call("/forecast", post({ text: msg.text, postedAt: msg.postedAt, url: msg.url, index: msg.index }), reply);
    return true;
  }
  if (msg?.type === "health") {
    call("/health", undefined, reply);
    return true;
  }
  if (msg?.type === "vote") {
    voterId().then((voter) => call("/vote", post({ url: msg.url, vote: msg.vote, voter }), reply));
    return true;
  }
  if (msg?.type === "reason") {
    voterId().then((voter) => call("/feedback", post({ url: msg.url, voter, reason: msg.reason }), reply));
    return true;
  }
  if (msg?.type === "note") {
    call("/note", post({ url: msg.url }), reply);
    return true;
  }
  if (msg?.type === "leaderboard" || msg?.type === "evidence") {
    const source = msg.source === "chain" ? "chain" : "local";
    const page = { source, days: msg.days ?? 0, offset: msg.offset ?? 0, limit: msg.limit ?? 10 };
    if (msg.type === "evidence") {
      const query = new URLSearchParams({ ...page, handle: msg.handle, posts: "1", postFilter: msg.postFilter ?? "checked" });
      call(`/account?${query}`, undefined, reply);
    } else {
      const query = new URLSearchParams({ ...page, q: msg.q ?? "", status: msg.status ?? "all", sort: msg.sort ?? "rank" });
      call(`/leaderboard?${query}`, undefined, reply);
    }
    return true;
  }
});

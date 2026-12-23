// Talks to the local Receipts server. The page never sees the server or any key.
const SERVER = "http://127.0.0.1:8787";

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

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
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

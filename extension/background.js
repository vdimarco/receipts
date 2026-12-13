// Talks to the local Receipts server. The page never sees the server or any key.
const SERVER = "http://127.0.0.1:8787";

// A random ID for this browser, so a reader gets one vote per post. It names no person.
function voterId() {
  return new Promise((resolve) => {
    chrome.storage.local.get({ voter: "" }, (v) => {
      if (v.voter) return resolve(v.voter);
      const id = crypto.randomUUID();
      chrome.storage.local.set({ voter: id }, () => resolve(id));
    });
  });
}

function call(path, init, reply) {
  fetch(`${SERVER}${path}`, init)
    .then((r) => r.json())
    .then((body) => reply({ ok: !body?.error, body }))
    .catch((e) => reply({ ok: false, error: String(e) }));
}
const post = (body) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "check") {
    call("/check", post({ text: msg.text, postedAt: msg.postedAt, url: msg.url }), reply);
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
  if (msg?.type === "note") {
    call("/note", post({ url: msg.url }), reply);
    return true;
  }
  if (msg?.type === "leaderboard") {
    call(`/leaderboard${msg.source === "chain" ? "?source=chain" : ""}`, undefined, reply);
    return true;
  }
});

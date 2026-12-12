// Talks to the local Receipts server. The page never sees the server or any key.
const SERVER = "http://127.0.0.1:8787";

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "check") {
    fetch(`${SERVER}/check`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: msg.text, postedAt: msg.postedAt, url: msg.url }),
    })
      .then((r) => r.json())
      .then((body) => reply({ ok: true, body }))
      .catch((e) => reply({ ok: false, error: String(e) }));
    return true;
  }
  if (msg?.type === "health") {
    fetch(`${SERVER}/health`)
      .then((r) => r.json())
      .then((body) => reply({ ok: true, body }))
      .catch((e) => reply({ ok: false, error: String(e) }));
    return true;
  }
});

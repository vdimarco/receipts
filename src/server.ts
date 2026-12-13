// Local server for the extension. It holds the CoinGecko key, so the key never reaches the browser.
//   POST /check        {"text": "...", "postedAt": "2026-12-12T10:00:00Z", "url": "https://x.com/<handle>/status/<id>"}
//   GET  /health
//   GET  /leaderboard  account scores from this machine's checks; ?source=chain rebuilds them from Solana memos
//   GET  /account?handle=<handle>
//   POST /vote         {"url": "...", "voter": "<random id>", "vote": "agree" | "disagree"}
//   POST /note         {"url": "..."}   X showed a Community Note on this post

import { readChain } from "./chain.ts";
import { check, configFromEnv, type CheckResult } from "./check.ts";
import { b58encode, loadKeypair, type ReceiptOut } from "./receipt.ts";
import { describe, loadStore, recordCheck, recordNote, recordVote, saveStore, scoreAccounts, scoreFor, validHandle } from "./scores.ts";

const cfg = configFromEnv();
const dataPath = process.env.RECEIPTS_DATA || "data/scores.json";
const store = loadStore(dataPath);
const save = () => {
  try {
    saveStore(dataPath, store);
  } catch (e) {
    console.error(`could not save scores: ${e}`);
  }
};
// Checkers whose receipts count on the shared leaderboard: this machine's wallet and any listed in RECEIPTS_WALLETS.
const ownWallet = (() => {
  try {
    return cfg.receipt ? b58encode(loadKeypair(cfg.receipt.keypairPath).publicKey) : undefined;
  } catch {
    return undefined;
  }
})();
const wallets = [...(ownWallet ? [ownWallet] : []), ...(process.env.RECEIPTS_WALLETS ?? "").split(",").map((x) => x.trim()).filter(Boolean)];
const account = (url: unknown) => {
  const m = typeof url === "string" ? url.match(/^https:\/\/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})\/status\//) : null;
  const a = m ? scoreFor(store, m[1]) : undefined;
  return a ? { ...a, line: describe(a) } : undefined;
};
const port = Number(process.env.PORT || 8787);
const cache = new Map<string, { at: number; body: { result: CheckResult; receipt?: ReceiptOut; hash: string } }>();
const TTL = 10 * 60_000;

const cors = (origin: string | null) => ({
  "access-control-allow-origin": origin && /^(chrome|moz)-extension:\/\//.test(origin) ? origin : "null",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type",
  "content-type": "application/json",
});

// One line per check in the server's terminal, so you can see the extension working.
function log(url: unknown, r: CheckResult, ms: number, cached: boolean) {
  const c = r.counts;
  const where = typeof url === "string" ? url.replace(/^https:\/\/(x|twitter)\.com/, "") : "(no url)";
  const what = r.verdicts.length ? `✓${c.checks} ✗${c.off} ?${c.unknown} ~${c.vague}` : "nothing to check";
  console.log(`${new Date().toISOString().slice(11, 19)}  ${where}  ${what}  ${cached ? "(cached)" : `${(ms / 1000).toFixed(1)}s`}`);
}

Bun.serve({
  port,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    const h = cors(req.headers.get("origin"));
    if (req.method === "OPTIONS") return new Response(null, { headers: h });
    if (url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, coingeckoKey: !!cfg.cg.apiKey, receipts: !!cfg.receipt }), { headers: h });
    }
    if (url.pathname === "/check" && req.method === "POST") {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return new Response(JSON.stringify({ error: "send JSON" }), { status: 400, headers: h });
      }
      if (typeof body?.text !== "string" || !body.text.trim()) return new Response(JSON.stringify({ error: "text is required" }), { status: 400, headers: h });
      const key = `${body.text}|${body.postedAt ?? ""}`;
      const hit = cache.get(key);
      if (hit && Date.now() - hit.at < TTL) {
        log(body.url, hit.body.result, 0, true);
        if (recordCheck(store, { url: body.url, result: hit.body.result, hash: hit.body.hash, receipt: hit.body.receipt?.signature })) save();
        return new Response(JSON.stringify({ ...hit.body, cached: true, account: account(body.url) }), { headers: h });
      }
      const t0 = Date.now();
      const out = await check({ text: body.text, postedAt: body.postedAt, url: body.url }, cfg);
      const resp = { result: out.result, receipt: out.receipt, hash: out.hash };
      cache.set(key, { at: Date.now(), body: resp });
      log(body.url, out.result, Date.now() - t0, false);
      if (recordCheck(store, { url: body.url, result: out.result, hash: out.hash, receipt: out.receipt?.signature })) save();
      return new Response(JSON.stringify({ ...resp, account: account(body.url) }), { headers: h });
    }
    if (url.pathname === "/leaderboard" && req.method === "GET") {
      if (url.searchParams.get("source") === "chain") {
        const read = await readChain(wallets, { rpcUrl: cfg.receipt?.rpcUrl });
        const accounts = scoreAccounts(read.store).map((a) => ({ ...a, line: describe(a) }));
        return new Response(JSON.stringify({ source: "chain", wallets: read.wallets, accounts }), { headers: h });
      }
      const accounts = scoreAccounts(store).map((a) => ({ ...a, line: describe(a) }));
      return new Response(JSON.stringify({ source: "local", wallets: wallets.map((address) => ({ address })), accounts }), { headers: h });
    }
    if (url.pathname === "/account" && req.method === "GET") {
      const handle = url.searchParams.get("handle");
      if (!validHandle(handle)) return new Response(JSON.stringify({ error: "bad handle" }), { status: 400, headers: h });
      const a = scoreFor(store, handle);
      return new Response(JSON.stringify(a ? { ...a, line: describe(a) } : { handle, line: `@${handle}: no checked numbers yet` }), { headers: h });
    }
    if ((url.pathname === "/vote" || url.pathname === "/note") && req.method === "POST") {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return new Response(JSON.stringify({ error: "send JSON" }), { status: 400, headers: h });
      }
      const ok = url.pathname === "/vote" ? recordVote(store, body?.url, body?.voter, body?.vote) : recordNote(store, body?.url);
      if (!ok) return new Response(JSON.stringify({ error: "not recorded" }), { status: 400, headers: h });
      save();
      return new Response(JSON.stringify({ ok: true, account: account(body.url) }), { headers: h });
    }
    return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: h });
  },
});
console.log(`receipts server on http://127.0.0.1:${port}  (CoinGecko key: ${cfg.cg.apiKey ? "yes" : "no, public API"}; Solana receipts: ${cfg.receipt ? "on" : "off"}; scores in ${dataPath})`);

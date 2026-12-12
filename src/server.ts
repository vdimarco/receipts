// Local server for the extension. It holds the CoinGecko key, so the key never reaches the browser.
//   POST /check  {"text": "...", "postedAt": "2026-12-12T10:00:00Z", "url": "https://x.com/..."}
//   GET  /health

import { check, configFromEnv, type CheckResult } from "./check.ts";
import type { ReceiptOut } from "./receipt.ts";

const cfg = configFromEnv();
const port = Number(process.env.PORT || 8787);
const cache = new Map<string, { at: number; body: { result: CheckResult; receipt?: ReceiptOut; hash: string } }>();
const TTL = 10 * 60_000;

const cors = (origin: string | null) => ({
  "access-control-allow-origin": origin && /^(chrome|moz)-extension:\/\//.test(origin) ? origin : "null",
  "access-control-allow-methods": "POST, GET, OPTIONS",
  "access-control-allow-headers": "content-type",
  "content-type": "application/json",
});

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
      if (hit && Date.now() - hit.at < TTL) return new Response(JSON.stringify({ ...hit.body, cached: true }), { headers: h });
      const out = await check({ text: body.text, postedAt: body.postedAt, url: body.url }, cfg);
      const resp = { result: out.result, receipt: out.receipt, hash: out.hash };
      cache.set(key, { at: Date.now(), body: resp });
      return new Response(JSON.stringify(resp), { headers: h });
    }
    return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: h });
  },
});
console.log(`receipts server on http://127.0.0.1:${port}  (CoinGecko key: ${cfg.cg.apiKey ? "yes" : "no, public API"}; Solana receipts: ${cfg.receipt ? "on" : "off"})`);

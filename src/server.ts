// Local API for the extension. Bind only to loopback, keep provider keys here.
import { readChain, type ChainRead } from "./chain.ts";
import { check, configFromEnv, type CheckConfig, type CheckInput, type CheckResult } from "./check.ts";
import { postedFromId } from "./grade.ts";
import { realDeps, type Deps } from "./ledger.ts";
import { b58encode, loadKeypair, type ReceiptOut } from "./receipt.ts";
import {
  describe, hasFailedSource, MIN_POSTS, parseStatusUrl, postsFor, recordCheck, recordNote, recordVote,
  scoreAccounts, scoreFor, validHandle, type Store,
} from "./scores.ts";
import { openScores } from "./server-store.ts";

const CHECK_TTL = 10 * 60_000;
const CHAIN_TTL = 60_000;
const MAX_CACHED = 256;
const MAX_ACTIVE = 8;
const TIMEOUT = 45_000;
type Checked = { result: CheckResult; receipt?: ReceiptOut; hash: string; previousKept?: boolean };

// Bound the whole provider sequence, including retries and backoff, not just each fetch.
function withDeadline(deps: Deps) {
  const deadline = performance.now() + TIMEOUT;
  const signal = AbortSignal.timeout(TIMEOUT);
  const bounded: Deps = {
    now: deps.now,
    fetch: ((input, init) => deps.fetch(input, {
      ...init,
      signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal,
    })) as typeof fetch,
    async sleep(ms) {
      if (performance.now() + ms >= deadline) throw new DOMException("Provider busy", "TimeoutError");
      await deps.sleep(ms);
    },
  };
  return { bounded, signal };
}

function board(store: Store) {
  const accounts = scoreAccounts(store);
  const summary = { accounts: accounts.length, ranked: 0, checkedPosts: 0, numbers: 0 };
  for (const a of accounts) {
    if (a.ranked) summary.ranked++;
    summary.checkedPosts += a.checkedPosts;
    summary.numbers += a.numbers;
  }
  return { accounts, summary };
}

function account(store: Store, handle: string, includePosts = false) {
  const a = scoreFor(store, handle);
  const data = a ? { ...a, line: describe(a) } : { handle, line: `@${handle}: no checked numbers yet` };
  if (!includePosts) return data;
  const recent = postsFor(store, handle)
    .filter((p) => p.held + p.off > 0)
    .sort((x, y) => y.checkedAt.localeCompare(x.checkedAt) || y.key.localeCompare(x.key))
    .slice(0, 10)
    .map((p) => ({
      url: `https://x.com/${p.handle}/status/${p.key}`, held: p.held, off: p.off, olderData: p.olderData,
      postedAt: p.postedAt, checkedAt: p.checkedAt,
    }));
  return { ...data, recent };
}

interface Options {
  cfg: CheckConfig;
  dataPath: string;
  wallets?: string[];
  chainRpc?: string;
  port?: number;
  log?: (message: string) => void;
}

export function startServer({ cfg, dataPath, wallets = [], chainRpc, port = 0, log }: Options) {
  const deps = cfg.deps ?? realDeps;
  const now = () => deps.now().getTime();
  let localBoard: ReturnType<typeof board> | undefined;
  const local = openScores(dataPath, () => { localBoard = undefined; });
  const cache = new Map<string, { expires: number; body: Checked }>();
  const active = new Map<string, Promise<Checked>>();

  // Keep the raw records for evidence links and reuse the same ranking across pages.
  type ChainView = ChainRead & { board: ReturnType<typeof board> };
  let chain: { expires: number; view: ChainView } | undefined;
  let reading: Promise<ChainView> | undefined;
  async function chainView() {
    if (chain && chain.expires > now()) return chain.view;
    return reading ??= readChain(wallets, { rpcUrl: chainRpc || cfg.receipt?.rpcUrl, fetch: withDeadline(deps).bounded.fetch })
      .then((read) => {
        const view = { ...read, board: board(read.store) };
        chain = { expires: now() + CHAIN_TTL, view };
        return view;
      })
      .finally(() => { reading = undefined; });
  }

  async function run(input: CheckInput, key: string, postKey?: string) {
    const start = now();
    const { bounded, signal } = withDeadline(deps);
    const { result, receipt, hash } = await check(input, { ...cfg, deps: bounded });
    signal.throwIfAborted();
    const body: Checked = { result, receipt, hash };
    if (postKey && result.verdicts.length) {
      const saved = await local.write(postKey, (store) => !!recordCheck(store, {
        url: input.url, result, hash, receipt: receipt?.signature, now: new Date(result.checkedAt),
      }));
      if (!saved) body.previousKept = true;
    }
    const { checks, off, unknown, vague } = result.counts;
    log?.(`${postKey ?? "(no url)"}  ✓${checks} ✗${off} ?${unknown} ~${vague}  ${now() - start}ms`);
    if (hasFailedSource(result)) return body;
    // A fresh post must switch to historical checks at the one-hour boundary.
    const cutoff = input.postedAt ? Date.parse(input.postedAt) + 3_600_000 : 0;
    const expires = Math.min(start + CHECK_TTL, cutoff >= start ? cutoff : Infinity);
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!);
    cache.set(key, { expires, body });
    return body;
  }

  return Bun.serve({
    hostname: "127.0.0.1", port, maxRequestBodySize: 16 * 1024, idleTimeout: 60,
    async fetch(req) {
      const { pathname, searchParams: params } = new URL(req.url);
      const origin = req.headers.get("origin");
      const headers = new Headers({ "cache-control": "no-store" });
      const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
      const error = (message: string, status = 400) => json({ error: message }, status);
      if (origin) {
        if (!/^(chrome|moz)-extension:\/\/[\w-]+$/.test(origin)) return error("extension only", 403);
        headers.set("access-control-allow-origin", origin);
        headers.set("access-control-allow-methods", "POST, GET, OPTIONS");
        headers.set("access-control-allow-headers", "content-type");
      }
      if (req.method === "OPTIONS") return new Response(null, { headers, status: 204 });
      if (req.method === "GET" && pathname === "/health") {
        return json({ ok: true, coingeckoKey: !!cfg.cg.apiKey, receipts: !!cfg.receipt });
      }
      try {
        if (req.method === "GET" && (pathname === "/leaderboard" || pathname === "/account")) {
          const source = params.get("source") ?? "local";
          if (source !== "local" && source !== "chain") return error("bad source");
          if (pathname === "/account") {
            const handle = params.get("handle");
            if (!validHandle(handle)) return error("bad handle");
            const store = source === "chain" ? (await chainView()).store : local.store;
            return json(account(store, handle, params.get("posts") === "1"));
          }
          const offset = Number(params.get("offset") ?? 0);
          const limit = Number(params.get("limit") ?? 50);
          if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
            return error("offset must be nonnegative and limit must be 1–100");
          }
          const q = (params.get("q") ?? "").trim().replace(/^@/, "").toLowerCase();
          const view = source === "chain" ? await chainView() : undefined;
          const { accounts, summary } = view?.board ?? (localBoard ??= board(local.store));
          const filtered = q ? accounts.filter((a) => a.handle.toLowerCase().includes(q)) : accounts;
          return json({
            source, minPosts: MIN_POSTS, summary, offset, limit, total: filtered.length,
            wallets: view?.wallets ?? wallets.map((address) => ({ address })),
            partial: view?.wallets.some((w) => !!w.error) ?? false,
            accounts: filtered.slice(offset, offset + limit).map((a) => ({ ...a, line: describe(a) })),
          });
        }
        if (req.method !== "POST" || !["/check", "/vote", "/note"].includes(pathname)) return error("not found", 404);
        if (!/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type") ?? "")) return error("send JSON", 415);
        const body: any = await req.json().catch(() => undefined);
        if (!body || typeof body !== "object" || Array.isArray(body)) return error("send a JSON object");
        const post = parseStatusUrl(body.url);
        if (!post && (body.url !== undefined || pathname !== "/check")) return error("bad status URL");
        const url = post && `https://x.com/${post.handle}/status/${post.id}`;
        const postKey = post && `${post.handle.toLowerCase()}/${post.id}`;
        if (pathname !== "/check") {
          const ok = await local.write(postKey!, (store) => pathname === "/vote"
            ? recordVote(store, url, body.voter, body.vote)
            : recordNote(store, url));
          if (!ok) return error("not recorded");
          return json({ ok: true, account: account(local.store, post!.handle) });
        }
        const text = body.text;
        if (typeof text !== "string" || !text.trim()) return error("text is required");
        if (text.length > 2000) return error("text exceeds 2,000 characters", 413);
        const time = body.postedAt === undefined && post ? postedFromId(post.id) : body.postedAt;
        if (time !== undefined && (typeof time !== "string" || !Number.isFinite(Date.parse(time)) || Date.parse(time) > now())) {
          return error("postedAt must be a valid past timestamp");
        }
        const postedAt = time === undefined ? undefined : new Date(time).toISOString();
        // The post identity is part of both the result hash and the Solana memo.
        const key = JSON.stringify([postKey, postedAt, text]);
        const hit = cache.get(key);
        let response: Checked & { cached?: boolean };
        if (hit && hit.expires > now() && (!postKey || !hit.body.result.verdicts.length || local.store.posts[postKey]?.hash === hit.body.hash)) {
          response = { ...hit.body, cached: true };
        } else {
          cache.delete(key);
          let job = active.get(key);
          if (!job) {
            if (active.size >= MAX_ACTIVE) {
              headers.set("retry-after", "2");
              return error("Checker busy. Try again shortly.", 429);
            }
            job = run({ text, postedAt, url }, key, postKey).finally(() => active.delete(key));
            active.set(key, job);
          }
          response = await job;
        }
        return json({ ...response, account: post && account(local.store, post.handle) });
      } catch (e) {
        if (e instanceof Error && e.name === "TimeoutError") return error("Provider timed out. Try again shortly.", 504);
        log?.(`Request failed: ${e}`);
        return error("Request failed. Check the local server log.", 500);
      }
    },
  });
}

if (import.meta.main) {
  const cfg = configFromEnv();
  const dataPath = process.env.RECEIPTS_DATA || "data/scores.json";
  const wallets = (process.env.RECEIPTS_WALLETS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (cfg.receipt) wallets.unshift(b58encode(loadKeypair(cfg.receipt.keypairPath).publicKey));
  const server = startServer({
    cfg, dataPath, wallets: [...new Set(wallets)], chainRpc: process.env.SOLANA_RECEIPT_RPC_URL,
    port: Number(process.env.PORT || 8787), log: console.log,
  });
  console.log(`receipts server on ${server.url}  (CoinGecko key: ${cfg.cg.apiKey ? "yes" : "no, public API"}; Solana receipts: ${cfg.receipt ? "on" : "off"}; scores in ${dataPath})`);
}

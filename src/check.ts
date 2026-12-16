// One check: post text in, verdicts with sources out.

import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseClaims, type Claim } from "./claims.ts";
import { CoinGecko, observationTime, type CgConfig, type MarketWide } from "./coingecko.ts";
import type { Fig } from "./fig.ts";
import { Ledger, realDeps, type Deps } from "./ledger.ts";
import { memoV2, receiptCluster, resultHash, writeReceipt, type ReceiptOut } from "./receipt.ts";
import { hasFailedSource, parseStatusUrl } from "./scores.ts";
import { MAINNET_RPC, topHolderShares } from "./solana.ts";
import { context, findDataTime, MAX_TOKENS, scoreCounts, verify, type Status, type TokenData } from "./verify.ts";

export interface CheckInput {
  text: string;
  /** ISO time the post was published. Posts older than an hour are checked against data at that time. */
  postedAt?: string;
  url?: string;
}

export interface CheckConfig {
  cg: CgConfig;
  /** Opt in to the numeric comparison for consumers that discard the prose. */
  includeObserved?: boolean;
  /** Public link checks require historical readings even when the post is recent. */
  atPublication?: boolean;
  solanaRpc?: string;
  receipt?: { keypairPath: string; rpcUrl?: string };
  outDir?: string;
  deps?: Deps;
}

export interface SourceOut {
  id: number;
  label: string;
  url: string;
  fetchedAt: string;
  status: number;
  /** Includes invalid JSON and RPC errors returned with a successful HTTP status. */
  failed?: true;
  responseSha256: string;
}

export interface VerdictOut {
  kind: Claim["kind"];
  /** Primary figure in the claim's units. For ATH this is percent from the high. */
  observed?: number;
  observedAt?: string;
  token?: string;
  /** "market" when the claim is about the whole crypto market. */
  scope?: "market";
  /** Off at the post time, but the post's figures matched CoinGecko a few hours earlier. */
  olderData?: boolean;
  /** Only today's data is available for context on this older post. */
  currentData?: boolean;
  anchor: string;
  index: number;
  status: Status;
  text: string;
  sources: number[];
}

export interface CheckResult {
  version: 1;
  checkedAt: string;
  postedAt?: string;
  url?: string;
  textSha256: string;
  counts: Record<Status, number>;
  verdicts: VerdictOut[];
  context: { token: string; text: string; sources: number[] }[];
  sources: SourceOut[];
}

const OLD_MS = 3600_000;
const callIds = (figs: Fig[]) => [...new Set(figs.flatMap((f) => f.refs.flatMap((r) => (r.kind === "call" ? [r.call] : []))))].sort((a, b) => a - b);

export async function check(input: CheckInput, cfg: CheckConfig): Promise<{ result: CheckResult; receipt?: ReceiptOut; hash: string; ledger: Ledger }> {
  const deps = cfg.deps ?? realDeps;
  const ledger = new Ledger(deps);
  const cg = new CoinGecko(ledger, cfg.cg);
  const now = deps.now();
  const text = input.text.slice(0, 2000);
  const postedAt = input.postedAt === undefined ? undefined : new Date(input.postedAt);
  if (postedAt && (!Number.isFinite(postedAt.getTime()) || postedAt > now)) {
    throw new Error("postedAt must be a valid date at or before the time of this check");
  }
  const old = !!postedAt && (cfg.atPublication === true || now.getTime() - postedAt.getTime() > OLD_MS);

  const claims = parseClaims(text);
  // Unrelated tickers and opinion-only posts should neither spend API calls nor crowd out a real claim.
  const named = claims.flatMap((c) => c.token && c.kind !== "vague" ? [c.token] : []);
  const refs = [...new Map(named.map((t) => [t.ref, t])).values()].slice(0, MAX_TOKENS);

  const data = new Map<string, TokenData>();
  for (const t of refs) {
    const r = t.kind === "ticker" ? await cg.resolveTicker(t.ref) : await cg.resolveMint(t.ref);
    data.set(t.ref, { ref: t.kind === "ticker" ? `$${t.ref}` : t.ref, id: r.id, note: r.note });
  }
  const ids = [...new Set([...data.values()].flatMap((d) => (d.id ? [d.id] : [])))];
  const markets = await cg.markets(ids);
  for (const d of data.values()) {
    if (!d.id) continue;
    d.market = markets.get(d.id);
    d.name = d.market?.name;
  }

  const needs = (kind: Claim["kind"]) => (ref: string) => claims.some((c) => c.kind === kind && c.token?.ref === ref);
  for (const t of refs) {
    const d = data.get(t.ref)!;
    const usesHistory = ["price", "change", "market_cap", "volume"].some((k) => needs(k as Claim["kind"])(t.ref));
    if (old && d.id && usesHistory) d.history = await cg.history(d.id, postedAt!);
    if (old) continue; // No historical liquidity or holder data.
    const wantsPool = needs("liquidity")(t.ref);
    const sizes = claims.filter((c) => c.kind === "holders" && c.token?.ref === t.ref).map((c) => c.topN!);
    if (wantsPool && !cg.hasKey) d.needsKey = true;
    if ((wantsPool && cg.hasKey) || sizes.length) {
      const mint = t.kind === "mint" ? t.ref : d.id ? await cg.solanaMint(d.id) : undefined;
      if (mint && wantsPool && cg.hasKey) d.pool = await cg.pool(mint);
      if (mint && sizes.length) d.holders = await topHolderShares(ledger, cfg.solanaRpc || MAINNET_RPC, mint, sizes);
    }
  }

  // Market-wide claims ("Total market cap: $1.76T (+0.5% 24h)") use CoinGecko's global data, read once.
  let market: MarketWide | undefined;
  if (claims.some((c) => c.scope === "market")) market = (old ? await cg.globalAt(postedAt!, now) : undefined) ?? (await cg.global());

  const verdicts = claims.map((c) => verify(c, c.token ? data.get(c.token.ref) : undefined, old, market));

  // A post written from an older snapshot: say when its figures were true, on each of that token's off marks.
  if (old) {
    for (const d of data.values()) {
      const mine = verdicts.filter((v) => v.claim.token && data.get(v.claim.token.ref) === d);
      if (!mine.some((v) => v.status === "off" && (v.claim.kind === "change" || v.claim.kind === "price"))) continue;
      const dt = findDataTime(d.history, mine.map((v) => v.claim), postedAt!, d.name ?? d.ref);
      if (!dt) continue;
      for (const v of mine) {
        if (v.status !== "off" || !dt.matched.includes(v.claim)) continue;
        v.text += dt.text;
        v.figs = [...v.figs, ...dt.figs];
        v.olderData = true;
      }
    }
  }
  const counts: Record<Status, number> = { checks: 0, off: 0, unknown: 0, vague: 0 };
  verdicts.forEach((v) => counts[v.status]++);

  const ctx = [...data.values()].flatMap((d) => {
    const c = context(d);
    return c ? [{ token: d.ref, text: c.text, sources: callIds(c.figs) }] : [];
  });

  const result: CheckResult = {
    version: 1,
    checkedAt: now.toISOString(),
    postedAt: postedAt?.toISOString(),
    url: input.url,
    textSha256: createHash("sha256").update(text).digest("hex"),
    counts,
    verdicts: verdicts.map((v) => ({
      kind: v.claim.kind,
      ...(cfg.includeObserved && (v.status === "checks" || v.status === "off") && v.figs.length
        ? { observed: v.figs[0].v, observedAt: observationTime(v.figs[0], ledger.calls) } : {}),
      token: v.claim.token ? (v.claim.token.kind === "ticker" ? `$${v.claim.token.ref}` : v.claim.token.ref) : undefined,
      scope: v.claim.scope,
      olderData: v.olderData || undefined,
      currentData: v.currentData || undefined,
      anchor: v.claim.anchor,
      index: v.claim.index,
      status: v.status,
      text: v.text,
      sources: callIds(v.figs),
    })),
    context: ctx,
    sources: ledger.calls.map((r) => ({
      id: r.id, label: r.label, url: r.url, fetchedAt: r.fetchedAt, status: r.status,
      failed: r.ok ? undefined : true, responseSha256: r.responseSha256,
    })),
  };

  const hash = resultHash(result);
  if (cfg.outDir) {
    mkdirSync(cfg.outDir, { recursive: true });
    writeFileSync(join(cfg.outDir, `${hash.slice(0, 16)}.result.json`), JSON.stringify(result, null, 2));
    writeFileSync(join(cfg.outDir, `${hash.slice(0, 16)}.calls.json`), JSON.stringify(ledger.calls, null, 2));
  }
  // The memo names the account and its counts, so anyone can rebuild the account scores from the chain.
  const post = parseStatusUrl(input.url);
  const sc = scoreCounts(result);
  const memo = post ? memoV2(hash, post.handle, post.id, sc.held, sc.off, sc.olderData) : undefined;
  let receipt: ReceiptOut | undefined;
  if (cfg.receipt && sc.held + sc.off > 0) {
    // A newer, incomplete memo would replace a prior record even if that record had more evidence.
    if (memo && sc.unknown && hasFailedSource(result)) {
      const cluster = receiptCluster(cfg.receipt.rpcUrl);
      receipt = { memo, cluster, error: "A data provider failed. Retry the check for a complete receipt." };
    } else {
      receipt = await writeReceipt(hash, { ...cfg.receipt, memo, fetch: cfg.deps?.fetch });
    }
  }
  return { result, receipt, hash, ledger };
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): CheckConfig {
  return {
    cg: { apiKey: env.COINGECKO_API_KEY || undefined, plan: env.COINGECKO_API_PLAN === "demo" ? "demo" : "pro" },
    solanaRpc: env.SOLANA_RPC_URL || undefined,
    receipt: env.SOLANA_KEYPAIR ? { keypairPath: env.SOLANA_KEYPAIR, rpcUrl: env.SOLANA_RECEIPT_RPC_URL || undefined } : undefined,
    outDir: "out",
  };
}

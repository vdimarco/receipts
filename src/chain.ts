// Rebuilds account scores from Receipts memos on Solana, so the ranking does not rest on one person's server.
// Each wallet that writes receipts is a checker; anyone can list checkers' wallets and get the same scores.

import { DEVNET_RPC, parseMemos } from "./receipt.ts";
import { emptyStore, type Store } from "./scores.ts";

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface ChainRead {
  store: Store;
  /** Receipts found per wallet, and any wallet that could not be read. */
  wallets: { address: string; receipts: number; error?: string }[];
}

/**
 * Reads the newest receipts of each wallet (getSignaturesForAddress returns each transaction's memo).
 * When two receipts cover the same post, the newest one counts.
 */
export async function readChain(wallets: string[], opts: { rpcUrl?: string; fetch?: typeof fetch; limit?: number } = {}): Promise<ChainRead> {
  const rpcUrl = opts.rpcUrl || DEVNET_RPC;
  const f = opts.fetch ?? fetch;
  const store = emptyStore();
  const out: ChainRead = { store, wallets: [] };
  for (const address of [...new Set(wallets)]) {
    if (!ADDRESS.test(address)) {
      out.wallets.push({ address, receipts: 0, error: "not a Solana address" });
      continue;
    }
    try {
      const res = await f(rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignaturesForAddress", params: [address, { limit: Math.min(1000, opts.limit ?? 1000) }] }),
        signal: AbortSignal.timeout(20_000),
      });
      const j: any = await res.json();
      if (j.error) throw new Error(j.error.message ?? JSON.stringify(j.error));
      let n = 0;
      for (const sig of Array.isArray(j.result) ? j.result : []) {
        if (sig?.err || typeof sig?.memo !== "string") continue;
        for (const m of parseMemos(sig.memo)) {
          if (m.version !== 2) continue;
          n++;
          const key = `${m.handle!.toLowerCase()}/${m.statusId}`;
          const when = typeof sig.blockTime === "number" ? new Date(sig.blockTime * 1000).toISOString() : "";
          const prev = store.posts[key];
          if (prev && prev.checkedAt >= when) continue;
          store.posts[key] = {
            handle: m.handle!,
            key: m.statusId!,
            url: `https://x.com/${m.handle}/status/${m.statusId}`,
            checkedAt: when,
            hash: m.hash,
            held: m.held!,
            off: m.off!,
            olderData: Math.min(m.olderData!, m.off!),
            unknown: 0,
            opinion: 0,
            receipt: typeof sig.signature === "string" ? sig.signature : undefined,
          };
        }
      }
      out.wallets.push({ address, receipts: n });
    } catch (e) {
      out.wallets.push({ address, receipts: 0, error: String((e as Error).message ?? e) });
    }
  }
  return out;
}

// Rebuild a sample of account records from recent v2 memos associated with the selected wallets.
import { DEVNET_RPC, parseMemos } from "./receipt.ts";
import { emptyStore, type Store } from "./scores.ts";

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export interface ChainRead {
  store: Store;
  /** Receipts found per wallet, and any wallet that could not be read. */
  wallets: { address: string; receipts: number; error?: string }[];
}

/**
 * Inspect up to the latest 1,000 transactions per wallet. These are reported memos,
 * not a complete history or proof of who signed the transaction.
 * Prefer later slots, then block times. Signatures break ties reproducibly when
 * the RPC cannot tell us which transaction happened first within a block.
 */
export async function readChain(wallets: string[], opts: { rpcUrl?: string; fetch?: typeof fetch; limit?: number } = {}): Promise<ChainRead> {
  const rpcUrl = opts.rpcUrl || DEVNET_RPC;
  const f = opts.fetch ?? fetch;
  const store = emptyStore();
  const newest = new Map<string, string>();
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
      if (!res.ok) throw new Error(`RPC returned HTTP ${res.status}`);
      const j: any = await res.json();
      if (j.error) throw new Error(j.error.message ?? JSON.stringify(j.error));
      if (!Array.isArray(j.result) || j.result.some((sig: any) =>
        typeof sig?.signature !== "string" || !sig.signature ||
        (sig.memo != null && typeof sig.memo !== "string") ||
        (sig.blockTime != null && (!Number.isSafeInteger(sig.blockTime) || sig.blockTime < 0 || sig.blockTime > 253402300799)) ||
        (sig.slot != null && (!Number.isSafeInteger(sig.slot) || sig.slot < 0))
      )) throw new Error("Unexpected RPC result");
      let n = 0;
      for (const sig of j.result) {
        if (sig?.err || typeof sig?.memo !== "string") continue;
        for (const m of parseMemos(sig.memo)) {
          if (m.version !== 2) continue;
          n++;
          const key = `${m.handle!.toLowerCase()}/${m.statusId}`;
          const when = typeof sig.blockTime === "number" ? new Date(sig.blockTime * 1000).toISOString() : "";
          const order = `${String(sig.slot ?? 0).padStart(16, "0")}/${when || "0"}/${sig.signature}`;
          if ((newest.get(key) ?? "") >= order) continue;
          newest.set(key, order);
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
            receipt: sig.signature,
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

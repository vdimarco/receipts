// Solana onchain reads: who holds a token.
//   getTokenSupply(mint)          total supply
//   getTokenLargestAccounts(mint) the 20 largest token accounts
// Token accounts are not people: exchanges, pools and lockers show up as single accounts.
// The verdict says so.

import { derive, fig, type Fig } from "./fig.ts";
import type { CallRecord, Ledger } from "./ledger.ts";

export const MAINNET_RPC = "https://api.mainnet-beta.solana.com";

const ref = (rec: CallRecord, path: string) => ({ kind: "call" as const, call: rec.id, field: path, path });

async function rpc(ledger: Ledger, url: string, label: string, method: string, params: unknown[]): Promise<CallRecord> {
  return ledger.request({
    kind: "solana-rpc",
    label,
    method: "POST",
    url,
    maskPath: true,
    body: { jsonrpc: "2.0", id: 1, method, params },
    auth: "none",
    maxAttempts: 2,
    backoffMs: 3000,
  });
}

/** Share of supply held by the top N token accounts (N up to 20). */
export async function topHolderShare(ledger: Ledger, rpcUrl: string, mint: string, n: number): Promise<{ share?: Fig; note?: string }> {
  if (n > 20) return { note: "Solana RPC lists only the 20 largest accounts" };
  const sup = await rpc(ledger, rpcUrl, "getTokenSupply", "getTokenSupply", [mint]);
  const big = await rpc(ledger, rpcUrl, "getTokenLargestAccounts", "getTokenLargestAccounts", [mint]);
  return parseHolderShare(sup, big, n);
}

export function parseHolderShare(sup: CallRecord, big: CallRecord, n: number): { share?: Fig; note?: string } {
  const supply = Number((sup.response as any)?.result?.value?.uiAmountString);
  const rows: any[] = (big.response as any)?.result?.value ?? [];
  if (!sup.ok || !big.ok || !Number.isFinite(supply) || supply <= 0 || !rows.length) {
    return { note: "Solana RPC did not return the supply or the largest accounts" };
  }
  const top = rows.slice(0, n);
  const amounts = top.map((r, i) => fig(`account ${i + 1} balance`, Number(r.uiAmountString), [ref(big, `result.value[${i}].uiAmountString`)]));
  const supplyFig = fig("total supply", supply, [ref(sup, "result.value.uiAmountString")]);
  const held = amounts.reduce((a, f) => a + f.v, 0);
  return {
    share: derive(`share held by the top ${top.length} token accounts`, (held / supply) * 100, [...amounts, supplyFig], `sum of top ${top.length} balances ÷ total supply`),
    note: top.length < n ? `only ${top.length} accounts hold this token` : undefined,
  };
}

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

export interface HolderShare {
  share?: Fig;
  note?: string;
}

const supported = (n: number) => Number.isInteger(n) && n >= 1 && n <= 20;
const unsupported = { note: "Solana RPC lists only the 20 largest accounts" };

/** Compute all requested group sizes against the same two responses. */
export async function topHolderShares(ledger: Ledger, rpcUrl: string, mint: string, sizes: number[]): Promise<Map<number, HolderShare>> {
  const out = new Map<number, HolderShare>();
  for (const n of sizes) if (!supported(n)) out.set(n, unsupported);
  if (sizes.some(supported)) {
    const sup = await rpc(ledger, rpcUrl, "getTokenSupply", "getTokenSupply", [mint]);
    const big = await rpc(ledger, rpcUrl, "getTokenLargestAccounts", "getTokenLargestAccounts", [mint]);
    for (const n of sizes) if (!out.has(n)) out.set(n, parseHolderShare(sup, big, n));
  }
  return out;
}

export async function topHolderShare(ledger: Ledger, rpcUrl: string, mint: string, n: number): Promise<HolderShare> {
  return (await topHolderShares(ledger, rpcUrl, mint, [n])).get(n)!;
}

function amount(value: unknown): number {
  return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : NaN;
}

export function parseHolderShare(sup: CallRecord, big: CallRecord, n: number): HolderShare {
  if (!supported(n)) return unsupported;
  const supply = amount((sup.response as any)?.result?.value?.uiAmountString);
  const rows: any[] = (big.response as any)?.result?.value ?? [];
  if (!sup.ok || !big.ok || !Number.isFinite(supply) || supply <= 0 || !Array.isArray(rows) || !rows.length) {
    return { note: "Solana RPC did not return the supply or the largest accounts" };
  }
  const top = rows.slice(0, n);
  const amounts = top.map((r, i) => fig(`account ${i + 1} balance`, amount(r?.uiAmountString), [ref(big, `result.value[${i}].uiAmountString`)]));
  const supplyFig = fig("total supply", supply, [ref(sup, "result.value.uiAmountString")]);
  const held = amounts.reduce((a, f) => a + f.v, 0);
  if (!Number.isFinite(held) || held > supply * (1 + 1e-12)) return { note: "Solana returned inconsistent account balances." };
  return {
    share: derive(`share held by the top ${top.length} token accounts`, (held / supply) * 100, [...amounts, supplyFig], `sum of top ${top.length} balances ÷ total supply`),
    note: top.length < n ? `only ${top.length} accounts hold this token` : undefined,
  };
}

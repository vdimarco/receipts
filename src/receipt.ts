// A receipt is the SHA-256 of a check's result, written to Solana with the Memo program.
// Anyone can later hash the saved result and compare it with the memo: if the two match,
// the verdict was not edited after the fact.
//
// No dependencies: base58, the legacy transaction format and Ed25519 signing are done here.

import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";

export const MEMO_PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const DEVNET_RPC = "https://api.devnet.solana.com";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function b58encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = n * 256n + BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}

export function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = ALPHABET.indexOf(c);
    if (i < 0) throw new Error(`not base58: ${c}`);
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** Solana's compact-u16 length prefix. */
export function compactU16(n: number): number[] {
  if (!Number.isInteger(n) || n < 0 || n > 65535) throw new RangeError("expected an unsigned 16-bit integer");
  const out: number[] = [];
  let v = n;
  for (;;) {
    let b = v & 0x7f;
    v >>= 7;
    if (v === 0) {
      out.push(b);
      return out;
    }
    out.push(b | 0x80);
  }
}

export interface Keypair {
  publicKey: Uint8Array;
  sign(msg: Uint8Array): Uint8Array;
}

const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");

export function keypairFromSeed(seed: Uint8Array): Keypair {
  if (seed.length !== 32) throw new Error("expected a 32-byte seed");
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: "der", type: "pkcs8" });
  const spki = createPublicKey(key).export({ format: "der", type: "spki" }) as Buffer;
  const publicKey = Uint8Array.from(spki.subarray(spki.length - 32));
  return { publicKey, sign: (msg) => Uint8Array.from(sign(null, Buffer.from(msg), key)) };
}

/** A Solana CLI secret key: 32-byte seed followed by the 32-byte public key. */
export function keypairFromSecret(secret: Uint8Array): Keypair {
  if (secret.length !== 64) throw new Error("expected a 64-byte Solana secret key");
  const kp = keypairFromSeed(secret.slice(0, 32));
  if (Buffer.compare(Buffer.from(kp.publicKey), Buffer.from(secret.slice(32))) !== 0) {
    throw new Error("keypair file: public half does not match the secret half");
  }
  return kp;
}

export function loadKeypair(path: string): Keypair {
  return keypairFromSecret(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
}

/** A legacy transaction with one Memo instruction, signed by the payer. */
export function memoTransaction(kp: Keypair, memo: string, recentBlockhash: string): { tx: Uint8Array; signature: string } {
  const blockhash = b58decode(recentBlockhash);
  if (blockhash.length !== 32) throw new Error("expected a 32-byte blockhash");
  const data = new TextEncoder().encode(memo);
  const message = Uint8Array.from([
    1, 0, 1, // header: 1 signer, 0 read-only signed, 1 read-only unsigned (the program)
    ...compactU16(2),
    ...kp.publicKey,
    ...b58decode(MEMO_PROGRAM),
    ...blockhash,
    ...compactU16(1), // one instruction
    1, // program id index
    ...compactU16(0), // no accounts
    ...compactU16(data.length),
    ...data,
  ]);
  const sig = kp.sign(message);
  return { tx: Uint8Array.from([...compactU16(1), ...sig, ...message]), signature: b58encode(sig) };
}

/** Stable JSON: keys sorted, so the same result always hashes the same. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as object)
      .sort()
      .filter((k) => (v as any)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical((v as any)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v);
}

export const resultHash = (result: unknown) => createHash("sha256").update(canonical(result)).digest("hex");

export interface ReceiptOut {
  memo: string;
  signature?: string;
  cluster: "devnet" | "mainnet-beta" | "custom";
  explorer?: string;
  error?: string;
}

/**
 * Memo for a check of one X post: the result hash, the account, the status ID and the counts.
 *   receipts:v2:<sha256>:<handle>:<status id>:<held>:<off>:<off that used older data>
 * Publishing a memo makes its metadata public. Its counts describe what the checker reported.
 */
export function memoV2(hash: string, handle: string, statusId: string, held: number, off: number, olderData: number): string {
  if (!/^[0-9a-f]{64}$/.test(hash) || !/^[A-Za-z0-9_]{1,15}$/.test(handle) || !/^\d{5,25}$/.test(statusId)) {
    throw new Error("bad memo fields");
  }
  if ([held, off, olderData].some(n => !Number.isInteger(n) || n < 0 || n > 9999) || olderData > off) {
    throw new Error("bad memo counts");
  }
  return `receipts:v2:${hash}:${handle}:${statusId}:${held}:${off}:${olderData}`;
}

export interface ReceiptMemo {
  version: 1 | 2;
  hash: string;
  handle?: string;
  statusId?: string;
  held?: number;
  off?: number;
  olderData?: number;
}

/** Reads Receipts memos out of any text, such as the memo field of getSignaturesForAddress. */
export function parseMemos(text: string): ReceiptMemo[] {
  const out: ReceiptMemo[] = [];
  for (const m of text.matchAll(/receipts:v2:([0-9a-f]{64}):([A-Za-z0-9_]{1,15}):(\d{5,25}):(\d{1,4}):(\d{1,4}):(\d{1,4})(?![\w:])/g)) {
    if (Number(m[6]) > Number(m[5])) continue;
    out.push({ version: 2, hash: m[1], handle: m[2], statusId: m[3], held: Number(m[4]), off: Number(m[5]), olderData: Number(m[6]) });
  }
  for (const m of text.matchAll(/receipts:v1:([0-9a-f]{64})(?![0-9a-f:])/g)) out.push({ version: 1, hash: m[1] });
  return out;
}

export function receiptCluster(rpcUrl = DEVNET_RPC): ReceiptOut["cluster"] {
  const host = URL.parse(rpcUrl)?.hostname ?? "";
  return host.includes("devnet") ? "devnet" : host.includes("mainnet") ? "mainnet-beta" : "custom";
}

export async function writeReceipt(
  hash: string,
  opts: { keypairPath: string; rpcUrl?: string; fetch?: typeof fetch; memo?: string },
): Promise<ReceiptOut> {
  const rpcUrl = opts.rpcUrl || DEVNET_RPC;
  const cluster = receiptCluster(rpcUrl);
  const memo = opts.memo ?? `receipts:v1:${hash}`;
  const f = opts.fetch ?? fetch;
  const call = async (method: string, params: unknown[]) => {
    const res = await f(rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`${method} returned HTTP ${res.status}`);
    const j: any = await res.json();
    if (j.error) throw new Error(`${method}: ${j.error.message ?? JSON.stringify(j.error)}`);
    return j.result;
  };
  try {
    const kp = loadKeypair(opts.keypairPath);
    const { value } = await call("getLatestBlockhash", [{ commitment: "confirmed" }]);
    const { tx, signature } = memoTransaction(kp, memo, value.blockhash);
    const submitted = await call("sendTransaction", [Buffer.from(tx).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
    if (submitted !== signature) throw new Error("RPC returned an unexpected transaction signature");
    // A submission is not a confirmation. Do not put a custom endpoint in a public Explorer link.
    if (cluster === "custom") return { memo, signature, cluster };
    const q = cluster === "devnet" ? "?cluster=devnet" : "";
    return { memo, signature, cluster, explorer: `https://explorer.solana.com/tx/${signature}${q}` };
  } catch (e) {
    return { memo, cluster, error: String((e as Error).message ?? e) };
  }
}

// Makes a devnet keypair for receipts and asks the devnet faucet for 1 SOL.
//   bun run src/keygen.ts [path]   (default: receipts.keypair.json, which .gitignore keeps out of git)
import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { b58encode, DEVNET_RPC, keypairFromSeed } from "./receipt.ts";

const path = process.argv[2] ?? "receipts.keypair.json";
if (existsSync(path)) {
  console.error(`${path} already exists; not overwriting it.`);
  process.exit(1);
}
const seed = randomBytes(32);
const kp = keypairFromSeed(seed);
writeFileSync(path, JSON.stringify([...seed, ...kp.publicKey]), { mode: 0o600 });
const address = b58encode(kp.publicKey);
console.log(`wrote ${path}\naddress ${address}`);
const res = await fetch(DEVNET_RPC, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "requestAirdrop", params: [address, 1_000_000_000] }),
}).then((r) => r.json()).catch((e) => ({ error: { message: String(e) } }));
console.log((res as any).error ? `airdrop failed: ${(res as any).error.message}. Try https://faucet.solana.com with the address above.` : "requested 1 devnet SOL");
console.log(`\nThen set SOLANA_KEYPAIR=${path} in .env`);

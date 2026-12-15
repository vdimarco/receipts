// Run each size in a fresh process, e.g. bun run scripts/bench-scores.ts 1000000
// Local CPU/memory only. No disk writes, RPC, HTTP, concurrent users or real account data.
import { strict as assert } from "node:assert";
import { emptyStore, scoreAccounts, scoreFor } from "../src/scores.ts";

const posts = Number(process.argv[2] ?? 100_000);
const perAccount = 10;
if (!Number.isSafeInteger(posts) || posts <= 0 || posts % perAccount) {
  throw new Error("Pass a positive post count divisible by 10.");
}
const accounts = posts / perAccount;
const store = emptyStore();
const checkedAt = "2026-12-14T12:00:00.000Z";
for (let i = 0; i < accounts; i++) {
  const handle = `acct${i}`;
  for (let j = 0; j < perAccount; j++) {
    const id = i * perAccount + j;
    const key = (2100000000000000000n + BigInt(id)).toString();
    const off = j < i % 6 ? 1 : 0;
    store.posts[`${handle}/${key}`] = {
      handle, key, url: `https://x.com/${handle}/status/${key}`,
      postedAt: "2026-12-13T12:00:00.000Z", checkedAt, hash: id.toString(16).padStart(64, "0"),
      held: 2 - off, off, olderData: 0, unknown: id % 2, opinion: id % 3,
    };
  }
}

const handle = `acct${accounts - 1}`;
const lookups = 100_000;
Bun.gc(true);
const start = performance.now();
const first = scoreFor(store, handle); // First lookup includes rebuilding the complete in-memory index.
const indexed = performance.now();
let sum = 0;
for (let i = 0; i < lookups; i++) sum += scoreFor(store, handle)!.cleanPosts;
const read = performance.now();
const board = scoreAccounts(store);
const ranked = performance.now();
const json = JSON.stringify(store);
const serialized = performance.now();

assert.equal(first?.checkedPosts, perAccount);
assert.equal(sum, lookups * (perAccount - (accounts - 1) % 6));
assert.equal(board.length, accounts);
assert.equal(board[0].rank, 1);
const round = (n: number) => Number(n.toFixed(2));
console.log(JSON.stringify({
  bun: Bun.version, posts, accounts, lookups,
  coldIndexMs: round(indexed - start),
  warmLookupsMs: round(read - indexed),
  fullBoardMs: round(ranked - read),
  stringifyMs: round(serialized - ranked),
  jsonMiB: round(Buffer.byteLength(json) / 1024 ** 2),
  processRssMiB: round(process.memoryUsage().rss / 1024 ** 2),
}, null, 2));

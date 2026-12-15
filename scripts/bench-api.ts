// bun run scripts/bench-api.ts
// Real HTTP on loopback with a disposable score file. Client and server share
// one Bun process. These are serial, read-only timings, not a capacity test.
import { strict as assert } from "node:assert";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyStore, saveStore } from "../src/scores.ts";
import { startServer } from "../src/server.ts";

const accounts = 10_000;
const posts = 10;
const requests = 200;

function seed(path: string) {
  const store = emptyStore();
  for (let i = 0; i < accounts; i++) {
    const handle = "reader_" + String(i).padStart(5, "0");
    for (let j = 0; j < posts; j++) {
      const key = String(100000 + i * posts + j);
      const off = Number(j < i % 5);
      store.posts[`${handle}/${key}`] = {
        handle, key, checkedAt: "2026-01-01T00:00:00Z",
        held: 2 - off, off, olderData: 0, unknown: 0, opinion: 0,
      };
    }
  }
  saveStore(path, store);
}

const directory = mkdtempSync(join(tmpdir(), "receipts-api-bench-"));
const dataPath = join(directory, "scores.json");
let server: ReturnType<typeof startServer> | undefined;

try {
  seed(dataPath);
  const start = performance.now();
  server = startServer({ cfg: { cg: {} }, dataPath });
  const url = server.url;
  console.log(`Bun ${Bun.version} · ${accounts} accounts · ${accounts * posts} synthetic posts · ${requests} serial reads per route`);
  console.log(`Startup including score load: ${(performance.now() - start).toFixed(1)} ms`);

  async function read(path: string) {
    const t = performance.now();
    const response = await fetch(new URL(path, url));
    const body: any = await response.json();
    const elapsed = performance.now() - t;
    assert.equal(response.status, 200);
    if (path.startsWith("/account")) {
      assert.equal(body.checkedPosts, posts);
      assert.equal(body.handle, "reader_05000");
    } else {
      assert.equal(body.summary.checkedPosts, accounts * posts);
      assert.equal(body.total, path.includes("&q=") ? 100 : accounts);
      assert.equal(body.accounts.length, 10);
    }
    return elapsed;
  }

  const page = "/leaderboard?limit=10";
  console.log(`First page including index and rank build: ${(await read(page)).toFixed(1)} ms`);
  for (const path of [page, "/account?handle=reader_05000", page + "&q=reader_000"]) {
    for (let i = 0; i < 20; i++) await read(path);
    const times: number[] = [];
    for (let i = 0; i < requests; i++) times.push(await read(path));
    times.sort((a, b) => a - b);
    const percentile = (p: number) => times[Math.ceil(p * requests) - 1].toFixed(3);
    console.log(`${path}  p50 ${percentile(0.5)} ms  p95 ${percentile(0.95)} ms`);
  }
} finally {
  await server?.stop(true);
  rmSync(directory, { recursive: true, force: true });
}

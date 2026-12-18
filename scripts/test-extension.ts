// Optional browser integration test. Run with Bun and Playwright available to Node.
// A temporary extension talks only to a temporary server. The running installation stays untouched.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../src/server.ts";

const dir = mkdtempSync(join(tmpdir(), "receipts-extension-"));
const path = join(dir, "extension");
const dataPath = join(dir, "scores.json");
const fixture = (async (input: string) => {
  const url = new URL(input);
  const sol = { id: "solana", symbol: "sol", name: "Solana", market_cap_rank: 5 };
  if (url.pathname.endsWith("/search")) return Response.json({ coins: [sol] });
  if (url.pathname.endsWith("/coins/markets")) return Response.json([{ ...sol, current_price: 240 }]);
  if (url.pathname.endsWith("/coins/solana/market_chart/range")) {
    const start = Number(url.searchParams.get("from")) * 1000 + 2 * 3600_000;
    return Response.json({ prices: [[start, 240], [start + 3600_000, 255]] });
  }
  return Response.json({}, { status: 404 });
}) as typeof fetch;

let server: ReturnType<typeof startServer> | undefined;
try {
  cpSync("examples/kol-results.json", dataPath);
  server = startServer({ cfg: { cg: {}, deps: { fetch: fixture, sleep: async () => {}, now: () => new Date() } }, dataPath });
  cpSync("extension", path, { recursive: true });
  for (const name of ["background.js", "manifest.json"]) {
    const file = join(path, name);
    writeFileSync(file, readFileSync(file, "utf8").replace("127.0.0.1:8787", "127.0.0.1:" + server.port));
  }
  const run = Bun.spawn(["node", "scripts/extension-browser.cjs", path], { stdout: "inherit", stderr: "inherit" });
  process.exitCode = await run.exited;
} finally {
  server?.stop(true);
  rmSync(dir, { recursive: true, force: true });
}

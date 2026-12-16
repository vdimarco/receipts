import { readdirSync } from "node:fs";
import { join } from "node:path";
import { liveService } from "../src/live-service.ts";
import { LiveStore } from "../src/live-store.ts";
import { startLiveWorker } from "../src/live-worker.ts";
import { roster } from "./live.ts";

const controller = new AbortController();
const directory = process.env.RAILWAY_VOLUME_MOUNT_PATH || "data";
const store = new LiveStore(join(directory, "live.sqlite"));
const handles = roster(process.env.RECEIPTS_WATCHLIST);
const opts = { store, handles, env: process.env, signal: controller.signal, directory };
let worker: ReturnType<typeof startLiveWorker> | undefined;
const api = await liveService({ ...opts, state: () => worker?.state() ?? "standby", watchlist: handles.length });
const files = new Map(readdirSync("site", { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => {
  const file = join(f.parentPath, f.name);
  return ["/" + file.slice("site/".length), Bun.file(file)] as const;
}));
const port = Number(process.env.PORT ?? "8080");
const server = Bun.serve({
  port, hostname: process.env.RAILWAY_PROJECT_ID ? "0.0.0.0" : "127.0.0.1",
  maxRequestBodySize: 12288, idleTimeout: 45,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path.startsWith("/api/")) return api(req);
    const file = files.get(path === "/" ? "/live.html" : path);
    if (!file || !["GET", "HEAD"].includes(req.method)) return new Response("Not found", { status: 404 });
    return new Response(file);
  },
});
worker = startLiveWorker(opts);
console.log("Receipts on port " + server.port + " · " + handles.length + " accounts · " + worker.state());
async function shutdown() {
  controller.abort();
  await server.stop(true);
  await worker?.done;
  store.close();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

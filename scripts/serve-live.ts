import { openReview } from "./review.ts";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ContributionInbox, inboxPath } from "../src/contributions.ts";
import { liveService } from "../src/live-service.ts";
import { LiveStore } from "../src/live-store.ts";
import { startLiveWorker } from "../src/live-worker.ts";
import { roster } from "./live.ts";

const controller = new AbortController();
const directory = process.env.RAILWAY_VOLUME_MOUNT_PATH || "data";
const store = new LiveStore(join(directory, "live.sqlite"));
const path = inboxPath(process.env);
let inbox: ContributionInbox | undefined;
try { if (path) inbox = new ContributionInbox(path); }
catch { console.warn("Could not open the review inbox. Contributions are offline."); }
const purge = setInterval(() => {
  try { inbox?.expire(); } catch { console.warn("Could not expire contributions."); }
}, 3_600_000);
const review = inbox && path ? openReview(path, controller.signal) : undefined;
let preflight: Promise<void> | undefined;
let reviewState: { completedAt: string; awaitingReview: number; retrying: number } | undefined;
function preflightContributions() {
  if (!review || preflight || controller.signal.aborted) return;
  preflight = review.run().then(stats => {
    reviewState = { completedAt: new Date().toISOString(), ...review.summary() };
    if (stats?.considered) console.log("Contribution preflight", stats);
  }).catch(() => console.warn("Contribution checks deferred until next run."))
    .finally(() => { preflight = undefined; });
}
const interval = setInterval(preflightContributions, 3600000);
const handles = roster(process.env.RECEIPTS_WATCHLIST);
const opts = { store, handles, env: process.env, signal: controller.signal, directory };
let worker: ReturnType<typeof startLiveWorker> | undefined;
const api = await liveService({ ...opts, inbox, state: () => worker?.state() ?? "standby", watchlist: handles.length });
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
    if (path === "/api/review-status" && req.method === "GET") {
      // Only counts from the last completed pass, never links or author names.
      return Response.json(reviewState ?? { state: review ? "starting" : "offline" },
        { headers: { "cache-control": "no-store" }, status: review ? 200 : 503 });
    }
    if (path.startsWith("/api/")) return api(req);
    const file = files.get(path === "/" ? "/live.html" : path);
    if (!file || !["GET", "HEAD"].includes(req.method)) return new Response("Not found", { status: 404 });
    return new Response(file);
  },
});
worker = startLiveWorker(opts);
preflightContributions();
console.log("Receipts on port " + server.port + " · " + handles.length + " accounts · " + worker.state());
async function shutdown() {
  controller.abort();
  clearInterval(purge);
  clearInterval(interval);
  await preflight;
  review?.close();
  await server.stop(true);
  await worker?.done;
  inbox?.close();
  store.close();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

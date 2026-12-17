// A contributed link is an unverified suggestion. This inbox never checks a
// claim, contacts a provider or writes to either leaderboard.
import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { postedFromId } from "./grade.ts";
import { parseStatusUrl } from "./scores.ts";

const retention = 30 * 86_400_000;
const canonical = (handle: string, id: string) => "https://x.com/" + handle + "/status/" + id;
export const MAX_CONTRIBUTIONS = 25;

export function inboxPath(env: Record<string, string | undefined>) {
  const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
  // Never acknowledge links on a Railway deployment without durable storage.
  if ((env.RAILWAY_PROJECT_ID || env.RAILWAY_ENVIRONMENT_ID || mount) && (!mount || !isAbsolute(mount))) return;
  return join(mount || "data", "contributions.sqlite");
}

export class ContributionInbox {
  private readonly db: Database;
  private readonly accept;

  constructor(path: string, capacity = 50_000) {
    if (!Number.isSafeInteger(capacity) || capacity < 1 || capacity > 50_000) throw new Error("Invalid inbox size");
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const db = this.db = new Database(path, { create: true, strict: true });
    db.exec(`
      PRAGMA busy_timeout = 1000;
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS suggestions (
        id TEXT PRIMARY KEY, handle TEXT, received INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS received_order ON suggestions(received);
    `);
    this.expire();
    const count = db.query<{ n: number }, []>("SELECT count(*) AS n FROM suggestions");
    // The first handle keeps its original case and receipt time. A second
    // attribution permanently quarantines this ID until the entry expires.
    const quarantine = db.query("UPDATE suggestions SET handle=NULL WHERE id=? AND handle COLLATE NOCASE <> ?");
    const save = db.query("INSERT INTO suggestions(id,handle,received) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING");
    this.accept = db.transaction((rows: { id: string; handle: string }[], now: number) => {
      this.expire(now);
      for (const row of rows) quarantine.run(row.id, row.handle);
      // Reserve space for every submitted ID, including repeats. Never leak
      // which IDs already exist through a full-inbox response. Conflicting
      // authors stay quarantined even if there is no room for new links.
      if (count.get()!.n + rows.length > capacity) return "full" as const;
      for (const row of rows) save.run(row.id, row.handle, now);
      return "accepted" as const;
    });
  }

  submit(url: unknown, now = Date.now()) {
    return this.submitBatch([url], now);
  }

  submitBatch(urls: unknown, now = Date.now()) {
    if (!Array.isArray(urls) || !urls.length || urls.length > MAX_CONTRIBUTIONS) return "invalid";
    const ids = new Set<string>(), rows = [];
    // Validate the entire batch before touching the database. In particular,
    // two different bylines for one ID cannot be smuggled into a single batch.
    for (const url of urls) {
      const status = parseStatusUrl(url);
      if (!status || url !== canonical(status.handle, status.id) || status.id.startsWith("0") || ids.has(status.id)) return "invalid";
      const posted = postedFromId(status.id);
      if (!posted || Date.parse(posted) > now) return "invalid";
      ids.add(status.id);
      rows.push(status);
    }
    return this.accept.immediate(rows, now);
  }

  expire(now = Date.now()) {
    this.db.query("DELETE FROM suggestions WHERE received <= ?").run(now - retention);
  }

  // Operator-only count. Never surface links with conflicting attributions.
  quarantined(now = Date.now()) {
    return this.db.query<{ n: number }, [number]>(
      "SELECT count(*) AS n FROM suggestions WHERE handle IS NULL AND received>?"
    ).get(now - retention)!.n;
  }

  close() { this.db.close(); }
}

// Read a snapshot on the host only. Exporting never removes links or extends retention.
export function reviewLinks(path: string, now = Date.now()) {
  const db = new Database(path, { readonly: true, strict: true });
  try {
    return db.query<{ id: string; handle: string; received: number }, [number]>(`
      SELECT id,handle,received FROM suggestions
      WHERE handle IS NOT NULL AND received > ? ORDER BY received, id
    `).all(now - retention).map(({ id, handle, received }) => ({
      id, handle, url: canonical(handle, id), receivedAt: new Date(received).toISOString(),
    }));
  } finally { db.close(); }
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const path = args.length === 1 ? inboxPath(process.env) : args.length === 3 && args[1] === "--db" && args[2];
  if (!path || args[0] !== "export") {
    console.error("Usage: bun src/contributions.ts export [--db path/to/contributions.sqlite]");
    process.exit(1);
  }
  for (const row of reviewLinks(path)) console.log(JSON.stringify(row));
}

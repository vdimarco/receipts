// Export the same public evidence as the board. No raw post text or private reports.
import type { leaderboardSnapshot } from "./build-leaderboard.ts";

type Snapshot = ReturnType<typeof leaderboardSnapshot>;
type Cell = string | number | undefined;
function csv(rows: Cell[][]) {
  // Only identifiers, dates, fixed labels and numeric fields are allowed.
  return rows.map(row => row.map(value => {
    if (typeof value === "string" && /[,\r\n"\t]|^[=+@-]/.test(value)) throw new Error("Unexpected export field");
    if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Invalid export number");
    return value ?? "";
  }).join(",")).join("\n") + "\n";
}

export function publicCsv(snapshot: Snapshot & { historical?: boolean }) {
  if (!snapshot.archive) throw new Error("Only the public snapshot may be exported");
  const posts: Cell[][] = [["date_utc", "handle", "account_rank", "post_url", "archive_type", "author_note",
    "result", "checked_figures", "within_tolerance", "outside_tolerance", "evidence", "receipt_url"]];
  const figures: Cell[][] = [["post_url", "posted_at_utc", "asset", "metric", "direction", "window", "unit",
    "claim", "observed", "observed_at_utc", "within_tolerance", "margin_only", "reviewed", "usd_assumed", "source"]];
  for (const a of snapshot.accounts) {
    for (const p of a.evidence) {
      const url = "https://x.com/" + (snapshot.historical || p.archiveKind ? "i" : a.handle) + "/status/" + p.key;
      const held = p.held ?? 0, off = p.off ?? 0;
      const result = off ? "has_miss" : held ? "clean" : "unchecked";
      const evidence = p.checks?.length ? "itemized" : p.receipt ? "receipt" : held + off ? "counts_only" : "";
      const receipt = p.receipt && "https://github.com/vdimarco/receipts/blob/codex/long-tail-2026/examples/" + p.receipt + ".result.json";
      posts.push([p.date, a.handle, a.rank, url, snapshot.historical ? "price_feed" : p.archiveKind, snapshot.historical ? "archived_author_id" : p.archiveKind ? "saved_handle_only" : "",
        result, held + off, held, off, evidence, receipt]);
      for (const c of p.checks ?? []) {
        // A directional check can pass within its margin without a recorded crossing.
        const marginOnly = c.match && (c.cmp === "gte" ? c.actual < c.value : c.cmp === "lte" && c.actual > c.value);
        figures.push([url, p.postedAt, c.token, c.kind, c.cmp, c.window, c.kind === "change" ? "percent" : "USD",
          c.value, c.actual, c.at, Number(c.match), Number(marginOnly), Number(!!c.reviewed), Number(!!c.shorthand), c.source ?? "https://www.coingecko.com/en/api"]);
      }
    }
  }
  return { posts: csv(posts), figures: csv(figures) };
}

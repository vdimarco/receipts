// Render current-series figures at build time. Never read the live inbox,
// private reports, historical feeds or demo captions to compute these counts.
import type { leaderboardSnapshot } from "./build-leaderboard.ts";

type Snapshot = ReturnType<typeof leaderboardSnapshot> & { historical?: boolean };
export function publicSummary(snapshot: Snapshot) {
  if (!snapshot.archive || snapshot.historical || !snapshot.asOf) throw new Error("Expected a dated public current sample");
  const { accounts, minimum } = snapshot;
  const ids = new Set<string>();
  let checked = 0, clean = 0, held = 0, off = 0, archive = 0;
  let itemized = 0, detailed = 0, directional = 0, margin = 0;
  let receipts = 0, onReceipts = 0, countsOnly = 0, inCounts = 0;
  for (const a of accounts) {
    const before = [checked, clean, held, off];
    for (const post of a.evidence) {
      if (ids.has(post.key)) throw new Error("Repeated status in current sample");
      ids.add(post.key);
      if (post.archiveKind) archive++;
      const hits = post.held ?? 0, misses = post.off ?? 0;
      if (!hits && !misses) continue;
      checked++;
      if (!misses) clean++;
      held += hits;
      off += misses;
      if (post.checks?.length) {
        if (post.checks.length !== hits + misses || post.checks.filter(c => c.match).length !== hits)
          throw new Error("Inconsistent itemized comparisons");
        detailed++;
        itemized += post.checks.length;
        for (const c of post.checks) if (c.cmp !== "eq") {
          directional++;
          if (c.match && (c.cmp === "gte" ? c.actual < c.value : c.actual > c.value)) margin++;
        }
      } else if (post.receipt) {
        receipts++;
        onReceipts += hits + misses;
      } else {
        countsOnly++;
        inCounts += hits + misses;
      }
    }
    if (checked - before[0] !== a.checked || clean - before[1] !== a.clean ||
        held - before[2] !== a.held || off - before[3] !== a.off || !!a.rank !== (a.checked >= minimum))
      throw new Error("Account totals disagree with public records for " + a.handle);
  }
  const figures = held + off;
  const ranked = accounts.filter(a => a.rank);
  const asOf = new Date(snapshot.asOf).toLocaleDateString("en-GB",
    { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return {
    asOf, tracked: accounts.length, scanned: ids.size, checked, ranked: ranked.length,
    sampled: accounts.filter(a => a.evidence.length).length, authors: accounts.filter(a => a.checked).length,
    major: ranked.filter(a => (a.reach?.followers ?? 0) >= 100000).length,
    clean, missed: checked-clean, figures, held, off, pct: figures ? (100*off/figures).toFixed(1) + "%" : "—",
    itemized, detailed, directional, margin, archive, receipts, onReceipts, countsOnly, inCounts,
    other: figures-itemized,
  };
}

// Only marked text, metadata and chart widths are generated. Keep historical
// figures and explicitly dated recordings unchanged across releases.
export function renderSummary(source: string, data: ReturnType<typeof publicSummary>, page: "home" | "board") {
  const seen = new Set<string>();
  const fmt = (n: number | string) => n.toLocaleString("en-US");
  let html = source.replace(/(<(?:span|strong|time) data-stat="(\w+)">)[^<>]*(?=<\/)/g, (_, open, key) => {
    if (!Object.hasOwn(data, key)) throw new Error("Unknown public metric " + key);
    seen.add(key);
    return open + fmt(data[key as keyof typeof data]);
  });
  const required = page === "home" ?
    "tracked scanned checked ranked asOf sampled authors major clean missed figures held off pct itemized detailed archive receipts onReceipts countsOnly inCounts" :
    "scanned itemized other receipts countsOnly directional margin archive";
  for (const key of required.split(" ")) if (!seen.has(key)) throw new Error("Missing public metric " + key);
  if (page === "home") {
    const one = (pattern: RegExp, content: string) => {
      if (html.match(pattern)?.length !== 1) throw new Error("Missing or repeated summary element");
      html = html.replace(pattern, content);
    };
    one(/<meta property="og:description" content="[^"]*">/g,
      `<meta property="og:description" content="Receipts checked ${fmt(data.checked)} posts and ranked ${fmt(data.ranked)} accounts. See the evidence behind each score.">`);
    one(/<div class="bar" aria-hidden="true"[^>]*>/g,
      `<div class="bar" aria-hidden="true" style="grid-template-columns: ${data.held}fr ${data.off}fr">`);
  }
  return html;
}

export function renderReadme(source: string, data: ReturnType<typeof publicSummary>) {
  const section = /<!-- current-sample -->[\s\S]*?<!-- \/current-sample -->/g;
  if (source.match(section)?.length !== 1) throw new Error("Expected one current sample in README");
  const fmt = (n: number) => n.toLocaleString("en-US");
  return source.replace(section, [
    "<!-- current-sample -->",
    `**${fmt(data.tracked)} accounts tracked · ${fmt(data.scanned)} posts scanned · ${fmt(data.checked)} checked · ${fmt(data.ranked)} ranked**`,
    "", `Current sample as of ${data.asOf}. The January 2022 feeds are separate.`,
    "<!-- /current-sample -->",
  ].join("\n"));
}

import { ContributionInbox, inboxPath } from "../src/contributions.ts";
import { ReviewQueue } from "../src/review.ts";
import { leaderboardSnapshot } from "./build-leaderboard.ts";
import { readFileSync } from "node:fs";

export function openReview(path: string, signal: AbortSignal) {
  const { accounts } = leaderboardSnapshot();
  const published = new Set(accounts.flatMap(a => a.evidence.map(p => p.key)));
  const history = JSON.parse(readFileSync("examples/feeds-2022.json", "utf8"));
  for (const rows of Object.values(history.accounts) as [string, number, number, number][][]) {
    for (const [key] of rows) published.add(key);
  }
  const forecasts = JSON.parse(readFileSync("examples/forecast-observations.json", "utf8"));
  for (const row of forecasts.checks) published.add(row.id);
  const progress = new Map(accounts.filter(a => !a.rank).map(a => [a.handle.toLowerCase(), a.checked]));
  return new ReviewQueue({ path, signal, published, progress });
}

export function importLinks(contents: string) {
  if (!contents.trimStart().startsWith("[")) return contents.split(/\s+/).filter(Boolean);
  const rows: unknown[] = JSON.parse(contents);
  return rows.map(row => (typeof row === "object" && row && "url" in row && typeof row.url === "string")
    ? row.url : "");
}

if (import.meta.main) {
  const [action, input, ...extra] = Bun.argv.slice(2);
  const path = inboxPath(process.env);
  if (!path || extra.length || (action === "import" ? !input : !!input || !["run", "export"].includes(action))) {
    throw new Error("Usage: bun run review import public-links.txt | run | export");
  }
  const inbox = new ContributionInbox(path);
  try {
    if (action === "import") {
      const links = importLinks(readFileSync(input, "utf8"));
      let skipped = 0;
      for (const url of links) if (inbox.submit(url) !== "accepted") skipped++;
      console.log({ links: links.length, skipped });
    } else {
      const queue = openReview(path, new AbortController().signal);
      try {
        if (action === "run") console.log(await queue.run());
        else for (const row of queue.results()) console.log(JSON.stringify(row));
      } finally { queue.close(); }
    }
  } finally { inbox.close(); }
}

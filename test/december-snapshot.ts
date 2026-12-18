// Pin the historical regression checks independently of future community publications.
import { readFileSync } from "node:fs";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";

export function decemberSnapshot() {
  const batches = ["pilot","expansion","radar","supplement","financial"].map(name =>
    JSON.parse(readFileSync("examples/" + name + "-counts.json","utf8")));
  const reach = JSON.parse(readFileSync("examples/board-reach.json","utf8"));
  return leaderboardSnapshot(undefined, {batches,reach});
}

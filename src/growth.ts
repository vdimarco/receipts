// Progress is based on a deduplicated public sample. Suggestions, private
// checks, forecasts, synthetic benchmarks and historical feeds are separate.
import { MIN_POSTS } from "./scores.ts";

export const baseline = { asOf: "2026-12-16", checked: 1167, ranked: 44 };
export const goal = { checked: baseline.checked * 100, ranked: baseline.ranked * 100 };
type Profile = { handle: string; checked: number; archive: number; followers?: number };

export function coverage(profiles: Profile[]) {
  const ranked = profiles.filter(p => p.checked >= MIN_POSTS).length;
  const direct = profiles.filter(p => p.checked - p.archive >= MIN_POSTS).length;
  const checked = profiles.reduce((count, p) => count + p.checked, 0);
  const candidates = profiles.filter(p => p.checked < MIN_POSTS).sort((a, b) =>
    b.checked - a.checked || a.archive - b.archive || (b.followers ?? 0) - (a.followers ?? 0) ||
    a.handle.localeCompare(b.handle, "en"));
  const remaining = (target: number, strict: boolean) => {
    const n = Math.max(0, target - (strict ? direct : ranked));
    const missing = profiles.map(a => MIN_POSTS - a.checked + (strict ? a.archive : 0))
      .filter(m => m > 0).sort((a, b) => a - b);
    return missing.slice(0, n).reduce((sum, m) => sum + m, 0) + Math.max(0, n - missing.length) * MIN_POSTS;
  };
  const milestones = [100, 1000, goal.ranked].map(target => ({
    target, additional: remaining(target, false), excludingHandleOnly: remaining(target, true),
    newAuthors: Math.max(0, target - profiles.length),
  }));
  return { baseline, goal, minimum: MIN_POSTS, ranked, direct, checked, tracked: profiles.length,
    postsToGoal: Math.max(0, goal.checked - checked), milestones, candidates };
}

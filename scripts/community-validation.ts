// Only the sanitized stage output belongs in a community manifest. Validate
// the public records independently of their group label. No inbox or operator
// decisions should be needed to reproduce public counts and arithmetic.
import { postedFromId } from "../src/grade.ts";
import { keyOf, type MarketPin } from "../src/market-library.ts";
import { replayCommunityCheck, type stage } from "../src/release.ts";
import { parseStatusUrl, validHandle } from "../src/scores.ts";

type Batch = ReturnType<typeof stage>;
type Figure = ReturnType<typeof replayCommunityCheck> & { corroboration?: MarketPin };

function fields(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k))) throw new Error("Unexpected community batch fields");
}

function checkFigure(c: Figure, posted: number, checked: number) {
  fields(c, ["token", "kind", "cmp", "window", "value", "actual", "at", "match", "reviewed",
    "source", "fetchedAt", "responseSha256", "corroboration"]);
  if (c.reviewed !== true || typeof c.at !== "string") throw new Error("Unreviewed or incomplete community figure");
  const original = { url: c.source, fetchedAt: c.fetchedAt, responseSha256: c.responseSha256 };
  function validate(source: MarketPin) {
    replayCommunityCheck({ ...c, source }, posted, checked);
    const params = new URL(source.url).searchParams;
    const span = Number(params.get("to")) - Number(params.get("from"));
    if (span <= 0 || span > 90 * 86400) throw new Error("Invalid community chart range");
  }
  validate(original);
  if (c.corroboration !== undefined) {
    fields(c.corroboration, ["url", "fetchedAt", "responseSha256"]);
    validate(c.corroboration);
    if (keyOf(c.corroboration) === keyOf(original)) throw new Error("Duplicate corroborating chart");
  }
}

export function validateCommunityBatch(input: unknown, reserved: ReadonlySet<string>, now = Date.now()): Batch {
  fields(input, ["checkedAt", "provenance", "accounts"]);
  const batch = input as Batch;
  const { checkedAt, accounts, provenance } = batch;
  const checked = Date.parse(checkedAt);
  if (!Number.isFinite(checked) || new Date(checked).toISOString() !== checkedAt || checked > now ||
      !Array.isArray(accounts) || !accounts.length) throw new Error("Invalid community batch");
  fields(provenance, ["collection", "reviewed", "excluded"]);
  const { collection, reviewed, excluded } = provenance;
  if (collection !== "Opt-in public links, reviewed against CoinGecko" ||
      !Number.isSafeInteger(reviewed) || !Number.isSafeInteger(excluded) || excluded < 0) {
    throw new Error("Invalid community provenance");
  }
  const handles = new Set<string>();
  const ids = new Set<string>();
  for (const account of accounts) {
    fields(account, ["handle", "name", "group", "posts"]);
    const { handle, name, group, posts } = account;
    if (!validHandle(handle) || handles.has(handle.toLowerCase()) || name !== "" || group !== "Community review" ||
        !Array.isArray(posts) || !posts.length) throw new Error("Invalid community account");
    handles.add(handle.toLowerCase());
    const days = new Set<string>();
    for (const post of posts) {
      fields(post, ["key", "postedAt", "checks", "held", "off", "olderData", "unknown", "opinion"]);
      const { key, postedAt, checks, held, off, olderData, unknown, opinion } = post;
      if (typeof key !== "string" || key.startsWith("0") || !parseStatusUrl(`https://x.com/${handle}/status/${key}`) ||
          typeof postedAt !== "string" || postedAt !== postedFromId(key) || reserved.has(key) || ids.has(key) ||
          days.has(postedAt.slice(0, 10))) throw new Error("Invalid, duplicate or reserved community post");
      ids.add(key);
      days.add(postedAt.slice(0, 10));
      if (!Array.isArray(checks) || !checks.length || checks.length > 12) throw new Error("Missing or invalid community evidence");
      for (const c of checks) checkFigure(c, Date.parse(postedAt), checked);
      if (held !== checks.filter(c => c.match).length || off !== checks.length - held ||
          olderData !== 0 || unknown !== 0 || opinion !== 0) throw new Error("Inconsistent community counts");
    }
  }
  if (ids.size !== reviewed - excluded) throw new Error("Inconsistent community review totals");
  return batch;
}

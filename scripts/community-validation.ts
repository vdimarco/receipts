// Only the sanitized stage output belongs in a community manifest. Validate
// the public records independently of their group label. No inbox or operator
// decisions should be needed to reproduce public counts and arithmetic.
import { createHash } from "node:crypto";
import aiOnly from "../examples/community-ai-only.json";
import { COLLECTION, COLLECTION_WITH_BINANCE, isBinanceSource } from "../src/binance-review.ts";
import { postedFromId } from "../src/grade.ts";
import { keyOf, type MarketPin } from "../src/market-library.ts";
import { replayCommunityCheck, type stage } from "../src/release.ts";
import { parseStatusUrl, validHandle } from "../src/scores.ts";

type Batch = ReturnType<typeof stage>;
type Figure = ReturnType<typeof replayCommunityCheck> & { corroboration?: MarketPin; basis?: unknown };
type Input = Parameters<typeof replayCommunityCheck>[0];

function fields(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k))) throw new Error("Unexpected community batch fields");
}

/** True when the figure was read from the Binance archive. */
function checkFigure(c: Figure, posted: number, checked: number): boolean {
  fields(c, ["token", "kind", "cmp", "window", "value", "actual", "at", "match", "reviewed",
    "source", "fetchedAt", "responseSha256", "corroboration", "basis"]);
  if (c.reviewed !== true || typeof c.at !== "string") throw new Error("Unreviewed or incomplete community figure");
  const original = { url: c.source, fetchedAt: c.fetchedAt, responseSha256: c.responseSha256 };
  if (isBinanceSource(c.source)) {
    // A pinned public archive file replaces both the chart range and any
    // corroborating chart. Anyone can download it and repeat the reading.
    fields(c.basis, ["url", "fetchedAt", "responseSha256", "actual"]);
    if (c.corroboration !== undefined) throw new Error("Unexpected corroboration for an archive reading");
    replayCommunityCheck({ ...c, source: original } as Input, posted, checked);
    return true;
  }
  function validate(source: MarketPin) {
    replayCommunityCheck({ ...c, source } as Input, posted, checked);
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
  return false;
}

const digest = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

// Public provenance describes the sample. Keep the person, answers and private
// panel report out of the release. This catches editing after approval. It
// cannot authenticate the person who made the private declaration.
export function recordSample(batch: Batch, reviewedInclusions: number) {
  const method = "human-batch-v1";
  return { ...batch, approval: { method, reviewedInclusions,
    contentSha256: digest([method, reviewedInclusions, batch]) } };
}

export function validatePublishedBatch(name: string, input: unknown, reserved: ReadonlySet<string>): Batch {
  const batch = validateCommunityBatch(input, reserved);
  const legacy: Record<string,string> = aiOnly;
  if (Object.hasOwn(legacy, name)) {
    if (legacy[name] !== digest(batch)) throw new Error("The historical AI-only batch has changed");
  } else if (!("approval" in batch)) throw new Error("Missing human review record for " + name);
  return batch;
}

export function validateCommunityBatch(input: unknown, reserved: ReadonlySet<string>, now = Date.now()): Batch {
  fields(input, ["checkedAt", "provenance", "accounts", "approval"]);
  const batch = input as Batch;
  const { checkedAt, accounts, provenance } = batch;
  const checked = Date.parse(checkedAt);
  if (!Number.isFinite(checked) || new Date(checked).toISOString() !== checkedAt || checked > now ||
      !Array.isArray(accounts) || !accounts.length) throw new Error("Invalid community batch");
  fields(provenance, ["collection", "reviewed", "excluded"]);
  const { collection, reviewed, excluded } = provenance;
  if ((collection !== COLLECTION && collection !== COLLECTION_WITH_BINANCE) ||
      !Number.isSafeInteger(reviewed) || !Number.isSafeInteger(excluded) || excluded < 0) {
    throw new Error("Invalid community provenance");
  }
  const handles = new Set<string>();
  const ids = new Set<string>();
  let archive = false;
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
      for (const c of checks) if (checkFigure(c, Date.parse(postedAt), checked)) archive = true;
      if (held !== checks.filter(c => c.match).length || off !== checks.length - held ||
          olderData !== 0 || unknown !== 0 || opinion !== 0) throw new Error("Inconsistent community counts");
    }
  }
  if ("approval" in batch) {
    const { approval, ...content } = batch as ReturnType<typeof recordSample>;
    fields(approval, ["method", "reviewedInclusions", "contentSha256"]);
    const n = approval.reviewedInclusions;
    if (approval.method !== "human-batch-v1" || !Number.isSafeInteger(n) || n < Math.ceil(ids.size/20) ||
        n > ids.size || recordSample(content, n).approval.contentSha256 !== approval.contentSha256)
      throw new Error("Invalid or changed human review record");
  }
  if (ids.size !== reviewed - excluded) throw new Error("Inconsistent community review totals");
  // The label must say which sources the batch actually used.
  if (collection !== (archive ? COLLECTION_WITH_BINANCE : COLLECTION)) throw new Error("Invalid community provenance");
  return batch;
}

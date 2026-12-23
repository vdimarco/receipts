import { expect, test } from "bun:test";
import { recordSample, validateCommunityBatch, validatePublishedBatch } from "../scripts/community-validation.ts";
import { chartUrl } from "../src/review.ts";

// Public-shaped synthetic evidence only. No queue, release, or decision files.
const posted = Date.parse("2026-12-08T12:10:00.000Z");
const now = Date.parse("2026-12-10T00:00:00.000Z");
const id = (ms: number) => ((BigInt(ms) - 1288834974657n) << 22n).toString();
const iso = (ms: number) => new Date(ms).toISOString();
const validate = (data: unknown, reserved: string[] = []) => validateCommunityBatch(data, new Set(reserved), now);

function fixture() {
  const check = { token: "BTC", kind: "price", cmp: "eq", value: 50000, actual: 49000, match: true,
    at: iso(posted - 600000), reviewed: true, source: chartUrl("bitcoin", posted, now - 1000)!,
    fetchedAt: iso(now - 1000), responseSha256: "a".repeat(64) };
  const post = { key: id(posted), postedAt: iso(posted), checks: [check], held: 1, off: 0, olderData: 0, unknown: 0, opinion: 0 };
  const account = { handle: "synthetic", name: "", group: "Community review", posts: [post] };
  const batch = { checkedAt: iso(now), accounts: [account], provenance: {
    collection: "Opt-in public links, reviewed against CoinGecko", reviewed: 3, excluded: 2,
  } };
  const support = { url: chartUrl("bitcoin", posted, now)!, fetchedAt: iso(now), responseSha256: "b".repeat(64) };
  return { batch, account, post, check, support };
}

test("sanitized community evidence retains both matches and misses with separate chart provenance", () => {
  const { batch, post, check, support } = fixture();
  const miss = { ...check, value: 60000, match: false, corroboration: support };
  post.checks.push(miss);
  post.off = 1;
  const figures = validate(batch).accounts[0].posts[0].checks;
  expect(figures.map(c => c.match)).toEqual([true, false]);
  expect(figures[1]).toHaveProperty("corroboration", support);
});

test("reject private metadata at every level, unreviewed rows, mislabeled groups and absent checks", () => {
  for (const alter of [
    ({ batch }) => Object.assign(batch, { decisions: [] }),
    ({ batch }) => Object.assign(batch.provenance, { filename: "private" }),
    ({ batch }) => batch.provenance.collection = "private",
    ({ account }) => account.name = "private",
    ({ account }) => account.group = "Pilot",
    ({ account }) => Object.assign(account, { notes: "private" }),
    ({ post }) => Object.assign(post, { text: "private" }),
    ({ post }) => Reflect.deleteProperty(post, "checks"),
    ({ post }) => post.checks = [],
    ({ check }) => check.reviewed = false,
    ({ check }) => Reflect.deleteProperty(check, "reviewed"),
    ({ check }) => Object.assign(check, { raw: "private" }),
  ] as ((f: ReturnType<typeof fixture>) => void)[]) {
    const f = fixture();
    alter(f);
    expect(() => validate(f.batch)).toThrow();
  }
});

test("replay public figure arithmetic, timestamps and provenance independently of reported totals", () => {
  for (const alter of [
    ({ batch }) => batch.provenance.excluded--,
    ({ batch }) => batch.checkedAt = iso(now + 1),
    ({ post }) => post.postedAt = iso(posted + 1),
    ({ post }) => post.held++,
    ({ post }) => post.off++,
    ({ post }) => post.opinion++,
    ({ check }) => check.actual = 1,
    ({ check }) => check.at = iso(posted + 1),
    ({ check }) => check.at = iso(posted - 7200001),
    ({ check }) => check.responseSha256 = "a",
    ({ check }) => check.source = check.source.replace("bitcoin", "ethereum"),
    ({ check }) => check.fetchedAt = iso(now + 1),
    ({ check }) => Object.assign(check, { kind: "change", window: "30d", value: 1, actual: 1,
      source: check.source.replace(/from=\d+/, "from=" + (posted / 1000 - 3600)) }),
  ] as ((f: ReturnType<typeof fixture>) => void)[]) {
    const f = fixture();
    alter(f);
    expect(() => validate(f.batch)).toThrow();
  }
});

test("corroboration requires a distinct source with the right asset, USD range and fetch time", () => {
  const { batch, check, support } = fixture();
  for (const value of [
    null, {}, { ...support, notes: "private" }, { ...support, responseSha256: "bad" },
    { ...support, url: support.url + "&key=secret" },
    { ...support, url: support.url.replace("bitcoin", "ethereum") },
    { ...support, url: support.url.replace("usd", "eur") },
    { ...support, url: support.url.replace(/to=\d+/, "to=" + (posted / 1000 - 1)) },
    { ...support, url: support.url.replace(/from=\d+/, "from=" + (posted / 1000 - 86400 * 100)) },
    { ...support, fetchedAt: iso(now + 1) }, { ...support, fetchedAt: iso(posted - 1) },
    { url: check.source, fetchedAt: check.fetchedAt, responseSha256: check.responseSha256 },
  ]) {
    Object.assign(check, { corroboration: value });
    expect(() => validate(batch)).toThrow();
  }
});

test("reject reserved forecasts, duplicate IDs, and repeated author-days even when totals agree", () => {
  const { batch, post, account } = fixture();
  expect(() => validate(batch, [post.key])).toThrow("reserved");
  batch.provenance.reviewed++;
  account.posts.push({ ...post });
  expect(() => validate(batch)).toThrow("duplicate");
  account.posts[1] = { ...post, key: id(posted + 1), postedAt: iso(posted + 1) };
  expect(() => validate(batch)).toThrow("duplicate");
});

test("public builds require a human sample and reject unapproved edits and legacy substitutions", () => {
  const data = validate(fixture().batch);
  const name = "community-20261221-01";
  const publish = (input: unknown) => validatePublishedBatch(name, input, new Set());
  expect(() => publish(data)).toThrow("Missing human");
  expect(() => validatePublishedBatch("community-20261218-01", data, new Set())).toThrow("historical");
  const staged = recordSample(data, 1);
  expect(publish(staged)).toEqual(staged);
  expect(() => publish(recordSample(data, 0))).toThrow("human review");
  expect(() => publish({ ...staged, checkedAt: new Date(now + 1).toISOString() })).toThrow("changed human");
  expect(() => publish({ ...staged, approval: { ...staged.approval, reviewer: "private" } })).toThrow("Unexpected");
});

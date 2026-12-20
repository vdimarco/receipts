import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leaderboardSnapshot } from "../scripts/build-leaderboard.ts";
import { coveredDates, reservedIds } from "../scripts/release.ts";
import { exportReview } from "../scripts/review-export.ts";

const read = (path: string) => readFileSync(path, "utf8");
const jsonl = (file: string) => read(file).trim().split("\n").map(line => JSON.parse(line));
const mode = (file: string) => statSync(file).mode & 0o777;
const idAt = (time: number) => String(BigInt(time - 1288834974657) << 22n);
function fixture(check: (dir: string, path: string, ids: string[]) => void) {
  const dir = mkdtempSync(join(tmpdir(), "receipts-form-browser-"));
  try {
    execFileSync(process.execPath, ["--no-env-file", "test/review-browser-fixture.ts", dir]);
    check(dir, join(dir, "contributions.sqlite"), jsonl(join(dir, "export.jsonl")).map(r => r.url.split("/")[5]));
  } finally { rmSync(dir, { recursive:true, force:true }); }
}

test("mounted CLI exports complete author-days by oldest receipt, including misses, with no inbox writes", () => {
  fixture((dir, path, ids) => {
    const now = Date.now();
    const db = new Database(path);
    // First report of day one arrives LAST, after an intervening day.
    for (const i of [0, 1, 2]) {
      const t = now - [10_000, 30_000, 20_000][i];
      db.query("UPDATE suggestions SET received=? WHERE id=?").run(t, ids[i]);
      db.query("UPDATE preflight SET received=? WHERE id=?").run(t, ids[i]);
    }
    db.query("UPDATE suggestions SET handle=lower(handle) WHERE id=?").run(ids[1]);
    db.close();
    const before = readFileSync(path);
    const first = join(dir, "first"), second = join(dir, "second");
    const result = execFileSync(process.execPath, ["--no-env-file", "scripts/review-export.ts", first, "--limit", "1"],
      { env: {...process.env, RAILWAY_VOLUME_MOUNT_PATH: dir}, encoding: "utf8" });
    expect(result).not.toMatch(/https?:|fixtureauthor|\.html|\.jsonl/i);
    const summary = JSON.parse(result);
    expect(summary).toMatchObject({ posts: 2, authorDays: 1, totals: { exact: 2 }, published: false });
    expect(summary.nextCursor).toMatch(/^1\.[a-f0-9]{64}$/);
    expect(mode(first)).toBe(0o700);
    expect(readdirSync(first).sort()).toEqual(["market-proof.json", "review.html", "review.jsonl"]);
    for (const name of readdirSync(first)) expect(mode(join(first, name))).toBe(0o600);
    const original = jsonl(join(dir, "export.jsonl"));
    original[1].url = original[1].url.toLowerCase();
    expect(jsonl(join(first, "review.jsonl"))).toEqual(original.slice(0, 2));
    expect(JSON.parse(read(join(first, "market-proof.json"))).sameAuthorDay).toEqual([[1, 2]]);
    const html = read(join(first, "review.html"));
    expect(html.match(/"decision":"pending"/g)).toHaveLength(2);
    expect(html).toContain('"proof":"exact"');
    expect(exportReview(path, second, 1, summary.nextCursor)).toMatchObject({
      posts: 1, authorDays: 1, totals: { exact: 1 }, nextCursor: null });
    expect(jsonl(join(second, "review.jsonl"))).toEqual(original.slice(2));
    expect(original[2].checks[0].match).toBe(false);
    expect(() => exportReview(path, first)).toThrow();
    expect(read(join(first, "review.html"))).toBe(html);
    expect(readFileSync(path).equals(before)).toBe(true);
  });
});

test("expired, stale, quarantined, published, occupied and unreviewed links never enter a handoff", () => {
  fixture((dir, path, ids) => {
    const db = new Database(path), now = Date.now();
    db.query("UPDATE suggestions SET handle=NULL WHERE id=?").run(ids[0]);
    db.query("UPDATE suggestions SET received=? WHERE id=?").run(now - 30 * 86_400_000, ids[1]);
    db.query("UPDATE preflight SET received=? WHERE id=?").run(now - 30 * 86_400_000, ids[1]);
    db.query("UPDATE preflight SET received=received-1 WHERE id=?").run(ids[2]);
    const occupied = coveredDates(leaderboardSnapshot().accounts).find(([, dates]) => dates.length)!;
    const reserved = reservedIds();
    const prior = [...reserved].find(id => /^\d{19}$/.test(id))!;
    const other = idAt(Date.parse(occupied[1][0]) + 321);
    expect(reserved.has(other)).toBe(false);
    for (const [id, handle, outcome] of [[prior, "FixtureAuthor", "review"], [other, occupied[0].toUpperCase(), "review"],
      [idAt(now - 10000), "FixtureAuthor", "retry"]]) {
      db.query("INSERT INTO suggestions VALUES (?,?,?)").run(id, handle, now);
      db.query("INSERT INTO preflight VALUES (?,?,1,?,?,'[]')").run(id, now, now, outcome);
    }
    db.close();
    const dest = join(dir, "empty"), before = readFileSync(path);
    expect(exportReview(path, dest, 1, undefined, now)).toEqual({authorDays: 0, posts: 0, nextCursor: null, published: false});
    expect(existsSync(dest)).toBe(false);
    expect(readFileSync(path).equals(before)).toBe(true);
  });
});

test("stale cursors, oversized days and unexpected private fields fail closed", () => {
  fixture((dir, path, ids) => {
    const dest = join(dir, "never");
    const { nextCursor } = exportReview(path, join(dir, "first"), 1);
    expect(exportReview(path, join(dir, "again"), 1).nextCursor).toBe(nextCursor);
    const db = new Database(path);
    const add = db.query("INSERT INTO suggestions SELECT ?,handle,received FROM suggestions WHERE id=?");
    const clone = db.query("INSERT INTO preflight SELECT ?,received,attempts,checked,outcome,evidence FROM preflight WHERE id=?");
    for (let i = 1; i <= 249; i++) {
      const id = String(BigInt(ids[0]) + BigInt(i));
      add.run(id, ids[0]);
      clone.run(id, ids[0]);
    }
    db.close();
    expect(() => exportReview(path, dest, 1, nextCursor!)).toThrow(/stale cursor/);
    expect(() => exportReview(path, dest, 1)).toThrow(/250-post limit/);
    expect(existsSync(dest)).toBe(false);
    const bad = new Database(path);
    bad.query("DELETE FROM suggestions WHERE id<>?").run(ids[0]);
    bad.query("UPDATE preflight SET evidence=json_set(evidence, '$[0].text', 'private')").run();
    bad.close();
    expect(() => exportReview(path, dest)).toThrow(/Unexpected evidence fields/);
    expect(existsSync(dest)).toBe(false);
  });
});

test("the post cap defers a whole day and pending earlier reports hold all its alternatives", () => {
  fixture((dir, path, ids) => {
    const db = new Database(path);
    const copy = db.query("INSERT INTO suggestions SELECT ?,handle,received FROM suggestions WHERE id=?");
    const ready = db.query("INSERT INTO preflight SELECT ?,received,attempts,checked,outcome,evidence FROM preflight WHERE id=?");
    db.transaction(() => {
      for (let i = 1; i <= 248; i++) {
        const source = i === 248 ? ids[2] : ids[0];
        const id = String(BigInt(source) + BigInt(i));
        copy.run(id, source);
        ready.run(id, source);
      }
      copy.run(String(BigInt(ids[2]) - 1n), ids[2]);
    })();
    db.close();
    const page = exportReview(path, join(dir, "first"));
    expect(page).toMatchObject({posts: 249, authorDays: 1, earlierOutsideSet: 0});
    const next = join(dir, "second");
    expect(exportReview(path, next, 2, page.nextCursor!)).toMatchObject({
      posts: 2, authorDays: 1, nextCursor: null, earlierOutsideSet: 2,
    });
    const proof = JSON.parse(read(join(next, "market-proof.json")));
    expect(proof.sameAuthorDay).toEqual([[1, 2]]);
    expect(proof.posts[0].earlierOutsideSet).toBe(true);
    expect(read(join(next, "review.html"))).toContain('"replayPins":[]');
  });
});

test("invalid limits and missing mounts do not create or initialize a database", () => {
  const dir = mkdtempSync(join(tmpdir(), "receipts-no-db-"));
  try {
    const path = join(dir, "contributions.sqlite"), dest = join(dir, "unused");
    for (const n of [0, 1.5, 101]) expect(() => exportReview(path, dest, n)).toThrow(/Usage/);
    const result = spawnSync(process.execPath, ["--no-env-file", "scripts/review-export.ts", dest],
      {env: {...process.env, RAILWAY_VOLUME_MOUNT_PATH: dir}, encoding: "utf8"});
    expect(result.status).toBe(1);
    expect(result.stderr).not.toContain(path);
    expect(readdirSync(dir)).toEqual([]);
  } finally { rmSync(dir, {recursive:true, force:true}); }
});

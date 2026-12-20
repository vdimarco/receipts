"""Offline production, inbox and UTC week-boundary fixtures."""
import hashlib
import io
import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

from scripts import hourly, scorecard

NOW = datetime(2026, 12, 20, 23, 0, tzinfo=timezone.utc)
MS = int(NOW.timestamp() * 1000)
BASE_ID = (MS - 1288834974657 - scorecard.DAY) << 22
HEADER = ("date_utc,handle,account_rank,post_url,archive_type,author_note,result,"
          "checked_figures,within_tolerance,outside_tolerance\n")


def fixture(handle, offset=0, saved=False):
    rows = [HEADER]
    for i in range(11):
        archive = saved and i == 0
        url = f"https://x.com/{'i' if archive else handle}/status/{BASE_ID+offset+i}"
        note = "post,saved_handle_only" if archive else ","
        result = "unchecked,0,0,0" if i == 10 else "has_miss,2,1,1" if i == 9 else "clean,1,1,0"
        rows.append(f"2026-12-19,{handle},1,{url},{note},{result}\n")
    return "".join(rows).encode(), dict(checked=10, tracked=1, ranked=1, minimum=10, direct=0 if saved else 1)


class ScorecardTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.addCleanup(os.umask, os.umask(0o077))
        self.base = Path(temp.name)
        self.queue = self.base / "contributions.sqlite"
        self.db = sqlite3.connect(self.queue)
        self.addCleanup(self.db.close)
        self.db.executescript("""
            CREATE TABLE suggestions(id TEXT PRIMARY KEY, handle TEXT, received INTEGER);
            CREATE TABLE preflight(id TEXT PRIMARY KEY, outcome TEXT, attempts INTEGER, received INTEGER);
        """)

    def test_posts_and_figure_misses_rank_floor_and_removals(self):
        posts, totals = fixture("FixtureAuthor", saved=True)
        initial = scorecard.snapshot(posts, totals, NOW)
        self.assertEqual(initial["totals"], dict(scanned=11, checked=10, ranked=1, direct=0,
                         tracked=1, postsWithMiss=1, figures=11, figuresOutside=1))
        seed, prior = scorecard.weekly(initial, None)
        self.assertTrue(seed["initial"])
        self.assertEqual(seed["checked"]["added"], 0)
        other = scorecard.snapshot(*fixture("NewAuthor", 1), NOW+timedelta(hours=1))
        monday, prior = scorecard.weekly(other, prior)
        self.assertTrue(monday["priorSunday"])
        self.assertEqual(monday["checked"], dict(added=1, removed=1, net=0))
        self.assertEqual(monday["ranked"], dict(added=1, removed=1, net=0))
        self.assertEqual(monday["direct"], dict(added=1, removed=0, net=1))
        again, prior = scorecard.weekly(dict(other, observed=(NOW+timedelta(days=1)).isoformat()), prior)
        self.assertEqual(again["checked"], monday["checked"])
        later, _ = scorecard.weekly(dict(other, observed=(NOW+timedelta(days=9)).isoformat()), prior)
        self.assertFalse(later["priorSunday"])
        self.assertEqual(later["checked"]["added"], 0)

    def test_corrupt_historical_duplicate_and_partial_deployments(self):
        posts, totals = fixture("FixtureAuthor")
        for changed in (posts+posts.splitlines(True)[1], posts.replace(b"2026-", b"2022-"),
                        posts.replace(b"has_miss", b"clean"), posts.replace(b",1,https", b",,https")):
            with self.assertRaises(ValueError):
                scorecard.snapshot(changed, totals, NOW)
        with self.assertRaises(ValueError):
            scorecard.snapshot(posts, dict(totals, checked=9), NOW)
        response = io.BytesIO(b"unreleased edits")
        response.geturl = lambda: scorecard.SITE+"posts.csv"
        with patch.object(scorecard, "urlopen", return_value=response), self.assertRaises(ValueError):
            scorecard.observe(self.base, self.base, NOW)
        self.assertFalse((self.base / "public-observations.json").exists())

    def seed(self):
        for f, value in (("community-batches", []), ("community-ai-only", {}), ("edit-histories", [])):
            (self.base / (f+".json")).write_text(json.dumps(value))

    def histories(self, *chains):
        (self.base / "edit-histories.json").write_text(
            json.dumps([[str(BASE_ID+i) for i in chain] for chain in chains]))

    def test_review_scope_excludes_ai_only_rank_and_duplicate_credit(self):
        self.seed()
        posts, _ = fixture("FixtureAuthor")
        names = ["community-20261218-01", "community-20261220-01"]
        (self.base / "community-batches.json").write_text(json.dumps(names))
        (self.base / "community-ai-only.json").write_text(json.dumps({names[0]:"historical"}))
        def batch(n, key):
            entry = {"accounts":[{"posts":[{"key":str(key)}]}],
                     "approval":{"method":"human-batch-v1", "reviewedInclusions":1}}
            (self.base / (names[n]+"-counts.json")).write_text(json.dumps(entry))
        batch(0, BASE_ID)
        batch(1, BASE_ID+1)
        self.assertEqual(scorecard.review_scope(posts, self.base),
                         dict(withoutHumanBatchApproval=1, humanBatchPosts=1, personallySampled=1,
                              checked=9, ranked=0, direct=0,
                              originals=dict(publicChecked=10, checked=9, ranked=0, direct=0,
                                             postsWithMiss=1, figuresOutside=1, supersededOnly=0)))
        # A non-approved edit cannot supply a final reading or erase a miss.
        self.histories((1, 9), (0, 10))
        batch(0, BASE_ID+9)
        originals = scorecard.review_scope(posts, self.base)["originals"]
        self.assertEqual(originals, dict(publicChecked=9, checked=9, ranked=0, direct=0, postsWithMiss=0,
                                         figuresOutside=0, supersededOnly=2))
        batch(0, BASE_ID)
        batch(1, BASE_ID)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            scorecard.review_scope(posts, self.base)
        batch(1, BASE_ID+10)  # an unchecked row cannot supply approval credit
        with self.assertRaisesRegex(ValueError, "manifest"):
            scorecard.review_scope(posts, self.base)

    def test_originals_keep_misses_and_use_the_ten_original_floor(self):
        self.seed()
        posts, totals = fixture("FixtureAuthor")
        self.histories((0, 1, 2), (9, 10))
        # A clean final version follows two misses with three missed figures.
        posts = posts.replace(b"clean,1,1,0", b"has_miss,2,0,2", 1).replace(
            b"clean,1,1,0", b"has_miss,1,0,1", 1)
        initial = scorecard.snapshot(posts, totals, NOW)
        self.assertEqual(initial["totals"]["postsWithMiss"], 3)
        self.assertEqual(initial["totals"]["figuresOutside"], 4)
        scope = scorecard.review_scope(posts, self.base)
        self.assertEqual((scope["checked"], scope["ranked"], scope["direct"]), (10, 1, 1))
        self.assertEqual(scope["originals"], dict(publicChecked=8, checked=8, ranked=0, direct=0,
                                                 postsWithMiss=2, figuresOutside=4, supersededOnly=1))
        reverse = HEADER.encode()+b"".join(reversed(posts.splitlines(True)[1:]))
        self.assertEqual(scorecard.review_scope(reverse, self.base), scope)
        # The last known ID can be absent from the ledger altogether.
        self.histories((0, 1, 2, 11), (9, 10))
        self.assertEqual(scorecard.review_scope(posts, self.base)["originals"]["supersededOnly"], 2)

    def test_one_direct_version_counts_once_and_requires_the_same_author(self):
        self.seed()
        posts, _ = fixture("FixtureAuthor", saved=True)
        posts = posts.replace(b"unchecked,0,0,0", b"clean,1,1,0")
        self.histories((0, 1))
        self.assertEqual(scorecard.review_scope(posts, self.base)["originals"]["direct"], 1)
        self.histories((1, 2))
        originals = scorecard.review_scope(posts, self.base)["originals"]
        self.assertEqual((originals["checked"], originals["ranked"], originals["direct"]), (10, 1, 0))
        self.histories((9, 10))
        rows = fixture("FixtureAuthor")[0].splitlines(True)
        rows[-1] = rows[-1].replace(b"FixtureAuthor", b"OtherAuthor")
        with self.assertRaisesRegex(ValueError, "author"):
            scorecard.review_scope(b"".join(rows), self.base)

    def test_bad_or_overlapping_edit_histories_fail_closed(self):
        self.seed()
        a, b, c = [str(BASE_ID+i) for i in range(3)]
        for invalid in ({}, [a], [[a]], [[a, a]], [[b, a]], [[a, b], [b, c]], [[a, int(b)]],
                        [[a, "https://example.org"]], [[a, "0"+b]]):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "edit histor"):
                (self.base / "edit-histories.json").write_text(json.dumps(invalid))
                scorecard.edit_versions(self.base)

    def test_private_groups_and_expiry(self):
        posts, totals = fixture("FixtureAuthor")
        current = scorecard.snapshot(posts, totals, NOW)
        def insert(i, age, stage, handle="Name", source="publisher"):
            key, at = str(BASE_ID+i), MS - age*scorecard.DAY
            self.db.execute("INSERT INTO suggestions VALUES (?,?,?)", (key, handle, at))
            if stage:
                self.db.execute("INSERT INTO preflight VALUES (?,?,?,?)", (key, stage, 1, at))
            if source:
                self.db.execute("INSERT INTO intake_sources VALUES (?,?,?)", (key, at, source))
            self.db.commit()
        insert(12, 1, None, source=None)
        self.assertEqual(scorecard.pipeline(self.queue, current, posts, NOW)["sources"]["unknown"]["pending"], 1)
        self.db.execute("CREATE TABLE intake_sources(id TEXT PRIMARY KEY,received INTEGER,source TEXT)")
        insert(13, 28, "review")
        insert(14, 29, "review", handle="NAME")
        insert(15, 30, "review")
        insert(16, 10, "retry")
        insert(17, 1, None, handle=None)
        insert(18, 1, "unscored", source="not-public")
        insert(1, 1, "review")
        insert(10, 1, "review")
        data = scorecard.pipeline(self.queue, current, posts, NOW)
        self.assertEqual(data["sources"]["publisher"], dict(active=5, provisional=2, retrying=1,
                         publishedOverlap=1, reserved=1, provisionalAuthorDays=1))
        self.assertEqual(data["sources"]["unknown"]["unscored"], 1)
        self.assertEqual(data["quarantined"], 1)
        self.assertEqual(data["oldestProvisionalIntakeHours"], 29*24)
        self.assertEqual(data["provisionalExpiringWithin72Hours"], 2)
        self.assertNotIn("not-public", json.dumps(data))

    def test_opt_in_once_per_day_and_no_private_data_in_log(self):
        posts, totals = fixture("FixtureAuthor")
        totals["growth"] = dict(checked=10, ranked=1, direct=1, publicOriginals=10, aiOnly=0, postsToGoal=116690)
        coverage = ("const coverageData = "+json.dumps(totals)+";").encode()
        self.seed()
        source = scorecard.review_scope
        with patch.object(scorecard, "confirmed", side_effect=[posts, coverage]) as read, \
                patch.object(scorecard, "review_scope", side_effect=lambda data: source(data, self.base)):
            scorecard.observe(self.base, self.base, NOW)
            cached = scorecard.observe(self.base, self.base, NOW, daily=True)
            self.assertEqual(read.call_count, 2)
            self.assertEqual(cached["published"]["ranked"], 1)
        for key in totals["growth"]:
            wrong = dict(totals, growth={**totals["growth"], key: 666})
            altered = ("const coverageData = "+json.dumps(wrong)+";").encode()
            with patch.object(scorecard, "confirmed", side_effect=[posts, altered]), \
                    patch.object(scorecard, "review_scope", side_effect=lambda data: source(data, self.base)):
                with self.assertRaisesRegex(ValueError, "Growth counts"):
                    scorecard.observe(self.base, self.base, NOW)
        log = (self.base/"scorecards.jsonl").read_text()
        self.assertEqual(len(log.splitlines()), 1)
        for private in (str(BASE_ID), "fixtureauthor", "https://"):
            self.assertNotIn(private, log.lower())

    def test_manifest_labels_only_explicit_imports_and_preserves_cursors(self):
        incoming = self.base / "incoming"
        incoming.mkdir()
        recent = (int(datetime.now(timezone.utc).timestamp()*1000)-1288834974657-60000) << 22
        payload = f"https://x.com/FixtureAuthor/status/{recent}\n"
        (incoming/"arbitrary.txt").write_text(payload)
        (self.base/"sources.json").write_text(json.dumps({hashlib.sha256(payload.encode()).hexdigest(): "radar"}))
        (self.base/"public-observations.json").write_text("{}")
        original = hourly.call
        def offline(*args, queue):
            if args[:2] == ("scripts/review.ts", "run"):
                return ""
            return original(*args, queue=queue)
        self.db.close()
        self.queue.unlink()  # Let the real importer initialize an isolated inbox.
        with patch.object(hourly, "call", side_effect=offline), patch.object(hourly, "hosted",
                return_value=dict(awaitingReview=0, retrying=0)), patch.object(scorecard, "observe", side_effect=ValueError):
            result = hourly.process(self.base, queue=self.base)
            self.assertIn("scorecardError", result)
            self.assertEqual(result["importCounts"]["accepted"], 1)
            self.assertEqual(hourly.process(self.base, queue=self.base)["imports"], 0)
        with closing(sqlite3.connect(self.queue)) as check:
            self.assertEqual(check.execute("SELECT source FROM intake_sources").fetchall(), [("radar",)])

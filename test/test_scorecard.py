"""Offline production, inbox and UTC week-boundary fixtures."""
import hashlib
import io
import json
import os
import sqlite3
import tempfile
import unittest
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
        for f, value in (("community-batches", []), ("community-ai-only", {})):
            (self.base / (f+".json")).write_text(json.dumps(value))

    def test_review_scope_excludes_ai_only_rank_and_duplicate_credit(self):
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
                              checked=9, ranked=0, direct=0))
        batch(1, BASE_ID)
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            scorecard.review_scope(posts, self.base)
        batch(1, BASE_ID+10)  # an unchecked row cannot supply approval credit
        with self.assertRaisesRegex(ValueError, "manifest"):
            scorecard.review_scope(posts, self.base)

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
        coverage = ("const coverageData = "+json.dumps(totals)+";").encode()
        self.seed()
        source = scorecard.review_scope
        with patch.object(scorecard, "confirmed", side_effect=[posts, coverage]) as read, \
                patch.object(scorecard, "review_scope", side_effect=lambda data: source(data, self.base)):
            scorecard.observe(self.base, self.base, NOW)
            cached = scorecard.observe(self.base, self.base, NOW, daily=True)
            self.assertEqual(read.call_count, 2)
            self.assertEqual(cached["published"]["ranked"], 1)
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
        with sqlite3.connect(self.queue) as check:
            self.assertEqual(check.execute("SELECT source FROM intake_sources").fetchall(), [("radar",)])

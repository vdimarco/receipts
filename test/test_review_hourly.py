"""Run with python3 -B -m unittest discover -s test -p test_review_hourly.py. Synthetic inbox only."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

from scripts import hourly


class HeldReviewTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="receipts-form-browser-")
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.reports = self.base / "reports"
        self.state = self.base / "state.json"
        self.addCleanup(os.umask, os.umask(0o077))
        subprocess.run(["bun", "--no-env-file", "run", "test/review-browser-fixture.ts", str(self.base)],
                       cwd=hourly.ROOT, check=True)
        self.db = sqlite3.connect(self.base / "contributions.sqlite")
        self.addCleanup(self.db.close)
        rows = [json.loads(s) for s in (self.base / "export.jsonl").read_text().splitlines()]
        self.ids = [row["url"].split("/")[-1] for row in rows]
        self.earlier = str(int(self.ids[0])-1)
        self.received = int(time.time()*1000)-1000
        self.update("INSERT INTO suggestions(id,handle,received) VALUES (?, 'fixtureauthor', ?)",
                    self.earlier, self.received)

        # All collection, public reads and hosted calls are disabled. Keep the
        # real offline export, proof and form commands against this fixture.
        original = hourly.call
        def offline(*args, queue):
            self.assertEqual(Path(queue).resolve(), self.base.resolve())
            if args[:2] == ("scripts/review.ts", "run"):
                return ""
            if args[0] == "scripts/review.ts":
                self.assertIn(args[1], ("status", "export"))
            else:
                self.assertIn(args[0], ("scripts/review-form.ts", "scripts/review-proof.ts"))
            return original(*args, queue=queue)

        for mock in (patch.object(hourly, "call", side_effect=offline),
                     patch.object(hourly, "hosted", return_value={"awaitingReview": 0, "retrying": 0})):
            mock.start()
            self.addCleanup(mock.stop)

    def update(self, sql, *args):
        with self.db:
            self.db.execute(sql, args)

    def tick(self):
        return hourly.process(self.base, queue=self.base)

    def test_idle_pass_measures_schedule_gap_and_status_does_not_reset_it(self):
        self.tick()
        state = json.loads(self.state.read_text())
        previous = "2020-01-01T10:30:00+00:00"
        state["localPassAt"] = previous
        self.state.write_text(json.dumps(state))
        probe = hourly.process(self.base, status_only=True, queue=self.base)
        self.assertTrue(probe["localGap"])
        self.assertEqual(json.loads(self.state.read_text())["localPassAt"], previous)
        resumed = self.tick()
        self.assertEqual(resumed["localChanges"], 0)
        self.assertTrue(resumed["localGap"])
        self.assertEqual(resumed["previousLocalPass"], previous)
        self.assertFalse(self.tick()["localGap"])

    def test_quarantine_refreshes_once_without_delta_or_private_metrics(self):
        first = self.tick()
        self.assertEqual((first["localAwaitingReview"], first["reviewBlocked"]), (3, 2))
        state = json.loads(self.state.read_text())
        self.assertEqual(len(state["blockedReviews"]), 2)
        self.assertEqual(self.state.stat().st_mode & 0o077, 0)
        for token in state["blockedReviews"]:
            self.assertRegex(token, "^[a-f0-9]{64}$")
        baseline = {file: file.read_bytes() for file in self.reports.iterdir()}
        pending = self.tick()
        self.assertEqual((pending["reviewForm"], pending["reviewBlocked"]), (None, 2))
        self.assertEqual(set(self.reports.iterdir()), set(baseline))

        self.update("UPDATE suggestions SET handle=NULL WHERE id=?", self.earlier)
        cleared = self.tick()
        self.assertEqual((cleared["localChanges"], cleared["localAwaitingReview"], cleared["newAuthors"],
                          cleared["repeatAuthors"], cleared["reviewBlocked"]), (0, 0, 0, 0, 0))
        self.assertEqual((cleared["report"], cleared["links"]), (None, None))
        self.assertEqual((cleared["reviewRefreshed"], cleared["reviewBatchPosts"]), (2, 2))
        self.assertNotEqual(cleared["reviewForm"], first["reviewForm"])
        self.assertIn('"earlierOutsideSet":false', Path(cleared["reviewForm"]).read_text())
        for file, content in baseline.items():
            self.assertEqual(file.read_bytes(), content)
        self.assertFalse(json.loads(self.state.read_text())["blockedReviews"])
        self.assertIsNone(self.tick()["reviewForm"])
        metrics = (self.base / "metrics.jsonl").read_text()
        for secret in ["https://", "FixtureAuthor", self.earlier, *self.ids, *state["blockedReviews"]]:
            self.assertNotIn(secret, metrics)
        for secret in ["FixtureAuthor", self.earlier, *self.ids]:
            self.assertNotIn(secret, json.dumps(state))

    def test_retry_holds_then_unscored_refreshes_and_does_not_reemit_old_links(self):
        self.tick()
        self.update("INSERT INTO preflight VALUES (?,?,1,?,'retry','[]')", self.earlier, self.received, self.received)
        self.assertIsNone(self.tick()["reviewForm"])
        self.update("UPDATE preflight SET outcome='unscored', checked=checked+1 WHERE id=?", self.earlier)
        cleared = self.tick()
        self.assertEqual((cleared["localChanges"], cleared["localAwaitingReview"], cleared["reviewRefreshed"]),
                         (1, 0, 2))
        self.assertEqual(Path(cleared["links"]).read_text(), "")
        self.assertNotIn(self.ids[0], Path(cleared["report"]).read_text())

    def test_earlier_report_joins_group_without_double_counting_prior_reviews(self):
        self.tick()
        self.update("INSERT INTO preflight SELECT ?,?,1,?,'review',evidence FROM preflight WHERE id=?",
                    self.earlier, self.received, self.received, self.ids[0])
        merged = self.tick()
        self.assertEqual((merged["reviewBatchPosts"], merged["reviewRefreshed"], merged["localAwaitingReview"]),
                         (3, 2, 1))
        self.assertEqual(Path(merged["links"]).read_text().splitlines(),
                         ["https://x.com/fixtureauthor/status/" + self.earlier])
        proof = json.loads(Path(merged["proof"]).read_text())
        self.assertEqual([p["url"].split("/")[-1] for p in proof["posts"]], [self.earlier, *self.ids[:2]])
        self.assertFalse(json.loads(self.state.read_text())["blockedReviews"])

    def test_disappearing_review_rows_are_forgotten_without_reopening_old_files(self):
        self.tick()
        self.update("UPDATE suggestions SET received=? WHERE id IN (?,?)",
                    self.received-31*86400000, *self.ids[:2])
        self.assertIsNone(self.tick()["reviewForm"])
        self.assertFalse(json.loads(self.state.read_text())["blockedReviews"])


if __name__ == "__main__":
    unittest.main()

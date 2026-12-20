"""Private weekly progress from the production ledger and active operator inbox."""
import argparse
import csv
import fcntl
import hashlib
import io
import json
import os
import re
import sqlite3
import tempfile
from collections import Counter, defaultdict
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://receipts-blush.vercel.app/"
DAY = 86_400_000
SOURCES = ("radar", "extension", "archive", "publisher", "directory", "other", "unknown")


def confirmed(name):
    # A local rebuild or a partial rollout is not a published release.
    local = (ROOT / "site" / name).read_bytes()
    with urlopen(SITE + name, timeout=20) as response:
        if response.geturl() != SITE + name or response.read(len(local) + 1) != local:
            raise ValueError("Production differs from workspace for " + name)
    return local


def snapshot(posts, coverage, now):
    checked, direct = Counter(), Counter()
    ids, scanned, listed = set(), set(), set()
    misses = figures = off = 0
    for row in csv.DictReader(io.StringIO(posts.decode("utf-8"))):
        handle = row["handle"].lower()
        saved = row["author_note"] == "saved_handle_only"
        match = re.fullmatch(r"https://x.com/(\w{1,15})/status/([1-9]\d{14,19})", row["post_url"], re.ASCII)
        if (not match or match[1].lower() != ("i" if saved else handle) or match[2] in scanned
                or bool(row["archive_type"]) != saved or row["date_utc"].startswith("2022-")):
            raise ValueError("Unexpected attribution, historical or duplicate status")
        key = match[2]
        scanned.add(key)
        if row["account_rank"]:
            listed.add(handle)
        held, missed = int(row["within_tolerance"]), int(row["outside_tolerance"])
        result = "has_miss" if missed else "clean" if held else "unchecked"
        if min(held, missed) < 0 or held + missed != int(row["checked_figures"]) or row["result"] != result:
            raise ValueError("Inconsistent post and figure results")
        if not held + missed:
            continue
        ids.add(key)
        checked[handle] += 1
        if not saved:
            direct[handle] += 1
        misses += missed > 0
        figures += held + missed
        off += missed
    ranked = {h for h, n in checked.items() if n >= 10}
    independent = {h for h, n in direct.items() if n >= 10}
    totals = dict(checked=len(ids), ranked=len(ranked), direct=len(independent))
    if (coverage["minimum"] != 10 or listed != ranked or
            any(coverage[k] != v for k, v in totals.items())):
        raise ValueError("Production rank or coverage totals disagree")
    return dict(observed=now.isoformat(), digest=hashlib.sha256(posts).hexdigest(),
                totals=dict(**totals, scanned=len(scanned), tracked=coverage["tracked"],
                            postsWithMiss=misses, figures=figures, figuresOutside=off),
                checked=sorted(ids), ranked=sorted(ranked), direct=sorted(independent))


def edit_versions(directory):
    """Map every known version to its last ID in the captured edit history."""
    histories = json.loads((directory / "edit-histories.json").read_text())
    if not isinstance(histories, list):
        raise ValueError("Invalid edit histories")
    versions = {}
    for chain in histories:
        if not isinstance(chain, list) or len(chain) < 2:
            raise ValueError("Invalid edit history")
        previous = 0
        for key in chain:
            if (not isinstance(key, str) or not re.fullmatch(r"[1-9][0-9]{14,19}", key)
                    or int(key) <= previous or key in versions):
                raise ValueError("Invalid, overlapping or unordered edit history")
            versions[key] = chain[-1]
            previous = int(key)
    return versions


def review_scope(posts, directory=ROOT / "examples"):
    """Recompute ranks without community posts that lack a human batch approval."""
    legacy = json.loads((directory / "community-ai-only.json").read_text())
    unapproved, human = set(), set()
    sampled = 0
    for name in json.loads((directory / "community-batches.json").read_text()):
        if not re.fullmatch("community-[0-9]{8}-[0-9]{2}", name):
            raise ValueError("Invalid community batch name")
        batch = json.loads((directory / (name+"-counts.json")).read_text())
        keys = {p["key"] for a in batch["accounts"] for p in a["posts"]}
        if keys & (unapproved | human):
            raise ValueError("Duplicate community status")
        record = batch.get("approval") or {}
        count = record.get("reviewedInclusions")
        if (name in legacy or record.get("method") != "human-batch-v1" or type(count) is not int
                or not (len(keys)+19)//20 <= count <= len(keys)):
            unapproved.update(keys)
        else:
            human.update(keys)
            sampled += count
    versions = edit_versions(directory)
    owners = {}
    checked, direct = Counter(), Counter()
    unique, independent = Counter(), Counter()
    observed, public = set(), set()
    originals, attributed, misses = set(), set(), set()
    figures_outside = 0
    for row in csv.DictReader(io.StringIO(posts.decode("utf-8"))):
        key, owner = row["post_url"].split("/")[-1], row["handle"].lower()
        # An unchecked later edit can still contradict an earlier byline.
        latest = versions.get(key, key)
        if key in versions and owners.setdefault(latest, owner) != owner:
            raise ValueError("Inconsistent author across an edit history")
        if not int(row["checked_figures"]):
            continue
        if key in observed:
            raise ValueError("Duplicate checked status")
        observed.add(key)
        public.add(latest)
        if key in unapproved:
            continue
        checked[owner] += 1
        if latest not in originals:
            originals.add(latest)
            unique[owner] += 1
        if not row["archive_type"]:
            direct[owner] += 1
            if latest not in attributed:
                attributed.add(latest)
                independent[owner] += 1
        # Retain every miss across versions. A later match cannot erase one.
        outside = int(row["outside_tolerance"])
        if outside:
            misses.add(latest)
            figures_outside += outside
    if not (unapproved | human) <= observed:
        raise ValueError("Community manifest disagrees with published IDs")
    # Superseded-only reports have no eligible reading for the last known ID.
    # CSV order is immaterial. Some latest IDs were never returned by search.
    superseded = sum(key not in observed or key in unapproved for key in originals)
    return dict(withoutHumanBatchApproval=len(unapproved), humanBatchPosts=len(human),
                personallySampled=sampled, checked=sum(checked.values()),
                ranked=sum(n >= 10 for n in checked.values()), direct=sum(n >= 10 for n in direct.values()),
                originals=dict(publicChecked=len(public), checked=len(originals),
                               ranked=sum(n >= 10 for n in unique.values()),
                               direct=sum(n >= 10 for n in independent.values()),
                               postsWithMiss=len(misses), figuresOutside=figures_outside,
                               supersededOnly=superseded))


def weekly(current, prior):
    """Keep only the last observation and the reference for the current UTC week."""
    now = datetime.fromisoformat(current["observed"])
    monday = now.date() - timedelta(days=now.weekday())
    if prior and prior["last"]["observed"] > current["observed"]:
        raise ValueError("Refusing a backwards observation")
    reference = (prior["reference"] if prior and prior["week"] == monday.isoformat()
                 else prior["last"] if prior else current)
    since = datetime.fromisoformat(reference["observed"])
    summary = dict(fromUtc=reference["observed"], toUtc=current["observed"], week=monday.isoformat(),
                   initial=not prior, priorSunday=since.date() == monday - timedelta(days=1))
    for key in ("checked", "ranked", "direct"):
        old, new = set(reference[key]), set(current[key])
        summary[key] = dict(added=len(new-old), removed=len(old-new), net=len(new)-len(old))
    return summary, dict(week=monday.isoformat(), reference=reference, last=current)


def pipeline(path, current, posts, now):
    """First accepted import per live status ID. No usernames, links or text in output."""
    reserved = {i for rows in json.loads((ROOT / "examples/feeds-2022.json").read_text())["accounts"].values()
                for i, *_ in rows}
    reserved.update(r["id"] for r in json.loads((ROOT / "examples/forecast-observations.json").read_text())["checks"])
    reserved.update(edit_versions(ROOT / "examples"))
    public = set(current["checked"])
    scanned = {r["post_url"].split("/")[-1] for r in csv.DictReader(io.StringIO(posts.decode("utf-8")))}
    groups = defaultdict(Counter)
    seen = defaultdict(set)
    oldest = expiring = quarantined = 0
    now_ms = int(now.timestamp() * 1000)
    with closing(sqlite3.connect(path.resolve().as_uri()+"?mode=ro", uri=True)) as db:
        db.execute("BEGIN")
        tagged = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intake_sources'").fetchone()
        join = "LEFT JOIN intake_sources t ON t.id=s.id AND t.received=s.received" if tagged else ""
        field = "t.source" if tagged else "NULL"
        rows = db.execute(f"""
          SELECT s.id,s.handle,s.received,p.outcome,p.attempts,{field} FROM suggestions s
          LEFT JOIN preflight p ON p.id=s.id AND p.received=s.received {join}
          WHERE s.received>? AND s.received<=?
        """, (now_ms - 30*DAY, now_ms))
        for key, handle, received, outcome, attempts, source in rows:
            if not handle:
                quarantined += 1
                continue
            label = source if source in SOURCES else "unknown"
            counts = groups[label]
            counts["active"] += 1
            posted = (int(key) >> 22) + 1288834974657
            if key in public:
                counts["publishedOverlap"] += 1
            elif key in scanned or key in reserved:
                counts["reserved"] += 1
            elif outcome == "review":
                counts["provisional"] += 1
                seen[label].add((handle.lower(), posted // DAY))
                age = now_ms - received
                oldest = max(oldest, age)
                expiring += age >= 27 * DAY
            elif outcome == "unscored":
                counts["unscored"] += 1
            elif (attempts or 0) >= 3:
                counts["exhausted"] += 1
            elif posted < now_ms - 364 * DAY:
                counts["stale"] += 1
            else:
                counts["retrying" if outcome == "retry" else "pending"] += 1
    return dict(sources={label: dict(**counts, provisionalAuthorDays=len(seen[label]))
                         for label, counts in sorted(groups.items())},
                quarantined=quarantined, oldestProvisionalIntakeHours=oldest // 3_600_000,
                provisionalExpiringWithin72Hours=expiring)


def observe(base, queue, now=None, *, daily=False):
    now = now or datetime.now(timezone.utc)
    state = base / "public-observations.json"
    prior = json.loads(state.read_text()) if state.exists() else None
    if (daily and prior and prior["last"]["observed"][:10] == now.date().isoformat()
            and (prior["last"].get("reviewScope") or {}).get("originals")):
        return dict(published=prior["last"]["totals"], observed=prior["last"]["observed"],
                    reviewScope=prior["last"].get("reviewScope"))
    posts = confirmed("posts.csv")
    coverage = confirmed("coverage-data.js").decode().split("const coverageData = ", 1)[1]
    metrics = json.loads(coverage.strip().removesuffix(";"))
    current = snapshot(posts, metrics, now)
    current["reviewScope"] = review_scope(posts)
    # Independently check the goal counters against CSV IDs, approval records
    # and retained history before replacing the last confirmed observation.
    originals = current["reviewScope"]["originals"]
    growth = metrics.get("growth") or {}
    if (any(growth.get(k) != originals[k] for k in ("checked", "ranked", "direct")) or
            growth.get("publicOriginals") != originals["publicChecked"] or
            growth.get("aiOnly") != current["reviewScope"]["withoutHumanBatchApproval"] or
            growth.get("postsToGoal") != max(0, 116700 - originals["checked"])):
        raise ValueError("Growth counts disagree with production evidence")
    change, history = weekly(current, prior)
    result = dict(ledgerSha256=current["digest"], observed=current["observed"],
                  published=current["totals"], reviewScope=current["reviewScope"], change=change,
                  local=pipeline(queue / "contributions.sqlite", current, posts, now))
    with tempfile.NamedTemporaryFile("w", dir=base, delete=False) as temp:
        json.dump(history, temp)
    os.replace(temp.name, state)
    with (base / "scorecards.jsonl").open("a") as log:
        print(json.dumps(result), file=log)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--queue", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    with (args.directory / ".worker.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        print(json.dumps(observe(args.directory, args.queue or args.directory / "queue")))

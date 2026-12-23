"""Run the private opt-in review inbox. No rankings, browser access or paid APIs."""
import argparse
import csv
import fcntl
import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

if __package__:
    from . import scorecard
else:
    import scorecard

ROOT = Path(__file__).resolve().parent.parent
SERVICE = "https://receipts-audit-production.up.railway.app/api/review-status"


def call(*args, queue):
    return subprocess.run(
        ["bun", "--no-env-file", "run", *args], text=True, cwd=ROOT, check=True, capture_output=True,
        env={**{k: os.environ[k] for k in ("PATH", "HOME", "LANG") if k in os.environ},
             "RAILWAY_VOLUME_MOUNT_PATH": str(queue), "BUN_CONFIG_NO_LOAD_ENV": "1"},
        timeout=1000,
    ).stdout


def hosted():
    # A cold route has occasionally returned a transient 404 on first use.
    for attempt in range(2):
        try:
            with urlopen(SERVICE, timeout=15) as response:
                result = json.loads(response.read(4096))
            break
        except (URLError, TimeoutError) as error:
            if attempt or (isinstance(error, HTTPError) and error.code not in (404, 502, 503, 504)):
                raise
            time.sleep(3)
    if "completedAt" not in result:
        raise ValueError("Hosted pass unavailable")
    completed = datetime.fromisoformat(result["completedAt"].replace("Z", "+00:00"))
    if not -60 <= (datetime.now(timezone.utc) - completed).total_seconds() <= 4800:
        raise ValueError("Hosted pass overdue or invalid")
    for key in ("awaitingReview", "retrying"):
        if type(result.get(key)) is not int or result[key] < 0:
            raise ValueError("Missing or invalid hosted count " + key)
    return result


def label_for_check(q):
    if not q["match"]:
        return "outside tolerance"
    if ((q["cmp"] == "lte" and q["actual"] > q["value"]) or
        (q["cmp"] == "gte" and q["actual"] < q["value"])):
        return "within margin only, no crossing confirmed"
    if q["cmp"] in ("lte", "gte"):
        return "sample on stated side, no crossing time confirmed"
    return "within tolerance"


def review_order(row):
    # Status IDs order originals even when they arrive in different passes.
    url = row["url"].split("/")
    status_id = int(url[5])
    utc_day = ((status_id >> 22) + 1288834974657) // 86400000
    return (url[3].lower(), utc_day, status_id)


def review_group(rows, ready):
    days = {review_order(r)[:2] for r in ready}
    return sorted((r for r in rows if r["outcome"] == "review" and review_order(r)[:2] in days), key=review_order)


def review_token(row):
    # Private state tracks the specific check, never the text or a bare URL.
    return hashlib.sha256((row["url"] + "\0" + row["checkedAt"]).encode()).hexdigest()


def export_group(path, group):
    with path.open("x") as f:
        for row in group:
            print(json.dumps(row), file=f)


def refresh_holds(rows, ready, previous, queue, reports):
    # A pending earlier read can expire, exhaust its retries or be unscored.
    # In each case there may be no new review row to trigger a fresh form.
    # Restrict tracking to the current export so expiry, publication and
    # quarantine immediately retire old tokens. Never read an old report.
    if not previous:
        return set(), []
    tracked = [r for r in rows if r["outcome"] == "review" and review_token(r) in previous]
    live = {review_token(r) for r in tracked}
    fresh = {review_order(r)[:2] for r in ready}
    pending = [r for r in tracked if review_order(r)[:2] not in fresh]
    if not pending:
        return live, []
    # Reuse the authoritative offline proof and include all same-day context.
    # An unchanged hold creates no permanent exports or new review forms.
    with tempfile.TemporaryDirectory(dir=reports) as temp:
        export, proof = Path(temp) / "probe.jsonl", Path(temp) / "proof.json"
        export_group(export, review_group(rows, pending))
        call("scripts/review-proof.ts", str(export), str(proof), queue=queue)
        cleared = {p["url"] for p in json.loads(proof.read_text())["posts"]
                   if p["current"] and not p["earlierOutsideSet"]}
    return live, [r for r in pending if r["url"] in cleared]


def process(base, status_only=False, queue=None):
    os.umask(0o077)
    base = Path(base).resolve()
    queue = Path(queue).resolve() if queue else base / "queue"
    base.mkdir(parents=True, exist_ok=True)
    with (base / ".worker.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return _process(base, status_only, queue)


def _process(base, status_only, queue):
    incoming, reports = base / "incoming", base / "reports"
    incoming.mkdir(exist_ok=True)
    reports.mkdir(exist_ok=True)
    started = datetime.now(timezone.utc)
    label = started.strftime("%Y%m%dT%H%M%S%fZ")
    statefile = base / "state.json"
    prior = json.loads(statefile.read_text()) if statefile.exists() else {}
    files = set(prior.get("files", []))
    imported = 0
    imports = {k:0 for k in ("links", "accepted", "duplicates", "invalid", "profiles", "conflicts", "full")}
    # Read only explicit exports. Keep the same digest and timestamp cursor
    # as the initial desktop job so upgrades cannot replay old suggestions.
    if not status_only:
        # Explicit operator labels only. A filename or a duplicate submission
        # cannot establish where an inbox entry first came from.
        labels = base / "sources.json"
        sources = json.loads(labels.read_text()) if labels.exists() else {}
        if not isinstance(sources, dict) or any(
                not re.fullmatch(r"[0-9a-f]{64}", key) or label not in scorecard.SOURCES
                for key, label in sources.items()):
            raise ValueError("Invalid export digest or source in sources.json")
        for path in sorted(incoming.iterdir()):
            if path.is_symlink() or not path.is_file() or path.suffix not in (".txt", ".json"):
                continue
            if path.stat().st_size > 2_000_000:
                raise ValueError("Split export larger than 2 MB: " + path.name)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if digest not in files:
                source = [sources[digest]] if digest in sources else []
                stat = json.loads(call("scripts/review.ts", "import", str(path), *source, queue=queue))
                for k in imports:
                    imports[k] += stat[k]
                if not stat["full"]:
                    files.add(digest)
                    imported += 1
        call("scripts/review.ts", "run", queue=queue)
    local = json.loads(call("scripts/review.ts", "status", queue=queue))
    snapshot = (ROOT / "site" / "coverage-data.js").read_text()
    data = json.loads(snapshot.split("const coverageData = ", 1)[1].strip().removesuffix(";"))
    progress = {k: data[k] for k in ("checked", "ranked", "direct", "tracked", "postsToGoal")}
    if "growth" in data:
        progress["growth"] = {k:data["growth"][k] for k in ("checked", "ranked", "direct", "postsToGoal")}
    result = {"imports": imported, "importCounts": imports, "local": local, "workspace": progress}
    # An idle queue can be healthy for days, so measure cadence separately
    # from lastChecked. A status probe must never clear a gap.
    if prior.get("localPassAt"):
        age = (started - datetime.fromisoformat(prior["localPassAt"])).total_seconds()
        result.update(previousLocalPass=prior["localPassAt"], localIntervalMinutes=round(age / 60, 1),
                      localGap=age > 90 * 60)
    if status_only:
        return {**result, "hosted": hosted()}
    rows = [json.loads(s) for s in call("scripts/review.ts", "export", queue=queue).splitlines() if s]
    delta = [r for r in rows if r["checkedAt"] > prior.get("lastChecked", "")]
    ready = [r for r in delta if r["outcome"] == "review"]
    known = {a["handle"].lower() for a in data["candidates"]}
    ranked = (ROOT / "extension" / "ranked.js").read_text().split("new Map(", 1)[1].strip().removesuffix(");")
    known.update(h for h, _ in json.loads(ranked))
    authors = {r["url"].split("/")[3].lower() for r in ready}
    result.update(localChanges=len(delta), localAwaitingReview=len(ready),
                  newAuthors=len(authors-known), repeatAuthors=len(authors & known),
                  report=None, links=None, reviewForm=None, proof=None)
    if delta:
        report, links = reports / (label+".csv"), reports / (label+".txt")
        with report.open("x", newline="") as f:
            w = csv.writer(f)
            w.writerow(["handle", "url", "checked_at_utc", "stage", "asset", "metric", "direction",
                        "stated", "reference", "reference_at_utc", "outcome", "source"])
            for row in delta:
                url = row["url"]
                if not re.fullmatch(r"https://x.com/[A-Za-z0-9_]{1,15}/status/[1-9]\d{14,19}", url):
                    raise ValueError("Unexpected status format")
                common = [url.split("/")[3], url, row["checkedAt"], row["outcome"]]
                if not row["checks"]:
                    w.writerow(common + [""] * 8)
                for q in row["checks"]:
                    w.writerow(common + [q["token"], q["kind"], q["cmp"], q["value"], q["actual"],
                                         q["at"], label_for_check(q), q["source"]["url"]])
        with links.open("x") as f:
            for row in ready:
                print(row["url"], file=f)
        result.update(report=str(report), links=str(links))
    blocked, cleared = refresh_holds(rows, ready, set(prior.get("blockedReviews", [])), queue, reports)
    refreshed = 0
    if ready or cleared:
        group = review_group(rows, ready + cleared)
        result.update(reviewBatchPosts=len(group), priorSameDay=len(group)-len(ready))
        export = reports / (label+".jsonl")
        form = reports / (label+".html")
        export_group(export, group)
        proof = reports / (label+".proof.json")
        # Use the same database snapshot for the form, proof and hold state.
        call("scripts/review-form.ts", "--verify", str(export), str(form), str(proof), queue=queue)
        audit = json.loads(proof.read_text())
        summary = {**audit["totals"], "posts": len(audit["posts"]), "duplicateDays": len(audit["sameAuthorDay"])}
        result.update(reviewForm=str(form), proof=str(proof), marketReplay=summary)
        for row, post in zip(group, audit["posts"], strict=True):
            if row["url"] != post["url"] or not post["current"]:
                raise ValueError("Review changed while generating the form. Retry with a current export.")
            token = review_token(row)
            if post["earlierOutsideSet"]:
                blocked.add(token)
            elif token in blocked:
                blocked.remove(token)
                refreshed += 1
    result.update(reviewBlocked=len(blocked), reviewRefreshed=refreshed)
    service = prior.get("service", {})
    try:
        service = hosted()
        result.update(hostedAwaitingReview=service["awaitingReview"],
                      hostedDelta=service["awaitingReview"]-prior.get("service", {}).get("awaitingReview", 0),
                      hostedRetrying=service["retrying"], hostedPending=service.get("pending"),
                      hostedExhausted=service.get("exhausted"), hostedThrottled=service.get("throttled"))
    except (ValueError, URLError, TimeoutError) as error:
        # Reports are independent of the hosted status. Preserve them and
        # advance the local cursor even during a hosted outage.
        result["hostedError"] = str(error)
    state = {"files": sorted(files), "blockedReviews": sorted(blocked), "localPassAt": started.isoformat(),
             "lastChecked": max([prior.get("lastChecked", "")] +
             [r["checkedAt"] for r in rows]), "service": service}
    temp = statefile.with_suffix(".tmp")
    temp.write_text(json.dumps(state))
    temp.replace(statefile)
    # One successful public observation per UTC day after explicit opt-in.
    # Failure must never undo a completed import, form or cursor update.
    if (base / "public-observations.json").is_file():
        try:
            result["scorecard"] = scorecard.observe(base, queue, daily=True)
        except Exception as error:
            result["scorecardError"] = "Public observation failed (" + type(error).__name__ + ")"
    # Hourly trend log has no URLs, author names, excerpts or visitor data.
    aggregate = {k:v for k,v in result.items() if k not in ("report", "links", "reviewForm", "proof")}
    with (base / "metrics.jsonl").open("a") as f:
        print(json.dumps({"at": label, **aggregate}), file=f)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--status-only", action="store_true")
    parser.add_argument("--queue", type=Path, help="Use an existing directory with contributions.sqlite")
    args = parser.parse_args()
    output = process(args.directory, args.status_only, args.queue)
    print(json.dumps(output))
    if "hostedError" in output or "scorecardError" in output:
        raise SystemExit(1)

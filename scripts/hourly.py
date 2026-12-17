"""Run the private opt-in review inbox. No rankings, browser access or paid APIs."""
import argparse
import csv
import fcntl
import hashlib
import json
import os
import re
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import urlopen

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


def review_group(rows, ready):
    # Keep hourly deltas separate from overlapping review context. Status IDs
    # order posts by original time, even when they arrive in different passes.
    def key(row):
        url = row["url"].split("/")
        status_id = int(url[5])
        utc_day = ((status_id >> 22) + 1288834974657) // 86400000
        return (url[3].lower(), utc_day, status_id)
    days = {key(r)[:2] for r in ready}
    return sorted((r for r in rows if r["outcome"] == "review" and key(r)[:2] in days), key=key)


def process(base, status_only=False, queue=None):
    os.umask(0o077)
    base = Path(base).resolve()
    queue = Path(queue).resolve() if queue else base / "queue"
    incoming, reports = base / "incoming", base / "reports"
    incoming.mkdir(parents=True, exist_ok=True)
    reports.mkdir(exist_ok=True)
    lock = (base / ".worker.lock").open("a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    label = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    statefile = base / "state.json"
    prior = json.loads(statefile.read_text()) if statefile.exists() else {}
    files = set(prior.get("files", []))
    imported = 0
    imports = {k:0 for k in ("links", "accepted", "duplicates", "invalid", "profiles", "conflicts", "full")}
    # Read only explicit exports. Keep the same digest and timestamp cursor
    # as the initial desktop job so upgrades cannot replay old suggestions.
    if not status_only:
        for path in sorted(incoming.iterdir()):
            if path.is_symlink() or not path.is_file() or path.suffix not in (".txt", ".json"):
                continue
            if path.stat().st_size > 2_000_000:
                raise ValueError("Split export larger than 2 MB: " + path.name)
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            if digest not in files:
                stat = json.loads(call("scripts/review.ts", "import", str(path), queue=queue))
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
    result = {"imports": imported, "importCounts": imports, "local": local, "published": progress}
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
        if ready:
            group = review_group(rows, ready)
            result.update(reviewBatchPosts=len(group), priorSameDay=len(group)-len(ready))
            export = reports / (label+".jsonl")
            form = reports / (label+".html")
            with export.open("x") as f:
                for row in group:
                    print(json.dumps(row), file=f)
            call("scripts/review-form.ts", "--verify", str(export), str(form), queue=queue)
            result.update(reviewForm=str(form))
            proof = reports / (label+".proof.json")
            summary = json.loads(call("scripts/review-proof.ts", str(export), str(proof), queue=queue))
            result.update(proof=str(proof), marketReplay=summary)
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
    state = {"files": sorted(files), "lastChecked": max([prior.get("lastChecked", "")] +
             [r["checkedAt"] for r in rows]), "service": service}
    temp = statefile.with_suffix(".tmp")
    temp.write_text(json.dumps(state))
    temp.replace(statefile)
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
    if "hostedError" in output:
        raise SystemExit(1)

"""Build public read-only projections from the authoritative database state.

Each attempt writes the frontend source's newest database snapshot into a fresh
directory (radar-core's DatabaseWorkspace), runs the builders there from the
code checkout, and commits what changed back to the database with a
compare-and-swap. Nothing is cloned or pushed (2026-12-05, stage 2 of
claude/git-free-plan.md). The directory is kept apart from the checkout, which
may hold node_modules: the workspace scans its whole directory.
"""
from __future__ import annotations

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

from radar_core.publication import publish_with_retry, snapshot_revision
from radar_core.storage import primary
from radar_core.storage.sql import StorageError
from radar_core.storage.workspace import DatabaseWorkspace
from scripts import sync_scheduler_queue_status as queue

# The builders run from the code checkout; the data lives in the workspace.
CODE = Path(__file__).resolve().parents[1]
FRONTEND = "danielet087/game-trend-radar"

# The review holds the rules and their numbers and stays in the database
# (site_data.INTERNAL); the site gets each rule's name and state.
REVIEW, REVIEW_STATUS = "data/rule_review.json", "data/rule_status.json"
# A name that gave its number away in reviews written before 2026-12-22.
REVIEW_NAMES = {"threshold_cooldown": "退燒：跟熱門線比"}
PATHS = ("data/insights-state.json", "data/activity.json", "data/growth.json", "data/followers.json",
         "data/scheduler_queue_status.json", "data/twitch-launch-curves.json", REVIEW, REVIEW_STATUS)
TAIPEI = timezone(timedelta(hours=8))
# Heavy Steam jobs can hold the storage lease past one bounded wait. A busy
# lease fails before any write, so the whole publication can simply run again.
LEASE_RETRIES = 2
LEASE_RETRY_SECONDS = 90
# The per-game series also live in this database-only source; once the views
# flag moves them out of the frontend's Git history the launch curves are built
# from that copy (a stale Git copy is then ignored).
VIEWS_REPOSITORY, VIEWS_BRANCH = "danielet087/game-trend-radar", "twitch-views"
SERIES_PATH = "data/twitch_series/"
VIEWS_FLAG = "data/publication/twitch_views.json"


def _review_due(current, observed_at):
    """The monthly rule review runs with the first projection of each Taiwan month, or when it is missing."""
    try:
        previous = json.loads((current / REVIEW).read_text(encoding="utf-8"))
        generated = datetime.fromisoformat(previous["generated_at"].replace("Z", "+00:00"))
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        return True
    if generated.tzinfo is None:
        return True
    month = lambda moment: moment.astimezone(TAIPEI).strftime("%Y-%m")
    return month(generated) != month(observed_at)


def _rule_review(current, data, observed_at, code=CODE):
    """Rerun the checks behind the launch and heat rules once a month (scripts/rule_review.mjs);
    the previous review stays when it cannot run."""
    if observed_at is None or not _review_due(current, observed_at):
        return
    stamp = observed_at.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    try:
        subprocess.run(["node", str(code / "scripts/rule_review.mjs"), str(data), str(current / REVIEW), stamp],
                       check=True, timeout=120, capture_output=True, text=True)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, OSError):
        print("The monthly rule review could not run; keeping the previous one.", file=sys.stderr)


def _review_status(current):
    """Write the public file from the review: names and states, no rule and no number."""
    try:
        review = json.loads((current / REVIEW).read_text(encoding="utf-8"))
        status = {key: review[key] for key in ("schema_version", "generated_at", "data_through", "launches") if key in review}
        status["checks"] = [{"id": check["id"], "title": REVIEW_NAMES.get(check["id"], check["title"]), "status": check["status"]}
                            for check in review["checks"]]
    except (OSError, ValueError, KeyError, TypeError):
        return  # No readable review: the previous public file stays.
    (current / REVIEW_STATUS).write_text(json.dumps(status, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")


def _launch_curves(current, observed_at=None, *, code=CODE):
    """Refresh the launch curves (and, once a month, the rule review);
    preserve the existing projections on failure."""
    builder = [sys.executable, "-B", str(code / "scripts/build_twitch_launch_curves.py")]
    try:
        if not (current / VIEWS_FLAG).is_file() and (current / SERIES_PATH / "index.json").is_file():
            subprocess.run([*builder, "--data-dir", str(current / "data")],
                           check=True, timeout=120, capture_output=True, text=True)
            _rule_review(current, current / "data", observed_at, code)
            return
        _, files = primary.read_files(VIEWS_REPOSITORY, paths=(SERIES_PATH,), branch=VIEWS_BRANCH)
        if SERIES_PATH + "index.json" not in files:
            return
        with tempfile.TemporaryDirectory(prefix="radar-launch-curves.") as scratch:
            data = Path(scratch) / "data"
            for path, raw in files.items():
                target = Path(scratch) / path
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(raw)
            shutil.copyfile(current / "data/catalog.json", data / "catalog.json")
            # Early Access starts to the hour come from the store facts.
            if (current / "data/store_facts.json").is_file():
                shutil.copyfile(current / "data/store_facts.json", data / "store_facts.json")
            subprocess.run([*builder, "--data-dir", str(data)],
                           check=True, timeout=120, capture_output=True, text=True)
            shutil.copyfile(data / "twitch-launch-curves.json", current / "data/twitch-launch-curves.json")
            _rule_review(current, data, observed_at, code)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, StorageError, OSError):
        print("Launch curves could not be refreshed; preserving the existing projection.", file=sys.stderr)


def frozen_queue():
    """The backend's queue status, read once from the database. A read error
    stops the job before projection: it cannot be mistaken for a missing queue
    or replaced with a stale copy."""
    value = primary.read_json(queue.SOURCE_REPOSITORY, "data/scheduler_queue_status.json")
    return queue.validate_snapshot(value)


def frontend_workspace(root):
    """The frontend source's newest database snapshot, written into ``root``."""
    return DatabaseWorkspace(root, FRONTEND, disposable_workspace=True)


def publish(root, *, code=CODE, observed_at=None, repository=None, queue_snapshot=None):
    """Project into the workspace directory ``root`` with the builders in ``code``."""
    root, code = Path(root).resolve(), Path(code).resolve()
    clock = observed_at or datetime.now(timezone.utc).replace(microsecond=0)
    if clock.tzinfo is None or clock.utcoffset() is None:
        raise ValueError("An aware observation clock is required")
    observation = clock.astimezone(timezone.utc).isoformat()
    frozen = deepcopy(queue_snapshot)
    payload_revision = snapshot_revision({"observed_at": observation, "queue": frozen})
    repository = repository or frontend_workspace(root)
    input_revision = repository.head_revision()

    def apply(current):
        subprocess.run([sys.executable, "-B", str(code / "scripts/build_radar_insights.py"),
                        "--data-dir", str(current / "data"), "--observed-at", observation],
                       check=True, timeout=120, capture_output=True, text=True)
        _launch_curves(current, clock, code=code)
        _review_status(current)
        if frozen is not None:
            queue.sync_snapshot(current / "data/scheduler_queue_status.json",
                                fetcher=lambda: deepcopy(frozen))
        elif queue.read_valid_backup(current / "data/scheduler_queue_status.json") is None:
            raise ValueError("No valid queue snapshot is available")

    return publish_with_retry(repository, apply, paths=PATHS,
                              message="data: project database activity, growth and queue status",
                              input_revision=input_revision, payload_revision=payload_revision,
                              max_attempts=5)


def publish_when_lease_frees(queue_snapshot, *, sleep=time.sleep):
    """Publish in a fresh directory; a busy lease reruns it in another."""
    for attempt in range(LEASE_RETRIES + 1):
        try:
            with tempfile.TemporaryDirectory(prefix="radar-insights.") as root:
                return publish(root, queue_snapshot=queue_snapshot)
        except StorageError as error:
            if error.code != "LEASE_BUSY" or attempt == LEASE_RETRIES:
                raise
            print(f"Storage lease is busy; retrying in {LEASE_RETRY_SECONDS} seconds.", file=sys.stderr)
            sleep(LEASE_RETRY_SECONDS)


def main():
    receipt = publish_when_lease_frees(frozen_queue())
    print(json.dumps(receipt.to_dict(), sort_keys=True))
    if os.environ.get("GITHUB_OUTPUT"):
        with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as stream:
            stream.write("changed=" + str(receipt.changed).lower() + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

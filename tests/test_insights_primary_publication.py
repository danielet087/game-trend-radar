"""Insights replay frozen inputs into the frontend source through a database workspace."""
from copy import deepcopy
from datetime import datetime, timezone
import json
from pathlib import Path
import shutil
import subprocess

import tempfile
import unittest
from unittest.mock import patch

from radar_core.publication import SubprocessGitRepository
from radar_core.storage import data_home, documents, primary, primary_store
from radar_core.storage.sql import SqliteClient, StorageError
from radar_core.storage.workspace import DatabaseWorkspace
from scripts import publish_radar_insights as publication

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = "danielet087/game-trend-radar@main"
BACKEND = publication.queue.SOURCE_REPOSITORY + "@main"
OBSERVED = datetime(2026, 10, 8, 15, 59, 59, tzinfo=timezone.utc)


def queue_snapshot():
    return {
        "schema_version": 1, "generated_at": "2026-10-08T15:00:00Z", "today_taipei": "2026-10-08",
        "source": {"repository": publication.queue.SOURCE_REPOSITORY},
        "summary": {"normal_pending": 1, "twitch_priority_pending": 0, "parked": 0,
                    "ready_pending": 1, "total_pending": 1},
        "queue": [{"position": 1, "appid": 42, "name": "Waiting game", "priority": False}],
        "parked": [], "cooldown": {"active": False, "until": None, "next_eligible_slot": None},
        "events": [],
    }


def git(root, *args):
    return subprocess.run(["git", *args], cwd=root, check=True, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE).stdout.decode().strip()


CATALOG = {"count": 1, "games": [{"appid": 1, "name": "Database game", "followers": 6000,
    "release_start": "2026-10-09", "release_precision": "day", "follower_checked_at": "2026-10-08T15:00:00Z"}]}
# The frontend source as production holds it since 2026-11-25: database only,
# its Twitch series in the database-only views source.
SOURCE_FILES = {"data/catalog.json": json.dumps(CATALOG).encode(),
                "data/twitch_live.json": b'{"channels":["original"]}\n',
                "data/nintendo_master.json": b'{"unrelated_history":[1,2,3]}\n',
                data_home.FLAG: data_home.document(site="database", git_projection=False),
                publication.VIEWS_FLAG: b'{"schema_version":1,"home":"database"}\n'}
VIEWS = f"{publication.VIEWS_REPOSITORY}@{publication.VIEWS_BRANCH}"
SERIES = {"data/twitch_series/index.json": b'{"schema_version":1,"timezone":"Asia/Taipei","generated_at":"2026-10-08T15:00:00Z","months":{},"games":{}}\n'}


def new_database(path):
    database = SqliteClient(path)
    documents.initialize(database)
    primary_store.bootstrap_primary(database, FRONTEND, SOURCE_FILES, "a" * 40)
    primary_store.bootstrap_primary(database, BACKEND,
        {"data/scheduler_queue_status.json": json.dumps(queue_snapshot()).encode()}, "b" * 40)
    primary_store.bootstrap_primary(database, VIEWS, SERIES, "c" * 40)
    return database


def code_checkout(parent):
    """The application code the builders run from: the production scripts, no data."""
    code = parent / "code"
    (code / "scripts").mkdir(parents=True)
    for name in ("build_radar_insights.py", "build_twitch_launch_curves.py", "twitch_steam_admission.py"):
        shutil.copyfile(ROOT / "scripts" / name, code / "scripts" / name)
    (code / "README.md").write_text("Frontend source code remains intact\n")
    return code


def commits(database, source=FRONTEND):
    """Everything publications left in a source, for comparing two publishers.

    Operation ids (and the revision labels made from them) are left out: they
    are made from the receipt's input revision, which is the one thing the two
    publishers name differently (see the comparison test). So are operations
    that changed nothing: a repeated publication reads a newer snapshot through
    the workspace, so it is a new operation there and records its no-change."""
    head, files = primary_store.read_files(database, source)
    operations = [(row["payload_revision"], row["change_manifest_json"], row["deleted_json"],
                   row["delivery_target"], row["generation"])
                  for row in database.execute("SELECT * FROM radar_operations WHERE source_id=? "
                                              "ORDER BY generation, rowid", (source,))
                  if row["change_manifest_json"] != "{}" or row["deleted_json"] != "[]"]
    return (head["generation"], head["manifest_digest"]), files, operations


def assert_primary_queue_failure(self, invalid):
    def primary_read(*args):
        if invalid:
            return {"schema_version": 1, "queue": []}
        raise StorageError("NETWORK_ERROR")
    self.patch_object(primary, "read_json", primary_read)
    self.patch_object(publication.queue, "fetch_snapshot", lambda: self.fail("Git is not the queue authority"))
    self.patch_object(publication.queue, "read_valid_backup", lambda *args: self.fail("No stale queue fallback"))
    self.patch_object(publication, "publish", lambda *args, **kwargs: self.fail("Must fail before publication"))
    with self.assertRaises((StorageError, ValueError)):
        publication.main()


def assert_real_builder_replay(self, tmp_path):
    """A real CAS conflict reruns the builder, without recollecting or losing another writer."""
    database = new_database(tmp_path / "primary.sqlite")
    try:
        self.patch_object(primary, "client", lambda: database)
        code = code_checkout(tmp_path)
        reads = []
        original_read = primary.read_json
        def read_once(*args, **kwargs):
            reads.append(args)
            return original_read(*args, **kwargs)
        self.patch_object(primary, "read_json", read_once)
        self.patch_object(publication.queue, "fetch_snapshot", lambda: self.fail("Retry must not fetch Git queue"))
        frozen = publication.frozen_queue()
        expected_queue = deepcopy(frozen)
        builder_clocks = []
        original_run = subprocess.run
        def record_builder(argv, **kwargs):
            if any(str(arg).endswith("build_radar_insights.py") for arg in argv):
                builder_clocks.append(argv[argv.index("--observed-at") + 1])
            return original_run(argv, **kwargs)
        self.patch_object(subprocess, "run", record_builder)

        class ConcurrentWriter(DatabaseWorkspace):
            raced = False
            def stage_commit(self, paths, message):
                if not self.raced:
                    self.raced = True
                    head, _ = primary_store.read_files(database, FRONTEND)
                    primary_store.publish_patch(database, FRONTEND, base_generation=head["generation"],
                        changed={"data/twitch_live.json": b'{"channels":["newer-concurrent-channel"]}\n'},
                        operation_id="concurrent-twitch", projection_required=False)
                    # Even mutation of the caller's queue after collection must
                    # not change the frozen payload replayed by this publisher.
                    frozen["queue"][0]["name"] = "Changed after freezing"
                return super().stage_commit(paths, message)

        root = tmp_path / "workspace"
        root.mkdir()
        repository = ConcurrentWriter(root, FRONTEND, disposable_workspace=True, db=database)
        receipt = publication.publish(root, code=code, observed_at=OBSERVED, repository=repository,
                                      queue_snapshot=frozen)
        assert receipt.attempts == 2
        assert len(reads) == 1 and builder_clocks == [OBSERVED.isoformat(), OBSERVED.isoformat()]
        head, actual = primary_store.read_files(database, FRONTEND)
        state = json.loads(actual["data/insights-state.json"])
        growth = json.loads(actual["data/growth.json"])
        assert state["started_at"] == "2026-10-08T15:59:59Z"
        assert state["records"]["1"]["first_seen_at"] == "2026-10-08T15:59:59Z"
        assert growth["as_of"] == "2026-10-08"
        assert growth["games"][0]["history"][-1]["followers"] == 6000
        assert json.loads(actual["data/scheduler_queue_status.json"]) == expected_queue
        assert actual["data/catalog.json"] == SOURCE_FILES["data/catalog.json"]
        # Built from the views source's series, which stay out of this source.
        assert json.loads(actual["data/twitch-launch-curves.json"])["games"] == {}
        assert not any(path.startswith(publication.SERIES_PATH) for path in actual)
        assert actual["data/nintendo_master.json"] == SOURCE_FILES["data/nintendo_master.json"]
        assert json.loads(actual["data/twitch_live.json"])["channels"] == ["newer-concurrent-channel"]
        # A database commit, no Git: the revision is the snapshot's manifest digest.
        assert receipt.published_revision == head["manifest_digest"] and len(receipt.published_revision) == 64
        assert receipt.changed is True
        assert primary_store.projection_pending(database, FRONTEND) == []
        assert primary_store.read_files(database, BACKEND)[1]["data/scheduler_queue_status.json"] == json.dumps(expected_queue).encode()
        # The code checkout is only read.
        assert sorted(path.name for path in code.rglob("*") if path.is_file()) == [
            "README.md", "build_radar_insights.py", "build_twitch_launch_curves.py", "twitch_steam_admission.py"]
    finally:
        database.close()


def compare_publishers(self, tmp_path, runs):
    """The same publications through the old publisher and the new one.

    Until 2026-12-05 the job published through its checkout of the frontend
    repository (code only since 11-25) bridged to the database; now through a
    DatabaseWorkspace in a directory of its own. Two identically seeded
    databases must end with the same commits. Returns both publishers' receipts.
    """
    remote, seed = tmp_path / "remote.git", code_checkout(tmp_path)
    git(seed, "init", "-b", "main")
    git(seed, "config", "user.email", "test@example.com")
    git(seed, "config", "user.name", "Test")
    git(seed, "add", ".")
    git(seed, "commit", "-m", "code")
    git(tmp_path, "clone", "--bare", str(seed), str(remote))
    through_git = new_database(tmp_path / "git.sqlite")
    through_workspace = new_database(tmp_path / "workspace.sqlite")
    self.addCleanup(through_git.close)
    self.addCleanup(through_workspace.close)
    current = {}
    self.patch_object(primary, "client", lambda: current["database"])
    old, new = [], []
    for index, observed in enumerate(runs):
        current["database"] = through_git
        checkout = tmp_path / f"checkout-{index}"
        git(tmp_path, "clone", str(remote), str(checkout))
        bridged = SubprocessGitRepository(checkout, disposable_checkout=True,
                                          primary=primary.GitPrimary(FRONTEND, through_git))
        old.append(publication.publish(checkout, code=checkout, observed_at=observed, repository=bridged,
                                       queue_snapshot=publication.frozen_queue()).to_dict())
        current["database"] = through_workspace
        root = tmp_path / f"workspace-{index}"
        root.mkdir()
        new.append(publication.publish(root, code=seed, observed_at=observed,
                                       queue_snapshot=publication.frozen_queue()).to_dict())
    for source in (FRONTEND, BACKEND, VIEWS):
        self.assertEqual(commits(through_git, source), commits(through_workspace, source))
    return old, new


class InsightsPrimaryPublicationTests(unittest.TestCase):
    def patch_object(self, target, name, value):
        context = patch.object(target, name, value)
        self.addCleanup(context.stop)
        return context.start()

    def test_primary_queue_error_is_fail_closed(self):
        assert_primary_queue_failure(self, False)

    def test_invalid_primary_queue_is_fail_closed(self):
        assert_primary_queue_failure(self, True)

    def test_busy_lease_reruns_publication_with_the_same_frozen_queue(self):
        calls, roots, waits = [], [], []
        def publish(root, *, queue_snapshot):
            calls.append(queue_snapshot)
            roots.append(Path(root))
            # Each attempt gets an empty directory of its own, apart from the code checkout.
            self.assertEqual(list(Path(root).iterdir()), [])
            self.assertNotIn(ROOT, Path(root).resolve().parents)
            if len(calls) < 3:
                raise StorageError("LEASE_BUSY", "busy")
            return "receipt"
        self.patch_object(publication, "publish", publish)
        frozen = queue_snapshot()
        self.assertEqual(publication.publish_when_lease_frees(frozen, sleep=waits.append), "receipt")
        self.assertEqual(calls, [frozen] * 3)
        self.assertEqual(len(set(roots)), 3)
        self.assertFalse(any(root.exists() for root in roots))
        self.assertEqual(waits, [publication.LEASE_RETRY_SECONDS] * 2)

    def test_lease_retries_are_bounded_and_other_errors_are_not_retried(self):
        for code, attempts in (("LEASE_BUSY", publication.LEASE_RETRIES + 1), ("NETWORK_ERROR", 1)):
            calls = []
            def publish(root, *, queue_snapshot, code=code):
                calls.append(code)
                raise StorageError(code, "failed")
            self.patch_object(publication, "publish", publish)
            with self.assertRaises(StorageError):
                publication.publish_when_lease_frees(queue_snapshot(), sleep=lambda seconds: None)
            self.assertEqual(len(calls), attempts)

    def test_real_database_builder_publication_replay(self):
        with tempfile.TemporaryDirectory() as directory:
            assert_real_builder_replay(self, Path(directory))

    def test_the_database_workspace_writes_what_the_git_publisher_wrote(self):
        """Hour after hour, both publishers leave the same commits in every source."""
        later = datetime(2026, 10, 8, 16, 17, tzinfo=timezone.utc)
        with tempfile.TemporaryDirectory() as directory:
            old, new = compare_publishers(self, Path(directory), [OBSERVED, later, later])
        # The one difference is the input revision. The Git publisher named its
        # checkout's commit (code only since 11-25, the same every hour); the
        # workspace names the snapshot it read: the seed, then each run's result.
        self.assertEqual(len({receipt["input_revision"] for receipt in old}), 1)
        self.assertEqual([receipt["input_revision"] for receipt in new[1:]],
                         [receipt["published_revision"] for receipt in new[:2]])
        same = lambda receipt: {**receipt, "input_revision": None}
        self.assertEqual([same(receipt) for receipt in old[:2]], [same(receipt) for receipt in new[:2]])
        self.assertTrue(all(receipt["changed"] for receipt in new[:2]))
        # The third run repeats the second and writes nothing. The bridge reported
        # whether its checkout received files; the workspace reports whether the
        # source changed.
        self.assertIs(new[2]["changed"], False)
        self.assertEqual({**same(old[2]), "changed": False}, same(new[2]))


if __name__ == "__main__":
    unittest.main()

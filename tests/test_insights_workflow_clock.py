"""Exercise the workflow's production Python publisher across Taiwan midnight.

Since 2026-12-05 the job writes into a database workspace (no Git): a
publication retries when another writer commits first, and gives up after five
attempts, always with the one clock it read.
"""
from contextlib import redirect_stdout
from datetime import datetime
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from radar_core.publication import PublicationError
from radar_core.storage import data_home, documents, primary, primary_store
from radar_core.storage.sql import SqliteClient, StorageError
from radar_core.storage.workspace import DatabaseWorkspace
from scripts import publish_radar_insights as publication

ROOT = Path(__file__).resolve().parents[1]
FRONTEND = publication.FRONTEND + "@main"
BACKEND = publication.queue.SOURCE_REPOSITORY + "@main"
FROZEN = "2026-10-08T15:59:59Z"
AFTER_MIDNIGHT = "2026-10-08T16:00:01Z"
OUTPUTS = ("insights-state.json", "activity.json", "growth.json", "scheduler_queue_status.json", "followers.json")
CATALOG = {"version": 3, "count": 2, "games": [
    {"appid": aid, "name": f"Game {aid}", "followers": 6000,
     "release_start": "2026-10-09", "release_precision": "day",
     "follower_checked_at": "2026-10-08T15:50:00Z"} for aid in (1, 2)]}
PREVIOUS = {"version": 1, "started_at": "2026-10-08T12:00:00Z", "updated_at": "2026-10-08T12:00:00Z",
            "records": {"1": {"appid": 1, "name": "Game 1", "release_date": "2026-10-09",
            "first_seen_at": "2026-10-08T12:00:00Z", "first_seen_basis": "baseline", "active": True,
            "history": [{"at": "2026-10-08T12:00:00Z", "followers": 5500, "source": "steam_community"}]}},
            "events": []}
QUEUE = {"schema_version": 1, "generated_at": "2026-10-08T15:50:00Z", "today_taipei": "2026-10-08",
         "source": {"repository": "danielet087/game-trend-radar-backend"},
         "summary": {"normal_pending": 0, "twitch_priority_pending": 0, "parked": 0,
                     "ready_pending": 0, "total_pending": 0},
         "queue": [], "parked": [], "events": [],
         "cooldown": {"active": False, "until": None, "next_eligible_slot": None}}


def projected(observed):
    """What the projection writes for these inputs, for a source that already holds it."""
    with tempfile.TemporaryDirectory() as directory:
        data = Path(directory)
        (data / "catalog.json").write_text(json.dumps(CATALOG))
        (data / "insights-state.json").write_text(json.dumps(PREVIOUS))
        subprocess.run(["python3", "-B", str(ROOT / "scripts/build_radar_insights.py"),
                        "--data-dir", str(data), "--observed-at", observed], check=True, capture_output=True, timeout=30)
        publication.queue.sync_snapshot(data / "scheduler_queue_status.json", fetcher=lambda: QUEUE)
        return {f"data/{name}": (data / name).read_bytes() for name in OUTPUTS}


class InsightsWorkflowClockTests(unittest.TestCase):
    def run_workflow(self, *, conflicts=1, fail_read=False, unchanged=False):
        directory = tempfile.TemporaryDirectory(prefix="radar-insights-workflow-")
        self.addCleanup(directory.cleanup)
        parent = Path(directory.name)
        database = SqliteClient(parent / "primary.sqlite")
        self.addCleanup(database.close)
        documents.initialize(database)
        files = {"data/catalog.json": json.dumps(CATALOG).encode(), "data/insights-state.json": json.dumps(PREVIOUS).encode(),
                 data_home.FLAG: data_home.document(site="database", git_projection=False)}
        if unchanged:
            files.update(projected(FROZEN))
        primary_store.bootstrap_primary(database, FRONTEND, files, "a" * 40)
        primary_store.bootstrap_primary(database, BACKEND,
            {"data/scheduler_queue_status.json": json.dumps(QUEUE).encode()}, "b" * 40)
        original = primary_store.read_files(database, FRONTEND)[0]
        state = {"clock": FROZEN, "commits": 0, "publications": [], "builder_clocks": [],
                 "queue_reads": 0, "clock_reads": 0, "roots": set()}
        output_path = parent / "github-output"
        output_path.write_text("")
        stream = io.StringIO()

        class Clock(datetime):
            @classmethod
            def now(cls, tz=None):
                state["clock_reads"] += 1
                value = datetime.fromisoformat(state["clock"].replace("Z", "+00:00"))
                return value.astimezone(tz) if tz is not None else value.replace(tzinfo=None)

        class Workspace(DatabaseWorkspace):
            def refresh(self, paths):
                state["roots"].add(self.root)
                if fail_read:
                    raise StorageError("NETWORK_ERROR", "the database did not answer")
                return super().refresh(paths)

            def stage_commit(self, paths, message):
                state["commits"] += 1
                state["publications"].append({name: (self.root / "data" / name).read_text() for name in OUTPUTS})
                state["clock"] = AFTER_MIDNIGHT
                if state["commits"] <= conflicts:
                    # Another writer commits first: the attempt meets a newer generation.
                    head, _ = primary_store.read_files(database, FRONTEND)
                    primary_store.publish_patch(database, FRONTEND, base_generation=head["generation"],
                        changed={"data/twitch_live.json": json.dumps({"writer": state["commits"]}).encode()},
                        operation_id=f"another-writer-{state['commits']}", projection_required=False)
                return super().stage_commit(paths, message)

        def queue_read(*args, **kwargs):
            state["queue_reads"] += 1
            return QUEUE

        real_run = subprocess.run
        def run(argv, **kwargs):
            if any(str(arg).endswith("build_radar_insights.py") for arg in argv):
                state["builder_clocks"].append(argv[argv.index("--observed-at") + 1])
            return real_run(argv, **kwargs)

        error = None
        with patch.dict(os.environ, {"GITHUB_OUTPUT": str(output_path)}), \
                patch.object(primary, "client", lambda: database), \
                patch.object(publication, "DatabaseWorkspace", Workspace), \
                patch.object(publication, "datetime", Clock), \
                patch.object(publication.primary, "read_json", side_effect=queue_read), \
                patch.object(publication.queue, "fetch_snapshot", side_effect=AssertionError("no Git queue")), \
                patch.object(subprocess, "run", side_effect=run), redirect_stdout(stream):
            try:
                publication.main()
            except (PublicationError, StorageError) as failure:
                error = failure
        state["original"] = original
        state["head"] = primary_store.read_files(database, FRONTEND)[0]
        state["twitch_live"] = primary_store.read_files(database, FRONTEND)[1].get("data/twitch_live.json")
        return error, state, stream.getvalue(), output_path.read_text()

    def assert_publication_clock(self, state, attempts):
        self.assertEqual(len(state["publications"]), attempts)
        self.assertEqual(state["clock"], AFTER_MIDNIGHT)
        self.assertEqual(state["clock_reads"], 1)
        self.assertEqual(state["queue_reads"], 1)
        self.assertEqual(state["builder_clocks"], ["2026-10-08T15:59:59+00:00"] * attempts)
        first = state["publications"][0]
        self.assertTrue(all(snapshot == first for snapshot in state["publications"]))
        record, activity, growth, queue, followers = (json.loads(first[name]) for name in OUTPUTS)
        self.assertEqual(record["updated_at"], FROZEN)
        self.assertEqual(record["records"]["2"]["first_seen_at"], FROZEN)
        self.assertEqual(activity["generated_at"], FROZEN)
        self.assertEqual(activity["events"][0]["at"], FROZEN)
        self.assertEqual(activity["events"][0]["type"], "added")
        self.assertEqual(growth["generated_at"], FROZEN)
        self.assertEqual(growth["as_of"], "2026-10-08")
        self.assertEqual({row["release_date"] for row in growth["games"]}, {"2026-10-09"})
        for row in growth["games"]:
            self.assertEqual(row["history"], [{"at": "2026-10-08T15:50:00Z", "followers": 6000, "source": "steam_community"}])
        # The list pages' latest counts come from the same measurements.
        self.assertEqual(followers["games"], {str(row["appid"]): [6000, "2026-10-08T15:50:00Z"] for row in growth["games"]})
        self.assertEqual(queue["generated_at"], "2026-10-08T15:50:00Z")
        # The workspace is a fresh directory apart from the code checkout, removed afterwards.
        self.assertTrue(all(ROOT not in root.parents and not root.exists() for root in state["roots"]))

    def test_workflow_invokes_the_production_module(self):
        workflow = (ROOT / ".github/workflows/radar-insights.yml").read_text()
        self.assertIn("python -m scripts.publish_radar_insights", workflow)
        # Database only: no push trigger, no write access to the repository, no old switches.
        self.assertNotIn("push:", workflow)
        self.assertNotIn("RADAR_DATABASE_", workflow)
        self.assertIn("permissions:\n  contents: read\n", workflow)

    def test_a_writer_first_across_taiwan_midnight_keeps_one_clock_and_succeeds(self):
        error, state, receipt, output = self.run_workflow(conflicts=1)
        self.assertIsNone(error)
        self.assertEqual(output, "changed=true\n")
        self.assertEqual(state["commits"], 2)
        receipt = json.loads(receipt)
        self.assertEqual(receipt["published_revision"], state["head"]["manifest_digest"])
        self.assertEqual(receipt["attempts"], 2)
        # The other writer's commit stays.
        self.assertEqual(json.loads(state["twitch_live"]), {"writer": 1})
        self.assert_publication_clock(state, 2)

    def test_five_lost_races_keep_the_clock_and_fail_without_a_receipt(self):
        error, state, receipt, output = self.run_workflow(conflicts=5)
        self.assertIsInstance(error, PublicationError)
        self.assertEqual((receipt, output), ("", ""))
        self.assertEqual(state["commits"], 5)
        # Only the other writer's five commits.
        self.assertEqual(state["head"]["generation"], state["original"]["generation"] + 5)
        self.assert_publication_clock(state, 5)

    def test_an_identical_projection_changes_nothing(self):
        error, state, receipt, output = self.run_workflow(conflicts=0, unchanged=True)
        self.assertIsNone(error)
        self.assertEqual(output, "changed=false\n")
        self.assertEqual(state["commits"], 1)
        self.assertEqual(state["head"]["generation"], state["original"]["generation"])
        self.assertEqual(json.loads(receipt)["published_revision"], state["original"]["manifest_digest"])
        self.assert_publication_clock(state, 1)

    def test_a_database_read_failure_stops_before_projection(self):
        error, state, receipt, output = self.run_workflow(fail_read=True)
        self.assertIsInstance(error, StorageError)
        self.assertEqual((receipt, output), ("", ""))
        self.assertEqual(state["commits"], 0)
        self.assertEqual(state["builder_clocks"], [])
        self.assertEqual(state["head"]["generation"], state["original"]["generation"])


if __name__ == "__main__":
    unittest.main()

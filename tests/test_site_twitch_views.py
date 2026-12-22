import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import contextlib
import io
import os

from radar_core.storage import documents, primary, primary_store
from radar_core.storage.sql import SqliteClient
from scripts import live_site_data, site_twitch_views as views

SOURCE = views.REPOSITORY + "@" + views.BRANCH
DATABASE = {
    "data/twitch_history/2026-11-17.json": b'{"hours": [1, 2]}',
    "data/twitch_history_close/2026-11-17.json": b'{"games": {"1": 2}}',
    "data/twitch_series/index.json": b'{"games": {}}',
}


def site(root: Path, files):
    for path, raw in {"index.html": b"<html>", "data/catalog.json": b"{}", **files}.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_bytes(raw)
    return root


class SiteTwitchViewsTests(unittest.TestCase):
    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.tmp = Path(self.temporary.name)
        self.database = SqliteClient(self.tmp / "radar.sqlite")
        documents.initialize(self.database)
        primary_store.bootstrap_primary(self.database, SOURCE, DATABASE, "seed")
        patcher = patch.object(primary, "client", lambda: self.database)
        patcher.start()
        self.addCleanup(patcher.stop)
        # No test reaches the real live site; by default it has no data record.
        self.served = {}
        fetcher = patch.object(live_site_data, "_fetch", lambda url: self.served.get(
            url[len(live_site_data.LIVE_SITE):].split("?")[0]))
        fetcher.start()
        self.addCleanup(fetcher.stop)

    def live_site(self, files):
        root = site(self.tmp / "live", files)
        live_site_data.record(root, "c" * 40)
        self.served = {path.relative_to(root).as_posix(): path.read_bytes()
                       for path in root.rglob("*") if path.is_file()}

    def tearDown(self):
        self.database.close()
        self.temporary.cleanup()

    def test_the_database_copy_replaces_every_view(self):
        stale = site(self.tmp / "other", {"data/twitch_history_close/2026-11-16.json": b"{}"})
        status, report = views.overlay(stale)
        self.assertEqual((status, report["status"], report["files"]), (0, "overlaid", 3))
        self.assertEqual(views.site_views(stale), DATABASE)
        self.assertEqual((stale / "data/catalog.json").read_bytes(), b"{}")

    def test_a_database_copy_without_the_index_or_no_database_stops_without_live_views(self):
        empty = SqliteClient(self.tmp / "empty.sqlite")
        self.addCleanup(empty.close)
        documents.initialize(empty)
        primary_store.bootstrap_primary(empty, SOURCE, {"data/twitch_history/2026-11-17.json": b"{}"}, "seed")
        root = site(self.tmp / "site", {})
        with patch.object(primary, "client", lambda: empty):
            status, report = views.overlay(root)
        self.assertEqual((status, report["code"], report["live_site"]), (1, "NO_DATABASE_VIEWS", "NO_LIVE_RECORD"))
        def unreachable(*args, **kwargs):
            raise type("StorageError", (Exception,), {"code": "SQL_UNAVAILABLE"})("down")
        with patch.object(primary, "read_files", unreachable):
            status, report = views.overlay(root)
        self.assertEqual((status, report["code"], report["live_site"]), (1, "SQL_UNAVAILABLE", "NO_LIVE_RECORD"))
        self.assertEqual(views.site_views(root), {})

    def test_overlay_without_the_database_deploys_the_live_views(self):
        live = {"data/twitch_history/2026-11-18.json": b'{"hours": [3]}',
                "data/twitch_series/index.json": b'{"games": {"1": 1}}'}
        self.live_site({**live, "data/catalog.json": b'{"live": true}'})
        def unreachable(*args, **kwargs):
            raise type("StorageError", (Exception,), {"code": "SQL_UNAVAILABLE"})("down")
        root = site(self.tmp / "site", {"data/twitch_history/2026-11-17.json": b"{}"})
        output = io.StringIO()
        with patch.object(primary, "read_files", unreachable), contextlib.redirect_stdout(output):
            status, report = views.overlay(root)
        self.assertEqual((status, report["status"], report["code"], report["files"]),
                         (0, "restored", "SQL_UNAVAILABLE", 2))
        self.assertEqual(views.site_views(root), live)
        # Only the views are restored; the rest of the site is the new build.
        self.assertEqual((root / "data/catalog.json").read_bytes(), b"{}")
        self.assertIn("deploying the live site's views", output.getvalue())
        # A database copy without the series index is no usable copy either.
        empty = SqliteClient(self.tmp / "empty.sqlite")
        self.addCleanup(empty.close)
        documents.initialize(empty)
        primary_store.bootstrap_primary(empty, SOURCE, {"data/twitch_history/2026-11-17.json": b"{}"}, "seed")
        again = site(self.tmp / "again", {})
        with patch.object(primary, "client", lambda: empty):
            status, report = views.overlay(again)
        self.assertEqual((status, report["code"], views.site_views(again)), (0, "NO_DATABASE_VIEWS", live))

    def test_the_drill_deploys_the_live_views_without_reading_the_database(self):
        live = {"data/twitch_series/index.json": b'{"games": {}}'}
        self.live_site(live)
        root = site(self.tmp / "site", {})
        def untouched(*args, **kwargs):
            raise AssertionError("the drill must not read the database")
        with patch.dict(os.environ, {live_site_data.DRILL: "1"}), patch.object(primary, "read_files", untouched):
            with contextlib.redirect_stdout(io.StringIO()):
                status, report = views.overlay(root)
        self.assertEqual((status, report["code"], views.site_views(root)), (0, "DRILL_LIVE_DATA", live))

    def test_main_writes_the_report_to_the_job_summary(self):
        for mode in ("overlay", "auto"):  # auto: what deploys passed before the modes were removed
            summary = self.tmp / f"{mode}.md"
            root = site(self.tmp / mode, {})
            with patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary)}), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(views.main([str(root), "--mode", mode]), 0)
            text = summary.read_text(encoding="utf-8")
            self.assertIn("### Twitch views\n", text)
            self.assertEqual(json.loads(text.split("```json\n")[1].split("\n```")[0])["status"], "overlaid")
            self.assertEqual(views.site_views(root), DATABASE)


if __name__ == "__main__":
    unittest.main()

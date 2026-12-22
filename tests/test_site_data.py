import contextlib
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from radar_core.storage import documents, primary, primary_store
from radar_core.storage.sql import SqliteClient, StorageError
from scripts import live_site_data, site_data

ROOT = Path(__file__).resolve().parent.parent
SOURCE = site_data.REPOSITORY + "@" + site_data.BRANCH
SEED = {
    "data/catalog.json": b'{"games": [1]}',
    "data/twitch_collection_status.json": b'{"schema_version": 1}',
    "data/games/1.json": b'{"appid": 1}',
}


def site(root: Path, files):
    for path, raw in {"index.html": b"<html>", "data/README.md": b"notes", **files}.items():
        (root / path).parent.mkdir(parents=True, exist_ok=True)
        (root / path).write_bytes(raw)
    return root


class SiteDataTests(unittest.TestCase):
    def setUp(self):
        self.temporary = TemporaryDirectory()
        self.tmp = Path(self.temporary.name)
        self.database = SqliteClient(self.tmp / "radar.sqlite")
        documents.initialize(self.database)
        primary_store.bootstrap_primary(self.database, SOURCE, SEED, "seed")
        # An older copy of the site's documents (generation 2); generation 3 is newer.
        self.projected = {**SEED, "data/games/2.json": b'{"appid": 2}'}
        self.write({"data/games/2.json": b'{"appid": 2}'}, "older")
        self.write({"data/catalog.json": b'{"games": [1, 2]}'}, "newer")
        patcher = patch.object(primary, "client", lambda: self.database)
        patcher.start()
        self.addCleanup(patcher.stop)
        # No test reaches the real live site; by default it has no data record.
        self.served = {}
        fetcher = patch.object(live_site_data, "_fetch", lambda url: self.served.get(
            url[len(live_site_data.LIVE_SITE):].split("?")[0]))
        fetcher.start()
        self.addCleanup(fetcher.stop)

    def live_site(self, files, build_record=None):
        """Serve a live site whose deploy published these data files."""
        root = site(self.tmp / "live", files)
        if build_record is not None:
            (root / site_data.BUILD_RECORD).write_text(json.dumps(build_record))
        live_site_data.record(root, "c" * 40)
        self.served = {path.relative_to(root).as_posix(): path.read_bytes()
                       for path in root.rglob("*") if path.is_file()}
        return root

    def tearDown(self):
        self.database.close()
        self.temporary.cleanup()

    def write(self, changed, operation, deleted=()):
        head, _ = primary_store.read_files(self.database, SOURCE)
        return primary_store.publish_patch(self.database, SOURCE, base_generation=head["generation"],
                                           changed=changed, deleted=deleted, operation_id=operation,
                                           projection_required=False)

    def quiet(self, *args):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            result = site_data.overlay(*args)
        return result, output.getvalue()

    def test_overlay_serves_the_newest_database_version_and_records_it(self):
        views = {"data/twitch_history/2026-11-17.json": b'{"hours": []}',
                 "data/twitch_series/index.json": b'{"games": {}}'}
        root = site(self.tmp / "site", {**self.projected, **views, "data/stale.json": b"{}"})
        (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["status"], report["generation"]), (0, "overlaid", 3))
        head, expected = primary_store.read_files(self.database, SOURCE)
        self.assertEqual(site_data.site_documents(root), expected)
        self.assertEqual((root / "data/catalog.json").read_bytes(), b'{"games": [1, 2]}')
        self.assertFalse((root / "data/stale.json").exists())
        # Twitch views, other site files and non-document files are left alone.
        for path, raw in {**views, "index.html": b"<html>", "data/README.md": b"notes"}.items():
            self.assertEqual((root / path).read_bytes(), raw)
        record = json.loads((root / site_data.BUILD_RECORD).read_text())
        self.assertEqual((record["source"], record["generation"], record["manifest_digest"], record["documents"]),
                         (SOURCE, 3, head["manifest_digest"], 4))

    def test_overlay_keeps_the_previous_site_when_neither_copy_is_usable(self):
        root = site(self.tmp / "site", self.projected)
        def offline():
            raise StorageError("DATABASE_UNAVAILABLE", "offline")
        with patch.object(primary, "client", offline):
            (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["code"], report["live_site"]), (1, "DATABASE_UNAVAILABLE", "NO_LIVE_RECORD"))
        self.write({}, "drop-receipt", deleted=("data/twitch_collection_status.json",))
        self.live_site({"data/catalog.json": b'{"games": [1]}'})  # lacks the receipt as well
        (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["code"], report["live_site"]),
                         (1, "NO_DATABASE_DATA", "INCOMPLETE_LIVE_DATA"))
        self.assertEqual(site_data.site_documents(root), self.projected)
        self.assertFalse((root / site_data.BUILD_RECORD).exists())

    def test_overlay_without_the_database_deploys_the_live_data(self):
        live = {**SEED, "data/catalog.json": b'{"games": [1, 2, 3]}', "data/games/3.json": b'{"appid": 3}'}
        self.live_site({**live, "data/twitch_series/index.json": b"{}"},
                       build_record={"schema_version": 1, "generation": 7, "manifest_digest": "d" * 64})
        root = site(self.tmp / "site", {**self.projected, "data/twitch_series/index.json": b'{"git": 1}'})
        def offline():
            raise StorageError("DATABASE_UNAVAILABLE", "offline")
        with patch.object(primary, "client", offline):
            (status, report), output = self.quiet(root)
        self.assertEqual((status, report["status"], report["code"]), (0, "restored", "DATABASE_UNAVAILABLE"))
        self.assertEqual((report["files"], report["removed"], report["live_commit"]), (4, 1, "c" * 40))
        self.assertEqual(site_data.site_documents(root), live)
        # The views and the new code are not the site data step's business.
        self.assertEqual((root / "data/twitch_series/index.json").read_bytes(), b'{"git": 1}')
        self.assertEqual((root / "index.html").read_bytes(), b"<html>")
        record = json.loads((root / site_data.BUILD_RECORD).read_text())
        self.assertEqual((record["generation"], record["data_source"]), (7, "live_site"))
        self.assertIn("deploying the live site's data", output)
        # A database without the required documents is no usable copy either.
        self.write({}, "drop-receipt", deleted=("data/twitch_collection_status.json",))
        rebuilt = site(self.tmp / "again", self.projected)
        (status, report), _ = self.quiet(rebuilt)
        self.assertEqual((status, report["code"], site_data.site_documents(rebuilt)), (0, "NO_DATABASE_DATA", live))

    def test_a_live_site_built_from_git_leaves_no_build_record(self):
        self.live_site(self.projected)
        root = site(self.tmp / "site", self.projected)
        (root / site_data.BUILD_RECORD).write_text("{}")
        def offline():
            raise StorageError("DATABASE_UNAVAILABLE", "offline")
        with patch.object(primary, "client", offline):
            (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["status"]), (0, "restored"))
        self.assertFalse((root / site_data.BUILD_RECORD).exists())

    def test_a_revision_rebuild_never_falls_back(self):
        self.live_site(self.projected)
        root = site(self.tmp / "site", self.projected)
        def offline():
            raise StorageError("DATABASE_UNAVAILABLE", "offline")
        with patch.object(primary, "client", offline):
            (status, report), _ = self.quiet(root, "e" * 64)
        self.assertEqual((status, report["code"]), (1, "DATABASE_UNAVAILABLE"))
        self.assertNotIn("live_site", report)

    def test_the_drill_deploys_the_live_data_without_reading_the_database(self):
        live = {**SEED, "data/games/5.json": b'{"appid": 5}'}
        self.live_site(live)
        root = site(self.tmp / "site", self.projected)
        def untouched():
            raise AssertionError("the drill must not read the database")
        with patch.dict("os.environ", {live_site_data.DRILL: "1"}), patch.object(primary, "client", untouched):
            (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["code"]), (0, "DRILL_LIVE_DATA"))
        self.assertEqual(site_data.site_documents(root), live)

    def test_overlay_can_rebuild_the_version_the_live_site_records(self):
        live = site(self.tmp / "live", self.projected)
        (status, _), _ = self.quiet(live)
        recorded = json.loads((live / site_data.BUILD_RECORD).read_text())["manifest_digest"]
        self.write({"data/games/3.json": b'{"appid": 3}'}, "after-deploy")
        rebuilt = site(self.tmp / "rebuilt", self.projected)
        (status, report), _ = self.quiet(rebuilt, recorded)
        self.assertEqual((status, report["manifest_digest"]), (0, recorded))
        self.assertEqual(site_data.site_documents(rebuilt), site_data.site_documents(live))
        self.assertNotIn("data/games/3.json", site_data.site_documents(rebuilt))
        (status, report), _ = self.quiet(rebuilt, "not-a-digest")
        self.assertEqual((status, report["code"]), (1, "INVALID_REVISION"))

    def test_files_only_the_jobs_read_never_reach_the_site(self):
        self.write({"data/insights-state.json": b'{"records": {}}'}, "internal")
        root = site(self.tmp / "site", self.projected)
        (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["status"]), (0, "overlaid"))
        self.assertTrue((root / "data/games/2.json").exists())
        self.assertFalse((root / "data/insights-state.json").exists())
        # Nor does a deploy without the database bring one back from an older live site.
        self.live_site({**SEED, "data/insights-state.json": b"{}"})
        root = site(self.tmp / "again", self.projected)
        def offline():
            raise StorageError("DATABASE_UNAVAILABLE", "offline")
        with patch.object(primary, "client", offline):
            (status, report), _ = self.quiet(root)
        self.assertEqual((status, report["status"]), (0, "restored"))
        self.assertFalse((root / "data/insights-state.json").exists())

    def test_the_deploy_gets_its_internal_files_beside_the_site(self):
        name = "twitch-launch-curves.json"
        self.write({"data/" + name: b'{"forecast": {}}', "data/insights-state.json": b"{}"}, "curves")
        root, beside = site(self.tmp / "site", self.projected), self.tmp / "deploy-only"
        (status, report), _ = self.quiet(root, None, beside)
        self.assertEqual((status, report["status"]), (0, "overlaid"))
        self.assertEqual({path.name: path.read_bytes() for path in beside.iterdir()}, {name: b'{"forecast": {}}'})
        self.assertFalse((root / "data" / name).exists())
        self.assertLessEqual(site_data.DEPLOY_ONLY, site_data.INTERNAL)

    def test_no_page_or_check_asks_the_site_for_an_internal_file(self):
        code = "".join(path.read_text(encoding="utf-8") for path in (ROOT / "src").rglob("*")
                       if path.suffix in {".js", ".ts", ".vue", ".html"})
        code += (ROOT / "scripts" / "radar-watchdog.cjs").read_text(encoding="utf-8")
        for path in site_data.INTERNAL:
            self.assertNotIn(Path(path).name, code)

    def test_site_documents_skip_views_other_files_and_reject_symlinks(self):
        root = site(self.tmp / "site", {"data/games/1.json": b"{}", "data/twitch_series/1/2026-11.json": b"{}",
                                        "data/rows.jsonl": b"{}\n"})
        self.assertEqual(set(site_data.site_documents(root)), {"data/games/1.json", "data/rows.jsonl"})
        (root / "data/link.json").symlink_to(root / "data/games/1.json")
        with self.assertRaises(ValueError):
            site_data.site_documents(root)

    def test_main_prints_a_summary_without_document_contents(self):
        # What today's deploys and those from before the modes were removed pass.
        for index, options in enumerate((["--mode", "overlay"], ["--mode", "auto", "--data-commit", "a" * 40])):
            root = site(self.tmp / f"site-{index}", self.projected)
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                status = site_data.main([str(root), *options])
            self.assertEqual(status, 0)
            self.assertIn('"status": "overlaid"', output.getvalue())
            self.assertNotIn('"appid"', output.getvalue())
            self.assertEqual((root / "data/catalog.json").read_bytes(), b'{"games": [1, 2]}')


if __name__ == "__main__":
    unittest.main()

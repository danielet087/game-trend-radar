"""Put the database's data documents into an assembled Pages site.

usage: python scripts/site_data.py SITE_DIR --mode overlay [--revision DIGEST]

The storage source danielet087/game-trend-radar@main holds every data document
the site serves, except the Twitch views (scripts/site_twitch_views.py adds them).
It also holds a few that only the jobs read (INTERNAL); the site never gets those.
--deploy-dir DIR puts the ones a later deploy step reads (DEPLOY_ONLY) in DIR.

SITE_DIR's data documents are replaced with the database's newest version, or
with the version --revision names (the manifest digest the live site's
site-build.json records, to rebuild it for comparison), and that version is
recorded in site-build.json.

Without a complete database copy the data documents are restored from the live
site instead (scripts/live_site_data.py): exactly the files and bytes the live
site serves, verified against its site-data.json, while the new code still
deploys. If that fails too, the deploy stops and the live site keeps its
previous version. A --revision rebuild never falls back.

Files already in SITE_DIR are passed as hash-verified cache candidates, so only
changed documents are downloaded. Only names, counts and digests are printed.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import sys

try:
    from scripts import live_site_data
except ModuleNotFoundError:
    import live_site_data

REPOSITORY = "danielet087/game-trend-radar"
BRANCH = "main"
DOCUMENT_SUFFIXES = (".json", ".jsonl", ".ndjson")
# The Twitch views come from their own database-only source.
VIEW_PREFIXES = ("data/twitch_history/", "data/twitch_history_close/", "data/twitch_series/")
# The jobs read these from the database and no page asks for them, so they are
# not put on the site for anyone to download (owner 2026-12-22).
INTERNAL = frozenset({
    "data/excluded_appids.json", "data/excluded_date_appids.json", "data/insights-state.json",
    "data/media_refresh_status.json", "data/rule_review.json", "data/steam_reference_status.json", "data/steam_sync_last_run.json",
    "data/twitch-launch-curves.json", "data/twitch_steam_discovery.json", "data/youtube_live.json",
})
# Internal files whose results the deploy publishes (--deploy-dir): the launch
# curves with the forecast's samples and backtest.
DEPLOY_ONLY = frozenset({"data/twitch-launch-curves.json"})
# An overlay without these is not the site's data and must not replace it.
REQUIRED = ("data/catalog.json", "data/twitch_collection_status.json")
BUILD_RECORD = live_site_data.BUILD_RECORD


def managed(path: str) -> bool:
    return (path.startswith("data/") and path.endswith(DOCUMENT_SUFFIXES)
            and not path.startswith(VIEW_PREFIXES) and path not in INTERNAL)


def site_documents(site: Path) -> dict[str, bytes]:
    """The site's data documents that the frontend source owns."""
    files = {}
    base = site / "data"
    if base.is_dir():
        for path in sorted(base.rglob("*")):
            relative = path.relative_to(site).as_posix()
            if path.is_symlink():
                raise ValueError("Site data cannot use symlinks")
            if path.is_file() and managed(relative):
                files[relative] = path.read_bytes()
    return files


def database_documents(known: dict[str, bytes], revision: str | None = None, deploy_dir: Path | None = None):
    """The site's documents; DEPLOY_ONLY ones go to deploy_dir, never to the site."""
    from radar_core.storage import primary
    head, files = primary.read_files(REPOSITORY, branch=BRANCH, revision=revision, known_files=known)
    if deploy_dir is not None:
        deploy_dir.mkdir(parents=True, exist_ok=True)
        for path in DEPLOY_ONLY & files.keys():
            (deploy_dir / Path(path).name).write_bytes(files[path])
    return head, {path: raw for path, raw in files.items() if managed(path)}


def _code(error: Exception) -> str:
    return getattr(error, "code", None) or type(error).__name__


def restore_live(site: Path, code: str) -> tuple[int, dict]:
    """Deploy the live site's data documents when the database gave no usable copy."""
    try:
        report = live_site_data.restore(site, managed, required=REQUIRED)
        record = live_site_data.fetch_live(BUILD_RECORD)
    except live_site_data.LiveDataError as error:
        return 1, {"status": "error", "code": code, "live_site": error.code}
    target = site / BUILD_RECORD
    if record is None:
        target.unlink(missing_ok=True)
    else:
        try:
            value = json.loads(record)
            if not isinstance(value, dict):
                raise ValueError
        except ValueError:
            return 1, {"status": "error", "code": code, "live_site": "INVALID_LIVE_BUILD_RECORD"}
        if "generation" in value:
            # The data is the live version this record names, restored from the site.
            target.write_text(json.dumps({**value, "data_source": "live_site"}, sort_keys=True) + "\n",
                              encoding="utf-8")
        else:
            # No data version: the live record holds only the build time (live_site_data.py).
            target.unlink(missing_ok=True)
    print(f"::warning::The site data could not be read from the database ({code}); "
          "deploying the live site's data with the new code.")
    return 0, {**report, "code": code}


def overlay(site: Path, revision: str | None = None, deploy_dir: Path | None = None) -> tuple[int, dict]:
    if revision is not None and not re.fullmatch(r"[0-9a-f]{64}", revision):
        return 1, {"status": "error", "code": "INVALID_REVISION"}
    if live_site_data.drill() and revision is None:
        return restore_live(site, "DRILL_LIVE_DATA")
    site_files = site_documents(site)
    try:
        head, database_files = database_documents(site_files, revision=revision, deploy_dir=deploy_dir)
    except Exception as error:
        if revision is not None:
            return 1, {"status": "error", "code": _code(error)}
        return restore_live(site, _code(error))
    missing = [path for path in REQUIRED if path not in database_files]
    report = {"generation": head.get("generation"), "manifest_digest": head.get("manifest_digest"),
              "documents": len(database_files), "bytes": sum(map(len, database_files.values()))}
    if missing:
        if revision is None:
            return restore_live(site, "NO_DATABASE_DATA")
        return 1, {**report, "status": "error", "code": "NO_DATABASE_DATA", "missing": missing}
    for path in site_files.keys() - database_files.keys():
        (site / path).unlink()
    for path, raw in database_files.items():
        target = site / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    record = {"schema_version": 1, "source": f"{REPOSITORY}@{BRANCH}", "generation": head.get("generation"),
              "manifest_digest": head.get("manifest_digest"), "revision": head.get("revision"),
              "documents": report["documents"], "bytes": report["bytes"]}
    (site / BUILD_RECORD).write_text(json.dumps(record, sort_keys=True) + "\n", encoding="utf-8")
    return 0, {**report, "status": "overlaid"}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("site", type=Path)
    # auto and --data-commit chose between Git's copy and the database's while the
    # data moved; a workflow that still passes them gets the only behaviour left.
    parser.add_argument("--mode", choices=("auto", "overlay"), default="overlay")
    parser.add_argument("--data-commit", default="", help=argparse.SUPPRESS)
    parser.add_argument("--revision", default="")
    parser.add_argument("--deploy-dir", type=Path, help="folder outside SITE_DIR for the DEPLOY_ONLY documents")
    args = parser.parse_args(argv)
    status, report = overlay(args.site.resolve(), args.revision.strip() or None, args.deploy_dir)
    text = json.dumps(report, ensure_ascii=False, indent=2)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as stream:
            stream.write(f"### Site data\n\n```json\n{text}\n```\n")
    return status


if __name__ == "__main__":
    sys.exit(main())

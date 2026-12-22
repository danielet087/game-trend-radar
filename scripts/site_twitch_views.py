"""Add the database-only Twitch views to an assembled Pages site.

usage: python scripts/site_twitch_views.py SITE_DIR --mode overlay

The raw day files, closing views and per-game series live in the storage
source danielet087/game-trend-radar@twitch-views. (The 24-hour compact views
ended 2026-12-04.)

SITE_DIR's view files are replaced with the database copy. When the database
cannot answer, or its copy lacks the series index, the views are restored from
the live site instead (scripts/live_site_data.py: the exact files the live site
serves, verified against its site-data.json), and the new code still deploys. If
that fails too, the deploy stops and the live site keeps its previous version.

Files already in SITE_DIR are passed as hash-verified cache candidates, so only
changed documents are downloaded. Only names, counts and digests are printed.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import sys

try:
    from scripts import live_site_data
except ModuleNotFoundError:
    import live_site_data

REPOSITORY = "danielet087/game-trend-radar"
BRANCH = "twitch-views"
PREFIXES = ("data/twitch_history/", "data/twitch_history_close/", "data/twitch_series/")
INDEX = "data/twitch_series/index.json"


def site_views(site: Path) -> dict[str, bytes]:
    files = {}
    for prefix in PREFIXES:
        base = site / prefix
        if base.is_dir():
            for path in sorted(base.rglob("*.json")):
                if path.is_symlink():
                    raise ValueError("Twitch views cannot use symlinks")
                files[path.relative_to(site).as_posix()] = path.read_bytes()
    return files


def database_views(known: dict[str, bytes]):
    from radar_core.storage import primary
    head, files = primary.read_files(REPOSITORY, paths=PREFIXES, branch=BRANCH, known_files=known)
    if any(not path.startswith(PREFIXES) or not path.endswith(".json") for path in files):
        raise ValueError("The views source holds a document outside its directories")
    return head, files


def view(path: str) -> bool:
    return path.startswith(PREFIXES) and path.endswith(".json")


def restore_live(site: Path, code: str) -> tuple[int, dict]:
    """Deploy the live site's views when the database gave no usable copy."""
    try:
        report = live_site_data.restore(site, view, required=(INDEX,))
    except live_site_data.LiveDataError as error:
        return 1, {"status": "error", "code": code, "live_site": error.code}
    print(f"::warning::Twitch views could not be read from the database ({code}); "
          "deploying the live site's views with the new code.")
    return 0, {**report, "code": code}


def overlay(site: Path) -> tuple[int, dict]:
    if live_site_data.drill():
        return restore_live(site, "DRILL_LIVE_DATA")
    replaced = site_views(site)
    try:
        head, database_files = database_views(replaced)
    except Exception as error:
        return restore_live(site, getattr(error, "code", type(error).__name__))
    if INDEX not in database_files:
        return restore_live(site, "NO_DATABASE_VIEWS")
    for path in replaced:
        (site / path).unlink()
    for path, raw in database_files.items():
        target = site / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    return 0, {"generation": head["generation"], "files": len(database_files),
               "bytes": sum(map(len, database_files.values())), "status": "overlaid"}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("site", type=Path)
    # auto chose between Git's copy and the database's while the views moved; a
    # workflow that still passes it gets the only behaviour left.
    parser.add_argument("--mode", choices=("auto", "overlay"), default="overlay")
    args = parser.parse_args(argv)
    status, report = overlay(args.site.resolve())
    text = json.dumps(report, ensure_ascii=False, indent=2)
    print(text)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as stream:
            stream.write(f"### Twitch views\n\n```json\n{text}\n```\n")
    return status


if __name__ == "__main__":
    sys.exit(main())

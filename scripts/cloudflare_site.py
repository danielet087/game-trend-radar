"""Lay out the built site for the Cloudflare Worker and check the Free plan's limits.

    python scripts/cloudflare_site.py prepare _site _cloudflare

The site goes under game-trend-radar/ (vite.config.mjs's base), beside the
Worker's _redirects and _headers from cloudflare/. Files are hard-linked, not
copied. Exits 1 with a clear error when a file is over 25 MiB or there are
more than 20,000 files (Workers Free), and prints the totals either way.
"""
from __future__ import annotations

import os
from pathlib import Path
import shutil
import sys

BASE = "game-trend-radar"
MAX_FILE_BYTES = 25 * 1024 * 1024
MAX_FILES = 20_000
CONFIG = Path(__file__).resolve().parent.parent / "cloudflare"
ROUTING = ("_redirects", "_headers")


def _link(source: Path, target: Path) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        os.link(source, target)
    except OSError:
        shutil.copy2(source, target)


def prepare(site: Path, out: Path, config: Path = CONFIG) -> dict:
    if out.exists():
        raise SystemExit(f"{out} already exists")
    files = sorted(path for path in site.rglob("*") if path.is_file())
    errors, total = [], 0
    for path in files:
        size = path.stat().st_size
        total += size
        if size > MAX_FILE_BYTES:
            errors.append(f"{path.relative_to(site).as_posix()} is {size / 1048576:.1f} MiB (limit 25 MiB)")
    count = len(files) + len(ROUTING)
    if count > MAX_FILES:
        errors.append(f"{count} files (limit {MAX_FILES:,})")
    summary = {"files": count, "bytes": total, "largest": max((p.stat().st_size for p in files), default=0), "errors": errors}
    if errors:
        return summary
    for path in files:
        _link(path, out / BASE / path.relative_to(site))
    for name in ROUTING:
        _link(config / name, out / name)
    return summary


def main(argv: list[str]) -> int:
    if len(argv) != 3 or argv[0] != "prepare":
        print(__doc__, file=sys.stderr)
        return 2
    summary = prepare(Path(argv[1]), Path(argv[2]))
    print(f"Cloudflare assets: {summary['files']} files, {summary['bytes'] / 1048576:.1f} MiB, "
          f"largest {summary['largest'] / 1048576:.1f} MiB")
    for error in summary["errors"]:
        print(f"::error::Cloudflare limit: {error}")
    return 1 if summary["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

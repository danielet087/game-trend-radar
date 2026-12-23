"""Add the visitor statistics script to every page of the assembled site.

    python scripts/visitor_stats.py SITE_DIR

Cloudflare Web Analytics (owner's choice, 2026-12-23): how many page views, which
pages, where they come from, phone or computer. It sets no cookie, keeps nothing
in the browser and does not log query strings. The token in config/site.json is
public, since every page carries it; an empty one adds nothing.

Runs at deploy after scripts/first_screens.mjs, whose Chrome opens every page and
is not a visitor. It is not part of the build, so previews and tests send nothing.
"""
from __future__ import annotations

import json
from pathlib import Path
import re
import sys

CONFIG = Path(__file__).resolve().parent.parent / "config" / "site.json"
SCRIPT = "https://static.cloudflareinsights.com/beacon.min.js"
TOKEN = re.compile(r"[0-9a-f]{32}")


def tag(token: str) -> str:
    # type="module" is what Cloudflare's own snippet carries (it keeps out browsers past support).
    # spa: false counts opening a page, not each filter or date chosen on it.
    beacon = json.dumps({"token": token, "spa": False})
    return f"<script type=\"module\" src=\"{SCRIPT}\" data-cf-beacon='{beacon}'></script>"


def with_stats(page: str, token: str) -> str:
    if SCRIPT in page or "</body>" not in page:
        return page
    head, end, tail = page.rpartition("</body>")
    return f"{head}{tag(token)}\n  {end}{tail}"


def add(site: Path, token: str) -> int:
    changed = 0
    for path in sorted(site.glob("*.html")):
        page = path.read_text(encoding="utf-8")
        counted = with_stats(page, token)
        if counted != page:
            path.write_text(counted, encoding="utf-8")
            changed += 1
    return changed


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    token = json.loads(CONFIG.read_text(encoding="utf-8")).get("web_analytics_token") or ""
    if not token:
        print("No visitor statistics token in config/site.json; the pages stay as they are.")
        return 0
    if not TOKEN.fullmatch(token):
        print("::error::web_analytics_token in config/site.json is not a Cloudflare Web Analytics token.")
        return 1
    print(f"Visitor statistics on {add(Path(argv[0]), token)} pages.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

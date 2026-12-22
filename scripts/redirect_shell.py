"""Build the redirect pages GitHub Pages serves once the site lives on its
Cloudflare Worker (host move step 2, 2026-12-21).

    python scripts/redirect_shell.py SITE_DIR OUT_DIR

One page per top-level HTML page of the built site, plus 404.html for any
other path. Each sends the visitor to the same path, query and #fragment on
config/site.json's site_url with location.replace, and first carries the
settings this browser saved on github.io (localStorage is per address) in the
radar_carry query parameter; src/app/carry-settings.ts takes them in on the
new address. Without JavaScript the page shows a line and a link.
"""
from __future__ import annotations

import html
import json
from pathlib import Path
import sys

CONFIG = Path(__file__).resolve().parent.parent / "config" / "site.json"
BASE_PATH = "/game-trend-radar/"
# The settings visitors keep in their browser (keep in step with carry-settings.ts).
CARRIED = ("game-trend-radar:saved:v1", "game-trend-radar:my-channel:v1", "game-trend-radar:compare:v1",
           "game-trend-radar:search:recent:v1", "game-trend-radar:motion:v2")
PARAM = "radar_carry"

PAGE = """<!doctype html>
<html lang="zh-Hant-TW">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta name="referrer" content="origin">
<link rel="canonical" href="{canonical}">
<title>網站搬到新網址了｜Game Trend Radar</title>
<script>
(function () {{
  var target = {target};
  var keys = {keys};
  var path = location.pathname.indexOf({base}) === 0 ? location.pathname.slice({base_length}) : "";
  var url = new URL(path + location.search + location.hash, target);
  // A path such as //example.org or javascript:... must not leave the new address.
  if (url.origin !== new URL(target).origin) url = new URL(target);
  url.searchParams.delete({param});
  var carry = {{}}, found = false;
  try {{
    for (var i = 0; i < keys.length; i++) {{
      var value = localStorage.getItem(keys[i]);
      if (value !== null) {{ carry[keys[i]] = value; found = true; }}
    }}
  }} catch (error) {{}}
  if (found) url.searchParams.set({param}, JSON.stringify(carry));
  location.replace(url.href);
}})();
</script>
</head>
<body>
<p>網站搬到新網址了：<a href="{canonical}">{canonical}</a></p>
</body>
</html>
"""


def target_url(config: Path = CONFIG) -> str:
    url = json.loads(config.read_text(encoding="utf-8"))["site_url"].strip()
    if not url.startswith("https://") or "github.io" in url:
        raise SystemExit(f"site_url {url!r} is not the new address; the redirect pages would point at themselves")
    return url if url.endswith("/") else url + "/"


def page(target: str, name: str) -> str:
    canonical = target + ("" if name in ("index.html", "404.html") else name)
    js = json.dumps
    return PAGE.format(canonical=html.escape(canonical, quote=True), target=js(target), keys=js(list(CARRIED)),
                       base=js(BASE_PATH), base_length=len(BASE_PATH), param=js(PARAM))


def build(site: Path, out: Path, target: str) -> list[str]:
    if out.exists():
        raise SystemExit(f"{out} already exists")
    # Google Search Console's verification file is not a page (it lives on the new address only).
    # Nor are the games' own pages (scripts/seo_pages.py): 404.html sends those paths on.
    names = sorted(path.name for path in site.glob("*.html") if not path.name.startswith(("google", "game-")))
    if "index.html" not in names:
        raise SystemExit(f"{site} has no index.html")
    out.mkdir(parents=True)
    for name in [*names, "404.html"]:
        (out / name).write_text(page(target, name), encoding="utf-8")
    (out / ".nojekyll").write_text("", encoding="utf-8")
    return names


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    names = build(Path(argv[0]), Path(argv[1]), target_url())
    print(f"Redirect pages: {len(names)} pages + 404.html")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

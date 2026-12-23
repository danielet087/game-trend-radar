"""Write the pages search engines read into the built site.

    python scripts/seo_pages.py SITE_DIR GAMES_FILE

- game-<id>.html for every game in GAMES_FILE (scripts/seo_games.mjs: a Steam
  appid, or igdb-<IGDB id> for a console-only game): game.html with its title, description, og tags, canonical and a readable summary; the page's
  script then takes over as on game.html?appid=... or ?igdb=... and keeps this title.
  They sit beside game.html because the pages use relative addresses.
- sitemap.xml: the home page, the list pages and every game page.

Names and descriptions are other people's text (Steam, IGDB, Nintendo): every
value is escaped, and the template is filled in one pass with a function, so
no value is ever read as markup or as another placeholder.
"""
from __future__ import annotations

from datetime import date
from html import escape
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

CONFIG = Path(__file__).resolve().parent.parent / "config" / "site.json"
SITE_NAME = "新作發售雷達"  # As in the pages' own titles and vite.config.mjs.
SHARE_PICTURE = "assets/share-site.png"  # For a game without a picture of its own.
# Pages without a sitemap line: saved (each visitor's own), date and
# twitch-game (need a parameter), scheduler (noindex), discover and twitch (redirects).
LISTS = ("", "games.html", "upcoming.html", "released.html", "explore.html", "growth.html",
         "analysis.html", "stream-planning.html")
GAME_ID = re.compile(r"(?:igdb-)?[1-9]\d{0,9}", re.ASCII)
SLOTS = {
    "title": r"<title>[^<]*</title>",
    "description": r'<meta\s+name="description"\s+content="[^"]*"\s*/?>',
    "seo": r"<!--seo-->.*?<!--/seo-->",
    "summary": r"<!--game-summary-->",
}
TEMPLATE = re.compile("|".join(f"(?P<{name}>{pattern})" for name, pattern in SLOTS.items()), re.DOTALL)


def text(value: object, limit: int = 4000) -> str:
    return " ".join(value.split())[:limit] if isinstance(value, str) else ""


def attr(value: str) -> str:
    return escape(value, quote=True)


def https(value: object) -> str:
    """The address when it is a plain https one, else ''."""
    if not isinstance(value, str) or re.search(r"[\s\x00-\x1f\\]", value):
        return ""
    try:
        parts = urlsplit(value)
        return value if parts.scheme == "https" and parts.hostname and "@" not in parts.netloc else ""
    except ValueError:
        return ""


def day_text(day: str) -> str:
    try:
        parsed = date.fromisoformat(day)
    except (TypeError, ValueError):
        return ""
    return f"{parsed.year} 年 {parsed.month} 月 {parsed.day} 日"


def release_lines(releases: object) -> list[tuple[str, str, str, str]]:
    """(platforms, ISO day or "", day in words, whose time), platforms of one day together."""
    lines: dict[tuple[str, str, str], list[str]] = {}
    for row in releases if isinstance(releases, list) else []:
        platform = text(row.get("platform"), 60)
        if platform:
            day = row.get("date") if day_text(row.get("date")) else ""
            words = day_text(day) or text(row.get("note"), 40) or "日期未定"
            lines.setdefault((day, words, text(row.get("basis"), 40)), []).append(platform)
    return [("、".join(names), *line) for line, names in lines.items()]


def game_page(template: str, game: dict, site: str) -> str:
    name = text(game.get("name"))
    if not name:
        raise ValueError("no name")
    english = text(game.get("name_en"))
    # 「餘燼之鎮 Emberville」 already has it.
    english = "" if english.casefold() in name.casefold() else english
    body = text(game.get("description"))
    language = "zh-Hant" if game.get("language") == "zh-Hant" else "en"
    lines = release_lines(game.get("releases"))
    title = f"{name} {text(game.get('topic'), 40) or '遊戲資訊'}｜{SITE_NAME}"
    # What people look for comes first: a search result shows about half of this.
    summary = text(game.get("facts"), 200) + "：".join(part for part in (english, body) if part) or name
    summary = summary if len(summary) <= 160 else summary[:159] + "…"
    url = f"{site}game-{game['id']}.html"
    image = https(game.get("image"))
    metas = [("og:type", "website"), ("og:site_name", SITE_NAME), ("og:locale", "zh_TW"),
             ("og:title", title), ("og:description", summary), ("og:url", url), ("og:image", image or site + SHARE_PICTURE)]
    seo = [f'<link rel="canonical" href="{attr(url)}">',
           *(f'<meta property="{key}" content="{attr(value)}">' for key, value in metas),
           '<meta name="twitter:card" content="summary_large_image">']
    shown = [f"{escape(platforms)}：" + (f'<time datetime="{day}">{words}</time>（{escape(basis)}）' if day else escape(words))
             for platforms, day, words, basis in lines]
    store = https(game.get("store_url"))
    values = {
        "title": f"<title>{escape(title)}</title>",
        "description": f'<meta name="description" content="{attr(summary)}">',
        "seo": "\n    ".join(seo),
        "summary": "\n".join([
            '<div class="game-summary">',
            f"<h1>{escape(name)}</h1>",
            f'<p lang="en">{escape(english)}</p>' if english else "",
            f"<p>發售日<br>{'<br>'.join(shown)}</p>" if shown else "",
            f'<p lang="{language}">{escape(body)}</p>' if body else "",
            f'<p><a href="{attr(store)}" rel="noopener noreferrer">{escape(text(game.get("store_label"), 60) or "商店頁")} ↗</a></p>' if store else "",
            "</div>"]),
    }
    used: list[str] = []

    def fill(match: re.Match) -> str:
        used.append(match.lastgroup)
        return values[match.lastgroup]

    page = TEMPLATE.sub(fill, template)
    if sorted(used) != sorted(SLOTS):
        raise SystemExit(f"game.html does not have each of {sorted(SLOTS)} once: {used}")
    return page


def sitemap(site: str, ids: list[str]) -> str:
    urls = [site + page for page in LISTS] + [f"{site}game-{game_id}.html" for game_id in ids]
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            + "".join(f"<url><loc>{escape(url)}</loc></url>\n" for url in urls) + "</urlset>\n")


def build(root: Path, games: list, site: str) -> list[str]:
    template = (root / "game.html").read_text(encoding="utf-8")
    ids = []
    for game in games:
        game_id = game.get("id") if isinstance(game, dict) else None
        if not isinstance(game_id, str) or not GAME_ID.fullmatch(game_id):
            print(f"::warning::{str(game_id)[:40]!r} is not a game id; it got no page")
            continue
        try:
            # Half a surrogate pair cannot be written: that game goes without, not the ones after it.
            page = game_page(template, game, site).encode("utf-8")
        except ValueError as error:
            print(f"::warning::Game {game_id} got no page: {error}")
            continue
        (root / f"game-{game_id}.html").write_bytes(page)
        ids.append(game_id)
    (root / "sitemap.xml").write_text(sitemap(site, ids), encoding="utf-8")
    return ids


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__, file=sys.stderr)
        return 2
    site = json.loads(CONFIG.read_text(encoding="utf-8"))["site_url"].rstrip("/") + "/"
    ids = build(Path(argv[0]), json.loads(Path(argv[1]).read_text(encoding="utf-8")), site)
    print(f"Game pages: {len(ids)}; sitemap: {len(ids) + len(LISTS)} addresses")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

"""Write the pages search engines read into the built site.

    python scripts/seo_pages.py SITE_DIR

- game-<appid>.html for every game in data/games/: game.html with that game's
  title, description, og tags, canonical and a readable summary; the page's
  script then takes over as on game.html?appid=... . They sit beside
  game.html because the pages use relative addresses.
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
# Pages without a sitemap line: saved (each visitor's own), date and
# twitch-game (need a parameter), scheduler (noindex), discover and twitch (redirects).
LISTS = ("", "games.html", "upcoming.html", "released.html", "explore.html", "growth.html",
         "analysis.html", "stream-planning.html")
GAME_FILE = re.compile(r"^[1-9]\d{0,9}$", re.ASCII)
CONSOLES = {"NS2": "Nintendo Switch 2", "NS": "Nintendo Switch", "PS5": "PlayStation 5"}
MACHINE = ("steam_machine_zh_tw", "igdb_machine_zh_tw")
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


def game_name(game: dict) -> str:
    # As the page shows it (src/domain/names.mjs unwrapTitle).
    name = text(game.get("display_name")) or text(game.get("name")) or text(game.get("name_en"))
    wrapped = re.fullmatch(r"《([^《》]+)》", name)
    return wrapped[1].strip() if wrapped else name


def game_description(game: dict) -> tuple[str, str]:
    """The text and its language, by the page's rule: no retired machine translations."""
    chinese = text(game.get("short_description"))
    if chinese and game.get("short_description_language") == "zh-TW" and game.get("short_description_source") not in MACHINE:
        return chinese, "zh-Hant"
    english = text(game.get("short_description_en"))
    if not english and str(game.get("short_description_language")).startswith("en"):
        english = chinese
    return english, "en"


def release_day(game: dict) -> tuple[str, str]:
    try:
        day = date.fromisoformat(game.get("release_start"))
    except (TypeError, ValueError):
        return "", "日期未定"
    if game.get("release_precision") != "day":
        return "", "日期未定"
    return day.isoformat(), f"{day.year} 年 {day.month} 月 {day.day} 日"


def console_versions(nintendo: object) -> dict[int, tuple[list[str], str]]:
    """Steam appid → the console versions the site lists for it, and their Chinese title."""
    found: dict[int, set[str]] = {}
    titles: dict[int, str] = {}
    for row in (nintendo.get("games") if isinstance(nintendo, dict) else None) or []:
        if isinstance(row, dict) and isinstance(row.get("steam_appid"), int):
            codes = {p.get("code") for p in row.get("platforms") or [] if isinstance(p, dict)}
            found.setdefault(row["steam_appid"], set()).update(codes)
            titles[row["steam_appid"]] = titles.get(row["steam_appid"]) or text(row.get("name_zh_tw"))
    return {appid: ([name for code, name in CONSOLES.items() if code in codes], titles[appid]) for appid, codes in found.items()}


def game_page(template: str, game: dict, appid: str, site: str, consoles: list[str], chinese: str = "") -> str:
    name = game_name(game)
    if chinese and not re.search(r"[\u4e00-\u9fff]", name):
        name = game_name({"display_name": chinese})  # Steam has only the English title.
    if not name:
        raise ValueError("no name")
    english = text(game.get("name_en"))
    english = "" if english == name else english
    body, language = game_description(game)
    day, day_text = release_day(game)
    platforms = "、".join(["PC（Steam）", *consoles])
    title = f"{name}｜遊戲資訊・Game Trend Radar"
    summary = f"{name}{f'（{english}）' if english else ''}：發售日 {day_text}，平台 {platforms}。{body}"
    summary = summary if len(summary) <= 160 else summary[:159] + "…"
    url = f"{site}game-{appid}.html"
    image = https(game.get("header_image"))
    metas = [("og:type", "website"), ("og:site_name", "Game Trend Radar"), ("og:locale", "zh_TW"),
             ("og:title", title), ("og:description", summary), ("og:url", url)]
    if image:
        metas.append(("og:image", image))
    seo = [f'<link rel="canonical" href="{attr(url)}">',
           *(f'<meta property="{key}" content="{attr(value)}">' for key, value in metas),
           f'<meta name="twitter:card" content="{"summary_large_image" if image else "summary"}">']
    shown_day = f'<time datetime="{day}">{day_text}</time>（台灣時間）' if day else day_text
    values = {
        "title": f"<title>{escape(title)}</title>",
        "description": f'<meta name="description" content="{attr(summary)}">',
        "seo": "\n    ".join(seo),
        "summary": "\n".join([
            '<div class="game-summary">',
            f"<h1>{escape(name)}</h1>",
            f'<p lang="en">{escape(english)}</p>' if english else "",
            f"<p>發售日：{shown_day}<br>平台：{escape(platforms)}</p>",
            f'<p lang="{language}">{escape(body)}</p>' if body else "",
            f'<p><a href="https://store.steampowered.com/app/{appid}/" rel="noopener noreferrer">Steam 商店頁 ↗</a></p>',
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


def sitemap(site: str, appids: list[str]) -> str:
    urls = [site + page for page in LISTS] + [f"{site}game-{appid}.html" for appid in appids]
    return ('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            + "".join(f"<url><loc>{escape(url)}</loc></url>\n" for url in urls) + "</urlset>\n")


def read(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def build(root: Path, site: str) -> list[str]:
    template = (root / "game.html").read_text(encoding="utf-8")
    consoles = console_versions(read(root / "data" / "nintendo_upcoming.json"))
    appids = []
    for path in sorted((root / "data" / "games").glob("*.json")):
        appid = path.stem
        game = read(path)
        if not GAME_FILE.match(appid) or not isinstance(game, dict) or str(game.get("appid")) != appid:
            print(f"::warning::{path.name!r} got no page: not a game's own file")
            continue
        try:
            page = game_page(template, game, appid, site, *consoles.get(int(appid), ([], "")))
        except ValueError as error:
            print(f"::warning::Game {appid} got no page: {error}")
            continue
        (root / f"game-{appid}.html").write_text(page, encoding="utf-8")
        appids.append(appid)
    (root / "sitemap.xml").write_text(sitemap(site, appids), encoding="utf-8")
    return appids


def main(argv: list[str]) -> int:
    if len(argv) != 1:
        print(__doc__, file=sys.stderr)
        return 2
    site = json.loads(CONFIG.read_text(encoding="utf-8"))["site_url"].rstrip("/") + "/"
    appids = build(Path(argv[0]), site)
    print(f"Game pages: {len(appids)}; sitemap: {len(appids) + len(LISTS)} addresses")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))

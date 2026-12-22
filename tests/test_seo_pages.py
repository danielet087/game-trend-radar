from contextlib import redirect_stdout
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
import unittest
import xml.etree.ElementTree as ET

from scripts import redirect_shell, seo_pages

ROOT = Path(__file__).resolve().parent.parent
SITE = "https://radar.gametrend.workers.dev/game-trend-radar/"
HOSTILE = '</script></title><script>alert(1)</script><img src=x onerror=alert(1)> "a" \'b\' & \\1 \\g<title> <!--game-summary--><!--seo-->'


class Page(HTMLParser):
    """Every tag with its attributes, and the text inside the game summary."""
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.tags, self.text, self.inside = [], "", False
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, tuple(name for name, _ in attrs)))
        self.attrs = attrs
        if ("class", "game-summary") in attrs:
            self.inside = True
        for name, value in attrs:
            if tag in ("meta", "link") and name in ("content", "href"):
                key = dict(attrs).get("property") or dict(attrs).get("name") or dict(attrs).get("rel")
                setattr(self, "meta", {**getattr(self, "meta", {}), key: value})

    def handle_endtag(self, tag):
        if tag == "div":
            self.inside = False

    def handle_data(self, data):
        if self.inside:
            self.text += data


def game(**fields):
    return {"appid": 123, "display_name": "測試遊戲", "name_en": "Test Game", "release_start": "2026-09-04",
            "release_precision": "day", "short_description": "一段介紹", "short_description_language": "zh-TW",
            "short_description_source": "steam_tchinese", "header_image": "https://shared.akamai.steamstatic.com/a.jpg?t=1", **fields}


class SeoPagesTests(unittest.TestCase):
    def build(self, files, nintendo=None):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name) / "_site"
        (root / "data" / "games").mkdir(parents=True)
        for name in ("game.html", "index.html"):
            shutil.copy(ROOT / name, root / name)
        for name, body in files.items():
            (root / "data" / "games" / name).write_text(json.dumps(body), encoding="utf-8")
        (root / "data" / "nintendo_upcoming.json").write_text(json.dumps(nintendo or {}), encoding="utf-8")
        with redirect_stdout(io.StringIO()):
            seo_pages.build(root, SITE)
        return root

    def page(self, body, nintendo=None):
        return (self.build({"123.json": body}, nintendo) / "game-123.html").read_text(encoding="utf-8")

    def test_a_game_page_names_the_game_its_day_platforms_and_description(self):
        page = Page(self.page(game(), {"games": [{"steam_appid": 123, "platforms": [{"code": "PS5"}, {"code": "<b>"}]}]}))
        for expected in ("測試遊戲", "Test Game", "2026 年 9 月 4 日", "PC（Steam）、PlayStation 5", "一段介紹"):
            self.assertIn(expected, page.text)
        self.assertNotIn("<b>", page.text)
        self.assertEqual(page.meta["canonical"], SITE + "game-123.html")
        self.assertEqual(page.meta["og:title"], "測試遊戲｜遊戲資訊・Game Trend Radar")
        self.assertIn("一段介紹", page.meta["description"])
        self.assertEqual(page.meta["og:image"], "https://shared.akamai.steamstatic.com/a.jpg?t=1")

    def test_hostile_text_adds_no_tag_and_reads_as_written(self):
        plain = Page(self.page(game()))
        for field in ("display_name", "name_en", "short_description"):
            hostile = Page(self.page(game(**{field: HOSTILE})))
            self.assertEqual(hostile.tags, plain.tags, field)
            self.assertIn(HOSTILE, hostile.text)
        hostile = Page(self.page(game(display_name=HOSTILE)))
        self.assertTrue(hostile.meta["og:title"].startswith(HOSTILE))

    def test_a_console_versions_chinese_title_stands_in_for_an_english_steam_one(self):
        nintendo = {"games": [{"steam_appid": 123, "platforms": [{"code": "NS2"}], "name_zh_tw": "中文名" + HOSTILE}]}
        self.assertIn("中文名" + HOSTILE, Page(self.page(game(display_name="Test Game"), nintendo)).text)
        self.assertNotIn("中文名", Page(self.page(game(), nintendo)).text)

    def test_only_https_pictures_are_used(self):
        for bad in ("javascript:alert(1)", "http://a.test/a.jpg", "https://user@a.test/a.jpg", 'https://a.test/" onload="x', None, 7):
            self.assertNotIn("og:image", Page(self.page(game(header_image=bad))).meta, bad)

    def test_only_numbered_files_with_a_name_get_a_page_and_an_address(self):
        root = self.build({"123.json": game(), "0123.json": game(appid="0123"), "abc.json": game(appid="abc"),
                           "124.json": game(), "125.json": game(appid=125, display_name="", name_en="")})
        self.assertEqual([path.name for path in root.glob("game-*.html")], ["game-123.html"])
        urls = [node.text for node in ET.parse(root / "sitemap.xml").iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
        self.assertEqual(urls[0], SITE)
        self.assertEqual(urls[-1], SITE + "game-123.html")
        self.assertEqual(len(urls), len(seo_pages.LISTS) + 1)
        for url in urls[1:-1]:
            page = Page((ROOT / url.removeprefix(SITE)).read_text(encoding="utf-8"))
            self.assertEqual(page.meta["canonical"], url)
            self.assertNotIn("robots", page.meta)
        # The old address sends /game-123.html on with its 404 page, not with one file per game.
        self.assertEqual(redirect_shell.build(root, root.parent / "shell", SITE), ["game.html", "index.html"])

    def test_unknown_days_and_machine_translations_are_not_shown(self):
        page = Page(self.page(game(release_start=None, short_description_source="steam_machine_zh_tw", short_description_en="English text")))
        self.assertIn("日期未定", page.text)
        self.assertIn("English text", page.text)
        self.assertNotIn("一段介紹", page.text)

    def test_robots_names_the_sitemap_and_blocks_nothing(self):
        robots = (ROOT / "robots.txt").read_text(encoding="utf-8")
        self.assertIn(f"Sitemap: {SITE}sitemap.xml", robots)
        self.assertNotIn("Disallow", robots)
        self.assertIn("/robots.txt /game-trend-radar/robots.txt 200", (ROOT / "cloudflare" / "_redirects").read_text(encoding="utf-8"))
        self.assertIn("noindex", Page((ROOT / "scheduler.html").read_text(encoding="utf-8")).meta["robots"])


if __name__ == "__main__":
    unittest.main()

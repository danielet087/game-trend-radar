from contextlib import redirect_stdout
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import shutil
import struct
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
    return {"id": "123", "name": "測試遊戲", "name_en": "Test Game", "description": "一段介紹", "language": "zh-Hant",
            "topic": "發售日・有沒有中文", "facts": "2026/9/4 已發售（Steam、PS5）；NS2 日期未定。支援繁體中文。",
            "image": "https://shared.akamai.steamstatic.com/a.jpg?t=1",
            "store_url": "https://store.steampowered.com/app/123/", "store_label": "Steam 商店頁",
            "releases": [{"platform": "PC（Steam）", "date": "2026-09-04", "basis": "台灣時間", "note": ""},
                         {"platform": "PlayStation 5", "date": "2026-09-04", "basis": "台灣時間", "note": ""},
                         {"platform": "Nintendo Switch 2", "date": "", "basis": "", "note": "日期未定"}], **fields}


class SeoPagesTests(unittest.TestCase):
    def build(self, games):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name) / "_site"
        root.mkdir()
        for name in ("game.html", "index.html"):
            shutil.copy(ROOT / name, root / name)
        with redirect_stdout(io.StringIO()):
            seo_pages.build(root, games, SITE)
        return root

    def page(self, body):
        return (self.build([body]) / f"game-{body['id']}.html").read_text(encoding="utf-8")

    def test_a_game_page_names_the_game_its_days_platforms_and_description(self):
        page = Page(self.page(game()))
        for expected in ("測試遊戲", "Test Game", "PC（Steam）、PlayStation 5：2026 年 9 月 4 日（台灣時間）",
                         "Nintendo Switch 2：日期未定", "一段介紹", "Steam 商店頁"):
            self.assertIn(expected, page.text)
        self.assertEqual(page.meta["canonical"], SITE + "game-123.html")
        self.assertEqual(page.meta["og:title"], "測試遊戲 發售日・有沒有中文｜新作發售雷達")
        self.assertEqual(page.meta["og:site_name"], "新作發售雷達")
        self.assertEqual(page.meta["description"], "2026/9/4 已發售（Steam、PS5）；NS2 日期未定。支援繁體中文。Test Game：一段介紹")
        self.assertEqual(page.meta["og:description"], page.meta["description"])
        self.assertEqual(page.meta["og:image"], "https://shared.akamai.steamstatic.com/a.jpg?t=1")
        # A game without them (an older file) keeps the plain title.
        self.assertEqual(Page(self.page(game(topic=None, facts=None))).meta["og:title"], "測試遊戲 遊戲資訊｜新作發售雷達")
        # An English name that the name already has is not said twice.
        both = Page(self.page(game(name="測試遊戲 TEST GAME", facts="")))
        self.assertEqual(both.meta["description"], "一段介紹")

    def test_hostile_text_adds_no_tag_and_reads_as_written(self):
        plain = Page(self.page(game()))
        for field in ("name", "name_en", "description", "topic", "facts"):
            hostile = Page(self.page(game(**{field: HOSTILE})))
            self.assertEqual(hostile.tags, plain.tags, field)
            if field not in ("topic", "facts"):
                self.assertIn(HOSTILE, hostile.text)
        self.assertTrue(Page(self.page(game(name=HOSTILE))).meta["og:title"].startswith(HOSTILE))
        self.assertTrue(Page(self.page(game(facts=HOSTILE))).meta["description"].startswith(HOSTILE))
        # The shorter labels are cut, never read as markup.
        rows = [{"platform": HOSTILE, "date": "2026-09-04", "basis": HOSTILE}, {"platform": HOSTILE, "date": HOSTILE, "note": HOSTILE}]
        base = [{"platform": "a", "date": "2026-09-04", "basis": "b"}, {"platform": "c"}]
        self.assertEqual(Page(self.page(game(releases=rows, store_label=HOSTILE))).tags, Page(self.page(game(releases=base))).tags)

    def test_only_https_pictures_and_links_are_used(self):
        for bad in ("javascript:alert(1)", "http://a.test/a.jpg", "https://user@a.test/a.jpg", 'https://a.test/" onload="x', None, 7):
            page = Page(self.page(game(image=bad, store_url=bad)))
            self.assertEqual(page.meta["og:image"], SITE + "assets/share-site.png", bad)
            self.assertNotIn("商店頁", page.text, bad)
        self.assertIn("a=1&b='2'", self.page(game(store_url="https://a.test/?a=1&b='2'")).replace("&amp;", "&").replace("&#x27;", "'"))

    def test_only_numbered_games_with_a_name_get_a_page_and_an_address(self):
        root = self.build([game(), game(id="igdb-45"), game(id="0123"), game(id="abc"), game(id="../9"), game(id="9\n"), game(id=7),
                           game(id="125", name=""), None])
        self.assertEqual(sorted(path.name for path in root.glob("game-*.html")), ["game-123.html", "game-igdb-45.html"])
        urls = [node.text for node in ET.parse(root / "sitemap.xml").iter("{http://www.sitemaps.org/schemas/sitemap/0.9}loc")]
        self.assertEqual(urls[0], SITE)
        self.assertEqual(urls[-2:], [SITE + "game-123.html", SITE + "game-igdb-45.html"])
        self.assertEqual(len(urls), len(seo_pages.LISTS) + 2)
        for url in urls[1:-2]:
            page = Page((ROOT / url.removeprefix(SITE)).read_text(encoding="utf-8"))
            self.assertEqual(page.meta["canonical"], url)
            self.assertNotIn("robots", page.meta)
        # The old address sends /game-123.html on with its 404 page, not with one file per game.
        self.assertEqual(redirect_shell.build(root, root.parent / "shell", SITE), ["game.html", "index.html"])

    def test_text_that_cannot_be_written_costs_only_its_own_page(self):
        root = self.build([game(id="1", name="壞字 \ud83d"), game()])
        self.assertEqual([path.name for path in root.glob("game-*.html")], ["game-123.html"])
        self.assertIn("game-123.html", (root / "sitemap.xml").read_text(encoding="utf-8"))
        self.assertNotIn("game-1.html", (root / "sitemap.xml").read_text(encoding="utf-8"))

    def size(self, path):
        header = path.read_bytes()[:24]
        self.assertEqual(header[:8], b"\x89PNG\r\n\x1a\n", path.name)
        return struct.unpack(">II", header[16:24])

    def test_a_shared_link_has_its_picture(self):
        for name, picture in (("index.html", "site"), ("games.html", "site"), ("stream-planning.html", "stream"), ("twitch-game.html", "stream")):
            page = Page((ROOT / name).read_text(encoding="utf-8"))
            self.assertEqual(page.meta["og:image"], f"{SITE}assets/share-{picture}.png")
            self.assertEqual(self.size(ROOT / page.meta["og:image"].removeprefix(SITE)), (1200, 630))
            self.assertEqual((page.meta["og:image:width"], page.meta["og:image:height"]), ("1200", "630"))

    def test_the_site_says_it_is_for_streamers_too(self):
        meta = Page((ROOT / "index.html").read_text(encoding="utf-8")).meta
        self.assertIn("也幫實況主看今天哪些新遊戲值得開", meta["description"])
        self.assertEqual(meta["og:description"], meta["description"])

    def test_a_phone_home_screen_has_the_icon_and_its_name(self):
        page = Page(self.page(game()))  # A game's own page keeps the icon too.
        self.assertEqual(page.meta["apple-mobile-web-app-title"], "新作雷達")
        self.assertTrue((ROOT / page.meta["icon"]).is_file())
        self.assertEqual(self.size(ROOT / page.meta["apple-touch-icon"]), (180, 180))
        manifest = json.loads((ROOT / page.meta["manifest"]).read_text(encoding="utf-8"))
        self.assertEqual((manifest["name"], manifest["short_name"]), (seo_pages.SITE_NAME, "新作雷達"))
        self.assertNotIn("start_url", manifest)  # The icon opens the page it was added from.
        for icon in manifest["icons"]:
            self.assertEqual("x".join(map(str, self.size(ROOT / "assets" / icon["src"]))), icon["sizes"])

    def test_robots_names_the_sitemap_and_blocks_nothing(self):
        robots = (ROOT / "robots.txt").read_text(encoding="utf-8")
        self.assertIn(f"Sitemap: {SITE}sitemap.xml", robots)
        self.assertNotIn("Disallow", robots)
        self.assertIn("/robots.txt /game-trend-radar/robots.txt 200", (ROOT / "cloudflare" / "_redirects").read_text(encoding="utf-8"))
        self.assertIn("noindex", Page((ROOT / "scheduler.html").read_text(encoding="utf-8")).meta["robots"])


if __name__ == "__main__":
    unittest.main()

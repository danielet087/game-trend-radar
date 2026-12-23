import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from scripts import visitor_stats as stats

ROOT = Path(__file__).resolve().parent.parent
TOKEN = "0123456789abcdef0123456789abcdef"


class VisitorStatsTests(unittest.TestCase):
    def run_main(self, site, token):
        with tempfile.TemporaryDirectory() as folder:
            config = Path(folder) / "site.json"
            config.write_text(json.dumps({"web_analytics_token": token}), encoding="utf-8")
            out = io.StringIO()
            with mock.patch.object(stats, "CONFIG", config), contextlib.redirect_stdout(out):
                return stats.main([str(site)]), out.getvalue()

    def test_every_page_gets_the_script_once(self):
        with tempfile.TemporaryDirectory() as folder:
            site = Path(folder)
            page = "<html><body><p>「</body>」是字</p>\n  </body>\n</html>\n"
            for name in ("index.html", "game-1234.html"):
                (site / name).write_text(page, encoding="utf-8")
            (site / "google1.html").write_text("google-site-verification: google1.html", encoding="utf-8")
            self.assertEqual(self.run_main(site, TOKEN), (0, "Visitor statistics on 2 pages.\n"))
            for name in ("index.html", "game-1234.html"):
                text = (site / name).read_text(encoding="utf-8")
                self.assertEqual(text, page.replace("\n  </body>\n", f"\n  {stats.tag(TOKEN)}\n  </body>\n"))
            self.assertNotIn("script", (site / "google1.html").read_text(encoding="utf-8"))
            self.assertEqual(self.run_main(site, TOKEN)[1], "Visitor statistics on 0 pages.\n")

    def test_no_token_adds_nothing_and_a_wrong_one_stops_the_deploy(self):
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "index.html"
            page.write_text("<body></body>", encoding="utf-8")
            self.assertEqual(self.run_main(folder, "")[0], 0)
            self.assertEqual(self.run_main(folder, "<script>")[0], 1)
            self.assertEqual(page.read_text(encoding="utf-8"), "<body></body>")

    def test_the_committed_token_and_the_security_header_fit_the_script(self):
        token = json.loads((ROOT / "config" / "site.json").read_text(encoding="utf-8"))["web_analytics_token"]
        self.assertTrue(not token or stats.TOKEN.fullmatch(token))
        self.assertIn(f"script-src 'self' {stats.SCRIPT};", (ROOT / "cloudflare" / "_headers").read_text(encoding="utf-8"))
        # The page's own files must not carry it: previews and the deploy's own Chrome are not visitors.
        for page in ROOT.glob("*.html"):
            self.assertNotIn(stats.SCRIPT, page.read_text(encoding="utf-8"), page.name)

    def test_the_deploy_adds_it_after_the_first_screens_and_before_the_upload(self):
        deploy = (ROOT / ".github" / "workflows" / "pages-deploy.yml").read_text(encoding="utf-8")
        steps = ("scripts/first_screens.mjs _site", "scripts/visitor_stats.py _site", "scripts/verify_pages_tree.py _site", "upload-pages-artifact")
        places = [deploy.index(step) for step in steps]
        self.assertEqual(places, sorted(places))


if __name__ == "__main__":
    unittest.main()

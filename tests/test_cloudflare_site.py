import io
import json
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest import mock

from scripts import cloudflare_site as cloudflare
from scripts import live_site_data as live

ROOT = Path(__file__).resolve().parent.parent


class CloudflareSiteTests(unittest.TestCase):
    def test_the_site_goes_under_its_base_beside_the_routing_files(self):
        with TemporaryDirectory() as temporary:
            tmp = Path(temporary)
            site = tmp / "_site"
            (site / "data").mkdir(parents=True)
            (site / "index.html").write_text("<html>", encoding="utf-8")
            (site / "data" / "a.json").write_text("{}", encoding="utf-8")
            summary = cloudflare.prepare(site, tmp / "out")
            self.assertEqual(summary["errors"], [])
            self.assertEqual(summary["files"], 4)
            self.assertTrue((tmp / "out" / "game-trend-radar" / "index.html").is_file())
            self.assertTrue((tmp / "out" / "game-trend-radar" / "data" / "a.json").is_file())
            self.assertIn("/game-trend-radar/ /game-trend-radar/index.html 200",
                          (tmp / "out" / "_redirects").read_text(encoding="utf-8"))
            self.assertIn("immutable", (tmp / "out" / "_headers").read_text(encoding="utf-8"))

    def test_limits_fail_clearly_and_nothing_is_laid_out(self):
        with TemporaryDirectory() as temporary:
            tmp = Path(temporary)
            site = tmp / "_site"
            site.mkdir()
            (site / "big.json").write_bytes(b"x" * 11)
            (site / "small.json").write_bytes(b"x")
            with mock.patch.object(cloudflare, "MAX_FILE_BYTES", 10), mock.patch.object(cloudflare, "MAX_FILES", 3):
                summary = cloudflare.prepare(site, tmp / "out")
                out = io.StringIO()
                with redirect_stdout(out):
                    self.assertEqual(cloudflare.main(["prepare", str(site), str(tmp / "out2")]), 1)
            self.assertEqual(len(summary["errors"]), 2)
            self.assertIn("big.json", summary["errors"][0])
            self.assertFalse((tmp / "out").exists())
            self.assertIn("::error::Cloudflare limit", out.getvalue())

    def test_the_worker_keeps_html_urls_and_has_no_script(self):
        text = (ROOT / "cloudflare" / "wrangler.jsonc").read_text(encoding="utf-8")
        body = json.loads("\n".join(line.split("//")[0] if line.strip().startswith("//") else line
                                    for line in text.splitlines()))
        self.assertEqual(body["name"], "radar")
        self.assertNotIn("main", body)
        self.assertEqual(body["assets"]["html_handling"], "none")
        self.assertNotIn("run_worker_first", body["assets"])

    def test_the_site_address_comes_from_one_config(self):
        config = json.loads((ROOT / "config" / "site.json").read_text(encoding="utf-8"))
        self.assertEqual(config["site_url"], "https://danielet087.github.io/game-trend-radar/")
        self.assertEqual(live.LIVE_SITE, config["site_url"])
        with mock.patch.dict("os.environ", {"LIVE_SITE_URL": "https://example.test/x"}):
            self.assertEqual(live.site_url(), "https://example.test/x/")
        watchdog = (ROOT / "scripts" / "radar-watchdog.cjs").read_text(encoding="utf-8")
        self.assertIn('require("../config/site.json").site_url', watchdog)
        deploy = (ROOT / ".github" / "workflows" / "pages-deploy.yml").read_text(encoding="utf-8")
        for use in ('"$SITE_URL/site-build.json', '"$LIVE_SITE_URL/data/twitch_plan.json', 'verify_pages_tree.py _site "$SITE_URL"'):
            self.assertIn(use, deploy)


if __name__ == "__main__":
    unittest.main()

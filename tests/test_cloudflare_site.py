import io
import json
import re
import shutil
import subprocess
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest import mock

from scripts import cloudflare_site as cloudflare
from scripts import live_site_data as live
from scripts import redirect_shell as shell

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
            self.assertEqual(summary["files"], 6)
            self.assertTrue((tmp / "out" / "game-trend-radar" / "index.html").is_file())
            self.assertTrue((tmp / "out" / "game-trend-radar" / "data" / "a.json").is_file())
            self.assertIn("/game-trend-radar/ /game-trend-radar/index.html 200",
                          (tmp / "out" / "_redirects").read_text(encoding="utf-8"))
            self.assertIn("immutable", (tmp / "out" / "_headers").read_text(encoding="utf-8"))

    def test_a_missing_page_answers_with_the_game_page_and_missing_data_with_next_to_nothing(self):
        with TemporaryDirectory() as temporary:
            tmp = Path(temporary)
            (tmp / "_site").mkdir()
            (tmp / "_site" / "game.html").write_text("<html>the game page", encoding="utf-8")
            cloudflare.prepare(tmp / "_site", tmp / "out")
            base = tmp / "out" / "game-trend-radar"
            self.assertEqual((base / "404.html").read_text(encoding="utf-8"), "<html>the game page")
            self.assertLessEqual((base / "data" / "404.html").stat().st_size, 1)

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

    def test_the_deploy_uses_the_locked_wrangler_and_pages_run_only_their_own_scripts(self):
        deploy = (ROOT / ".github" / "workflows" / "pages-deploy.yml").read_text(encoding="utf-8")
        self.assertNotIn("npx", deploy)
        self.assertIn("npm ci --ignore-scripts", deploy)
        lock = json.loads((ROOT / "cloudflare" / "package-lock.json").read_text(encoding="utf-8"))["packages"]
        for name, package in lock.items():
            if name:
                self.assertTrue(package["resolved"].startswith("https://registry.npmjs.org/") and package["integrity"], name)
        headers = (ROOT / "cloudflare" / "_headers").read_text(encoding="utf-8")
        self.assertIn("Content-Security-Policy: script-src 'self' https://static.cloudflareinsights.com/beacon.min.js; "
                      "worker-src 'self' blob:; object-src 'none';", headers)
        for page in ROOT.glob("*.html"):
            self.assertNotRegex(page.read_text(encoding="utf-8"), r"<script(?![^>]*\bsrc=)|\son\w+=", page.name)

    def test_the_worker_keeps_html_urls_and_has_no_script(self):
        text = (ROOT / "cloudflare" / "wrangler.jsonc").read_text(encoding="utf-8")
        body = json.loads("\n".join(line.split("//")[0] if line.strip().startswith("//") else line
                                    for line in text.splitlines()))
        self.assertEqual(body["name"], "radar")
        self.assertNotIn("main", body)
        self.assertEqual(body["assets"]["html_handling"], "none")
        self.assertEqual(body["assets"]["not_found_handling"], "404-page")
        self.assertNotIn("run_worker_first", body["assets"])

    def test_every_response_gets_security_headers_and_non_pages_get_noindex(self):
        headers = (ROOT / "cloudflare" / "_headers").read_text(encoding="utf-8")
        rules = [line for line in headers.splitlines() if line and not line.startswith((" ", "#"))]
        self.assertLessEqual(len(rules), 100)  # Workers' _headers limit
        everything = headers.split("\n/*\n")[1].split("\n\n")[0]
        for name in ("X-Content-Type-Options: nosniff", "X-Frame-Options: DENY", "frame-ancestors 'none'",
                     "Referrer-Policy:", "Permissions-Policy:"):
            self.assertIn(name, everything)
        for path in ("/game-trend-radar/data/*", "/game-trend-radar/site-data.json"):
            self.assertIn(f"{path}\n  X-Robots-Tag: noindex", headers)
        self.assertNotIn(".html\n  X-Robots-Tag", headers)
        self.assertNotIn("/game-trend-radar/assets/*\n  X-Robots-Tag", headers)

    def test_the_deploy_publishes_no_source_file(self):
        # Owner 2026-12-22: the judging rules and notes must not be readable on the site.
        deploy = (ROOT / ".github" / "workflows" / "pages-deploy.yml").read_text(encoding="utf-8")
        listed = re.compile(re.search(r"\| grep -E '([^']+)' > \"\$RUNNER_TEMP/public-files\.txt\"", deploy).group(1))
        self.assertIn('tar -x -C _site -T "$RUNNER_TEMP/public-files.txt"', deploy)
        self.assertNotIn("_site/scripts", deploy)
        self.assertNotIn("_site/cloudflare", deploy)
        tracked = subprocess.run(["git", "ls-files"], cwd=ROOT, check=True, capture_output=True, text=True).stdout.split("\n")
        public = [name for name in tracked if listed.search(name)]
        self.assertEqual({name.split("/")[0] for name in public if "/" in name} - {"data"}, {"assets"})
        self.assertEqual({name for name in public if "/" not in name and not name.endswith(".html")}, {"robots.txt"})
        # Everything a page asks for by itself is on the list.
        for page in ROOT.glob("*.html"):
            self.assertIn(page.name, public)
            for asset in re.findall(r"""(?:src|href)=["'](?:/game-trend-radar/|\./)?(assets/[^"'?#]+)""", page.read_text(encoding="utf-8")):
                self.assertIn(asset, public, page.name)

    def test_the_search_console_file_answers_under_the_base_and_at_the_root(self):
        name = "google37b4d852b223fac0.html"
        self.assertEqual((ROOT / name).read_text(encoding="utf-8").strip(), f"google-site-verification: {name}")
        self.assertIn(f"/{name} /game-trend-radar/{name} 200", (ROOT / "cloudflare" / "_redirects").read_text(encoding="utf-8"))
        self.assertNotIn(name, (ROOT / "cloudflare" / "_headers").read_text(encoding="utf-8"))

    def test_the_site_address_comes_from_one_config(self):
        config = json.loads((ROOT / "config" / "site.json").read_text(encoding="utf-8"))
        # Host move step 2 (2026-12-21): the Worker is the site; github.io keeps redirect pages.
        self.assertEqual(config["primary"], "cloudflare")
        self.assertEqual(config["site_url"], "https://radar.gametrend.workers.dev/game-trend-radar/")
        self.assertEqual(config["github_site_url"], "https://danielet087.github.io/game-trend-radar/")
        self.assertEqual(live.LIVE_SITE, config["site_url"])
        with mock.patch.dict("os.environ", {"LIVE_SITE_URL": "https://example.test/x"}):
            self.assertEqual(live.site_url(), "https://example.test/x/")
        watchdog = (ROOT / "scripts" / "radar-watchdog.cjs").read_text(encoding="utf-8")
        self.assertIn('require("../config/site.json").site_url', watchdog)
        deploy = (ROOT / ".github" / "workflows" / "pages-deploy.yml").read_text(encoding="utf-8")
        for use in ('"$SITE_URL/site-build.json', '"$LIVE_SITE_URL/data/$name.json', 'verify_pages_tree.py _site "$SITE_URL"'):
            self.assertIn(use, deploy)


    def test_the_deploy_puts_the_whole_site_on_the_worker_and_redirects_on_pages(self):
        deploy = (ROOT / ".github" / "workflows" / "pages-deploy.yml").read_text(encoding="utf-8")
        cloudflare = deploy[deploy.index("\n  cloudflare:"):]
        pages = deploy[deploy.index("\n  deploy:"):deploy.index("\n  cloudflare:")]
        # A Worker failure fails the deploy (only warns while GitHub Pages is primary again).
        self.assertIn("continue-on-error: ${{ needs.source.outputs.primary == 'github' }}", cloudflare)
        self.assertIn("name: site", cloudflare)
        # GitHub Pages waits for the Worker and gets the redirect pages.
        self.assertIn("needs: [source, build, cloudflare]", pages)
        self.assertIn("needs.cloudflare.result == 'success'", pages)
        self.assertIn("artifact_name: ${{ needs.source.outputs.primary == 'github' && 'site' || 'github-pages' }}", pages)
        self.assertIn("python3 scripts/redirect_shell.py _site _shell", deploy)
        # The 1 GB Pages limit only applies while Pages carries the whole site.
        self.assertEqual(deploy.count('if [ "$PRIMARY" = github ]; then\n            [ "$bytes" -lt 1000000000 ]'), 2)
        self.assertIn("default: cloudflare", deploy)


class RedirectShellTests(unittest.TestCase):
    def build(self, pages=("index.html", "game.html")):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        tmp = Path(temporary.name)
        (tmp / "_site").mkdir()
        for name in [*pages, "google0123.html"]:
            (tmp / "_site" / name).write_text("<html>", encoding="utf-8")
        names = shell.build(tmp / "_site", tmp / "out", "https://radar.gametrend.workers.dev/game-trend-radar/")
        return tmp / "out", names

    def test_one_page_per_site_page_plus_404_each_sending_visitors_and_settings_on(self):
        out, names = self.build()
        self.assertEqual(names, ["game.html", "index.html"])
        self.assertEqual(sorted(p.name for p in out.iterdir()), [".nojekyll", "404.html", "game.html", "index.html"])
        page = (out / "game.html").read_text(encoding="utf-8")
        self.assertIn('<link rel="canonical" href="https://radar.gametrend.workers.dev/game-trend-radar/game.html">', page)
        self.assertIn('<meta name="robots" content="noindex">', page)
        self.assertIn("location.replace(url.href)", page)
        self.assertIn("location.pathname.slice(18)", page)
        self.assertIn("location.search + location.hash", page)
        for key in shell.CARRIED:
            self.assertIn(key, page)
        self.assertIn('url.searchParams.set("radar_carry"', page)
        # Without JavaScript: a line and a link.
        self.assertIn('網站搬到新網址了：<a href="https://radar.gametrend.workers.dev/game-trend-radar/game.html">', page)
        self.assertIn('href="https://radar.gametrend.workers.dev/game-trend-radar/"', (out / "404.html").read_text(encoding="utf-8"))

    def run_redirect(self, href, stored=None):
        """Run the built page's script in node with a fake location and storage; return where it sends."""
        if shutil.which("node") is None:
            self.skipTest("node is not installed")
        out, _ = self.build()
        script = (out / "404.html").read_text(encoding="utf-8").split("<script>")[1].split("</script>")[0]
        harness = (
            "var replaced = null; var location = Object.assign(new URL(%s), {replace: function (u) { replaced = u; }});"
            "var items = %s; var localStorage = {getItem: function (k) { return k in items ? items[k] : null; }};"
            "%s\nprocess.stdout.write(String(replaced));"
        ) % (json.dumps(href), json.dumps(stored or {}), script)
        return subprocess.run(["node", "-e", harness], capture_output=True, text=True, check=True).stdout

    def test_the_redirect_never_leaves_the_new_address(self):
        # Security fix 2026-12-21: these paths used to send visitors (and their settings) away or run javascript:.
        home = "https://radar.gametrend.workers.dev/game-trend-radar/"
        old = "https://danielet087.github.io/game-trend-radar/"
        for path in ["//example.org", "///example.org", "javascript:alert(document.domain)//", "https:example.org"]:
            sent = self.run_redirect(old + path, {"game-trend-radar:saved:v1": '["1"]'})
            self.assertTrue(sent.startswith(home), (path, sent))
        # A link's own radar_carry is dropped; nothing saved means nothing carried.
        self.assertEqual(self.run_redirect(old + "?radar_carry=%7B%7D&x=1"), home + "?x=1")
        # Ordinary pages keep their path, query and #fragment, and carry the saved settings.
        sent = self.run_redirect(old + "game.html?appid=123#x", {"game-trend-radar:saved:v1": '["1"]'})
        self.assertTrue(sent.startswith(home + "game.html?appid=123&radar_carry="), sent)
        self.assertTrue(sent.endswith("#x"))

    def test_settings_are_taken_in_only_from_the_old_address(self):
        carry = (ROOT / "src" / "app" / "carry-settings.ts").read_text(encoding="utf-8")
        old = json.loads((ROOT / "config" / "site.json").read_text(encoding="utf-8"))["github_site_url"]
        origin = "https://" + old.split("/")[2]
        self.assertIn(f"const OLD_ORIGIN = '{origin}';", carry)
        page = (self.build()[0] / "index.html").read_text(encoding="utf-8")
        self.assertIn('<meta name="referrer" content="origin">', page)

    def test_the_carried_keys_match_the_new_site(self):
        carry = (ROOT / "src" / "app" / "carry-settings.ts").read_text(encoding="utf-8")
        for key in shell.CARRIED:
            self.assertIn(f"'{key}'", carry)
        self.assertIn("radar_carry", carry)

    def test_it_never_points_the_redirect_at_github_pages(self):
        with TemporaryDirectory() as temporary:
            config = Path(temporary) / "site.json"
            config.write_text(json.dumps({"site_url": "https://danielet087.github.io/game-trend-radar/"}), encoding="utf-8")
            with self.assertRaises(SystemExit):
                shell.target_url(config)
        self.assertEqual(shell.target_url(), "https://radar.gametrend.workers.dev/game-trend-radar/")


if __name__ == "__main__":
    unittest.main()

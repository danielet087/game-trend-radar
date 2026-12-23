import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { basename, resolve } from 'node:path';
import { ruleModules } from './scripts/rule-modules.mjs';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const pages = ['index', 'games', 'upcoming', 'released', 'saved', 'date', 'explore', 'game', 'growth', 'analysis', 'twitch', 'stream-planning', 'twitch-game', 'scheduler', 'discover'];
const root = resolve(import.meta.dirname, 'src/pages');
// The deploy puts the real data into the published site, so a build needs data
// only for preview and tests. RADAR_SITE_DATA picks the folder (the tests use
// the fixed set in tests/fixtures/site-data); otherwise data/ when present.
const fixtures = 'tests/fixtures/site-data';
const siteData = () => resolve(import.meta.dirname, process.env.RADAR_SITE_DATA ||
  (existsSync(resolve(import.meta.dirname, 'data')) ? 'data' : fixtures));

// The search and sharing tags, from each page's own title and description.
// These pages show something else for each parameter: their script sets the canonical.
const byParameter = ['game', 'date', 'twitch-game'];
const siteURL = JSON.parse(readFileSync(resolve(import.meta.dirname, 'config/site.json'), 'utf8')).site_url;
// The picture a shared link carries, 1200 x 630. Apps keep a copy by its address: a new picture needs a new name.
const pictures = { site: '一支簡化的遊戲手把：左邊十字鍵，中間寫新作發售雷達，右邊的圓按鈕是藍色雷達', stream: '一支簡化的遊戲手把：左邊十字鍵，中間寫開台、選題，右邊是紅色圓按鈕' };
function seoTags(html, { filename }) {
  const page = basename(filename, '.html');
  const title = /<title>([^<]+)<\/title>/.exec(html)?.[1];
  const description = /<meta\s+name="description"\s+content="([^"]+)"/.exec(html)?.[1];
  if (!title || !description) return html; // The redirect pages carry their own canonical.
  const url = siteURL + (page === 'index' ? '' : `${page}.html`);
  const og = { type: 'website', site_name: '新作發售雷達', locale: 'zh_TW', title, description };
  if (!byParameter.includes(page)) og.url = url;
  const picture = ['stream-planning', 'twitch-game'].includes(page) ? 'stream' : 'site';
  Object.assign(og, { image: `${siteURL}assets/share-${picture}.png`, 'image:width': 1200, 'image:height': 630, 'image:alt': pictures[picture] });
  const tags = ['<!--seo-->',
    ...(og.url ? [`<link rel="canonical" href="${url}" />`] : []),
    ...Object.entries(og).map(([key, value]) => `<meta property="og:${key}" content="${value}" />`),
    '<meta name="twitter:card" content="summary_large_image" />', '<!--/seo-->'];
  return html.replace('</title>', () => `</title>\n    ${tags.join('\n    ')}`);
}

// The icon in search results and on a phone's home screen, with the short name under it. The
// manifest names no start page on purpose: the icon then opens the page it was added from.
const homeScreen = html => html.replace(/<link rel="icon" id="siteFavicon"[^>]*>/, `<link rel="icon" id="siteFavicon" type="image/svg+xml" href="./assets/radar-mark.svg" />
    <link rel="apple-touch-icon" href="./assets/icon-180.png" />
    <link rel="manifest" href="./assets/site.webmanifest" />
    <meta name="apple-mobile-web-app-title" content="新作雷達" />`);

// The deploy writes each listed game's own page (scripts/seo_pages.py); here every one is the game page itself.
const ownPages = server => server.middlewares.use((req, _res, next) => {
  req.url = req.url.replace(/^(\/game-trend-radar\/game)-(?:igdb-)?\d+(?=\.html(?:$|\?))/, '$1');
  next();
});

export default defineConfig({
  root,
  base: '/game-trend-radar/',
  plugins: [
    vue(),
    {
      // The rules stay in the deploy; a page that would bring one to the browser stops the build.
      name: 'no-rules-in-pages',
      generateBundle(_options, bundle) {
        const found = Object.values(bundle).flatMap(file => file.type === 'chunk' ? ruleModules(file.moduleIds) : []);
        if (found.length) this.error(`A page loads judging rules: ${[...new Set(found)].join(', ')} (scripts/rule-modules.mjs)`);
      }
    },
    { name: 'seo-tags', transformIndexHtml: { order: 'pre', handler: seoTags } },
    { name: 'home-screen', transformIndexHtml: { order: 'post', handler: homeScreen } },
    {
      name: 'public-data-snapshot',
      closeBundle() {
        const output = resolve(import.meta.dirname, 'dist');
        mkdirSync(output, { recursive: true });
        if (existsSync(siteData())) cpSync(siteData(), resolve(output, 'data'), { recursive: true });
        writeFileSync(resolve(output, '.nojekyll'), '');
        // The deploy takes these straight from the repository; a preview shows them too.
        const own = resolve(import.meta.dirname, 'assets');
        cpSync(own, resolve(output, 'assets'), { recursive: true, filter: file => file !== resolve(own, 'app') });
      },
      configureServer(server) {
        ownPages(server);
        // Data stays at its existing publication path, outside the source tree.
        server.middlewares.use('/game-trend-radar/data', async (req, res, next) => {
          const { default: sirv } = await import('sirv');
          sirv(siteData(), { dev: true })(req, res, next);
        });
      },
      configurePreviewServer(server) {
        ownPages(server);
        // A preview serves the chosen data folder, whatever the build copied.
        if (!process.env.RADAR_SITE_DATA) return;
        server.middlewares.use('/game-trend-radar/data', async (req, res, next) => {
          const { default: sirv } = await import('sirv');
          sirv(siteData(), { dev: true })(req, res, next);
        });
      }
    }
  ],
  build: {
    outDir: resolve(import.meta.dirname, 'dist'),
    emptyOutDir: true,
    assetsDir: 'assets/app',
    sourcemap: false,
    rolldownOptions: {
      input: Object.fromEntries(pages.map(page => [page, resolve(root, page + '.html')]))
    }
  }
});

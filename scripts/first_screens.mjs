// Writes each page's first screen into its built HTML, so a page opens with its
// content instead of an empty frame that fills in once the data files are read.
//
// usage: node scripts/first_screens.mjs SITE_DIR
//        node scripts/first_screens.mjs --list
//   SITE_DIR is the assembled site: pages, assets/, data/ and the games' own pages
//   (scripts/seo_pages.py). Runs at deploy after those steps, in the machine's own
//   Chrome (CHROME_PATH, or google-chrome), without npm packages. --list names the
//   committed pages it changes (pages-deploy.yml does not compare those).
//
// The site's own scripts draw every page here, so no page is written twice in code.
// In the browser they take the same places over (src/shared/first-screen.js). A page
// that cannot be drawn keeps its plain HTML and fills in as it did before.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { channelOf } from '../src/features/twitch/my-channel.js';

const BASE = '/game-trend-radar/';
/** Page → what must be there before its picture is taken. */
const PAGES = {
  'index.html': '.home-hero-slide img', 'games.html': '#gamesGrid .game-card', 'upcoming.html': '#gamesGrid .game-card',
  'released.html': '#gamesGrid .game-card', 'explore.html': '#gamesGrid .game-card', 'saved.html': '#gamesGrid .empty-state',
  'growth.html': '.growth-row', 'analysis.html': '#comparisonPrompt', 'stream-planning.html': '#streamTrendResults .tw-plan-card',
};
/** Pages that show something else for each address or visitor: only the bar at the top and the foot are written in. */
const FRAMES = ['date.html', 'game.html', 'twitch-game.html'];
const GAME_PAGE = /^game-(?:igdb-)?\d+\.html$/;
const TABS = 3, GAMES_AT_ONCE = 40, PAGE_TIMEOUT = 20_000;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };

/* The functions up to 「Back in Node」 run in the page. */

/** Waits until the page says its content stands (`whole`) and nothing has moved for a while. */
const settled = (selector, whole, limit) => new Promise((resolve, reject) => {
  let timer;
  const look = () => {
    clearTimeout(timer);
    if ((!whole || document.documentElement?.dataset.contentReady) && document.querySelector(selector)) timer = setTimeout(() => { observer.disconnect(); resolve(true); }, 350);
  };
  const observer = new MutationObserver(look);
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  look();
  setTimeout(() => { observer.disconnect(); reject(new Error('the page did not settle')); }, limit);
});

const plainPage = async file => new DOMParser().parseFromString(await (await fetch(file)).text(), 'text/html');

/** Leaves the first screen; what lies below it, and closed dialogs, go back to the plain page's. */
const trim = (root, plain) => {
  for (const element of root.querySelectorAll('dialog, .game-summary, .home-calendar, #detailPage > section:not(.game-hero, #gameNews, #gameStory, #gameVersions)')) {
    const own = element.id && plain.querySelector(`#${element.id}`);
    if (!own) { element.remove(); continue; }
    const kept = own.cloneNode(true);
    // On a phone the month's name and buttons reach the first screen; the days below them do not.
    for (const id of ['monthLabel', 'monthTabs']) { const live = element.querySelector(`#${id}`), place = kept.querySelector(`#${id}`); if (live && place) place.replaceWith(live.cloneNode(true)); }
    element.replaceWith(kept);
  }
  root.querySelectorAll(':is(#gamesGrid, #growthRows) > :nth-child(n+13), .home-hero-slide[hidden], .tag-sheet-list > *').forEach(element => element.remove());
  // 近期新作 opens scrolled to today, which markup cannot say: the days out of sight go, and the first one kept is moved left instead.
  const strip = document.querySelector('.releases-scroller'), copy = root.querySelector('.releases-scroller');
  if (strip && copy) {
    const box = strip.getBoundingClientRect(), start = box.left + parseFloat(getComputedStyle(strip).paddingLeft), days = [...strip.children];
    const seen = days.map(day => { const { left, right } = day.getBoundingClientRect(); return right > box.left && left < box.right + 400; }), first = seen.indexOf(true);
    [...copy.children].forEach((day, index) => { if (!seen[index]) day.remove(); else if (index === first) day.style.marginLeft = `${Math.round(days[index].getBoundingClientRect().left - start)}px`; });
  }
  let cards = 0; // 開台選題's groups, until there are cards for a tall screen.
  root.querySelectorAll('#streamTrendResults > *').forEach(group => { if (cards >= 12) group.remove(); cards += group.querySelectorAll('.tw-plan-card').length; });
  root.querySelector('#gameDock')?.classList.remove('is-visible'); // Shown once the title has scrolled away.
  root.querySelectorAll('.cover-placeholder').forEach(element => { element.hidden = false; }); // Shown until the picture is in.
  root.querySelectorAll('img').forEach((image, index) => { image.decoding = 'sync'; if (index < 14) image.loading = 'eager'; });
  return root.innerHTML;
};

/** The page as a first visitor sees it. */
const picture = async file => {
  const frame = { header: document.querySelector('#siteHeader').innerHTML, footer: document.querySelector('#siteFooter').innerHTML };
  // What the fields show is not in the markup by itself.
  for (const option of document.querySelectorAll('main option')) option.toggleAttribute('selected', option.selected);
  for (const field of document.querySelectorAll('main input[type="date"]')) field.setAttribute('value', field.value);
  return { ...frame, main: trim(document.querySelector('main').cloneNode(true), await plainPage(file)),
    data: { ...document.body.dataset } };
};

/** Draws many games' own pages one after the other in one open page: the big files are read and worked out once. */
const gamePictures = async files => {
  const { RadarStorage: storage, RadarData: data, RadarDiscovery: discovery, initGameDetail } = window;
  if (!window.sharedGameData) {
    const [sources, nintendo] = await Promise.all([storage.loadSources(), storage.loadNintendo()]), read = new Map();
    const { catalog, preview, references, followers } = sources;
    const list = discovery.enrich(data.datasets(catalog, preview, nintendo, references, followers), catalog, preview, references);
    const once = (key, load) => { if (!read.has(key)) read.set(key, load()); return read.get(key); };
    window.sharedGameData = { body: { ...document.body.dataset },
      data: { ...data, datasets: () => list },
      discovery: { ...discovery, enrich: value => value === list ? list : discovery.enrich(value, catalog, preview, references) },
      storage: { ...storage, loadSources: async () => sources, loadNintendo: async () => nintendo,
        loadStoreFacts: () => once('store', () => storage.loadStoreFacts()), readJSON: (path, ...rest) => once(path, () => storage.readJSON(path, ...rest)) } };
  }
  const { body, ...shared } = window.sharedGameData, main = document.querySelector('main'), drawn = {};
  for (const file of files) {
    const plain = await plainPage(file), page = new URL(file, location.href);
    main.innerHTML = plain.querySelector('main').innerHTML;
    for (const key of Object.keys(document.body.dataset)) if (!(key in body) || key.startsWith('twitch')) delete document.body.dataset[key];
    document.documentElement.dataset.firstScreen = '1'; // Drawn once, when all its files are in.
    const game = initGameDetail({ ...shared, location: { href: page.href, pathname: page.pathname, search: '', replace() {} } });
    await game.ready;
    // The two pictures of the first screen say in the markup that they loaded.
    for (let turn = 0; turn < 100 && document.querySelector('#gameHeroImage[src][hidden], #gameCover:not([hidden]):disabled'); turn++) await new Promise(resolve => setTimeout(resolve, 5));
    if (!document.querySelector('#detailPage').hidden) drawn[file] = { main: trim(main.cloneNode(true), plain), data: { ...document.body.dataset },
      day: document.querySelector('#gameHeroDate').textContent.replaceAll('.', '-') };
    game.destroy();
  }
  return drawn;
};

/**
 * Runs in every visitor's browser before the first paint, as a file of its own (the site allows
 * no inline scripts). What was written in is what a first visitor sees at the page's plain
 * address, so it steps aside where this visitor's page differs (styles/loading.css).
 * `drawn` is the 我的台 the pages were drawn for, as my-channel.js stores it.
 */
export const beforePaint = drawn => {
  const root = document.documentElement, query = new URLSearchParams(location.search), page = location.pathname.split('/').pop();
  if (!root.dataset.firstScreen) return;
  let saved = [], channel = null, kept = {};
  try {
    channel = localStorage.getItem('game-trend-radar:my-channel:v1');
    kept = JSON.parse(localStorage.getItem('game-trend-radar:settings:v1')) || kept;
    saved = JSON.parse(localStorage.getItem('game-trend-radar:saved:v1')) || [];
  } catch { /* No storage: nothing set or saved. */ }
  // A language or platforms kept on this device: the lists were drawn without them.
  const asked = kept.language || kept.platforms?.length, list = ['games.html', 'upcoming.html', 'released.html', 'explore.html'].includes(page);
  const game = 'firstDay' in root.dataset, plan = page === 'stream-planning.html', own = [];
  const other = page === 'saved.html' ? saved.length : !game && (query.size || (list && asked));
  if (page === 'saved.html') root.style.setProperty('--saved-rows', Math.ceil(Math.min(saved.length, 12) / 4));
  if (other) root.dataset.firstScreen = 'off';
  // A game's own page: another of its release days changes the day's box only.
  if (game && query.has('date') && query.get('date') !== root.dataset.firstDay) root.dataset.otherDay = '';
  // 我的台 is set: nothing asks for it. Another one than the drawn, one region only or 我的條件: what goes by it waits, the rest stands.
  if (channel && (game || plan)) own.push('set', ...(other || channel === drawn ? [] : ['channel']));
  if (plan && (kept.region ?? 'both') !== 'both') own.push('region');
  if (list && asked) own.push('terms');
  if (plan && (asked || kept.price)) own.push('terms', ...(kept.language || kept.price ? ['unsure'] : []));
  if (own.length) root.dataset.own = own.join(' ');
};

/* Back in Node. */

const attribute = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const kebab = key => key.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());

/** The page's HTML with its bar and foot, and its first screen when `main` is given. */
export function withFirstScreen(html, { header, footer, main, data, day }, script) {
  const parts = [[/<div id="siteHeader"><\/div>/, () => `<div id="siteHeader">${header}</div>`],
    [/<div id="siteFooter"><\/div>/, () => `<div id="siteFooter">${footer}</div>`]];
  if (main) parts.push([/<html\b/, () => `<html data-first-screen="1"${day === undefined ? '' : ` data-first-day="${attribute(day)}"`}`],
    // The browser paints once the whole page is read, not its upper half first.
    [/<\/head>/, () => `<link rel="expect" href="#siteFooter" blocking="render" /><script src="${script}"></script></head>`],
    [/(<main\b[^>]*>)[\s\S]*(<\/main>)/, (_, open, close) => open + main + close],
    [/<body\b([^>]*)>/, (_, own) => `<body${own}${Object.entries(data).filter(([key]) => !own.includes(`data-${kebab(key)}=`))
      .map(([key, value]) => ` data-${kebab(key)}="${attribute(value)}"`).join('')}>`]);
  for (const [place, fill] of parts) {
    if (!place.test(html)) throw new Error(`no place for ${place}`);
    html = html.replace(place, fill);
  }
  return html;
}

function serve(dir) {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    const file = join(dir, path.startsWith(BASE) ? path.slice(BASE.length) || 'index.html' : 'missing');
    try {
      if (!statSync(file).isFile()) throw new Error('not a file');
      response.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(readFileSync(file));
    } catch { response.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

/** A plain picture in place of an outside one: only that it loaded, and its shape, matter here. */
function standIn(width, height) {
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = data => { let c = 0xffffffff; for (const byte of data) c = table[(c ^ byte) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 1; // One bit, greyscale.
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height))), chunk('IEND', Buffer.alloc(0))]).toString('base64');
}
/** IGDB's portrait covers, Steam's headers, and its capsules for everything else (src/shared/artwork.js artShape). */
const PICTURES = [[/\/t_cover/, standIn(264, 352)], [/\/header/, standIn(460, 215)], [/./, standIn(616, 353)]];

async function openBrowser(init, flags = process.getuid?.() === 0 ? ['--no-sandbox'] : []) {
  const profile = mkdtempSync(join(tmpdir(), 'first-screens-'));
  const chrome = spawn(process.env.CHROME_PATH || 'google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--lang=zh-TW', '--no-first-run', '--hide-scrollbars', '--disable-background-networking', '--disable-component-update', '--disable-extensions',
    '--disable-sync', ...flags, 'about:blank'],
  { env: { ...process.env, TZ: 'Asia/Taipei' }, stdio: ['ignore', 'ignore', 'pipe'] });
  const clean = async () => {
    if (chrome.exitCode === null && chrome.kill()) await new Promise(resolve => chrome.once('exit', resolve));
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Left in the temporary folder. */ }
  };
  const address = await new Promise((resolve, reject) => {
    let text = '';
    const fail = () => reject(new Error('Chrome did not start')), timer = setTimeout(fail, 20_000);
    chrome.on('error', fail).on('exit', fail);
    chrome.stderr.on('data', data => {
      const found = /ws:\/\/\S+/.exec(text += data);
      if (found) { clearTimeout(timer); resolve(found[0]); }
    });
  }).catch(async error => { await clean(); throw error; });
  const socket = new WebSocket(address), open = new Map(), paused = new Map();
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Chrome refused the connection')); });
  let id = 0;
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) { if (message.method === 'Fetch.requestPaused') paused.get(message.sessionId)?.(message.params); return; }
    const { resolve, reject } = open.get(message.id);
    open.delete(message.id);
    if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    open.set(++id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  return {
    /** A tab with its own storage: a first visitor. */
    async newTab() {
      const { browserContextId } = await send('Target.createBrowserContext');
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const tell = (method, params) => send(method, params, sessionId);
      // Nothing outside is read: pictures get a stand-in, fonts and videos nothing. The site itself is on http here.
      paused.set(sessionId, ({ requestId, request, resourceType }) => (resourceType === 'Image'
        ? tell('Fetch.fulfillRequest', { requestId, responseCode: 200, responseHeaders: [{ name: 'content-type', value: 'image/png' }], body: PICTURES.find(([place]) => place.test(request.url))[1] })
        : tell('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })).catch(() => {}));
      await tell('Page.enable');
      await tell('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] });
      await tell('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      if (init) await tell('Page.addScriptToEvaluateOnNewDocument', { source: init });
      return {
        goto: url => tell('Page.navigate', { url }),
        async run(task, ...values) {
          const { result, exceptionDetails } = await tell('Runtime.evaluate', { awaitPromise: true, returnByValue: true,
            expression: `(() => { const plainPage = ${plainPage}, trim = ${trim}; return (${task})(${values.map(value => JSON.stringify(value)).join(',')}); })()` });
          if (exceptionDetails) throw new Error((exceptionDetails.exception?.description || exceptionDetails.text).split('\n')[0]);
          return result.value;
        },
        close: () => send('Target.closeTarget', { targetId }),
      };
    },
    close() { socket.close(); return clean(); },
  };
}

/** Writes the first screens into the site at `dir`. `init` is a script each page runs first (the tests' clock). */
export async function firstScreens(dir, { init = '' } = {}) {
  const files = readdirSync(dir), pages = [...Object.keys(PAGES), ...FRAMES].filter(file => files.includes(file)), games = files.filter(file => GAME_PAGE.test(file));
  const screens = [], written = [], failed = [];
  const server = await serve(dir), site = `http://127.0.0.1:${server.address().port}${BASE}`;
  try {
    // Some machines give Chrome no sandbox; only this site's own pages are opened here.
    const browser = await openBrowser(init).catch(() => openBrowser(init, ['--no-sandbox']));
    try {
      const draw = async (tab, file) => {
        const whole = !FRAMES.includes(file);
        await tab.goto(site + file);
        await tab.run(settled, PAGES[file] || (whole ? '#gameTitle' : '.site-header'), whole, PAGE_TIMEOUT);
        const screen = await tab.run(picture, file);
        return whole ? screen : { header: screen.header, footer: screen.footer };
      };
      await Promise.all(Array.from({ length: TABS }, async () => {
        while (pages.length) {
          const file = pages.shift(), tab = await browser.newTab();
          try { screens.push([file, await draw(tab, file)]); } catch (error) { failed.push(`${file}: ${error.message}`); }
          await tab.close();
        }
        const tab = await browser.newTab();
        let shared = null; // The bar and the foot, the same on every game's page.
        while (games.length) {
          const batch = games.splice(0, GAMES_AT_ONCE);
          try {
            shared ??= await draw(tab, batch[0]);
            const drawn = await tab.run(gamePictures, batch);
            for (const file of batch) if (drawn[file]) screens.push([file, { ...shared, ...drawn[file] }]); else failed.push(`${file}: not drawn`);
          } catch (error) { failed.push(`${batch.length} games' pages from ${batch[0]}: ${error.message}`); shared = null; }
        }
      }));
    } finally { await browser.close(); }
  } finally { server.close(); }
  // Written only now, so every page above was drawn from the plain files. The script's name changes with it: kept a year.
  const source = `(${beforePaint})(${JSON.stringify(JSON.stringify(channelOf()))});\n`, script = `assets/app/first-${createHash('sha256').update(source).digest('hex').slice(0, 8)}.js`;
  writeFileSync(join(dir, script), source);
  for (const [file, screen] of screens) try {
    writeFileSync(join(dir, file), withFirstScreen(readFileSync(join(dir, file), 'utf8'), screen, BASE + script));
    written.push(file);
  } catch (error) { failed.push(`${file}: ${error.message}`); }
  return { written, failed };
}

async function main([dir]) {
  if (!dir) { console.error('usage: node scripts/first_screens.mjs SITE_DIR | --list'); return 2; }
  if (dir === '--list') { console.log([...Object.keys(PAGES), ...FRAMES].join('\n')); return 0; }
  const { written, failed } = await firstScreens(dir);
  console.log(`First screens: ${written.length} pages in ${Math.round(performance.now() / 1000)} s`);
  for (const line of failed.slice(0, 20)) console.log(`::warning::First screen left out, ${line}`);
  if (failed.length > 20) console.log(`::warning::…and ${failed.length - 20} more`);
  return written.length ? 0 : 1;
}
if (process.argv[1] === fileURLToPath(import.meta.url))
  main(process.argv.slice(2)).catch(error => { console.error(error.message); return 1; }).then(code => process.exit(code));

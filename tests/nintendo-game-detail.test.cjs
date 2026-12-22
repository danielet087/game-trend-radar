const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const D = require('../src/domain/index.mjs').RadarData;
const R = require('../src/features/discovery/index.js').RadarDiscovery;
const { FakeElement: Element, createDocument, vueGlobals } = require('./support/fake-dom.cjs');
const { bundle } = require('./support/bundle.cjs');
const html = readFileSync(join(__dirname, '..', 'game.html'), 'utf8');
// The shipped detail page (src/features/detail), bundled once and run as a fresh page per display.
const profile = bundle('src/features/detail/index.js', 'RadarDetail');

function sample(overrides = {}) {
  return {
    schema_version: 1, generated_at: '2026-10-03T15:56:37Z',
    games: [{ id: 'igdb:366896', igdb_id: 366896, name_en: "Fire Emblem: Fortune's Weave", hypes: 45,
      platforms: [{ id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
      known_platforms: [{ id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
      platform_data_complete: true,
      exclusivity: { status: 'confirmed', platform: 'NS2', source: 'Nintendo', url: 'https://www.nintendo.com/us/store/products/fire-emblem-fortunes-weave-switch-2/' },
      releases: [{ date: '2027-01-15', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
      url: 'https://www.igdb.com/games/fire-emblem-fortunes-weave',
      nintendo_url: 'https://www.nintendo.com/us/store/products/fire-emblem-fortunes-weave-switch-2/',
      sexual_content_screened: true, checked_at: '2026-10-03T15:56:37Z', ...overrides }],
  };
}
async function display(search, nintendo = sample(), catalog = null, stored = [], options = {}) {
  const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(match => {
    const element = new Element(); element.id = match[1]; return [match[1], element];
  }));
  for (const id of ['gameSave', 'gameSaveMobile']) {
    const label = new Element('span'); label.setAttribute('data-save-label', ''); elements.get(id).append(label);
  }
  const storage = new Map([['game-trend-radar:saved:v1', JSON.stringify(stored)]]);
  const savedCount = new Element('span');
  const calls = { steam: 0, nintendo: 0, sources: 0 };
  const document = createDocument({
    getElementById: id => elements.get(id) || null,
    querySelectorAll: selector => selector === '[data-game-save]' ? [elements.get('gameSave'), elements.get('gameSaveMobile')]
      : selector === '[data-game-steam]' ? [elements.get('gameSteam'), elements.get('gameSteamMobile')]
      : selector === '[data-saved-count]' ? [savedCount]
      : [],
    dispatchEvent() { return true; },
  });
  const localStorage = { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value) };
  const sessionStorage = { getItem: () => null, setItem() {} };
  const location = { search, origin: 'https://example.test', href: `https://example.test/game.html${search}`,
    ...(options.location || {}) };
  const window = { localStorage, sessionStorage, location, addEventListener() {}, removeEventListener() {},
    ...(options.window || {}) };
  const radarStorage = {
    loadNintendo: async () => {
      calls.nintendo++;
      if (options.nintendoFailure) throw new Error('Nintendo data unavailable');
      if (options.nintendoPending) return options.nintendoPending;
      return nintendo;
    },
    loadSources: async () => { calls.sources++; return { catalog, preview: null, references: options.references || null }; },
    loadGame: async () => { calls.steam++; return catalog?.games?.[0] || null; },
    readJSON: async () => null,
  };
  const context = vm.createContext({
    document, window, location, localStorage, sessionStorage, URL, URLSearchParams, Intl, Date, Number, Set, Map,
    setTimeout: () => 0, clearTimeout() {}, queueMicrotask, console: { error() {}, warn() {} },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    ...vueGlobals,
  });
  vm.runInContext(await profile, context);
  context.RadarDetail.initGameDetail({
    document, window, location, data: { ...D, todayInTaipei: () => '2026-10-04' }, today: '2026-10-04',
    storage: radarStorage, discovery: R, ...(options.now ? { now: () => Date.parse(options.now) } : {}),
    artwork: { load: (_img, _game, callbacks = {}) => callbacks.onExhausted?.() },
  });
  for (let turn = 0; turn < 10; turn++) await new Promise(resolve => setImmediate(resolve));
  return { elements, document, calls, storage, savedCount };
}

// 平台版本: one row per tracked platform, and one collapsed list of every source.
const versionRows = e => e.get('gameVersionRows').children;
const versionDates = e => versionRows(e).map(row => [row.dataset.platform, row.dataset.date]);
const versionRow = (e, code) => versionRows(e).find(row => row.dataset.platform === code);
const versionCell = (row, name) => row.children.find(cell => cell.classList.contains(`game-version-${name}`));
// A row's tag: [its leaf color, its words] (2026-12-06 21:36).
const rowTag = (e, code) => {
  const tag = versionCell(versionRow(e, code), 'dates').children[0].children.find(part => part.classList.contains('game-version-tag'));
  return tag && [tag.className.replace('game-version-tag is-', ''), tag.textContent];
};
const languageChips = row => versionCell(row, 'languages').children[0].children.map(chip => chip.textContent);
const shopLink = (e, code) => versionCell(versionRow(e, code), 'store').children[0];
const titleChips = e => e.get('gamePlatforms').children.map(chip => chip.textContent);
const pageText = e => ['gameHeroLabel', 'gameHeroNote', 'gamePlatforms', 'gameVersionRows']
  .map(id => e.get(id).textContent).join(' ');

test('Nintendo detail uses its own public source, hypes and verified native exclusive label', async () => {
  const { elements: e, document, calls } = await display('?igdb=366896&date=2027-01-15');
  assert.deepEqual(versionDates(e), [['NS2', '2027-01-15']]);
  assert.equal(calls.steam, 0);
  assert.equal(calls.nintendo, 1);
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameFollowers').textContent, '45');
  assert.equal(e.get('gameInterestCaption').textContent, 'IGDB hypes · 發售前關注數');
  assert.equal(e.get('gameAppId').textContent, 'IGDB ID：366896');
  for (const removed of ['gameCompare', 'gameTagPreview', 'heroTags', 'gameJump', 'gameReleaseDates', 'gamePlatformDates',
    'gamePlatformSupport', 'gameLanguageContent', 'gameState', 'gameArt']) {
    assert.equal(e.has(removed), false);
  }
  // The title card: one date, the release state and the official exclusive label.
  assert.deepEqual(titleChips(e), ['即將上市', 'NS2 獨佔']);
  // An IGDB worldwide day is named as such, never as Taiwan time.
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・全球時間（IGDB）');
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gameHeroWeekday').textContent, '（五）');
  assert.equal(e.get('gameHeroCountdown').textContent, '還有約 103 天');
  assert.equal(e.get('gameHeroNote').textContent, '台灣上市日待確認');
  assert.equal(e.get('gameHeroOthers').hidden, true);
  // 平台版本: the NS2 row, and where its date and (missing) languages come from.
  const ns2 = versionRow(e, 'NS2');
  assert.equal(ns2.dataset.selected, 'true');
  assert.equal(versionCell(ns2, 'platform').textContent, 'NS2 獨佔Nintendo Switch 2 版');
  assert.equal(versionCell(ns2, 'dates').textContent, '2027/01/15（五）全球時間 還有約 103 天');
  assert.deepEqual(languageChips(ns2), ['語言待確認']);
  // One store too: the buy button scrolls to 平台版本 (2026-12-06, the owner:
  // 「只有單一平台的這個按鈕都改成 選擇平台購買」); its row opens the shop.
  assert.equal(e.get('gameSteam').href, '#gameVersions');
  assert.equal(e.get('gameSteam').textContent, '選擇平台購買↓');
  assert.match(shopLink(e, 'NS2').href, /^https:\/\/www\.nintendo\.com\//);
  assert.equal(document.body.dataset.gameSource, 'nintendo');
});

test('Nintendo date route selects the requested native-platform release and saves a stable IGDB identity', async () => {
  const payload = sample({
    platforms: [{ id: 130, code: 'NS', name: 'Nintendo Switch' }, { id: 508, code: 'NS2', name: 'Nintendo Switch 2' }],
    exclusivity: { status: 'multi_platform' },
    releases: [{ date: '2027-01-15', platform: 'NS', precision: 'day', region: 'japan', source: 'IGDB' },
      { date: '2027-03-19', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
  });
  const { elements: e, storage } = await display('?igdb=366896&date=2027-03-19', payload, null, [632950]);
  assert.equal(e.get('gameHeroDate').textContent, '2027.03.19');
  assert.equal(e.get('gameHeroLabel').textContent, 'Nintendo Switch 2 版發售・全球時間（IGDB）');
  // The NS version's own day is listed under the big date, so it is never read as this day.
  assert.equal(e.get('gameHeroOthers').hidden, false);
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent),
    ['NS 版2027.01.15（五）日本時間 還有約 103 天']);
  assert.deepEqual(titleChips(e), ['即將上市', 'NS', 'NS2']);
  assert.deepEqual(versionDates(e), [['NS', '2027-01-15'], ['NS2', '2027-03-19']]);
  assert.equal(versionRow(e, 'NS2').dataset.selected, 'true');
  assert.equal(versionRow(e, 'NS').dataset.selected, undefined);
  // The other version counts down to its own date.
  assert.equal(versionCell(versionRow(e, 'NS'), 'dates').textContent, '2027/01/15（五）日本時間 還有約 103 天');
  e.get('gameSave').listeners.click({ currentTarget: e.get('gameSave') });
  assert.deepEqual(JSON.parse(storage.get('game-trend-radar:saved:v1')), [632950, 'igdb:366896']);
  assert.equal(e.get('gameSave').attributes['aria-pressed'], 'true');
});

test('invalid IGDB ID or date does not fall through to a Steam request', async () => {
  for (const search of ['?igdb=0&appid=632950', '?igdb=366896&date=2027-02-30']) {
    const { elements: e, calls } = await display(search);
    assert.deepEqual(calls, { steam: 0, nintendo: 0, sources: 0 });
    assert.equal(e.get('detailPage').hidden, true);
    assert.match(e.get('detailStatusMessage').textContent, /有效的 IGDB ID 或發售日期/);
  }
});

test('unqualified Nintendo records remain unavailable on direct detail routes', async () => {
  for (const overrides of [{ hypes: 29 }, { hypes: null }, { sexual_content_screened: false }, { releases: [{ date: '2027-01-15', platform: 'NS2', precision: 'year' }] }]) {
    const { elements: e } = await display('?igdb=366896', sample(overrides));
    assert.equal(e.get('detailPage').hidden, true);
    assert.match(e.get('detailStatusTitle').textContent, /不在公開清單/);
  }
});

test('existing Steam detail route retains Followers, external Steam link and numeric saved identity', async () => {
  const catalog = { version: 3, generated_at: '2026-10-03T15:56:37Z', games: [{ appid: 632950, name: 'Steam Game', followers: 6000, release_start: '2027-01-15' }] };
  const { elements: e, calls, storage } = await display('?appid=632950', sample(), catalog, ['igdb:366896']);
  assert.equal(calls.steam, 1);
  assert.equal(calls.nintendo, 1);
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameFollowers').textContent, '6,000');
  assert.equal(e.get('gameInterestCaption').textContent, 'Steam Followers · 非願望清單數');
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroNote').hidden, true);
  assert.equal(e.has('gameCompare'), false);
  assert.equal(e.get('gamePlatforms').hidden, false);
  assert.deepEqual(titleChips(e), ['即將上市', 'Steam']);
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15']]);
  assert.equal(versionCell(versionRow(e, 'Steam'), 'dates').textContent, '2027/01/15（五）台灣時間 還有 103 天');
  assert.equal(e.get('gameSteam').href, '#gameVersions');
  assert.equal(e.get('gameSteam').target, undefined);
  assert.equal(shopLink(e, 'Steam').href, 'https://store.steampowered.com/app/632950/');
  e.get('gameSave').listeners.click({ currentTarget: e.get('gameSave') });
  assert.deepEqual(JSON.parse(storage.get('game-trend-radar:saved:v1')), ['igdb:366896', 632950]);
  assert.equal(e.get('gameSave').attributes['aria-pressed'], 'true');
  assert.equal(e.get('gameSaveMobile').attributes['aria-pressed'], 'true');
  e.get('gameSaveMobile').listeners.click({ currentTarget: e.get('gameSaveMobile') });
  assert.deepEqual(JSON.parse(storage.get('game-trend-radar:saved:v1')), ['igdb:366896']);
  assert.equal(e.get('gameSave').attributes['aria-pressed'], 'false');
});

const steamCatalog = () => ({ version: 3, generated_at: '2026-10-03T15:56:37Z',
  games: [{ appid: 632950, name: 'Steam Game', followers: 6000, release_start: '2027-01-15' }] });
const crossPlatformSample = () => sample({
  exclusivity: { status: 'multi_platform' },
  known_platforms: [{ id: 6, name: 'PC' }, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
  websites: [{ url: 'https://store.steampowered.com/app/632950/Steam_Game/' }],
  releases: [{ date: '2027-03-19', platform: 'NS2', precision: 'day', region: 'japan', source: 'IGDB' }],
});

test('merged Steam detail preserves its Steam date, separate hypes and Nintendo dates, and existing IGDB saves', async () => {
  const { elements: e, storage, savedCount } = await display('?appid=632950', crossPlatformSample(), steamCatalog(), ['igdb:366896', 632950, 632951]);
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['NS2', '2027-03-19']]);
  assert.equal(versionRow(e, 'Steam').dataset.selected, 'true');
  assert.equal(versionCell(versionRow(e, 'Steam'), 'dates').textContent, '2027/01/15（五）台灣時間 還有 103 天');
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/03/19（五）日本時間 還有約 166 天');
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gameHeroLabel').textContent, 'Steam 版發售・台灣時間');
  assert.equal(e.get('gameHeroCountdown').textContent, '還有 103 天');
  assert.equal(e.get('gameHeroNote').hidden, true);
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent),
    ['NS2 版2027.03.19（五）日本時間 還有約 166 天']);
  assert.equal(e.get('gameFollowers').textContent, '6,000');
  assert.equal(e.get('gameInterestCaption').textContent, 'Steam Followers · 非願望清單數');
  assert.deepEqual(titleChips(e), ['即將上市', 'Steam', 'NS2']);
  // The console interest number stays separate from Steam Followers.
  assert.equal(e.get('gameHeatConsole').hidden, false);
  assert.match(e.get('gameHeatConsole').textContent, /^主機版本：IGDB 45 hypes.*不跟 Steam 合併/);
  assert.match(e.get('gameFootnote').textContent, /Steam Followers 分別呈現/);
  // Two stores: the buy button opens 平台版本, where each row links to its own shop.
  assert.equal(e.get('gameSteam').href, '#gameVersions');
  assert.equal(e.get('gameSteam').textContent, '選擇平台購買↓');
  assert.equal(e.get('gameSteamMobile').textContent, '選擇平台購買 ↓');
  assert.equal(e.get('gameSteam').target, undefined);
  assert.equal(e.get('gameSteam').rel, undefined);
  assert.equal(shopLink(e, 'Steam').href, 'https://store.steampowered.com/app/632950/');
  assert.equal(shopLink(e, 'Steam').target, '_blank');
  assert.equal(shopLink(e, 'Steam').rel, 'noopener noreferrer');
  assert.match(shopLink(e, 'NS2').href, /^https:\/\/www\.nintendo\.com\//);
  assert.equal(e.get('gameSave').attributes['aria-pressed'], 'true');
  assert.equal(savedCount.textContent, '2');
  e.get('gameSave').listeners.click({ currentTarget: e.get('gameSave') });
  assert.deepEqual(JSON.parse(storage.get('game-trend-radar:saved:v1')), [632951]);
  assert.equal(savedCount.textContent, '1');
  e.get('gameSave').listeners.click({ currentTarget: e.get('gameSave') });
  assert.deepEqual(JSON.parse(storage.get('game-trend-radar:saved:v1')), [632951, 632950]);
  assert.equal(savedCount.textContent, '2');
});

test('similar games treat separate platform release dates as one game', async () => {
  const catalog = steamCatalog();
  catalog.games[0].tags = ['Action'];
  catalog.games.push({ appid: 632951, name: 'Another Game', followers: 7000,
    release_start: '2027-01-16', tags: ['Action'] });
  const nintendo = crossPlatformSample();
  nintendo.games[0].websites = [{ url: 'https://store.steampowered.com/app/632951/' }];
  const { elements: e } = await display('?appid=632950', nintendo, catalog);
  assert.equal(e.get('gameRelatedGrid').children.length, 1);
});

test('both merged Steam event links and existing IGDB event links retain the requested Nintendo release context', async () => {
  for (const search of ['?appid=632950&date=2027-03-19', '?igdb=366896&date=2027-03-19']) {
    const { elements: e } = await display(search, crossPlatformSample(), steamCatalog());
    assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['NS2', '2027-03-19']]);
    assert.equal(versionRow(e, 'NS2').dataset.selected, 'true');
    assert.equal(versionRow(e, 'Steam').dataset.selected, undefined);
    assert.equal(e.get('detailPage').hidden, false);
    assert.equal(e.get('gameHeroDate').textContent, '2027.03.19');
    assert.equal(e.get('gameHeroLabel').textContent, 'Nintendo Switch 2 版發售・日本時間（IGDB）');
    assert.equal(e.get('gameHeroNote').hidden, false);
    assert.equal(e.get('gameHeroNote').textContent, '台灣上市日待確認');
    assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent), ['Steam 版2027.01.15（五）台灣時間 還有 103 天']);
    assert.equal(versionCell(versionRow(e, 'Steam'), 'dates').textContent, '2027/01/15（五）台灣時間 還有 103 天');
    assert.equal(e.get('gameFollowers').textContent, '6,000');
    assert.match(e.get('gameHeatConsole').textContent, /IGDB 45 hypes/);
  }
});

test('optional Nintendo failure leaves the Steam profile usable without unconfirmed platform metadata', async () => {
  const { elements: e } = await display('?appid=632950', null, steamCatalog(), [], { nintendoFailure: true });
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gamePlatforms').hidden, false);
  assert.deepEqual(titleChips(e), ['即將上市', 'Steam']);
  assert.equal(e.get('gameVersions').hidden, false);
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15']]);
  assert.equal(e.get('gameHeatConsole').hidden, true);
  assert.equal(e.get('gameFollowers').textContent, '6,000');
  assert.equal(e.get('gameSteam').href, '#gameVersions');
  assert.equal(shopLink(e, 'Steam').href, 'https://store.steampowered.com/app/632950/');
});

test('Steam first paint does not wait for Nintendo and later enrichment keeps the selected Steam date', async () => {
  let finishNintendo;
  const nintendoPending = new Promise(resolve => { finishNintendo = resolve; });
  const { elements: e } = await display('?appid=632950', null, steamCatalog(), [], { nintendoPending });
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gamePlatforms').hidden, false);
  assert.deepEqual(titleChips(e), ['即將上市', 'Steam']);
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15']]);
  finishNintendo(crossPlatformSample());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(e.get('gamePlatforms').hidden, false);
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gameHeroLabel').textContent, 'Steam 版發售・台灣時間');
  assert.deepEqual(titleChips(e), ['即將上市', 'Steam', 'NS2']);
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['NS2', '2027-03-19']]);
  assert.equal(versionRow(e, 'Steam').dataset.selected, 'true');
});

test('a console link to a game shown on its Steam page opens that Steam page on the same day', async () => {
  const moves = [];
  const { elements: e } = await display('?igdb=366896&date=2027-03-19', crossPlatformSample(), steamCatalog(), [],
    { location: { replace: url => moves.push(url) } });
  assert.deepEqual(moves, ['./game-632950.html?date=2027-03-19']);
  // Nothing is drawn while the browser moves to the Steam page.
  assert.equal(e.get('gameTitle').textContent, '');
  assert.equal(e.get('gameHeroDate').textContent, '');
  assert.doesNotMatch(e.get('detailStatusTitle').textContent, /不在公開清單|無法讀取/);
  // A console game without a Steam version stays on its own page.
  const stays = [];
  const { elements: own } = await display('?igdb=366896', sample(), steamCatalog(), [], { location: { replace: url => stays.push(url) } });
  assert.deepEqual(stays, []);
  assert.equal(own.get('detailPage').hidden, false);
  assert.match(own.get('gameFollowersMeasured').textContent, /^IGDB 資料確認 · 2026\/10\/03\s23:56（台灣）$/);
});

test('platforms on different days: only the one still to come has a state chip, and the big date names its version', async () => {
  const catalog = { version: 3, generated_at: '2026-10-03T15:56:37Z',
    games: [{ appid: 632950, name: 'Steam Game', followers: 6000, release_start: '2026-09-20' }] };
  const { elements: e } = await display('?appid=632950', crossPlatformSample(), catalog);
  assert.deepEqual(titleChips(e), ['NS2 即將上市', 'Steam', 'NS2']);
  assert.deepEqual(e.get('gamePlatforms').children.slice(0, 1).map(chip => chip.className),
    ['game-title-chip is-state is-upcoming']);
  assert.equal(e.get('gameHeroLabel').textContent, 'Steam 版發售・台灣時間');
  assert.equal(e.get('gameHeroCountdown').textContent, '已發售');
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent),
    ['NS2 版2027.03.19（五）日本時間 還有約 166 天']);
});

test('the other platforms under the big date go newest first, undated last', async () => {
  // 2026-12-06, the owner: 「日期排序 由上到下 由新到舊」 (深巖銀河：倖存者: PS5 10/7 above Steam 2025/9/17).
  const catalog = { version: 3, generated_at: '2026-10-03T15:56:37Z',
    games: [{ appid: 632950, name: 'Steam Game', followers: 6000, release_start: '2025-09-17' }] };
  const all = [{ id: 6, name: 'PC' }, { id: 130, code: 'NS' }, { id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }];
  const payload = sample({ platforms: all.slice(1), known_platforms: all, exclusivity: { status: 'multi_platform' },
    websites: [{ url: 'https://store.steampowered.com/app/632950/Steam_Game/' }],
    releases: [{ date: '2026-10-22', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' },
      { date: '2026-10-07', platform: 'NS', precision: 'day', region: 'worldwide', source: 'IGDB' }] });
  const { elements: e } = await display('?appid=632950&date=2026-10-22', payload, catalog);
  assert.equal(e.get('gameHeroLabel').textContent, 'Nintendo Switch 2 版發售・全球時間（IGDB）');
  // Before: Steam, NS, PS5 — the platform order.
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent.replace(/（.）.*$/, '')),
    ['NS 版2026.10.07', 'Steam 版2025.09.17', 'PS5 版日期未收錄']);
});

test('a tracked version with no release in the data says its day is not recorded, not that it is undecided', async () => {
  const payload = sample({ platforms: [{ id: 167, code: 'PS5' }, { id: 508, code: 'NS2' }],
    known_platforms: [{ id: 167, code: 'PS5' }, { id: 508, code: 'NS2' }], exclusivity: { status: 'multi_platform' } });
  const { elements: e } = await display('?igdb=366896', payload);
  assert.deepEqual(titleChips(e), ['即將上市', 'NS2', 'PS5']);
  assert.equal(e.get('gameHeroLabel').textContent, 'Nintendo Switch 2 版發售・全球時間（IGDB）');
  const [other] = e.get('gameHeroOthers').children;
  assert.equal(other.textContent, 'PS5 版日期未收錄');
  assert.match(other.children[1].title, /可能早已上市/);
  const cell = versionCell(versionRow(e, 'PS5'), 'dates');
  assert.equal(cell.textContent, '日期未收錄');
  assert.match(cell.children[0].title, /可能早已上市/);
  assert.doesNotMatch(pageText(e), /日期未定/);
});

test('Steam\'s planned launch time shows in Taiwan time until launch and says it is Steam\'s plan', async () => {
  const catalog = steamCatalog();
  catalog.games[0].release_time_utc = '2027-01-14T17:00:00Z';
  const { elements: e } = await display('?appid=632950', null, catalog);
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-14T17:00:00.000Z');
  // The time follows the date; the label says 台灣時間 (2026-12-06 20:35).
  assert.deepEqual([e.get('gameHeroTime').textContent, e.get('gameHeroTime').hidden], ['01:00', false]);
  assert.equal(e.get('gameHeroNote').textContent, 'Steam 預定');
  assert.equal(versionCell(versionRow(e, 'Steam'), 'dates').textContent, '2027/01/15（五） 01:00台灣時間 還有 103 天');
  // The Store page's own day, one day off Taiwan's, is explained once.
  const evening = steamCatalog();
  Object.assign(evening.games[0], { release_time_utc: '2027-01-14T17:00:00Z', release_store_date: '2027-01-14' });
  const { elements: store } = await display('?appid=632950', null, evening);
  // After launch the day stays, without the planned time.
  const released = { version: 3, generated_at: '2026-10-03T15:56:37Z', games: [{ appid: 632950, name: 'Steam Game',
    followers: 6000, release_start: '2026-09-20', release_time_utc: '2026-09-19T17:00:00Z' }] };
  const { elements: r } = await display('?appid=632950', null, released);
  assert.equal(r.get('gameHeroDate').dateTime, '2026-09-20');
  assert.equal(r.get('gameHeroNote').hidden, true);
  assert.equal(versionCell(versionRow(r, 'Steam'), 'dates').textContent, '2026/09/20（日）已發售');
});

test('versions sharing a day and state share one line under the big date', async () => {
  const payload = sample({ platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }],
    known_platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }],
    exclusivity: { status: 'multi_platform' }, websites: [{ url: 'https://store.steampowered.com/app/632950/' }],
    // Audited IGDB days converted to Taiwan's calendar (PS5 needs the full audit).
    releases: ['NS', 'NS2', 'PS5'].map(platform => ({ date: '2027-01-14', platform, precision: 'day', region: 'worldwide',
      source: 'IGDB', source_date: '2027-01-13', source_timestamp: Date.parse('2027-01-13T18:00:00Z') / 1000,
      source_region: 'worldwide', date_basis: 'igdb_timestamp_taipei', timezone_status: 'converted_to_taipei',
      time_zone: 'Asia/Taipei', timestamp_taipei_date: '2027-01-14', taiwan_release_confirmed: false,
      official_source_url: null, official_source_name: null, official_verified_at: null, official_product_id: null,
      official_concept_id: null, official_release_time_utc: null })) });
  const catalog = steamCatalog();
  catalog.games[0].release_time_utc = '2027-01-14T17:00:00Z';
  const { elements: e } = await display('?appid=632950', payload, catalog);
  assert.equal(e.get('gameHeroLabel').textContent, 'Steam 版發售・台灣時間');
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent),
    ['NS、NS2、PS5 版2027.01.14（四）全球時間 還有約 102 天']);
  const { elements: day } = await display('?appid=632950&date=2027-01-14', payload, catalog);
  assert.equal(day.get('gameHeroLabel').textContent, 'NS、NS2、PS5 版發售・全球時間（IGDB）');
  assert.deepEqual(day.get('gameHeroOthers').children.map(item => item.textContent), ['Steam 版2027.01.15（五）01:00台灣時間 還有 103 天']);
});

test('the other lines say whose time it is and line up their countdowns, keeping a blank time box', async () => {
  // The owner, 2026-12-06 23:08: 「Steam 版2027.03.25（四） 23:00 台灣時間 還有 109 天」「NS2 版2027.03.25（四）
  // 全球時間 還有 109 天」「並且NS2版沒有 23:00 請空出空間對齊」; within 3 days a store's time in hours, as 平台版本's tags.
  const row = (platform, date, before) => ({ date, platform, precision: 'day', region: 'worldwide', source: 'IGDB',
    source_date: before, source_timestamp: Date.parse(`${before}T18:00:00Z`) / 1000, source_region: 'worldwide',
    date_basis: 'igdb_timestamp_taipei', timezone_status: 'converted_to_taipei', time_zone: 'Asia/Taipei',
    timestamp_taipei_date: date, taiwan_release_confirmed: false, official_source_url: null, official_source_name: null,
    official_verified_at: null, official_product_id: null, official_concept_id: null, official_release_time_utc: null });
  const payload = sample({ platforms: [{ id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }],
    known_platforms: [{ id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }], exclusivity: { status: 'multi_platform' },
    websites: [{ url: 'https://store.steampowered.com/app/632950/' }],
    releases: [row('NS2', '2026-10-06', '2026-10-05'), row('PS5', '2026-10-05', '2026-10-04')] });
  const catalog = steamCatalog();
  Object.assign(catalog.games[0], { release_start: '2026-10-06', release_time_utc: '2026-10-05T17:00:00Z' });
  const { elements: e } = await display('?appid=632950&date=2026-10-05', payload, catalog, [], { now: '2026-10-04T08:00:00Z' });
  const lines = e.get('gameHeroOthers').children;
  assert.deepEqual(lines.map(item => item.textContent),
    ['Steam 版2026.10.06（二）01:00台灣時間 還有 33 小時', 'NS2 版2026.10.06（二）全球時間 還有約 2 天']);
  assert.deepEqual(lines.map(item => item.children.map(part => part.className)), [
    ['', 'game-hero-other-date', 'game-hero-other-clock', 'game-hero-other-state'],
    ['', 'game-hero-other-date', 'game-hero-other-clock is-blank', 'game-hero-other-state']]);
});

test('a day Steam shares with a console stays a Taiwan day, and only the console version is unconfirmed', async () => {
  const payload = crossPlatformSample();
  payload.games[0].releases = [{ date: '2027-01-15', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }];
  const catalog = steamCatalog();
  catalog.games[0].release_time_utc = '2027-01-14T17:00:00Z';
  const { elements: e } = await display('?appid=632950', payload, catalog);
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroTime').textContent, '01:00');
  assert.equal(e.get('gameHeroNote').textContent, 'Steam 預定・兩個平台同一天・NS2 為全球時間，台灣上市日待確認');
  assert.equal(e.get('gameHeroOthers').hidden, true);
  assert.deepEqual(titleChips(e), ['即將上市', 'Steam', 'NS2']);
});

test('a Steam version the radar does not measure leads the heat card with the console interest and when IGDB was checked', async () => {
  const steamVersion = { appid: 632950, name: 'Steam Game', name_en: 'Steam Game', display_name: 'Steam Game',
    steam_type: 'game', followers: null, sexual_content_screened: true, release_start: '2025-02-28', release_precision: 'day',
    release_coming_soon: false, release_date_timezone: 'Asia/Taipei', checked_at: '2026-10-01T00:00:00Z',
    reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [366896], console_titles: ["Fire Emblem: Fortune's Weave"] } };
  const references = { schema_version: 1, generated_at: '2026-10-01T00:00:00Z', games: [steamVersion] };
  const { elements: e } = await display('?appid=632950&date=2027-03-19', crossPlatformSample(), { version: 3, games: [] }, [],
    { references });
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameInterestLabel').textContent, '發售前的社群關注');
  assert.equal(e.get('gameFollowers').textContent, '45');
  assert.equal(e.get('gameInterestCaption').textContent, 'IGDB hypes · 發售前關注數・Steam 版不在雷達的 Steam 清單，沒有量 Followers');
  assert.match(e.get('gameFollowersMeasured').textContent, /^IGDB 資料確認 · 2026\/10\/03\s23:56（台灣）$/);
  assert.equal(e.get('gameHeatConsole').hidden, true);
  assert.match(e.get('gameFootnote').textContent, /IGDB hypes 屬遊戲整體的發售前關注數/);
  // The Steam version came out long before: this day is a new platform, not the launch.
  assert.equal(e.get('gameHeroLabel').textContent, 'Nintendo Switch 2 版發售・日本時間（IGDB）');
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent), ['Steam 版2025.02.28（五）已發售']);
});

test('invalid merged Steam event dates stop before any source request', async () => {
  const { elements: e, calls } = await display('?appid=632950&date=2027-02-30');
  assert.deepEqual(calls, { steam: 0, nintendo: 0, sources: 0 });
  assert.equal(e.get('detailPage').hidden, true);
  assert.match(e.get('detailStatusMessage').textContent, /有效的 Steam AppID 或發售日期/);
});

const officialRelease = (overrides = {}) => ({
  date: '2027-01-16', platform: 'NS2', precision: 'day', region: 'taiwan',
  source: 'official_registry', date_basis: 'taiwan_official_calendar_day',
  source_date: '2027-01-15', source_timestamp: 1800057600, source_region: 'worldwide',
  time_zone: 'Asia/Taipei', timestamp_taipei_date: '2027-01-15', timezone_status: 'taiwan_official_date',
  taiwan_release_confirmed: true,
  official_source_url: 'https://www.nintendo.com/tw/schedule/', official_source_name: 'Nintendo 台灣',
  ...overrides,
});

// 2026-12-22 21:10, the owner: Taiwan's day stands, with no time, whatever day Japan lists.
test('a Taiwan official day stays its own day, without a time, beside Japan\'s', async () => {
  const show = async fields => (await display('?igdb=366896', sample({ releases: [officialRelease(fields)] }))).elements;
  let e = await show({ japan_date: '2027-01-17' });
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-16');
  assert.equal(e.get('gameHeroTime').hidden, true);
  assert.equal(e.get('gameHeroCountdown').textContent, '還有約 104 天');
  assert.equal(e.get('gameHeroCountdown').title, '日本官網 2027/01/17，日本 0 點是台灣前一天晚上 11 點（台灣官網 2027/01/16）');
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
  // Japan's same day: Taiwan's day, not the evening before.
  e = await show({ japan_date: '2027-01-16' });
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.16');
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-16');
  assert.equal(e.get('gameHeroCountdown').title, '台灣官網 2027/01/16');
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
  // Further apart: Taiwan's day as before.
  e = await show({ japan_date: '2027-01-18' });
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-16');
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
});

test('official Taiwan dates are 台灣時間 in the title card and their version row', async () => {
  const { elements: e } = await display('?igdb=366896&date=2027-01-16', sample({ releases: [officialRelease()] }));
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.16');
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  // A verified Taiwan announcement needs no caveat in the title card.
  assert.equal(e.get('gameHeroNote').hidden, true);
  // No 台灣官方 badge: whose time it is heads the tag, the source on hover (2026-12-06 21:57).
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').children[0].children.at(-1).title, '台灣官網 2027/01/16');
});

test('Hong Kong official Nintendo dates are Taiwan time, Taiwan sharing Hong Kong\'s time zone', async () => {
  const hk = officialRelease({ date: '2027-01-16', region: 'hong_kong', source_timestamp: 1799971200,
    date_basis: 'hong_kong_official_calendar_day', timezone_status: 'hong_kong_official_date',
    taiwan_release_confirmed: false, official_source_url: 'https://www.nintendo.com/hk/schedule',
    official_source_name: 'Nintendo 香港', official_verified_at: '2026-10-04T15:00:00Z' });
  const { elements: e } = await display('?igdb=366896', sample({ releases: [hk] }));
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.16');
  // The owner, 2026-12-06 21:57: 「台灣平台 或 香港平台 或 日本平台／都是有轉成台灣時間的話／那就統一用 "台灣時間"」.
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroNote').hidden, true);
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
  assert.doesNotMatch(pageText(e), /已確認台灣上市日|台灣官方|08:00/);
});

test('Nintendo Japan days show in Taiwan time, the day before, as 台灣時間 without the hour', async () => {
  const jp = officialRelease({ date: '2027-01-14', region: 'japan', source_date: '2027-01-15', source_timestamp: 1799971200,
    timestamp_taipei_date: '2027-01-15', date_basis: 'japan_official_calendar_day', timezone_status: 'japan_official_date',
    taiwan_release_confirmed: false, official_source_url: 'https://store-jp.nintendo.com/item/software/D70010000101770',
    official_source_name: 'Nintendo 日本 eShop', official_verified_at: '2026-12-05T00:30:00Z',
    official_release_time_utc: null, official_product_id: null, official_concept_id: null });
  // The owner, 2026-12-06 22:00: 「換成台灣時間，統一標『台灣時間』」: 00:00 on 01/14 in Japan is 01/13 23:00 here.
  const { elements: e } = await display('?igdb=366896', sample({ releases: [jp] }));
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.13');
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-13');
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroTime').hidden, true);
  assert.equal(e.get('gameHeroNote').hidden, true);
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/13（三）台灣時間 還有約 101 天');
  assert.deepEqual(rowTag(e, 'NS2'), ['sprout', '台灣時間 還有約 101 天']);
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').children[0].children.at(-1).title, '日本官網 2027/01/14，日本 0 點是台灣前一天晚上 11 點');
  assert.doesNotMatch(pageText(e), /已確認台灣上市日|日本官方|台灣待確認/);
});

test('a Japan day in Taiwan time launches the day before: 今天發售 from that day, days to it', async () => {
  const jp = date => officialRelease({ date, region: 'japan', source_date: date, timestamp_taipei_date: date, source_timestamp: null,
    date_basis: 'japan_official_calendar_day', timezone_status: 'japan_official_date', taiwan_release_confirmed: false,
    official_source_url: 'https://store-jp.nintendo.com/item/software/D70010000101770', official_source_name: 'Nintendo 日本 eShop',
    official_verified_at: '2026-09-05T00:30:00Z', official_release_time_utc: null, official_product_id: null, official_concept_id: null });
  for (const [japan, date, label, text] of [['2026-10-05', '2026-10-04', '今天發售・台灣時間', '2026/10/04（日）今天發售'],
    ['2026-10-02', '2026-10-01', '發售日・台灣時間', '2026/10/01（四）新上市'],
    ['2026-10-06', '2026-10-05', '預定發售・台灣時間', '2026/10/05（一）台灣時間 還有約 1 天']]) {
    const { elements: e } = await display(`?igdb=366896&date=${date}`, sample({ releases: [jp(japan)] }), null, [],
      { now: '2026-10-04T08:00:00Z' });
    assert.equal(e.get('gameHeroLabel').textContent, label, japan);
    assert.equal(e.get('gameHeroNote').hidden, true);
    assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, text);
  }
});

test('a version out says 新上市 or 今天發售 alone, without whose time it is', async () => {
  // The owner, 2026-12-06 22:00: 「上市後只剩「新上市」「已發售」」.
  const tw = date => officialRelease({ date, source_date: date, timestamp_taipei_date: date });
  const { elements: out } = await display('?igdb=366896&date=2026-10-01', sample({ releases: [tw('2026-10-01')] }));
  assert.equal(versionCell(versionRow(out, 'NS2'), 'dates').textContent, '2026/10/01（四）新上市');
  const { elements: today } = await display('?igdb=366896&date=2026-10-04', sample({ releases: [tw('2026-10-04')] }));
  assert.equal(versionCell(versionRow(today, 'NS2'), 'dates').textContent, '2026/10/04（日）今天發售');
});

test('every version row ends its date with a tag in its leaf color, an estimated day always in days', async () => {
  // The owner, 2026-12-06 21:36: 「底色我要拿掉 是把底色的色號拿去給TAG用」; 21:43: 3 天內「倒數幾小時」;
  // 21:28 and 21:33: 今天發售, 新上市 for 7 days, then 已發售.
  const now = '2026-10-04T08:00:00Z'; // 16:00 in Taiwan
  const row = date => ({ date, platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' });
  for (const [date, tag] of [['2026-10-08', ['sprout', '全球時間 還有約 4 天']], ['2026-10-07', ['bud', '全球時間 還有約 3 天']],
    ['2026-10-05', ['bud', '全球時間 還有約 1 天']], ['2026-10-04', ['new', '今天發售']], ['2026-09-27', ['new', '新上市']],
    ['2026-09-26', ['turning', '已發售']], ['2026-09-04', ['turning', '已發售']], ['2026-09-03', ['fallen', '已發售']]]) {
    const { elements: e } = await display(`?igdb=366896&date=${date}`, sample({ releases: [row(date)] }), null, [], { now });
    assert.deepEqual(rowTag(e, 'NS2'), tag, date);
  }
  // A version with its own time counts to it: PS5 10/06 02:00 is 34 hours away; under an hour says so.
  const source = 'https://store.playstation.com/zh-hant-tw/concept/10016571';
  const timed = ps5Sample({ playstation_url: source, releases: [officialRelease({ platform: 'PS5', date: '2026-10-06',
    source_date: '2026-10-05', source_timestamp: Date.parse('2026-10-05T00:00:00Z') / 1000, timestamp_taipei_date: '2026-10-05',
    official_source_url: source, official_source_name: 'PlayStation 台灣', official_product_id: null,
    official_concept_id: '10016571', official_release_time_utc: '2026-10-05T18:00:00Z', official_verified_at: '2026-10-04T07:00:00Z' })] });
  for (const [at, text] of [[now, '台灣時間 還有 34 小時'], ['2026-10-05T17:30:00Z', '台灣時間 還有不到 1 小時']]) {
    const { elements: e } = await display('?igdb=366896&date=2026-10-06', timed, null, [], { now: at });
    assert.deepEqual(rowTag(e, 'PS5'), ['bud', text]);
  }
});

test('past the price window each version out says prices are not followed, and one without a day does not', async () => {
  // The owner, 2026-12-06 20:46: 「上市滿一個月，不再追蹤價格」＋「請點上方商店查看」.
  const { elements: e } = await display('?igdb=366896&date=2026-08-01', kitaria({
    releases: [{ date: '2026-08-01', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
    platform_urls: { PS5: 'https://store.playstation.com/zh-hant-tw/concept/10008772', NS2: eshopURL } }));
  const note = code => versionCell(versionRow(e, code), 'store').children.find(child => child.className === 'game-version-pricenote');
  assert.deepEqual(note('NS2').children.map(line => line.textContent), ['上市滿一個月，不再追蹤價格', '請點上方商店查看']);
  assert.equal(note('PS5'), undefined);
  // Within the window: its price or 暫無價格, no note.
  const { elements: inside } = await display('?igdb=366896&date=2026-09-20', kitaria({
    releases: [{ date: '2026-09-20', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
    platform_urls: { PS5: 'https://store.playstation.com/zh-hant-tw/concept/10008772', NS2: eshopURL } }));
  assert.ok(!versionCell(versionRow(inside, 'NS2'), 'store').children.some(child => child.className === 'game-version-pricenote'));
});

test('audited IGDB dates say Taiwan is unconfirmed without inventing an unlock time', async () => {
  const release = { date: '2027-01-15', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB',
    source_date: '2027-01-15', source_timestamp: 1800057600, source_region: 'worldwide',
    time_zone: 'Asia/Taipei', timestamp_taipei_date: '2027-01-15', timezone_status: 'same_calendar_day', taiwan_release_confirmed: false };
  const { elements: e } = await display('?igdb=366896', sample({ releases: [release] }));
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・全球時間（IGDB）');
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-15');
  assert.equal(e.get('gameHeroNote').textContent, '台灣上市日待確認');
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/15（五）全球時間 還有約 103 天');
  assert.doesNotMatch(pageText(e), /08:00|已確認台灣上市日/);
});

const unifiedRelease = (overrides = {}) => ({
  date: '2027-01-16', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB',
  source_date: '2027-01-15', source_timestamp: Date.parse('2027-01-15T18:00:00Z') / 1000,
  source_region: 'worldwide', date_basis: 'igdb_timestamp_taipei', timezone_status: 'converted_to_taipei',
  time_zone: 'Asia/Taipei', timestamp_taipei_date: '2027-01-16', taiwan_release_confirmed: false,
  official_source_url: null, official_source_name: null, official_verified_at: null,
  official_product_id: null, official_concept_id: null, official_release_time_utc: null, ...overrides,
});

test('all console versions display unified IGDB Taipei days without synthetic unlock clocks', async () => {
  for (const platform of ['NS', 'NS2', 'PS5']) {
    const payload = sample({ platforms: [{ id: D.nativePlatformIDs[platform], code: platform }],
      known_platforms: [{ id: D.nativePlatformIDs[platform], code: platform }],
      releases: [unifiedRelease({ platform })] });
    const { elements: e } = await display('?igdb=366896&date=2027-01-16', payload);
    assert.equal(e.get('gameHeroLabel').textContent, '預定發售・全球時間（IGDB）');
    assert.equal(e.get('gameHeroDate').textContent, '2027.01.16');
    assert.equal(e.get('gameHeroDate').dateTime, '2027-01-16');
    assert.equal(e.get('gameHeroWeekday').textContent, '（六）');
    assert.equal(e.get('gameHeroNote').textContent, '台灣上市日待確認');
    assert.deepEqual(versionDates(e), [[platform, '2027-01-16']]);
    assert.equal(versionCell(versionRow(e, platform), 'dates').textContent, '2027/01/16（六）全球時間 還有約 104 天');
    assert.doesNotMatch(e.get('gameHeroDate').textContent + e.get('gameHeroNote').textContent +
      e.get('gameVersionRows').textContent, /02:00|08:00|00:00/);
    assert.doesNotMatch(e.get('gameHeroLabel').textContent, /官方|待確認|台灣時間/);
  }
});

// 2026-12-09 09:19, the owner on a card: 「美東 0 點（台灣 13:00）」 for a version with only
// IGDB's worldwide or North American day; another region's day keeps its date only.
test('date-only IGDB rows are Taiwan\'s day for a US day and keep other regions, all without a time', async () => {
  const row = (fields = {}) => unifiedRelease({ date: '2027-01-15', date_basis: 'igdb_calendar_day',
    timezone_status: 'date_only', source_timestamp: null, timestamp_taipei_date: null, ...fields });
  const { elements: e } = await display('?igdb=366896', sample({ releases: [row()] }));
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gameHeroDate').dateTime, '2027-01-15');
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroNote').hidden, true);
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/15（五）台灣時間 還有約 103 天');
  const { elements: europe } = await display('?igdb=366896', sample({ releases: [row({ region: 'europe', source_region: 'europe' })] }));
  assert.equal(europe.get('gameHeroDate').dateTime, '2027-01-15');
  assert.equal(europe.get('gameHeroLabel').textContent, '預定發售・歐洲時間（IGDB）');
  assert.equal(europe.get('gameHeroNote').textContent, '台灣上市日待確認');
  assert.equal(versionCell(versionRow(europe, 'NS2'), 'dates').textContent, '2027/01/15（五）歐洲時間 還有約 103 天');
});

test('unified console days remain separate from Steam dates and route to one merged profile', async () => {
  const payload = crossPlatformSample();
  payload.games[0].releases = [unifiedRelease()];
  for (const search of ['?appid=632950', '?appid=632950&date=2027-01-16']) {
    const { elements: e } = await display(search, payload, steamCatalog());
    const selectedConsole = search.includes('date=');
    assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['NS2', '2027-01-16']]);
    assert.equal(versionRow(e, selectedConsole ? 'NS2' : 'Steam').dataset.selected, 'true');
    assert.equal(e.get('gameHeroDate').textContent, selectedConsole ? '2027.01.16' : '2027.01.15');
    assert.equal(e.get('gameHeroLabel').textContent, selectedConsole ? 'Nintendo Switch 2 版發售・全球時間（IGDB）' : 'Steam 版發售・台灣時間');
    assert.equal(e.get('gameHeroNote').textContent, selectedConsole ? '台灣上市日待確認' : '');
    assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent), selectedConsole
      ? ['Steam 版2027.01.15（五）台灣時間 還有 103 天'] : ['NS2 版2027.01.16（六）全球時間 還有約 104 天']);
    assert.match(versionCell(versionRow(e, 'Steam'), 'dates').textContent, /^2027\/01\/15（五）/);
    assert.match(versionCell(versionRow(e, 'NS2'), 'dates').textContent, /^2027\/01\/16（六）全球時間 還有/);
    assert.equal(shopLink(e, 'Steam').href, 'https://store.steampowered.com/app/632950/');
  }
});

test('official release evidence with an unsafe link does not claim Taiwan confirmation', async () => {
  const { elements: e } = await display('?igdb=366896', sample({
    releases: [officialRelease({ official_source_url: 'javascript:alert(1)' })],
  }));
  assert.doesNotMatch(pageText(e), /已確認台灣上市日/);
  assert.doesNotMatch(e.get('gameVersionRows').textContent, /台灣官方/);
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣日期待確認');
  assert.equal(e.get('gameHeroNote').hidden, true);
});

test('Konami official Nintendo release evidence keeps its confirmed Taiwan date', async () => {
  const sourceURL = 'https://www.konami.com/games/castlevania/belmonts_curse/tc/';
  const { elements: e } = await display('?igdb=366896', sample({ releases: [officialRelease({
    official_source_url: sourceURL, official_source_name: 'KONAMI 亞洲',
  })] }));
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
});

test('merged profiles keep official Nintendo dates separately from the Steam date', async () => {
  const nintendo = crossPlatformSample();
  nintendo.games[0].releases = [officialRelease()];
  const { elements: e } = await display('?appid=632950', nintendo, steamCatalog());
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['NS2', '2027-01-16']]);
  assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/16（六）台灣時間 還有約 104 天');
  nintendo.games[0].releases = [
    { date: '2027-01-15', platform: 'NS2', precision: 'day', region: 'japan', source: 'IGDB' },
    officialRelease({ date: '2027-01-15' }),
  ];
  const { elements: same } = await display('?appid=632950', nintendo, steamCatalog());
  assert.deepEqual(versionDates(same), [['Steam', '2027-01-15'], ['NS2', '2027-01-15']]);
  // The verified Taiwan date replaces the unconfirmed IGDB date of the same version.
  assert.equal(versionCell(versionRow(same, 'NS2'), 'dates').textContent, '2027/01/15（五）台灣時間 還有約 103 天');
  assert.equal(same.get('gameHeroNote').textContent, '兩個平台同一天');
  const { elements: native } = await display('?igdb=366896', nintendo);
  assert.deepEqual(versionDates(native), [['NS2', '2027-01-15']]);
  assert.equal(native.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(native.get('gameHeroNote').hidden, true);
});

function languageSupport(fields = {}) {
  return { status: 'confirmed', region: 'taiwan', complete: true,
    languages: { tchinese: false, schinese: true, english: true, chinese: true },
    supported_languages: [{ code: 'zh-Hans', name: '簡體中文' }, { code: 'en', name: '英文' }],
    source: 'Nintendo 台灣', source_url: 'https://www.nintendo.com/tw/games/switch2/example/',
    checked_at: '2026-10-04T05:00:00Z', evidence_type: 'official_product_languages', ...fields };
}

test('merged language detail shows Steam and NS2 support separately, including confirmed absence of Traditional Chinese', async () => {
  const catalog = steamCatalog();
  catalog.games[0].language_support = { tchinese: true, schinese: true };
  const payload = crossPlatformSample();
  payload.games[0].platform_language_support = { NS2: languageSupport() };
  const { elements: e } = await display('?appid=632950', payload, catalog);
  assert.deepEqual(languageChips(versionRow(e, 'Steam')), ['繁中', '簡中']);
  assert.deepEqual(languageChips(versionRow(e, 'NS2')), ['簡中']);
  const ns2 = versionCell(versionRow(e, 'NS2'), 'languages');
  // The cell names Chinese and English only; the list is in 資料來源與說明.
  assert.equal(ns2.children.length, 1);
  assert.doesNotMatch(ns2.textContent, /繁中|種語言/);
});

// 2026-12-05, the owner: a Switch version's 遊玩方式 follows its Nintendo Japan eShop
// player counts like the PS5 version's, and the language column is called 語言.
test('a store-listed play mode names its store and counts; the language column is 語言', async () => {
  const japan = 'https://store-jp.nintendo.com/item/software/D70010000128617';
  const payload = crossPlatformSample();
  Object.assign(payload.games[0], { game_modes: [{ id: 1, name: 'Single player' }],
    platform_play_modes: { NS2: { status: 'multiplayer', local_players: 1, wireless_players: null, online_players: 4,
      source: 'Nintendo 日本 eShop', source_url: japan, checked_at: '2026-10-04T05:00:00Z' } } });
  const { elements: e } = await display('?appid=632950', payload, steamCatalog());
  const ns2 = versionRow(e, 'NS2');
  // IGDB lists a single-player mode too (2026-12-06: 「單人、多人」).
  assert.equal(versionCell(ns2, 'modes').textContent, '單人、多人');
  assert.equal(versionCell(ns2, 'languages').dataset.label, '語言');
  // Without the store's counts: IGDB's single player, named as IGDB's.
  delete payload.games[0].platform_play_modes;
  const { elements: igdb } = await display('?appid=632950', payload, steamCatalog());
  assert.equal(versionCell(versionRow(igdb, 'NS2'), 'modes').textContent, '單人');
});

test('partial generic Chinese never invents a script or unsupported language claim', async () => {
  const row = languageSupport({ status: 'partial', complete: false,
    languages: { tchinese: null, schinese: null, english: null, chinese: true },
    supported_languages: [{ code: 'zh', name: '中文' }], evidence_type: 'official_chinese_unspecified' });
  const { elements: e } = await display('?igdb=366896', sample({ platform_language_support: { NS2: row } }));
  assert.deepEqual(versionDates(e), [['NS2', '2027-01-15']]);
  assert.deepEqual(languageChips(versionRow(e, 'NS2')), ['中文（繁簡待確認）']);
  assert.doesNotMatch(versionCell(versionRow(e, 'NS2'), 'languages').textContent, /繁中|簡中|無中文/);
});

// 2026-12-08, the owner: 日文 is split out of 「其他語言」, same rule as 英文.
test('a version names Chinese, English and Japanese and calls any other list 其他語言', async () => {
  const japanese = [{ code: 'ja', name: '日文' }, { code: 'ko', name: '韓文' }];
  const korean = [{ code: 'ko', name: '韓文' }, { code: 'fr', name: '法文' }];
  const koreanOnly = languageSupport({ supported_languages: korean,
    languages: { tchinese: false, schinese: false, english: false, chinese: false } });
  const complete = languageSupport({ supported_languages: japanese,
    languages: { tchinese: false, schinese: false, english: false, chinese: false } });
  const partial = languageSupport({ status: 'partial', complete: false, supported_languages: japanese,
    languages: { tchinese: null, schinese: null, english: null, chinese: null } });
  // The Hong Kong eShop JSON-LD's two "zh": both scripts in a partial list.
  const scripts = languageSupport({ status: 'partial', complete: false, region: 'hong_kong', source: '任天堂 eShop 香港',
    source_url: 'https://ec.nintendo.com/HK/zh/titles/70010000132540',
    languages: { tchinese: true, schinese: true, english: true, chinese: true },
    supported_languages: [{ code: 'ja', name: '日文' }, { code: 'en', name: '英文' }, { code: 'ko', name: '韓文' },
      { code: 'zh-Hans', name: '簡體中文' }, { code: 'zh-Hant', name: '繁體中文' }] });
  // Complete or partial, a list without Chinese, English or Japanese is 「其他語言」 (2026-12-06).
  for (const [row, chips] of [[complete, ['日文']], [partial, ['日文']], [koreanOnly, ['其他語言']], [scripts, ['繁中', '簡中']]]) {
    const { elements: e } = await display('?igdb=366896', sample({ platform_language_support: { NS2: row } }));
    assert.deepEqual(languageChips(versionRow(e, 'NS2')), chips);
    assert.doesNotMatch(versionCell(versionRow(e, 'NS2'), 'languages').textContent, /種語言|韓文/);
  }
  const catalog = steamCatalog();
  catalog.games[0].language_support = { tchinese: false, schinese: false, english: false, other_languages: ['日文'] };
  const { elements: steam } = await display('?appid=632950', null, catalog);
  assert.deepEqual(languageChips(versionRow(steam, 'Steam')), ['日文']);
  catalog.games[0].language_support = { tchinese: false, schinese: false, english: false, other_languages: ['法文'] };
  const { elements: steamOther } = await display('?appid=632950', null, catalog);
  assert.deepEqual(languageChips(versionRow(steamOther, 'Steam')), ['其他語言']);
});

// 2026-12-06, the owner (SOMBRAS): no Chinese but English is 「英文」, from a complete or a partial list.
test('a version without Chinese but with English says 英文 whether its list is complete or partial', async () => {
  const english = [{ code: 'en', name: '英文' }, { code: 'fr', name: '法文' }];
  const complete = languageSupport({ supported_languages: english,
    languages: { tchinese: false, schinese: false, english: true, chinese: false } });
  const partial = languageSupport({ status: 'partial', complete: false, supported_languages: english,
    languages: { tchinese: null, schinese: null, english: true, chinese: null } });
  for (const row of [complete, partial]) {
    const { elements: e } = await display('?igdb=366896', sample({ platform_language_support: { NS2: row } }));
    assert.deepEqual(languageChips(versionRow(e, 'NS2')), ['英文']);
  }
  const catalog = steamCatalog();
  catalog.games[0].language_support = { tchinese: false, schinese: false, english: true };
  const { elements: steam } = await display('?appid=632950', null, catalog);
  assert.deepEqual(languageChips(versionRow(steam, 'Steam')), ['英文']);
});

test('separate NS and NS2 versions keep their own dates and regions', async () => {
  const payload = sample({ platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }],
    releases: [{ platform: 'NS', date: '2027-01-15', precision: 'day', source: 'IGDB' },
      { platform: 'NS2', date: '2027-01-15', precision: 'day', source: 'IGDB' }],
    platform_language_support: { NS: languageSupport({ region: 'north_america', source: 'Nintendo 北美',
      source_url: 'https://www.nintendo.com/us/store/products/example/' }), NS2: languageSupport() } });
  const { elements: e } = await display('?igdb=366896', payload);
  assert.deepEqual(versionDates(e), [['NS', '2027-01-15'], ['NS2', '2027-01-15']]);
  // IGDB rows that name no region say so instead of inventing one.
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・地區未確認的日期（IGDB）');
  assert.equal(e.get('gameHeroNote').textContent, '兩個平台同一天・台灣上市日待確認');
  assert.equal(versionCell(versionRow(e, 'NS'), 'dates').textContent, '2027/01/15（五）地區未確認 還有約 103 天');
});

test('pure Steam detail keeps only the Steam version', async () => {
  const { elements: e } = await display('?appid=632950', null, steamCatalog());
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15']]);
  assert.deepEqual(languageChips(versionRow(e, 'Steam')), ['語言待確認']);
  assert.equal(e.get('gameVersionsAlso').hidden, true);
});

function edition(fields = {}) {
  return { type: 'base_plus_dlc', label: '本體＋Re Mind DLC', title: 'KINGDOM HEARTS III + Re Mind',
    product_id: '70010000117242', region: 'hong_kong',
    source_url: 'https://ec.nintendo.com/HK/zh/titles/70010000117242',
    checked_at: '2026-10-04T08:00:00Z', ...fields };
}

test('every merged game entry point keeps the game title and shows the edition and official title in its version', async () => {
  const payload = crossPlatformSample();
  payload.games[0].platform_editions = { NS2: edition() };
  const catalog = steamCatalog();
  catalog.games[0].name = 'KINGDOM HEARTS III';
  catalog.games[0].display_name = '王國之心 III';
  for (const search of ['?appid=632950&date=2027-01-15', '?appid=632950&date=2027-03-19',
    '?igdb=366896&date=2027-01-15', '?igdb=366896&date=2027-03-19']) {
    const { elements: e, document } = await display(search, payload, catalog);
    assert.equal(e.get('detailPage').hidden, false);
    const native = search.includes('2027-03-19');
    // An edition never renames the page (it once read "NS2 KINGDOM HEARTS III + Re Mind (DLC)").
    assert.equal(e.get('gameTitle').textContent, '王國之心 III');
    assert.equal(e.get('gameEnglish').textContent, 'KINGDOM HEARTS III');
    assert.equal(e.get('gameEnglish').hidden, false);
    assert.equal(document.title, '王國之心 III｜遊戲資訊・Game Trend Radar');
    assert.equal(e.get('gameHeroDate').textContent, native ? '2027.03.19' : '2027.01.15');
    assert.equal(versionRow(e, native ? 'NS2' : 'Steam').dataset.selected, 'true');
    assert.deepEqual(titleChips(e), ['即將上市', 'Steam', 'NS2']);
    assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['NS2', '2027-03-19']]);
    assert.doesNotMatch(versionRow(e, 'Steam').textContent, /Re Mind|原版|本體/);
    assert.equal(versionCell(versionRow(e, 'NS2'), 'platform').textContent,
      'NS2Nintendo Switch 2 版本體＋Re Mind DLC商店名稱：KINGDOM HEARTS III + Re Mind');
  }
});

test('Nintendo-only expansion and Deluxe releases keep their own confirmed edition without inventing a Steam base version', async () => {
  const variants = [
    edition({ type: 'base_plus_expansion', label: '本體＋Dark Arisen 擴充版', title: "Dragon's Dogma 2: Dark Arisen",
      product_id: '70010000116366', region: 'australia', source_url: 'https://www.nintendo.com/au/games/nintendo-switch-2/dragons-dogma-2-dark-arisen/' }),
    edition({ type: 'deluxe', label: 'Deluxe 版', title: 'Resident Evil 2: Deluxe Edition', product_id: '70010000114443',
      region: 'australia', source_url: 'https://ec.nintendo.com/AU/en/titles/70010000114443' }),
  ];
  for (const version of variants) {
    const { elements: e, document } = await display('?igdb=366896&date=2027-01-15', sample({ platform_editions: { NS2: version } }));
    assert.equal(e.get('detailPage').hidden, false);
    assert.equal(e.get('gameTitle').textContent, "Fire Emblem: Fortune's Weave");
    assert.equal(document.title, "Fire Emblem: Fortune's Weave｜遊戲資訊・Game Trend Radar");
    assert.doesNotMatch(e.get('gamePlatforms').textContent, /本體|Dark Arisen|Deluxe/);
    assert.equal(versionCell(versionRow(e, 'NS2'), 'platform').textContent,
      `NS2 獨佔Nintendo Switch 2 版${version.label}商店名稱：${version.title}`);
    assert.equal(versionCell(versionRow(e, 'NS2'), 'dates').textContent, '2027/01/15（五）全球時間 還有約 103 天');
    assert.doesNotMatch(e.get('gameVersionRows').textContent, /Steam|重製|高畫質|原版/);
  }
});

test('a NS2 content bundle does not become a label on an ordinary NS release', async () => {
  const payload = sample({ platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }],
    known_platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }], exclusivity: { status: 'multi_platform' },
    releases: [{ platform: 'NS', date: '2027-01-15', precision: 'day', source: 'IGDB' },
      { platform: 'NS2', date: '2027-03-19', precision: 'day', source: 'IGDB' }],
    platform_editions: { NS2: edition() } });
  const { elements: e } = await display('?igdb=366896&date=2027-01-15', payload);
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
  assert.equal(e.get('gameTitle').textContent, "Fire Emblem: Fortune's Weave");
  assert.deepEqual(versionDates(e), [['NS', '2027-01-15'], ['NS2', '2027-03-19']]);
  assert.doesNotMatch(versionRow(e, 'NS').textContent, /本體|Re Mind|DLC/);
  assert.match(versionCell(versionRow(e, 'NS2'), 'platform').textContent, /本體＋Re Mind DLC/);
});

test('missing or unverified edition records never produce an edition or base-version claim', async () => {
  for (const entry of [null, edition({ source_url: 'https://nintendo.com.evil.test/product' }),
    edition({ type: 'remaster' }), edition({ checked_at: '2026-10-04T08:00:00' })]) {
    const { elements: e } = await display('?igdb=366896', sample({ platform_editions: { NS2: entry } }));
    assert.doesNotMatch(e.get('gamePlatforms').textContent, /本體|Re Mind|原版|重製/);
    assert.doesNotMatch(e.get('gameVersionRows').textContent, /官方商品名稱|商店名稱|販售版本|本體|Re Mind|原版|重製/);
    assert.equal(e.get('gameTitle').textContent, "Fire Emblem: Fortune's Weave");
  }
});

test('detail recommendations name the game and note the candidate release edition under the original English name', async () => {
  const payload = sample({ name_en: 'Resident Evil 2', name_zh_tw: '惡靈古堡 2', tags: ['Action'],
    platform_editions: { NS2: edition({ type: 'deluxe', label: 'Deluxe 版', title: 'Resident Evil 2: Deluxe Edition',
      product_id: '70010000114443', region: 'australia', source_url: 'https://ec.nintendo.com/AU/en/titles/70010000114443' }) } });
  const catalog = steamCatalog(); catalog.games[0].tags = ['Action'];
  const { elements: e } = await display('?appid=632950', payload, catalog);
  assert.equal(e.get('gameRelatedGrid').children.length, 1);
  const card = e.get('gameRelatedGrid').children[0];
  assert.equal(card.href, './game-igdb-366896.html?date=2027-01-15');
  const names = card.children[1].children[0];
  assert.equal(names.className, 'related-names');
  assert.equal(names.children[0].textContent, '惡靈古堡 2');
  assert.equal(names.children[0].title, '惡靈古堡 2');
  assert.equal(names.children[1].textContent, 'Resident Evil 2');
  assert.equal(names.children[1].title, 'Resident Evil 2');
  assert.equal(names.children[2].className, 'related-edition');
  assert.equal(names.children[2].textContent, 'Deluxe 版');
  assert.equal(names.children[2].title, '這次發售的版本：Deluxe 版');
});


const ps5StoreURL = 'https://store.playstation.com/zh-hant-tw/concept/10009999';
const ps5Sample = (overrides = {}) => sample({
  name_en: 'PS5 Future Game', name_zh_tw: 'PS5 未來遊戲', nintendo_url: null,
  platforms: [{ id: 167, name: 'PlayStation 5', code: 'PS5' }],
  known_platforms: [{ id: 167, name: 'PlayStation 5', code: 'PS5' }],
  exclusivity: { status: 'listed_only', platform: 'PS5' },
  playstation_url: ps5StoreURL,
  releases: [officialRelease({ platform: 'PS5', source_timestamp: 1799971200, official_source_url: ps5StoreURL,
    official_source_name: 'PlayStation 台灣', official_concept_id: '10009999', official_product_id: null,
    official_release_time_utc: '2027-01-15T16:00:00Z', official_verified_at: '2026-10-04T13:00:00Z' })],
  ...overrides,
});
const ps5LanguageSupport = (overrides = {}) => languageSupport({
  source: 'PlayStation 台灣', source_url: ps5StoreURL, product_id: '10009999', ...overrides,
});

test('PS5 native detail uses its PlayStation shop and confirmed Taiwan release without Nintendo wording', async () => {
  const { elements: e, document, storage } = await display('?igdb=366896&date=2027-01-16', ps5Sample());
  assert.equal(e.get('detailPage').hidden, false);
  assert.deepEqual(versionDates(e), [['PS5', '2027-01-16']]);
  assert.deepEqual(titleChips(e), ['即將上市', 'PS5']);
  assert.equal(versionCell(versionRow(e, 'PS5'), 'dates').textContent, '2027/01/16（六） 00:00台灣時間 還有 104 天');
  assert.equal(e.get('gameSteam').href, '#gameVersions');
  assert.equal(e.get('gameSteam').textContent, '選擇平台購買↓');
  assert.equal(e.get('gameSteamMobile').textContent, '選擇平台購買 ↓');
  assert.equal(e.get('gameSteam').attributes['aria-label'], '選擇平台購買：跳到平台版本');
  assert.equal(shopLink(e, 'PS5').href, ps5StoreURL);
  assert.equal(shopLink(e, 'PS5').textContent, 'PlayStation 商店 ↗');
  assert.equal(shopLink(e, 'PS5').href, ps5StoreURL);
  assert.deepEqual(languageChips(versionRow(e, 'PS5')), ['語言待確認']);
  assert.doesNotMatch(e.get('gameFootnote').textContent + pageText(e), /任天堂|Nintendo/);
  assert.equal(document.body.dataset.gameSource, 'nintendo');
  e.get('gameSave').listeners.click({ currentTarget: e.get('gameSave') });
  assert.deepEqual(JSON.parse(storage.get('game-trend-radar:saved:v1')), ['igdb:366896']);
});

test('Sony official release instant crosses midnight into the next Taiwan calendar day and displays the exact time', async () => {
  const source = 'https://store.playstation.com/zh-hant-tw/concept/10016571';
  const payload = ps5Sample({ name_en: 'Valor Mortis', playstation_url: source,
    releases: [officialRelease({ platform: 'PS5', date: '2026-10-14', source_date: '2026-10-13',
      source_timestamp: Date.parse('2026-10-13T00:00:00Z') / 1000, timestamp_taipei_date: '2026-10-13',
      official_source_url: source, official_source_name: 'PlayStation 台灣', official_product_id: null,
      official_concept_id: '10016571', official_release_time_utc: '2026-10-13T18:00:00Z',
      official_verified_at: '2026-10-04T14:00:00Z' })] });
  const { elements: e } = await display('?igdb=366896&date=2026-10-14', payload);
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・台灣時間');
  assert.equal(e.get('gameHeroDate').textContent, '2026.10.14');
  assert.equal(e.get('gameHeroDate').dateTime, '2026-10-13T18:00:00.000Z');
  assert.equal(e.get('gameHeroWeekday').textContent, '（三）');
  assert.equal(e.get('gameHeroCountdown').textContent, '還有 10 天');
  assert.equal(e.get('gameHeroTime').textContent, '02:00');
  assert.equal(e.get('gameHeroNote').hidden, true);
  assert.equal(versionCell(versionRow(e, 'PS5'), 'dates').textContent, '2026/10/14（三） 02:00台灣時間 還有 10 天');
});

test('merged Steam and PS5 detail keeps both versions and official shops with independent language support', async () => {
  const catalog = steamCatalog();
  catalog.games[0].language_support = { tchinese: true, schinese: true };
  const payload = ps5Sample({
    websites: [{ url: 'https://store.steampowered.com/app/632950/' }],
    known_platforms: [{ id: 6, name: 'PC' }, { id: 167, name: 'PlayStation 5', code: 'PS5' }],
    exclusivity: { status: 'multi_platform' },
    platform_language_support: { PS5: ps5LanguageSupport() },
  });
  for (const search of ['?appid=632950', '?appid=632950&date=2027-01-16', '?igdb=366896&date=2027-01-16']) {
    const { elements: e } = await display(search, payload, catalog);
    assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['PS5', '2027-01-16']]);
    assert.equal(versionRow(e, search.includes('date=') ? 'PS5' : 'Steam').dataset.selected, 'true');
    assert.equal(e.get('gameSteam').href, '#gameVersions');
    assert.equal(shopLink(e, 'Steam').href, 'https://store.steampowered.com/app/632950/');
    assert.equal(shopLink(e, 'PS5').href, ps5StoreURL);
    assert.equal(shopLink(e, 'PS5').rel, 'noopener noreferrer');
    assert.equal(shopLink(e, 'PS5').target, '_blank');
    // The Windows build is the Steam version, never an extra platform.
    assert.equal(e.get('gameVersionsAlso').hidden, true);
    assert.deepEqual(languageChips(versionRow(e, 'Steam')), ['繁中', '簡中']);
    assert.deepEqual(languageChips(versionRow(e, 'PS5')), ['簡中']);
  }
});

test('unconfirmed PS5 language stays unknown even when Steam supports Chinese', async () => {
  const catalog = steamCatalog();
  catalog.games[0].language_support = { tchinese: true, schinese: true };
  const payload = ps5Sample({ websites: [{ url: 'https://store.steampowered.com/app/632950/' }] });
  const { elements: e } = await display('?appid=632950', payload, catalog);
  assert.deepEqual(languageChips(versionRow(e, 'Steam')), ['繁中', '簡中']);
  assert.deepEqual(languageChips(versionRow(e, 'PS5')), ['語言待確認']);
});

test('PS5 evidence rejects lookalike hosts, foreign Taiwan claims and mismatched language product identity', async () => {
  for (const source_url of ['https://store.playstation.com.evil.test/zh-hant-tw/concept/10009999',
    'https://store.playstation.com/en-us/concept/10009999', 'javascript:alert(1)']) {
    const payload = ps5Sample({
      playstation_url: source_url,
      releases: [officialRelease({ platform: 'PS5', source_timestamp: 1799971200, official_source_url: source_url,
        official_source_name: 'PlayStation 台灣', official_product_id: '10009999', official_verified_at: '2026-10-04T13:00:00Z' })],
      platform_language_support: { PS5: ps5LanguageSupport({ source_url }) },
    });
    const { elements: e } = await display('?igdb=366896', payload);
    assert.equal(e.get('detailPage').hidden, true);
    assert.equal(e.get('gameTitle').textContent, '');
    assert.equal(e.get('gameSteam').href, undefined);
    assert.equal(versionRows(e).length, 0);
    assert.match(e.get('detailStatusTitle').textContent, /不在公開清單/);
  }
  const { elements: e } = await display('?igdb=366896', ps5Sample({
    platform_language_support: { PS5: ps5LanguageSupport({ product_id: '10008888' }) },
  }));
  assert.deepEqual(languageChips(versionRow(e, 'PS5')), ['語言待確認']);
});

test('PS5 Deluxe edition title and product evidence stay distinct from the Steam base version', async () => {
  const product_id = 'JP0005-PPSA23593_00-APPLICATION00000';
  const source_url = `https://store.playstation.com/zh-hant-tw/product/${product_id}`;
  const payload = ps5Sample({
    websites: [{ url: 'https://store.steampowered.com/app/632950/' }],
    platform_editions: { PS5: { type: 'deluxe', label: 'Deluxe 版', title: 'PS5 Future Game Deluxe Edition',
      product_id, region: 'taiwan', source_url, checked_at: '2026-10-04T05:00:00Z' } },
  });
  for (const search of ['?appid=632950&date=2027-01-16', '?appid=632950']) {
    const { elements: e } = await display(search, payload, steamCatalog());
    assert.equal(e.get('gameTitle').textContent, 'PS5 未來遊戲');
    assert.equal(versionCell(versionRow(e, 'PS5'), 'platform').textContent,
      'PS5PlayStation 5 版Deluxe 版商店名稱：PS5 Future Game Deluxe Edition');
    assert.doesNotMatch(versionRow(e, 'Steam').textContent, /Deluxe/);
  }
});

test('NS detail admitted by IGDB PopScore shows its rank instead of a hypes count', async () => {
  const { elements: e } = await display('?igdb=366896&date=2027-01-15', sample({ hypes: null,
    popularity_basis: 'igdb_popscore', popscore: { visits: 0.001, want_to_play: 0.002, top_percent: 8 } }));
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameInterestLabel').textContent, 'IGDB 熱度');
  assert.equal(e.get('gameFollowers').textContent, '前 8%');
  assert.equal(e.get('gameInterestUnit').textContent, '');
  assert.equal(e.get('gameInterestCaption').textContent, 'IGDB PopScore · NS／NS2 頁面瀏覽或「想玩」排名');
  assert.match(e.get('gameFootnote').textContent, /IGDB 熱度是 IGDB 頁面瀏覽或「想玩」在 NS／NS2 遊戲間的排名/);
  assert.doesNotMatch(e.get('gameFootnote').textContent, /hypes/);
});

test('versions sharing a day and languages each show them in their own row, with one shop button', async () => {
  const support = languageSupport();
  const payload = sample({ platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }],
    known_platforms: [{ id: 130, code: 'NS' }, { id: 508, code: 'NS2' }], exclusivity: { status: 'multi_platform' },
    releases: [{ platform: 'NS', date: '2027-01-15', precision: 'day', region: 'worldwide', source: 'IGDB' },
      { platform: 'NS2', date: '2027-01-15', precision: 'day', region: 'worldwide', source: 'IGDB' }],
    platform_language_support: { NS: support, NS2: support } });
  const { elements: e } = await display('?igdb=366896', payload);
  // Each row still shows its own date and languages.
  assert.deepEqual(versionDates(e), [['NS', '2027-01-15'], ['NS2', '2027-01-15']]);
  assert.deepEqual(languageChips(versionRow(e, 'NS')), ['簡中']);
  assert.deepEqual(languageChips(versionRow(e, 'NS2')), ['簡中']);
  // Launching together is not "earliest", and one shared shop page is one buy button.
  assert.equal(e.get('gameHeroLabel').textContent, '預定發售・全球時間（IGDB）');
  assert.equal(e.get('gameHeroNote').textContent, '兩個平台同一天・台灣上市日待確認');
  assert.equal(shopLink(e, 'NS').href, shopLink(e, 'NS2').href);
  assert.equal(e.get('gameSteam').href, '#gameVersions');
  assert.equal(e.get('gameSteam').textContent, '選擇平台購買↓');
});

test('the title says when a game has no official Chinese name, and the info card repeats neither name', async () => {
  const labels = e => e.get('gameFacts').children.map(row => row.children[0].textContent);
  const { elements: e } = await display('?igdb=366896');
  assert.equal(e.get('gameTitle').textContent, "Fire Emblem: Fortune's Weave");
  assert.equal(e.get('gameTitle').lang, 'en');
  assert.equal(e.get('gameEnglish').textContent, '暫無官方中文名稱');
  assert.equal(e.get('gameEnglish').dataset.kind, 'missing');
  assert.deepEqual(labels(e), []);
  const { elements: zh } = await display('?igdb=366896', sample({ name_zh_tw: '聖火降魔錄 命運織錦' }));
  assert.equal(zh.get('gameTitle').textContent, '聖火降魔錄 命運織錦');
  assert.equal(zh.get('gameTitle').lang, 'zh-Hant');
  assert.equal(zh.get('gameEnglish').textContent, "Fire Emblem: Fortune's Weave");
  assert.equal(zh.get('gameEnglish').dataset.kind, 'original');
  assert.deepEqual(labels(zh), []);
});

test('platforms the radar does not track are named once and outlined, and the Steam build is never one of them', async () => {
  const { elements: e } = await display('?igdb=366896', crossPlatformSample());
  assert.deepEqual(titleChips(e), ['即將上市', 'NS2', 'PC']);
  assert.equal(e.get('gamePlatforms').children[2].className, 'game-title-chip is-other');
  assert.equal(e.get('gameVersionsAlso').hidden, false);
  assert.equal(e.get('gameVersionsAlso').textContent, '也在 PC 推出；本站沒有追蹤這個平台的日期與語言。');
  assert.deepEqual(versionDates(e), [['NS2', '2027-03-19']]);
  const { elements: merged } = await display('?appid=632950', crossPlatformSample(), steamCatalog());
  assert.deepEqual(titleChips(merged), ['即將上市', 'Steam', 'NS2']);
  assert.equal(merged.get('gameVersionsAlso').hidden, true);
});

test('PS4 is never named; other platforms the radar does not track still are, and the page lists no sources', async () => {
  // 2026-12-06, the owner: 「PS4 不額外追蹤 相關字樣標籤都拿掉」 (Xbox stays), 「刪除 資料來源與說明 區塊」.
  const known = ids => ids.map(id => ({ id, name: { 48: 'PlayStation 4', 49: 'Xbox One', 508: 'Nintendo Switch 2' }[id] }));
  const { elements: both } = await display('?igdb=366896', sample({ known_platforms: known([48, 49, 508]), exclusivity: { status: 'multi_platform' } }));
  assert.deepEqual(titleChips(both), ['即將上市', 'NS2', 'Xbox']);
  assert.equal(both.get('gameVersionsAlso').textContent, '也在 Xbox 推出；本站沒有追蹤這個平台的日期與語言。');
  const { elements: ps4 } = await display('?igdb=366896', sample({ known_platforms: known([48, 508]), exclusivity: { status: 'multi_platform' } }));
  assert.ok(!titleChips(ps4).some(chip => chip.includes('PS4')));
  assert.equal(ps4.get('gameVersionsAlso').hidden, true);
  assert.equal(ps4.get('gameVersionSourceList'), undefined);
  assert.equal(ps4.get('gameVersionSources'), undefined);
});

test('a released game says so once, in the countdown, and never calls its date overdue', async () => {
  const { elements: e } = await display('?igdb=366896', sample({
    releases: [{ date: '2026-09-20', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }] }));
  assert.equal(e.get('detailPage').hidden, false);
  assert.deepEqual(titleChips(e), ['NS2 獨佔']);
  assert.equal(e.get('gameHeroLabel').textContent, '發售日・全球時間（IGDB）');
  assert.equal(e.get('gameHeroCountdown').textContent, '已發售');
  assert.equal(e.get('gameHeroCountdown').dataset.state, 'released');
  assert.doesNotMatch(pageText(e), /原定日期已過/);
});

test('a console game shows its IGDB tags, companies, artwork, screenshots and YouTube trailer', async () => {
  const { elements: e } = await display('?igdb=366896', sample({
    igdb_genres: ['Role-playing (RPG)', 'Tactical'], igdb_themes: ['Fantasy'],
    developers: ['Intelligent Systems'], publishers: ['Nintendo'], franchises: ['Fire Emblem'],
    media: { screenshots: ['sc0001', 'sc0002', 'sc0003'], artworks: ['ar0001'],
      videos: [{ id: 'dQw4w9WgXcQ', name: 'Announcement Trailer' }] } }));
  const facts = Object.fromEntries(e.get('gameFacts').children.map(row => [row.children[0].textContent, row.children[1].textContent]));
  assert.ok(!('類型' in facts), 'the hero has the genres');
  assert.equal(facts['開發商'], 'Intelligent Systems');
  assert.equal(facts['發行商'], 'Nintendo');
  assert.equal(facts['系列'], 'Fire Emblem');
  assert.match(facts['特色 TAG'], /戰術/);
  // The wide IGDB artwork is the banner; the portrait cover stays in the title card.
  assert.equal(e.get('gameHeroArt').dataset.kind, 'banner');
  assert.equal(e.get('gameHeroImage').src, 'https://images.igdb.com/igdb/image/upload/t_1080p/ar0001.jpg');
  assert.equal(e.get('gameMedia').hidden, false);
  const [trailer] = e.get('gameMediaStage').children;
  assert.match(trailer.className, /is-youtube/);
  const poster = trailer.children[0];
  assert.equal(poster.href, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(poster.target, '_blank');
  assert.equal(poster.rel, 'noopener noreferrer');
  assert.equal(poster.children[0].src, 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg');
  assert.equal(e.get('gameMediaStore').href, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(e.get('gameMediaStoreText').textContent, '在 YouTube 看預告');
  assert.match(e.get('gameMediaCredit').textContent, /IGDB.*YouTube/);
  const shots = [...e.get('gameMediaStage').children.slice(1).flatMap(column => column.children), ...e.get('gameShots').children];
  assert.equal(shots.length, 3);
  // Without a profile the section stays hidden, as before.
  const { elements: plain } = await display('?igdb=366896');
  assert.equal(plain.get('gameMedia').hidden, true);
  assert.equal(plain.get('gameHeroArt').dataset.kind, 'cover');
});

test('a version without a verified shop links to the game\'s IGDB page, not a store, and the buy button falls back to it', async () => {
  const { elements: e } = await display('?igdb=366896', sample({ nintendo_url: null,
    exclusivity: { status: 'listed_only', platform: 'NS2' } }));
  const store = versionCell(versionRow(e, 'NS2'), 'store');
  // The game's IGDB page in the shop's place (2026-12-06 20:33, the owner: 「沒有遊戲頁 至少要能去
  // IGDB頁查一下資訊」), then 暫無價格 in the price window; past it, the link alone.
  assert.deepEqual(store.children.map(child => [child.className, child.textContent]),
    [['game-version-shop is-igdb', 'IGDB 遊戲頁 ↗'], ['game-version-noprice', '暫無價格']]);
  const igdb = store.children[0];
  assert.deepEqual([igdb.href, igdb.target], ['https://www.igdb.com/games/fire-emblem-fortunes-weave', '_blank']);
  assert.match(igdb.getAttribute('aria-label'), /^在 IGDB 開啟 .+ 的遊戲資料（另開分頁）$/);
  const { elements: late } = await display('?igdb=366896', sample({ nintendo_url: null,
    exclusivity: { status: 'listed_only', platform: 'NS2' },
    releases: [{ date: '2026-08-01', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }] }));
  // Past the price window, the visitor looks it up; above is not a store (2026-12-06 20:46).
  const alone = versionCell(versionRow(late, 'NS2'), 'store');
  assert.deepEqual(alone.children.map(child => [child.className, child.children.map(line => line.textContent)]),
    [['game-version-shop is-igdb', []], ['game-version-pricenote', ['上市滿一個月，不再追蹤價格', '請自行到商店查詢']]]);
  // Without an IGDB page, an IGDB search by the English name.
  const { elements: unlisted } = await display('?igdb=366896', sample({ nintendo_url: null, url: null,
    exclusivity: { status: 'listed_only', platform: 'NS2' } }));
  const search = versionCell(versionRow(unlisted, 'NS2'), 'store').children[0];
  assert.deepEqual([search.textContent, search.href.startsWith('https://www.igdb.com/search?type=1&q=')], ['IGDB 搜尋 ↗', true]);
  assert.equal(e.get('gameSteam').href, 'https://www.igdb.com/games/fire-emblem-fortunes-weave');
  assert.equal(e.get('gameSteam').textContent, '前往 IGDB 遊戲頁↗');
  assert.equal(e.get('gameSteamMobile').textContent, 'IGDB 遊戲頁 ↗');
});


// An English description is translated only when the reader asks.
const englishDescription = () => sample({ short_description: 'A tactics game.\nSecond paragraph.',
  short_description_language: 'en', short_description_source: 'igdb_original' });
const settle = async () => { for (let turn = 0; turn < 6; turn++) await new Promise(resolve => setImmediate(resolve)); };
const translateControl = e => e.get('descriptionSource').children.find(child => child.classList.contains('description-translate'));

test('without a built-in translator an English description links to Google Translate', async () => {
  const { elements: e } = await display('?igdb=366896', englishDescription());
  assert.equal(e.get('gameDescription').textContent, 'A tactics game.\nSecond paragraph.');
  assert.equal(e.get('gameDescription').lang, 'en');
  const link = translateControl(e);
  assert.equal(link.tagName, 'a');
  assert.equal(link.textContent, 'Google 翻譯 ↗');
  assert.equal(link.href, 'https://translate.google.com/?sl=en&tl=zh-TW&text=A+tactics+game.%0ASecond+paragraph.&op=translate');
  assert.equal(link.target, '_blank');
  assert.equal(link.rel, 'noopener noreferrer');
  assert.equal(e.get('gameDescriptionNote').hidden, true);
});

test('a built-in translator works only on request, labels the result and switches back to the original', async () => {
  const created = [];
  const Translator = { create: async options => { created.push(options);
    return { translate: async text => `譯：${text}` }; } };
  const { elements: e } = await display('?igdb=366896', englishDescription(), null, [], { window: { Translator } });
  const button = translateControl(e);
  assert.equal(button.tagName, 'button');
  assert.equal(button.textContent, '翻譯成中文');
  assert.equal(created.length, 0);
  button.click();
  await settle();
  assert.deepEqual(created.map(row => [row.sourceLanguage, row.targetLanguage]), [['en', 'zh-Hant']]);
  assert.equal(e.get('gameDescription').textContent, '譯：A tactics game.\n譯：Second paragraph.');
  assert.equal(e.get('gameDescription').lang, 'zh-Hant');
  assert.equal(e.get('gameDescriptionNote').hidden, false);
  assert.equal(e.get('gameDescriptionNote').textContent, '瀏覽器機器翻譯，僅供參考；原文是英文。');
  assert.equal(button.textContent, '顯示英文');
  assert.equal(button.attributes['aria-pressed'], 'true');
  button.click();
  await settle();
  assert.equal(e.get('gameDescription').textContent, 'A tactics game.\nSecond paragraph.');
  assert.equal(e.get('gameDescription').lang, 'en');
  assert.equal(e.get('gameDescriptionNote').hidden, true);
  assert.equal(button.textContent, '翻譯成中文');
  button.click();
  await settle();
  // The translation is reused, not requested again.
  assert.equal(created.length, 1);
  assert.equal(e.get('gameDescription').textContent, '譯：A tactics game.\n譯：Second paragraph.');
});

test('a built-in translator that cannot run offers Google Translate instead', async () => {
  const Translator = { create: async () => { throw new Error('NotSupportedError'); } };
  const { elements: e } = await display('?igdb=366896', englishDescription(), null, [], { window: { Translator } });
  translateControl(e).click();
  await settle();
  const fallback = e.get('descriptionSource').children.find(child => child.className === 'description-translate-fallback');
  assert.equal(fallback.hidden, false);
  assert.equal(fallback.children[0].textContent, '這個瀏覽器無法直接翻譯。');
  assert.equal(fallback.children[1].textContent, '改用 Google 翻譯 ↗');
  assert.match(fallback.children[1].href, /^https:\/\/translate\.google\.com\/\?sl=en&tl=zh-TW&text=A\+tactics/);
  assert.equal(translateControl(e).hidden, true);
  assert.equal(e.get('gameDescription').textContent, 'A tactics game.\nSecond paragraph.');
  assert.equal(e.get('gameDescriptionNote').hidden, true);
});

test('Chinese descriptions get no translate control', async () => {
  const Translator = { create: async () => ({ translate: async text => text }) };
  const { elements: e } = await display('?igdb=366896', sample({ short_description: '在森林中冒險。',
    short_description_language: 'zh-TW', short_description_source: 'official_zh_tw' }), null, [], { window: { Translator } });
  assert.equal(e.get('gameDescription').textContent, '在森林中冒險。');
  assert.equal(translateControl(e), undefined);
});

const eshopURL = 'https://ec.nintendo.com/HK/zh/titles/70010000105918';
const consolePrice = (overrides = {}) => ({ currency: 'HKD', free: false, final_cents: 18700, status: 'onsale',
  source: '任天堂 eShop 香港', source_url: eshopURL, checked_at: '2026-10-03T00:30:00Z', ...overrides });

test('a Switch 2 version opens the Hong Kong eShop and shows its HK$ sale in two lines', async () => {
  const payload = sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice({
    original_cents: 37400, discount_pct: 50, discount_ends_at: '2026-10-10T15:59:59Z' }) } });
  const { elements: e } = await display('?igdb=366896', payload);
  assert.equal(shopLink(e, 'NS2').textContent, '任天堂 eShop（香港） ↗');
  assert.equal(shopLink(e, 'NS2').href, eshopURL);
  assert.equal(e.get('gameSteam').textContent, '選擇平台購買↓');
  const store = versionCell(versionRow(e, 'NS2'), 'store');
  // 2026-12-06, the owner: two lines — the price and its cut; the struck regular price and the sale's end.
  const [, price, regular] = store.children;
  assert.equal(price.className, 'game-version-price');
  assert.equal(price.textContent, 'HK$ 187-50%');
  assert.deepEqual(price.children.map(tag => [tag.className, tag.textContent]), [['game-version-cut', '-50%']]);
  assert.equal(regular.className, 'game-version-was');
  assert.equal(regular.textContent, '原價 HK$ 374・特價到 10/10 23:59');
  assert.deepEqual(regular.children.map(part => [part.tagName.toLowerCase(), part.className, part.textContent]), [
    ['span', 'sr-only', '原價 '], ['s', '', 'HK$ 374'], ['span', 'game-version-keep', '特價到 10/10 23:59']]);
  assert.equal(store.children.length, 3);  // No 「確認」 line: the sources say where and when.
});

test('a Switch product not on sale yet shows its listed price alone', async () => {
  // 2026-12-06, the owner: 「未發售但已標價 "HK$148" 就好」.
  const payload = sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice({ status: 'unreleased', final_cents: 14800 }) } });
  const { elements: e } = await display('?igdb=366896', payload);
  const [, price, ...rest] = versionCell(versionRow(e, 'NS2'), 'store').children;
  assert.equal(price.textContent, 'HK$ 148');
  assert.deepEqual([price.children.length, rest.length], [0, 0]);
});

test('prices show for every version together until 30 days after the latest version, then for none', async () => {
  // 2026-12-06, the owner: 「從NS2平台被抓到要準備上市的時候 之前舊平台價格就要開始追蹤 直到NS2平台 上市一個月後 就不追蹤 清掉」.
  const switchURL = 'https://ec.nintendo.com/HK/zh/titles/70010000100001';
  const both = (day, earlier = []) => sample({
    platforms: [{ id: 130, name: 'Nintendo Switch', code: 'NS' }, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
    known_platforms: [{ id: 130, name: 'Nintendo Switch', code: 'NS' }, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
    exclusivity: { status: 'listed_only', platform: 'NS2' },
    releases: [{ date: day, platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }], earlier_releases: earlier,
    platform_urls: { NS: switchURL, NS2: eshopURL },
    platform_prices: { NS: consolePrice({ source_url: switchURL, final_cents: 29800 }), NS2: consolePrice() } });
  const old = [{ date: '2023-03-01', platform: 'NS', precision: 'day', region: 'worldwide', source: 'IGDB' }];
  const prices = e => ['NS', 'NS2'].map(code => versionCell(versionRow(e, code), 'store').children
    .find(child => child.className === 'game-version-price')?.textContent || null);
  // The Switch 2 version is coming: the 2023 Switch version's price shows again beside it.
  let { elements: e } = await display('?igdb=366896', both('2027-01-15', old));
  assert.deepEqual(prices(e), ['HK$ 298', 'HK$ 187']);
  // Out 9/4: the last day is 10/4 (today); out 9/3: no price on either, nor its source.
  ({ elements: e } = await display('?igdb=366896', both('2026-09-04', old)));
  assert.deepEqual(prices(e), ['HK$ 298', 'HK$ 187']);
  ({ elements: e } = await display('?igdb=366896', both('2026-09-03', old)));
  assert.deepEqual(prices(e), [null, null]);
  // Past the window the site no longer follows prices: nothing, not 暫無價格.
  assert.ok(['NS', 'NS2'].every(code => !versionCell(versionRow(e, code), 'store').children
    .some(child => child.className === 'game-version-noprice')));
});

test('a pre-order price is the price alone, and a price that does not hold up is not shown', async () => {
  const preorder = sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice({ status: 'preorder', final_cents: 42900 }) } });
  const { elements: e } = await display('?igdb=366896', preorder);
  const price = versionCell(versionRow(e, 'NS2'), 'store').children.find(child => child.className === 'game-version-price');
  // No 預購 (2026-12-06 20:27, the owner: 「"預購" 這個字眼拿掉」).
  assert.doesNotMatch(price.textContent, /預購/);
  for (const bad of [consolePrice({ currency: 'USD' }), consolePrice({ status: 'free' }), consolePrice({ checked_at: 'yesterday' }),
    consolePrice({ source_url: 'https://example.com/shop' }), consolePrice({ final_cents: -1 })]) {
    const { elements: shown } = await display('?igdb=366896', sample({ platform_prices: { NS2: bad } }));
    assert.ok(!versionCell(versionRow(shown, 'NS2'), 'store').children.some(child => child.className === 'game-version-price'));
  }
});

test('a Switch version the Taiwan eShop sells shows its NT$ price under the Hong Kong shop link', async () => {
  // 2026-12-22, the owner: 「1. 對 2. 看不到」 (Taiwan's product page does not open).
  const taiwan = (overrides = {}) => consolePrice({ currency: 'TWD', source: '任天堂 eShop 台灣', final_cents: 199100, ...overrides });
  for (const code of ['NS', 'NS2']) {
    const { elements: e } = await display('?igdb=366896', { ...sample({
      platforms: [{ id: code === 'NS' ? 130 : 508, name: 'x', code }], known_platforms: [{ id: code === 'NS' ? 130 : 508, name: 'x', code }],
      exclusivity: { status: 'listed_only', platform: code },
      releases: [{ date: '2026-10-15', platform: code, precision: 'day', region: 'worldwide', source: 'IGDB' }],
      platform_urls: { [code]: eshopURL }, platform_prices: { [code]: taiwan() } }), exchange_rates: rates() });
    assert.equal(shopLink(e, code).textContent, '任天堂 eShop（香港） ↗');
    const [, price, ...rest] = versionCell(versionRow(e, code), 'store').children;
    assert.equal(price.textContent, 'NT$ 1,991');  // No 約 NT$: it is the price.
    assert.equal(price.title, '任天堂 eShop 台灣的價格');
    assert.deepEqual([price.children.length, rest.length], [0, 0]);
  }
  const { elements: sale } = await display('?igdb=366896', sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: taiwan({
    final_cents: 89200, original_cents: 119000, discount_pct: 25, discount_ends_at: '2026-10-10T15:59:59Z' }) } }));
  const [, price, regular] = versionCell(versionRow(sale, 'NS2'), 'store').children;
  assert.equal(price.textContent, 'NT$ 892-25%');
  assert.equal(regular.textContent, '原價 NT$ 1,190・特價到 10/10 23:59');
});

test('a PS5 version shows its Taiwan PlayStation Store price in NT$', async () => {
  const product = 'https://store.playstation.com/zh-hant-tw/product/JP0005-PPSA23593_00-APPLICATION00000';
  const payload = ps5Sample({ playstation_url: product, platform_urls: { PS5: product },
    platform_prices: { PS5: { currency: 'TWD', free: false, final_cents: 179000, status: 'onsale', source: 'PlayStation Store 台灣',
      source_url: product, checked_at: '2026-10-04T13:00:00Z' } } });
  const { elements: e } = await display('?igdb=366896&date=2027-01-16', payload);
  const store = versionCell(versionRow(e, 'PS5'), 'store');
  assert.equal(store.children.find(child => child.className === 'game-version-price').textContent, 'NT$ 1,790');
  assert.equal(store.children.at(-1).className, 'game-version-price');
});

// 2026-12-06, the owner (奇塔利亞童話 2): 「PS5遊戲日期 但有商店頁 日期就幫我標未定」, 「這遊戲沒標價格 就幫我標暫無價格」.
const undatedPS5 = (overrides = {}) => ({ platform: 'PS5', precision: 'undated', region: 'taiwan', source: 'official_registry',
  date_basis: 'taiwan_store_undated', store_release_type: 'COMING_SOON', official_source_url: 'https://store.playstation.com/zh-hant-tw/concept/10008772',
  official_source_name: 'PlayStation Store 台灣', official_verified_at: '2026-10-03T15:00:00Z', official_product_id: null,
  official_concept_id: '10008772', ...overrides });
const kitaria = (overrides = {}) => sample({
  name_en: 'Kitaria Fables 2', name_zh_tw: '奇塔利亞童話 2', nintendo_url: null,
  platforms: [{ id: 167, name: 'PlayStation 5', code: 'PS5' }, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
  known_platforms: [{ id: 167, name: 'PlayStation 5', code: 'PS5' }, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
  exclusivity: { status: 'multi_platform' },
  releases: [{ date: '2027-04-22', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
  undated_releases: [undatedPS5()],
  playstation_url: 'https://store.playstation.com/zh-hant-tw/concept/10008772',
  platform_urls: { PS5: 'https://store.playstation.com/zh-hant-tw/concept/10008772' },
  ...overrides,
});

test('a PS5 version its Taiwan store lists without a day says 日期未定, and versions without a price say 暫無價格', async () => {
  const { elements: e } = await display('?igdb=366896&date=2027-04-22', kitaria());
  assert.equal(e.get('gameHeroLabel').textContent, 'Nintendo Switch 2 版發售・全球時間（IGDB）');
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent), ['PS5 版日期未定']);
  assert.deepEqual(versionDates(e), [['NS2', '2027-04-22'], ['PS5', undefined]]);
  assert.equal(versionCell(versionRow(e, 'PS5'), 'dates').textContent, '日期未定');
  // Without a day the tag is gray (the owner, 2026-12-06 17:21: 「日期未定 不是該用灰色表示嗎」).
  assert.deepEqual([rowTag(e, 'NS2'), rowTag(e, 'PS5')], [['sprout', '全球時間 還有約 200 天'], ['unknown', '日期未定']]);
  // In the price window, a version without a price says so: under its shop button, or alone.
  const ps5 = versionCell(versionRow(e, 'PS5'), 'store');
  assert.deepEqual(ps5.children.map(child => [child.className, child.textContent]),
    [['game-version-shop', 'PlayStation 商店 ↗'], ['game-version-noprice', '暫無價格']]);
  const ns2 = versionCell(versionRow(e, 'NS2'), 'store');
  assert.deepEqual(ns2.children.map(child => [child.className, child.textContent]),
    [['game-version-shop is-igdb', 'IGDB 遊戲頁 ↗'], ['game-version-noprice', '暫無價格']]);
  assert.equal(ns2.classList.contains('is-empty'), false);
  // Only the backend's own word counts: a forged row leaves the version 日期未收錄.
  for (const forged of [undatedPS5({ official_source_name: 'IGDB' }), undatedPS5({ source: 'IGDB' }),
    undatedPS5({ official_source_url: 'https://example.com/ps5' }), undatedPS5({ platform: 'NS2' })]) {
    const { elements: shown } = await display('?igdb=366896&date=2027-04-22', kitaria({ undated_releases: [forged] }));
    assert.equal(versionCell(versionRow(shown, 'PS5'), 'dates').textContent, '日期未收錄');
    assert.deepEqual(rowTag(shown, 'PS5'), ['unknown', '日期未收錄']);
  }
  // A dated PS5 row wins over the mark.
  const { elements: dated } = await display('?igdb=366896&date=2027-04-22', kitaria({ releases: [
    { date: '2027-04-22', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' },
    { date: '2027-05-20', platform: 'PS5', precision: 'day', region: 'worldwide', source: 'IGDB', date_basis: 'igdb_calendar_day',
      time_zone: 'Asia/Taipei', timezone_status: 'date_only', source_date: '2027-05-20', source_region: 'worldwide',
      taiwan_release_confirmed: false }] }));
  assert.deepEqual(versionDates(dated), [['NS2', '2027-04-22'], ['PS5', '2027-05-20']]);
});

// 2026-12-06, the owner: 「PS5版月曆不出現 只出現在遊戲頁那邊」 (Warhammer 40,000: Dark
// Heresy): a console game whose only version its store lists without a day, with a
// Steam version, comes apart (undated_games) and shows on the Steam game's page only.
const heresy = (overrides = {}) => sample({
  name_en: 'Dark Heresy', nintendo_url: null, platforms: [{ id: 167, name: 'PlayStation 5', code: 'PS5' }],
  known_platforms: [{ id: 6, name: 'PC' }, { id: 167, name: 'PlayStation 5', code: 'PS5' }], exclusivity: { status: 'multi_platform' },
  websites: [{ url: 'https://store.steampowered.com/app/632950/Steam_Game/' }],
  releases: [], undated_releases: [undatedPS5()],
  playstation_url: 'https://store.playstation.com/zh-hant-tw/concept/10008772',
  platform_urls: { PS5: 'https://store.playstation.com/zh-hant-tw/concept/10008772' }, ...overrides }).games[0];
const apart = (overrides = {}) => ({ ...sample(), games: [], undated_games: [heresy(overrides)] });

test('a Steam game whose PS5 version its store lists without a day shows it on its page only', async () => {
  const { elements: e } = await display('?appid=632950', apart(), steamCatalog());
  assert.deepEqual(versionDates(e), [['Steam', '2027-01-15'], ['PS5', undefined]]);
  assert.equal(versionCell(versionRow(e, 'PS5'), 'dates').textContent, '日期未定');
  assert.equal(shopLink(e, 'PS5').href, 'https://store.playstation.com/zh-hant-tw/concept/10008772');
  assert.equal(e.get('gameHeroLabel').textContent, 'Steam 版發售・台灣時間');
  assert.deepEqual(e.get('gameHeroOthers').children.map(item => item.textContent), ['PS5 版日期未定']);
  assert.deepEqual(titleChips(e), ['Steam 即將上市', 'PS5 日期未定', 'Steam', 'PS5']);
  assert.equal(e.get('gameVersionsAlso').hidden, true);
  // Not for another Steam game, nor without the store's own word.
  for (const payload of [apart({ websites: [{ url: 'https://store.steampowered.com/app/632951/' }] }),
    apart({ undated_releases: [undatedPS5({ official_source_name: 'IGDB' })] })]) {
    const { elements: other } = await display('?appid=632950', payload, steamCatalog());
    assert.deepEqual(versionDates(other), [['Steam', '2027-01-15']]);
  }
});

// 2026-12-06, the owner: 「HK$ 398 後面加上小字寫 約NT 多少錢 無條件進位到整數」.
const rates = (overrides = {}) => ({
  HKD: { twd: 4.22094919, date: '2026-10-03', source: 'fawazahmed0/currency-api', source_url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/hkd.json', checked_at: '2026-10-03T00:30:00Z' },
  JPY: { twd: 0.2057, date: '2026-10-03', source: 'fawazahmed0/currency-api', source_url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/jpy.json', checked_at: '2026-10-03T00:30:00Z' },
  ...overrides });
const withRates = (payload, value = rates()) => ({ ...payload, exchange_rates: value });

test('a HK$ or yen price says about how much it is in Taiwan dollars, rounded up', async () => {
  const approx = e => versionCell(versionRow(e, 'NS2'), 'store').children.find(child => child.className === 'game-version-price')
    ?.children.find(part => part.className === 'game-version-approx');
  // HK$ 398 × 4.2209 = 1,679.9… → 約 NT$ 1,680, last on the price's line, with the rate in its title.
  let { elements: e } = await display('?igdb=366896', withRates(sample({ platform_urls: { NS2: eshopURL },
    platform_prices: { NS2: consolePrice({ final_cents: 39800 }) } })));
  assert.equal(approx(e).textContent, '約 NT$ 1,680');
  assert.equal(approx(e).title, '依 2026/10/03 匯率 1 港幣 ≈ 4.22 新台幣換算，實際金額以付款時為準');
  // A sale: after its cut on the first line; the struck line stays as it is.
  ({ elements: e } = await display('?igdb=366896', withRates(sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice({
    final_cents: 31800, original_cents: 39800, discount_pct: 20, discount_ends_at: '2026-10-10T15:59:59Z' }) } }))));
  const [, price, regular] = versionCell(versionRow(e, 'NS2'), 'store').children;
  assert.deepEqual(price.children.map(part => part.className), ['game-version-cut', 'game-version-approx']);
  assert.equal(price.textContent, 'HK$ 318-20%約 NT$ 1,343');
  assert.equal(regular.textContent, '原價 HK$ 398・特價到 10/10 23:59');
  // Yen: ¥2,970 × 0.2057 = 610.9 → 約 NT$ 611.
  const japan = 'https://store-jp.nintendo.com/item/software/D70010000128617';
  ({ elements: e } = await display('?igdb=366896', withRates(sample({ platform_urls: { NS2: japan }, platform_prices: { NS2: consolePrice({
    currency: 'JPY', final_cents: 297000, status: 'unreleased', source: '任天堂 eShop 日本', source_url: japan }) } }))));
  assert.equal(approx(e).textContent, '約 NT$ 611');
  assert.equal(approx(e).title, '依 2026/10/03 匯率 1 日圓 ≈ 0.206 新台幣換算，實際金額以付款時為準');
  // Free, a rate over a week old, a rate that does not hold up, or none: no 約 NT$.
  for (const [payload, value] of [
    [sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice({ final_cents: 0, free: true }) } }), rates()],
    [sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice() } }), rates({ HKD: { ...rates().HKD, date: '2026-09-26' } })],
    [sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice() } }), rates({ HKD: { ...rates().HKD, twd: 42.2 } })],
    [sample({ platform_urls: { NS2: eshopURL }, platform_prices: { NS2: consolePrice() } }), null]]) {
    ({ elements: e } = await display('?igdb=366896', withRates(payload, value)));
    assert.equal(approx(e), undefined);
  }
  // A week old still counts.
  ({ elements: e } = await display('?igdb=366896', withRates(sample({ platform_urls: { NS2: eshopURL },
    platform_prices: { NS2: consolePrice() } }), rates({ HKD: { ...rates().HKD, date: '2026-09-27' } }))));
  assert.equal(approx(e).textContent, '約 NT$ 790');
  // A Taiwan dollar price has none.
  const product = 'https://store.playstation.com/zh-hant-tw/product/JP0005-PPSA23593_00-APPLICATION00000';
  ({ elements: e } = await display('?igdb=366896&date=2027-01-16', withRates(ps5Sample({ playstation_url: product, platform_urls: { PS5: product },
    platform_prices: { PS5: { currency: 'TWD', free: false, final_cents: 179000, status: 'onsale', source: 'PlayStation Store 台灣',
      source_url: product, checked_at: '2026-10-04T13:00:00Z' } } }))));
  assert.ok(!versionCell(versionRow(e, 'PS5'), 'store').children[1].children.some(part => part.className === 'game-version-approx'));
});

// 2026-12-06, the owner: 「沒有明確時間的地方 幫我對齊下面有時間的 這樣排版比較統一」.
test('a dated row without a clock time keeps an empty time box when another row has one', async () => {
  const boxes = e => versionRows(e).map(row => versionCell(row, 'dates').children[0].children
    .filter(part => part.className.startsWith('game-version-clock')).map(part => [part.className, part.textContent, part.getAttribute?.('aria-hidden') ?? null]));
  const ns2 = { date: '2027-01-16', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' };
  const both = sample({ platforms: [{ id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }], known_platforms: [{ id: 508, code: 'NS2' }, { id: 167, code: 'PS5' }],
    exclusivity: { status: 'multi_platform' }, playstation_url: ps5StoreURL,
    releases: [ns2, officialRelease({ platform: 'PS5', source_timestamp: 1799971200, official_source_url: ps5StoreURL,
      official_source_name: 'PlayStation 台灣', official_concept_id: '10009999', official_product_id: null,
      official_release_time_utc: '2027-01-15T16:00:00Z', official_verified_at: '2026-10-04T13:00:00Z' })] });
  let { elements: e } = await display('?igdb=366896&date=2027-01-16', both);
  assert.deepEqual(boxes(e), [[['game-version-clock is-blank', '', 'true']], [['game-version-clock', ' 00:00', null]]]);
  assert.equal(versionCell(versionRow(e, 'PS5'), 'dates').children[0].children[0].textContent, '2027/01/16（六）');
  // No row with a time: no boxes.
  ({ elements: e } = await display('?igdb=366896&date=2027-01-16', sample({ releases: [ns2] })));
  assert.deepEqual(boxes(e), [[]]);
});

test('a Switch version only the Japan eShop sells shows its price in yen', async () => {
  // 2026-12-06, the owner: 「用日圓」 (Coral Island's Switch 2 version, sold in neither Taiwan nor Hong Kong).
  const japan = 'https://store-jp.nintendo.com/item/software/D70010000128617';
  const yen = (overrides = {}) => ({ currency: 'JPY', free: false, final_cents: 297000, status: 'unreleased',
    source: '任天堂 eShop 日本', source_url: japan, checked_at: '2026-10-03T00:30:00Z', ...overrides });
  const { elements: e } = await display('?igdb=366896', sample({ platform_urls: { NS2: japan }, platform_prices: { NS2: yen() } }));
  const store = versionCell(versionRow(e, 'NS2'), 'store');
  assert.equal(shopLink(e, 'NS2').textContent, '任天堂 eShop（日本） ↗');
  assert.equal(store.children.find(child => child.className === 'game-version-price').textContent, 'JP¥ 2,970');
  const { elements: sale } = await display('?igdb=366896', sample({ platform_urls: { NS2: japan }, platform_prices: { NS2: yen({
    status: 'onsale', final_cents: 207900, original_cents: 297000, discount_pct: 30, discount_ends_at: '2026-10-10T14:59:59Z' }) } }));
  const [, price, regular] = versionCell(versionRow(sale, 'NS2'), 'store').children;
  assert.equal(price.textContent, 'JP¥ 2,079-30%');
  assert.equal(regular.textContent, '原價 JP¥ 2,970・特價到 10/10 22:59');
  // Yen is a Switch eShop's currency only.
  const product = 'https://store.playstation.com/zh-hant-tw/product/JP0005-PPSA23593_00-APPLICATION00000';
  const { elements: ps5 } = await display('?igdb=366896&date=2027-01-16', ps5Sample({ playstation_url: product,
    platform_urls: { PS5: product }, platform_prices: { PS5: yen({ source: 'PlayStation Store 台灣', source_url: product }) } }));
  assert.ok(!versionCell(versionRow(ps5, 'PS5'), 'store').children.some(child => child.className === 'game-version-price'));
});

// The games that get a page of their own for search engines (scripts/seo_games.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { directoryReader } from '../scripts/build_twitch_plan.mjs';
import { searchWords, seoGames } from '../scripts/seo_games.mjs';
import { RadarData as D } from '../src/domain/index.mjs';
import { parseDetailRoute } from '../src/features/detail/context.js';

const read = directoryReader(fileURLToPath(new URL('./fixtures/site-data', import.meta.url)));
const games = seoGames(read, '2026-11-18');

test('every listed game has one row, console-only games under their IGDB id', () => {
  const data = D.datasets(read('catalog.json'), read('steam_preview.json'), read('nintendo_upcoming.json'), read('steam_references.json'), read('followers.json'));
  const listed = new Set([...data.games, ...data.recent, ...data.demoListed].map(game => game.source === 'nintendo' ? `igdb-${game.igdbId}` : String(game.appid)));
  const ids = games.map(game => game.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of listed) assert.ok(ids.includes(id), id);
  assert.ok(ids.some(id => id.startsWith('igdb-')));
  assert.ok(ids.every(id => /^(igdb-)?[1-9]\d*$/.test(id)));
  // The lists link to those pages.
  for (const game of [...data.games, ...data.recent, ...data.demoListed])
    assert.ok(ids.includes(/^\.\/game-((?:igdb-)?\d+)\.html(?:\?date=[\d-]+)?$/.exec(D.detailURL(game))?.[1]), game.name);
});

test('a row holds the names, description, days and store the game page shows', () => {
  const steam = games.find(game => game.id === '2638890');
  assert.equal(steam.name, '鬼武者 Way of the Sword');
  assert.match(steam.description, /劍鬥/);
  assert.equal(steam.language, 'zh-Hant');
  assert.equal(steam.releases[0].platform, 'PC（Steam）');
  assert.match(steam.releases[0].date, /^2026-09-0\d$/);
  assert.deepEqual([steam.topic, steam.facts], ['發售日・有沒有中文', '2026/9/3 已發售（Steam）。支援繁體中文。']);
  const native = games.find(game => game.id.startsWith('igdb-'));
  assert.ok(native.releases.every(row => !row.platform.includes('Steam')));
  assert.ok(native.releases.every(row => row.date ? row.basis : row.note));
});

// The owner, 2026-12-23: the Taiwan unlock time and whether it has Chinese.
const steamDay = (date, utc) => ({ platform: 'Steam', date, precision: 'day', source: 'Steam', ...(utc ? { time_utc: utc } : {}) });
const storeDay = (date, utc) => ({ platform: 'PS5', date, precision: 'day', source: 'official_registry', region: 'taiwan', time_zone: 'Asia/Taipei', taiwan_release_confirmed: true,
  date_basis: 'taiwan_official_calendar_day', timezone_status: 'taiwan_official_date', official_verified_at: '2026-12-05T15:23:32Z',
  official_source_name: 'PlayStation Store 台灣', official_source_url: 'https://store.playstation.com/zh-hant-tw/product/UP8737-PPSA28416_00-SWGALACTICRACER1',
  official_product_id: 'UP8737-PPSA28416_00-SWGALACTICRACER1', ...(utc ? { official_release_time_utc: utc } : {}) });
const igdbDay = (platform, date, region = 'worldwide') => ({ platform, date, precision: 'day', source: 'IGDB', region, date_basis: 'regional_calendar_day',
  timezone_status: 'date_only', taiwan_release_confirmed: false, source_date: date });
const chinese = { tchinese: true, schinese: true, english: true }, simplified = { ...chinese, tchinese: false }, english = { ...simplified, schinese: false };
const words = (releases, fields = {}) => searchWords({ platforms: [...new Set(releases.map(row => row.platform))], releases, languages: chinese, ...fields }, '2026-12-23');

test('a coming game leads with the Taiwan time its store gives, and a version without one says its day alone', () => {
  const steam = steamDay('2027-01-28', '2027-01-28T12:00:00Z');
  assert.deepEqual(words([steam]), { topic: '發售日・台灣解鎖時間', facts: '台灣時間 2027/1/28（四）20:00 解鎖（Steam）。支援繁體中文。' });
  assert.match(words([steam, storeDay('2027-01-28', '2027-01-28T12:00:00Z')]).facts, /^台灣時間 2027\/1\/28（四）20:00 解鎖（Steam、PS5）。/);
  assert.match(words([steam, storeDay('2027-01-28', '2027-01-27T16:00:00Z')]).facts, /^台灣時間 2027\/1\/28（四）解鎖：PS5 00:00、Steam 20:00。/);
  assert.match(words([steam, storeDay('2027-01-28')]).facts, /^台灣時間 2027\/1\/28（四）20:00 解鎖（Steam），PS5 同一天。/);
  // The time the title promises comes before an earlier day without one.
  assert.match(words([steam, storeDay('2027-01-27')]).facts, /^台灣時間 2027\/1\/28（四）20:00 解鎖（Steam）；PS5 2027\/1\/27（三）發售。/);
  assert.match(words([steamDay('2026-05-19', '2026-05-19T03:50:00Z'), storeDay('2027-01-27', '2027-01-26T16:00:00Z')]).facts,
    /^台灣時間 2027\/1\/27（三）00:00 解鎖（PS5）；Steam 已發售。/);
});

test('without a store time the title promises none', () => {
  assert.deepEqual(words([storeDay('2027-01-28')], { languages: null, platformLanguages: { PS5: { languages: chinese } } }),
    { topic: '發售日・有沒有中文', facts: '台灣時間 2027/1/28（四）發售（PS5），幾點解鎖還沒公布。支援繁體中文。' });
  // Another region's day is never called Taiwan's.
  assert.deepEqual(words([igdbDay('PS5', '2027-01-28', 'japan')], { languages: null }),
    { topic: '發售日・平台', facts: '2027/1/28（四）發售（PS5，日本時間・台灣待確認）。' });
  assert.deepEqual(words([], { platforms: ['Steam'], delayed: { from: '2026-12-08', to: '2027-03-31', precision: 'quarter' } }),
    { topic: '發售日・有沒有中文', facts: '延期到 2027 年第一季（Steam，原定 2026/12/8）。支援繁體中文。' });
  assert.match(words([], { platforms: ['Steam'], delayed: { from: '2026-12-08', to: '2027-03-31', precision: null } }).facts, /^延期，新的日期未定（Steam，原定 2026\/12\/8）。/);
  assert.match(words([], { platforms: ['Steam'], demoListing: { precision: 'quarter', start: '2027-01-01', end: '2027-03-31', raw: 'Q1 2027' } }).facts,
    /^預計 2027 年第一季發售（Steam），現在有免費試玩。/);
});

test('a game that is out says its days, newest first, and whose versions have Chinese', () => {
  assert.deepEqual(words([steamDay('2026-09-04', '2026-09-04T04:00:00Z')]), { topic: '發售日・有沒有中文', facts: '2026/9/4 已發售（Steam）。支援繁體中文。' });
  const both = [steamDay('2026-07-31'), storeDay('2026-10-08')];
  assert.equal(words(both).facts, '2026/10/8 已發售（PS5）；Steam 2026/7/31。支援繁體中文（Steam）。');
  assert.equal(words(both, { undatedPlatforms: ['NS2'], platforms: ['Steam', 'NS2', 'PS5'], platformLanguages: { NS2: { languages: chinese }, PS5: { languages: chinese } } }).facts,
    '2026/10/8 已發售（PS5）；Steam 2026/7/31；NS2 日期未定。支援繁體中文。');
  for (const [languages, said] of [[simplified, '有簡體中文，沒有繁體中文。'], [english, '沒有中文，支援英文。'], [{ ...english, english: false }, '沒有中文。'],
    [{ tchinese: null, schinese: null, chinese: true }, '支援中文（繁體或簡體待確認）。'], [{ tchinese: null, schinese: null, english: true }, ''], [null, '']])
    assert.equal(words([steamDay('2026-09-04')], { languages }).facts, `2026/9/4 已發售（Steam）。${said}`);
});

test('the file name of a game’s own page names the game', () => {
  const route = (search, path) => { const { appid, igdbId, nintendoRoute } = parseDetailRoute(search, path); return { appid, igdbId, nintendoRoute }; };
  assert.deepEqual(route('', '/game-trend-radar/game-42.html'), { appid: 42, igdbId: null, nintendoRoute: false });
  assert.deepEqual(route('?appid=7', '/game-trend-radar/game-igdb-42.html'), { appid: null, igdbId: 42, nintendoRoute: true });
  assert.deepEqual(route('?appid=7', '/game-trend-radar/game.html'), { appid: 7, igdbId: null, nintendoRoute: false });
});

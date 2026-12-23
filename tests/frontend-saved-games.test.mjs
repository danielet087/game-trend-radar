import test from 'node:test';
import assert from 'node:assert/strict';
import { RadarData as D } from '../src/domain/index.mjs';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';
import { FilterState } from '../src/features/catalog/filter-state.ts';
import { selectCatalog } from '../src/features/catalog/selectors.ts';
import { readTodayLabels, withUnlisted } from '../src/features/favorites/saved-games.ts';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { savedIdsReader } from '../scripts/build_twitch_plan.mjs';

// 我的收藏 (2026-12-23, the owner: 「已上市」換成今天的結論；只有 Twitch 資料的遊戲也能收藏).
const NOW = Date.parse('2026-12-23T04:30:00Z'), TODAY = '2026-12-23';
const steam = { appid: 100, name: 'Sky Planet', name_en: 'Sky Planet', followers: 9000, release_start: '2026-12-20' };
const proof = { schema_version: 1, method: 'twitch_igdb_external_steam_v1', appid: 300, twitch_game_id: '3000', igdb_id: 503, checked_at: '2026-12-10T05:00:00Z',
  source_database_revision: 'b'.repeat(64), source_database_generation: 40, source_database_namespace: 'danielet087/game-trend-radar@main',
  source_enrollment: { min_viewers: 7000, observed_at: '2026-12-10T04:00:00Z', source: 'igdb_first_release_date', viewer_count: 8120 } };
const admitted = { appid: 300, name: 'Night Lab', name_en: 'Night Lab', followers: 40, release_start: '2026-12-10', steam_type: 'game', sexual_content_screened: true,
  release_precision: 'day', release_display_precision: 'date_full', release_date_timezone: 'Asia/Taipei', release_time_utc: '2026-12-10T02:00:00Z', release_end: '2026-12-10',
  follower_checked_at: '2026-12-10T05:00:00Z', twitch_admission: proof };
const reference = (appid, name, twitch, igdb, changes = {}) => ({ appid, name, name_en: name, steam_type: 'game', followers: null, sexual_content_screened: true,
  release_start: '2026-12-03', release_precision: 'day', reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [igdb], console_titles: [], twitch_game_ids: [twitch],
    twitch_titles: [name], title_match: 'exact' }, ...changes });
const catalog = { games: [steam, admitted] };
const references = { schema_version: 1, games: [reference(400, 'Paper Boat', '4000', 504),
  reference(410, 'Rest Stop', '4100', 514, { release_start: null, release_precision: null, release_coming_soon: true })] };
const profile = (id, igdb_id, name, release, changes = {}) => ({ twitch_game_id: id, igdb_id, name, name_zh_tw: null, cover_image_id: 'codulh',
  platforms: [{ id: 6, name: 'PC (Microsoft Windows)' }], releases: release ? [{ platform_id: 6, ...release }] : [], steam_appids: [], ...changes });
const profiles = { schema_version: 1, games: { 5000: profile('5000', 505, 'Petit Planet', { date: '2026-12-04', precision: 'day' }),
  5100: profile('5100', 515, 'Moji Blade', { date: '2027-12-31', precision: 'year' }), 5200: profile('5200', 525, 'No Day Yet', null) } };
const plan = { schema_version: 2, date: TODAY, now: NOW - 1800000, snapshot_generated_at: '2026-12-23T04:00:00Z', channel: { ...SLOT_DEFAULTS }, previous: null,
  games: { 1000: { ids: [100, 'igdb:501'] }, 3000: { ids: [300, 'igdb:503'] }, 4000: { ids: [400, 'igdb:504'] }, 5000: { ids: ['igdb:505'] }, 6000: {} },
  groups: { 1000: { global: 'hot', zh: 'skip' }, 3000: { global: 'skip', zh: 'skip' }, 5000: { global: 'crowded', zh: 'watch' } } };
const slots = { schema_version: 2, date: TODAY, now: plan.now, previous: null, hours: {},
  today: { codes: [['trial', 'behind'], ['watch', 'low']], games: { 1000: { global: '1', zh: '0' } } } };
const reader = files => { const asked = [], read = async (path, valid) => { asked.push(path); const value = files[path.replace('./data/', '')]; return value && valid(value) ? value : null; }; return Object.assign(read, { asked }); };
const dataset = () => D.datasets(catalog, null, null, references);
const device = (t, items = {}) => {
  globalThis.localStorage = { getItem: key => items[key] ?? null, setItem() {} };
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  t.after(() => { delete globalThis.localStorage; });
};

test('a saved game that is followed has today\'s label, by its AppID or its IGDB number', async t => {
  device(t);
  const read = reader({ 'twitch_plan.json': plan }), label = await readTodayLabels(read);
  assert.deepEqual(label({ appid: 100, savedAliases: [100] }), { group: 'hot', text: '全球值得開' });
  assert.deepEqual(label({ appid: 'igdb:503', savedAliases: ['igdb:503', 300] }), { group: 'skip', text: '先不用排' });
  assert.deepEqual(label({ appid: 'igdb:505', savedAliases: ['igdb:505'] }), { group: 'watch', text: '中文區先觀察' });
  // Not followed any more (nothing says 已停止記錄 here), and followed without a label yet.
  assert.equal(label({ appid: 999, savedAliases: [999] }), null);
  assert.equal(label({ appid: 400, savedAliases: [400] }), null);
  assert.deepEqual(read.asked, ['./data/twitch_plan.json']);
});

test('the label goes by the region and the 我的台 kept on this device', async t => {
  device(t, { 'game-trend-radar:settings:v1': '{"region":"zh"}' });
  const game = { appid: 100, savedAliases: [100] };
  assert.deepEqual((await readTodayLabels(reader({ 'twitch_plan.json': plan })))(game), { group: 'skip', text: '中文區先不用排' });
  globalThis.localStorage.getItem = key => key.endsWith('my-channel:v1') ? '{"viewers":30,"start":20,"end":24}' : null;
  assert.deepEqual((await readTodayLabels(reader({ 'twitch_plan.json': plan, 'twitch_plan_slots.json': slots })))(game), { group: 'trial', text: '中文區值得試播' });
  // Its labels were not read: none is shown, rather than another 我的台's.
  assert.equal((await readTodayLabels(reader({ 'twitch_plan.json': plan })))(game), null);
});

test('a list more than a day old, or none, leaves the cards as they were', async t => {
  device(t);
  const game = { appid: 100, savedAliases: [100] };
  assert.equal((await readTodayLabels(reader({ 'twitch_plan.json': { ...plan, now: NOW - 25 * 3600000 } })))(game), null);
  assert.equal((await readTodayLabels(reader({})))(game), null);
  assert.equal((await readTodayLabels(async () => { throw new Error('offline'); }))(game), null);
  // One from before the deploy wrote which games these are.
  assert.equal((await readTodayLabels(reader({ 'twitch_plan.json': { ...plan, games: { 1000: {} } } })))(game), null);
});

function listed(data, saved) {
  const filters = new FilterState('saved', TODAY, D, R, new URLSearchParams());
  filters.configure({ minimum: ['0', '5000'], sort: ['date', 'followers', 'name'] });
  return selectCatalog(data, filters, D, R, new Set(saved)).items.map(game => [game.name, game.date || game.estimate || '', D.detailURL(game)]);
}

test('what is saved from a page of its own is listed too, with a link to that page', async () => {
  const saved = new Set([100, 400, 410, 'igdb:505', 'igdb:515', 'igdb:525']), read = reader({ 'twitch_profiles.json': profiles });
  const data = await withUnlisted(dataset(), saved, read);
  assert.deepEqual(listed(data, saved), [
    ['Paper Boat', '2026-12-03', './game.html?appid=400'], ['Petit Planet', '2026-12-04', './game.html?twitch=5000'], ['Sky Planet', '2026-12-20', './game-100.html'],
    // Without a day they come last, IGDB's window in place of one.
    ['Moji Blade', '預計 2027 年', './game.html?twitch=5100'], ['No Day Yet', '', './game.html?twitch=5200'], ['Rest Stop', '', './game.html?appid=410']]);
  // Without the profiles the others stay.
  assert.deepEqual(listed(await withUnlisted(dataset(), saved, async () => { throw new Error('offline'); }), saved).map(row => row[0]), ['Paper Boat', 'Sky Planet', 'Rest Stop']);
  assert.equal(data.games.some(game => game.name === 'No Day Yet'), false);
});

test('a game saved by its IGDB number is the same game once it has a Steam page, and the profiles are not read for it', async () => {
  const saved = new Set(['igdb:503', 'igdb:504']), read = reader({ 'twitch_profiles.json': profiles }), data = await withUnlisted(dataset(), saved, read);
  assert.deepEqual(listed(data, saved), [['Paper Boat', '2026-12-03', './game.html?appid=400'], ['Night Lab', '2026-12-10', './game-300.html']]);
  assert.deepEqual(read.asked, []);
});

test('the deploy writes what a followed game may be saved as', () => {
  const files = { 'steam_references.json': references, 'catalog.json': catalog, 'twitch_profiles.json': profiles };
  const ids = savedIdsReader(name => files[name] ?? null);
  // Its own Steam match, the archive's, and the IGDB number of the snapshot or of its profile.
  assert.deepEqual(ids({ game_id: '1000', igdb_id: '501', steam_matches: [{ steam_appid: 100 }] }, { steam_appids: ['100', '101'] }), [100, 101, 'igdb:501']);
  // Named by a listed game's admission, and by a Steam reference.
  assert.deepEqual(ids({ game_id: '3000' }, undefined), [300]);
  assert.deepEqual(ids({ game_id: '4000', igdb_id: 504 }, {}), [400, 'igdb:504']);
  assert.deepEqual(ids({ game_id: '5000' }), ['igdb:505']);
  assert.deepEqual(savedIdsReader(() => null)({ game_id: '9' }), []);
});

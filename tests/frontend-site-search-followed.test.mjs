import test from 'node:test';
import assert from 'node:assert/strict';
import { RadarData as D } from '../src/domain/index.mjs';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';
import { FilterState } from '../src/features/catalog/filter-state.ts';
import { cardDate, selectCatalog } from '../src/features/catalog/selectors.ts';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { planLabel } from '../src/features/twitch/plan-label.js';
import { followedGames } from '../src/shared/search/followed.ts';
import { LIMITS, buildIndex, searchIndex } from '../src/shared/search/match.ts';

// The search's 「實況追蹤」 (2026-12-23, the owner: 「開台選題的遊戲也搜得到」):
// Petit Planet was 值得開 in both regions while the search said 找不到.
const TODAY = '2026-12-23';
const steam = { appid: 100, name: 'Sky Planet', name_en: 'Sky Planet', display_name: '天空星球', followers: 9000, release_start: '2026-12-20',
  language_support: { tchinese: true }, tags: ['Action'] };
// Listed because people streamed it: its Twitch game keeps a profile, with no Steam AppID of its own.
const admitted = { appid: 300, name: 'Night Lab', name_en: 'Night Lab', display_name: 'Night Lab', followers: 40, release_start: '2026-12-10',
  steam_type: 'game', sexual_content_screened: true, release_precision: 'day', release_display_precision: 'date_full',
  release_date_timezone: 'Asia/Taipei', release_time_utc: '2026-12-10T02:00:00Z', release_end: '2026-12-10', follower_checked_at: '2026-12-10T05:00:00Z',
  language_support: { english: true }, twitch_admission: { schema_version: 1, method: 'twitch_igdb_external_steam_v1', appid: 300,
    twitch_game_id: '226476395', igdb_id: 500, checked_at: '2026-12-10T05:00:00Z', source_database_revision: 'b'.repeat(64),
    source_database_generation: 40, source_database_namespace: 'danielet087/game-trend-radar@main',
    source_enrollment: { min_viewers: 7000, observed_at: '2026-12-10T04:00:00Z', source: 'igdb_first_release_date', viewer_count: 8120 } } };
const reference = (appid, name, twitch, changes = {}, title = name) => ({
  appid, name, name_en: name, display_name: name, display_name_source: 'english', steam_type: 'game', followers: null,
  sexual_content_screened: true, language_support: { english: true }, release_start: '2026-12-03', release_precision: 'day',
  reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [appid], console_titles: [], twitch_game_ids: [twitch],
    twitch_titles: [title], title_match: 'exact' }, ...changes });
const references = { schema_version: 1, games: [
  reference(4542740, 'Dinghai: The Ocean Pillar', '232730099', { display_name: '定海', display_name_source: 'tchinese' }, 'Dinghai Online'),
  reference(4547180, 'REST STOP', '1693890652', { release_start: null, release_precision: null, release_coming_soon: true }),
] };
const native = { schema_version: 1, games: [{ id: 'igdb:99', igdb_id: 99, name_en: 'Harbor Planet', hypes: 40, sexual_content_screened: true,
  platform_data_complete: true, platforms: [{ id: 167, code: 'PS5' }], known_platforms: [{ id: 167, code: 'PS5' }],
  releases: [{ date: '2026-12-18', platform: 'PS5', precision: 'day', source: 'IGDB', date_basis: 'igdb_calendar_day', time_zone: 'Asia/Taipei',
    timezone_status: 'date_only', source_date: '2026-12-18', region: 'worldwide', source_region: 'worldwide', taiwan_release_confirmed: false }],
  url: 'https://www.igdb.com/games/harbor-planet' }] };
const profile = (id, name, changes = {}) => ({ twitch_game_id: id, igdb_id: Number(id), name, name_zh_tw: null, cover_image_id: 'codulh',
  platforms: [{ id: 6, name: 'PC (Microsoft Windows)' }, { id: 39, name: 'iOS' }, { id: 508, name: 'Nintendo Switch 2' }],
  releases: [{ platform_id: 6, date: '2026-12-04', precision: 'day' }, { platform_id: 508, date: '2027-12-31', precision: 'year' }],
  steam_appids: [], content_withheld: false, ...changes });
const PETIT = '2110853464';
const profiles = { schema_version: 1, games: Object.fromEntries([
  profile(PETIT, 'Petit Planet'),
  profile('791047566', 'Planet Exterminauts', { releases: [{ platform_id: 6, date: '2027-12-31', precision: 'year' }] }),
  profile('1434542257', 'Unspoken Planet', { platforms: [{ id: 82, name: 'Web browser' }], releases: [], content_withheld: true }),
  // Games 全部遊戲 has already: by a Steam page of its own, its AppID, its Twitch admission, its console page and its name.
  profile('232730099', 'Dinghai: The Ocean Pillar'), profile('1', 'Sky Planet (Twitch)', { steam_appids: [100] }),
  profile('226476395', 'Night Lab: Planet'), profile('2', 'Harbor Planet Remake', { igdb_id: 99 }), profile('3', 'SKY PLANET'),
].map(row => [row.twitch_game_id, row])) };
const plan = { channel: { ...SLOT_DEFAULTS }, games: { [PETIT]: {}, 232730099: {}, 1693890652: {}, 791047566: {} },
  groups: { [PETIT]: { global: 'hot', zh: 'hot' }, 232730099: { global: 'skip', zh: 'cooled' }, 1693890652: { global: 'pre', zh: 'pre' } } };
const slots = { today: { codes: [['trial', 'behind'], ['watch', 'low'], ['skip', 'quiet']], games: { [PETIT]: { global: '2', zh: '1' } } } };

const catalog = { games: [steam, admitted] };
const data = R.enrich(D.datasets(catalog, null, native, references), catalog, null, references);
const base = buildIndex(data, D, R, TODAY, game => cardDate(game, D));
const followed = (changes = {}) => followedGames({ games: base.games, pageOnly: data.pageOnly, catalog, references, native, profiles, plan, slots, ...changes });
const index = { ...base, followed: followed() };

test('the games of 開台選題 that no list has are a group of their own, with their page and today\'s label', () => {
  const planet = searchIndex(index, 'planet');
  assert.deepEqual(planet.games.map(game => game.name), ['天空星球', 'Harbor Planet']);
  assert.deepEqual(planet.followed.map(game => [game.name, game.url, game.date, game.status, game.label?.text]), [
    ['Petit Planet', `./game.html?twitch=${PETIT}`, '2026-12-04', '已上市', '值得開'],
    // Without a day they come last: a window as the game page says it, or none at all.
    ['Planet Exterminauts', './game.html?twitch=791047566', '', '預計 2027 年', undefined],
    ['Unspoken Planet', './game.html?twitch=1434542257', '', '日期未定', '已停止記錄'],
  ]);
  assert.deepEqual(planet.followed.map(game => game.chips.map(chip => chip.label)), [['PC', 'NS2', '手機'], ['PC', 'NS2', '手機'], []]);
  assert.equal(planet.followed[0].art, 'https://images.igdb.com/igdb/image/upload/t_cover_big/codulh.jpg');
  assert.equal(planet.followed[2].art, '');
  assert.deepEqual(planet.followed[0].titleParts, [{ text: 'Petit ', hit: false }, { text: 'Planet', hit: true }]);
  // A Twitch game's Steam version, by any of its names, Twitch's too; it opens the page by its parameters, as on 開台選題.
  for (const term of ['定海', 'dinghai', 'dinghai online']) {
    const [game] = searchIndex(index, term).followed;
    assert.deepEqual([game.name, game.sub, game.url, game.label], ['定海', 'Dinghai: The Ocean Pillar', './game.html?appid=4542740',
      { group: 'skip', text: '全球先不用排' }]);
  }
  const [rest] = searchIndex(index, 'rest stop').followed;
  assert.deepEqual([rest.status, rest.label.text], ['日期未定', '提前試玩']);
  assert.equal(searchIndex(index, '4547180').followed[0].exact, true);
});

test('a game 全部遊戲 has is not repeated, and the group changes no other number', () => {
  assert.deepEqual(index.followed.map(game => game.name).sort(), ['Petit Planet', 'Planet Exterminauts', 'REST STOP', 'Unspoken Planet', '定海']);
  // Without the console or reference files their games keep a page of their own.
  assert.equal(followed({ native: null }).some(game => game.name === 'Harbor Planet Remake'), true);
  for (const term of ['planet', 'petit planet', '定海']) {
    const filters = new FilterState('all', TODAY, D, R, new URLSearchParams());
    filters.configure({ minimum: ['0', '5000'], sort: ['date', 'followers', 'name', 'newest'], period: ['', 'future', 'past'], language: ['', 'tchinese'] });
    filters.state.term = term;
    const { pageCount, tags } = searchIndex(index, term);
    assert.equal(pageCount, selectCatalog(data, filters, D, R, new Set()).items.length, term);
    assert.deepEqual([pageCount, tags], [searchIndex(base, term).pageCount, searchIndex(base, term).tags], term);
  }
  const many = { ...index, followed: Array.from({ length: 9 }, () => index.followed[0]) };
  assert.deepEqual([searchIndex(many, '定海').followed.length, searchIndex(many, '定海').followedCount], [LIMITS.followed, 9]);
});

test('the label is today\'s for 我的台, and left out when it cannot be known', () => {
  const channel = { viewers: 30, start: 20, end: 24 };
  assert.deepEqual(planLabel(PETIT, plan, null), { group: 'hot', text: '值得開' });
  // Another 我的台: the region with the better label, named because the two differ.
  assert.deepEqual(planLabel(PETIT, plan, slots, { channel }), { group: 'watch', text: '中文區先觀察' });
  assert.equal(planLabel(PETIT, plan, null, { channel }), null);
  // One region only: its own label, still named where the other one says something else.
  assert.deepEqual(['global', 'zh'].map(view => planLabel(PETIT, plan, slots, { channel, view }).text), ['全球先不用排', '中文區先觀察']);
  assert.equal(planLabel(PETIT, plan, slots, { view: 'zh' }).text, '值得開');
  // Not listed before its launch (no groups), no hourly record yet, and no list at all.
  assert.equal(planLabel('791047566', plan, slots), null);
  assert.equal(planLabel(PETIT, { ...plan, groups: { [PETIT]: { global: 'none', zh: 'none' } } }, slots), null);
  assert.equal(planLabel(PETIT, null, null), null);
  assert.deepEqual(planLabel('5', plan, slots), { group: 'stopped', text: '已停止記錄' });
});

import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { RadarData as D } from '../src/domain/index.mjs';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';
import { FilterState } from '../src/features/catalog/filter-state.ts';
import { cardsByDay, selectCatalog } from '../src/features/catalog/selectors.ts';
import { buildIndex, searchIndex } from '../src/shared/search/match.ts';
import { keepSetting, setting } from '../src/shared/settings.js';

// 語言 and 平台 on the lists (2026-12-23, the owner: 「清單頁可以選平台和語言」, 「選一次，到處都照著篩」).
const TODAY = '2026-10-08', LISTS = ['home', 'date', 'upcoming', 'released', 'all', 'explore'];
function lists(mode, search = '') {
  const filters = new FilterState(mode, TODAY, D, R, new URLSearchParams(search));
  filters.configure({ minimum: ['0', '5000'], sort: mode === 'released' ? ['newest', 'followers'] : ['date', 'followers', 'name', 'newest'],
    period: mode === 'explore' ? ['future', 'past', 'all'] : ['', 'future', 'past'] });
  filters.restore(new URLSearchParams(search));
  return filters;
}
const asked = ({ state }) => [state.language, [...state.platforms]];
const address = (filters, from = '') => decodeURIComponent(filters.url(`https://radar.test/list.html${from}`).search);
afterEach(() => { keepSetting('language', ''); keepSetting('platforms', []); keepSetting('region', undefined); });

test('what is kept on the device filters every list but 我的收藏; the address goes first, and its 「any」 is nothing', () => {
  keepSetting('language', 'tchinese'); keepSetting('platforms', ['NS2', 'PC']);
  for (const mode of LISTS) {
    assert.deepEqual(asked(lists(mode)), ['tchinese', ['PC', 'NS2']], mode);
    assert.equal(lists(mode).active, true, mode);
    assert.deepEqual(asked(lists(mode, 'language=japanese')), ['japanese', ['PC', 'NS2']], mode);
    assert.deepEqual(asked(lists(mode, 'platform=PS5&platform=NS')), ['tchinese', ['PS5', 'NS']], mode);
    assert.deepEqual(asked(lists(mode, 'language=any&platform=any')), ['', []], mode);
  }
  assert.deepEqual(asked(lists('saved', 'language=japanese&platform=PS5')), ['', []]);
  assert.equal(lists('saved').active, false);
  assert.equal(address(lists('saved')), '');
  // What another version of the site, or nobody, wrote there.
  assert.deepEqual(asked(lists('all', 'language=klingon&platform=Amiga')), ['', []]);
  keepSetting('language', 'klingon'); keepSetting('platforms', 'PS5');
  assert.deepEqual(asked(lists('all')), ['', []]);
  keepSetting('platforms', ['Amiga', 'NS']);
  assert.deepEqual(asked(lists('all')), ['', ['NS']]);
});

test('a choice is kept for the other pages, one by one, and is in the address', () => {
  keepSetting('region', 'zh');
  const filters = lists('upcoming');
  assert.equal(address(filters), '');
  filters.ask({ platforms: ['PS5', 'NS2'] });
  assert.deepEqual([setting('platforms'), setting('language'), setting('region')], [['PS5', 'NS2'], '', 'zh']);
  assert.equal(address(filters, '?platform=PC&q=old&lang=x'), '?lang=x&platform=PS5&platform=NS2');
  filters.ask({ language: 'chinese' });
  assert.deepEqual(asked(lists('home')), ['chinese', ['PS5', 'NS2']]);
  assert.equal(address(filters), '?language=chinese&platform=PS5&platform=NS2');
  assert.equal(address(lists('date', 'date=2026-10-10')), '?language=chinese&platform=PS5&platform=NS2');
});

test('a page opened without what is kept stays so, and leaves it as it is', () => {
  keepSetting('language', 'tchinese'); keepSetting('platforms', ['PC']);
  const filters = lists('all', 'q=star&language=any&platform=any');
  assert.equal(address(filters), '?q=star&language=any&platform=any');
  filters.reset();
  assert.equal(filters.active, false);
  assert.deepEqual([setting('language'), setting('platforms')], ['tchinese', ['PC']]);
  assert.equal(address(filters), '?language=any&platform=any');
  // 清除篩選 where they do filter: for every page.
  const other = lists('explore', 'period=past&tag=RPG');
  other.reset();
  assert.deepEqual([setting('language'), setting('platforms')], ['', []]);
  assert.deepEqual([other.active, other.state.period, address(other)], [false, 'past', '?period=past']);
});

test('they are filters, and nothing that is looked for on this page alone', () => {
  keepSetting('platforms', ['NS']);
  assert.deepEqual([lists('home').active, lists('home').searching], [true, false]);
  assert.deepEqual([lists('home', 'q=star').active, lists('home', 'q=star').searching], [true, true]);
  assert.equal(lists('all', 'period=past').searching, true);
  assert.equal(lists('explore', 'period=past').searching, false);
});

const day = (platform, date) => ({ date, platform, precision: 'day', source: 'IGDB', date_basis: 'igdb_calendar_day', time_zone: 'Asia/Taipei',
  timezone_status: 'date_only', source_date: date, region: 'worldwide', source_region: 'worldwide', taiwan_release_confirmed: false });
const IDS = { PS5: 167, NS2: 508, NS: 130 };
const speech = codes => ({ status: 'confirmed', region: 'japan', languages: { tchinese: codes.includes('zh-Hant'), schinese: codes.includes('zh-Hans'), english: codes.includes('en'), chinese: codes.some(code => code.startsWith('zh')) },
  supported_languages: codes.map(code => ({ code, name: code })), complete: true, source: '任天堂日本商店', source_url: 'https://store-jp.nintendo.com/item/software/D70010000096814',
  checked_at: '2026-10-05T13:10:00Z', evidence_type: 'official_product_languages' });
const steam = (appid, name, date, languages = ['tchinese', 'schinese'], more = {}) => ({ appid, name, display_name: name, followers: 9000, release_start: date,
  language_support: Object.fromEntries(languages.map(code => [code, true])), ...more });
const native = (id, name, releases, { appid = null, more = {} } = {}) => ({ id: `igdb:${id}`, igdb_id: id, name_en: name, name_zh_tw: name, hypes: 40, sexual_content_screened: true, platform_data_complete: true,
  platforms: releases.map(({ platform }) => ({ id: IDS[platform], code: platform })), known_platforms: [...releases.map(({ platform }) => ({ id: IDS[platform], code: platform })), ...(appid ? [{ id: 6, name: 'PC' }] : [])], releases,
  websites: appid ? [{ url: `https://store.steampowered.com/app/${appid}/` }] : [], url: `https://www.igdb.com/games/${id}`, ...more });
const site = (games, consoles) => R.enrich(D.datasets({ version: 3, generated_at: '2026-10-08T05:00:00Z', games }, null, { schema_version: 1, games: consoles }), { games }, null, null);
const pick = (data, mode, search) => selectCatalog(data, lists(mode, search), D, R, new Set());
const named = result => result.items.map(game => game.name);
const text = platforms => platforms.map(code => `platform=${code}`).join('&');

// On Steam since the spring, on NS2 in two days and on PS5 in twenty: its card names all three.
const later = [steam(42, '移植', '2026-10-06'), [day('NS2', '2026-10-10'), day('PS5', '2026-10-28')]];
const data = site([later[0], steam(43, '只有電腦', '2026-10-11')], [native(99, '移植', later[1], { appid: 42 }), native(98, '只有主機', [day('NS', '2026-10-09')])]);

test('a day lists what comes out on a platform then; 全部遊戲 and TAG 探索 what the card says', () => {
  assert.deepEqual(named(pick(data, 'home', `month=2026-10&${text(['NS2'])}`)), ['移植']);
  assert.deepEqual(pick(data, 'home', `month=2026-10&${text(['NS2', 'PC'])}`).items.map(game => [game.name, game.date]), [['移植', '2026-10-06'], ['移植', '2026-10-10'], ['只有電腦', '2026-10-11']]);
  // Out on NS2 that day, on Steam for days.
  assert.deepEqual(named(pick(data, 'date', `date=2026-10-10&${text(['PC'])}`)), []);
  assert.deepEqual(named(pick(data, 'date', `date=2026-10-10&${text(['NS2'])}`)), ['移植']);
  assert.deepEqual(named(pick(data, 'released', text(['PC']))), ['移植']);
  assert.deepEqual(named(pick(data, 'released', text(['NS2']))), []);
  assert.deepEqual(named(pick(data, 'upcoming', text(['PC']))), ['只有電腦']);
  assert.deepEqual(named(pick(data, 'upcoming', text(['NS']))), ['只有主機']);
  for (const mode of ['all', 'explore']) {
    const rest = mode === 'explore' ? '&period=all' : '';
    for (const code of ['PC', 'NS2', 'PS5']) assert.ok(named(pick(data, mode, text([code]) + rest)).includes('移植'), `${mode} ${code}`);
    assert.deepEqual(named(pick(data, mode, text(['NS']) + rest)), ['只有主機'], mode);
    // Any of them will do, and nothing asked is everything.
    assert.equal(pick(data, mode, text(['PC', 'NS']) + rest).items.length, 3, mode);
    assert.equal(pick(data, mode, rest).items.length, 3, mode);
  }
});

test('with a platform asked for, 即將上市 and 近期上市 show and sort by the day of that one', () => {
  const days = (mode, search) => pick(data, mode, search).items.map(game => [game.name, game.date, game.releasePlatforms.join()]);
  assert.deepEqual(days('upcoming', text(['PS5', 'PC'])), [['只有電腦', '2026-10-11', 'Steam'], ['移植', '2026-10-28', 'PS5']]);
  // A game is listed once, by the first of the days that fit; 近期上市 by the last.
  assert.deepEqual(days('upcoming', text(['PS5', 'NS2'])), [['移植', '2026-10-10', 'NS2']]);
  const out = site([steam(42, '移植', '2026-09-20')], [native(99, '移植', [day('NS2', '2026-10-01'), day('PS5', '2026-10-07')], { appid: 42 })]);
  assert.deepEqual(pick(out, 'released', text(['PC', 'NS2'])).items.map(game => game.date), ['2026-10-01']);
  assert.deepEqual(pick(out, 'released', text(['PS5', 'NS2'])).items.map(game => game.date), ['2026-10-07']);
  // Their cards are that day's then (GameCard's `event`); 全部遊戲's never are.
  assert.deepEqual(LISTS.map(mode => cardsByDay(lists(mode))), [true, true, false, false, false, false]);
  assert.deepEqual(LISTS.map(mode => cardsByDay(lists(mode, 'platform=NS'))), [true, true, true, true, false, false]);
});

test('a console version that comes out by itself goes by its own languages, once a store lists them', () => {
  const own = (support, date = '2026-10-06', days = later[1]) => site([steam(42, '移植', date)], [native(99, '移植', days, { appid: 42, more: support ? { platform_language_support: { NS2: support } } : {} })]);
  const on = (data, language, date = '2026-10-10') => pick(data, 'date', `date=${date}&language=${language}`).items.length;
  const japan = own(speech(['ja', 'en']));
  assert.deepEqual(['tchinese', 'chinese', 'english', 'japanese'].map(code => on(japan, code)), [0, 0, 1, 1]);
  // Nobody lists the NS2 version's, or it is the Steam version's day: the game's.
  assert.deepEqual(['tchinese', 'chinese', 'english'].map(code => on(own(null), code)), [1, 1, 0]);
  assert.equal(on(japan, 'tchinese', '2026-10-06'), 1);
  assert.equal(on(japan, 'tchinese', '2026-10-28'), 1);
  // Both versions on one day: the card names the game's.
  assert.deepEqual(['tchinese', 'japanese'].map(code => on(own(speech(['ja', 'en']), '2026-10-10'), code)), [1, 0]);
  // 即將上市's card is of the game, until a platform makes it one day's.
  const next = own(speech(['ja', 'en']), '2026-10-06', [day('NS2', '2026-10-10')]);
  assert.equal(pick(next, 'upcoming', 'language=tchinese').items.length, 1);
  assert.equal(pick(next, 'upcoming', 'language=tchinese&platform=NS2').items.length, 0);
  assert.equal(pick(next, 'all', 'language=tchinese&platform=NS2').items.length, 1);
});

test('有中文 is any of the two scripts, on every list', () => {
  const games = site([steam(1, '繁', '2026-10-09', ['tchinese']), steam(2, '簡', '2026-10-09', ['schinese']), steam(3, '英', '2026-10-09', ['english'])], []);
  for (const mode of LISTS) {
    const at = language => named(pick(games, mode, `month=2026-10&date=2026-10-09&language=${language}`)).sort().join('');
    if (mode === 'released') { assert.equal(at('any'), ''); continue; }
    assert.deepEqual(['chinese', 'tchinese', 'schinese', 'english', 'japanese', 'any'].map(at), ['簡繁', '繁', '簡', '英', '', '簡繁英'], mode);
  }
});

test('a game without a day, listed for its demo, goes by its card', () => {
  const games = site([steam(1, '有日期', '2026-10-09')], []);
  games.demoListed = [{ ...games.games[0], appid: 2, name: '沒日期', identityKey: 'game:2', date: '', releases: [], releasePlatforms: ['Steam'], demoListing: { end: '2027-03-31' },
    knownPlatforms: [{ id: 6, name: 'PC (Microsoft Windows)' }, { id: 167, name: 'PlayStation 5' }] }];
  assert.deepEqual(named(pick(games, 'upcoming', 'platform=PC')), ['有日期', '沒日期']);
  assert.deepEqual(named(pick(games, 'upcoming', 'platform=PS5')), ['沒日期']);
  assert.deepEqual(named(pick(games, 'upcoming', 'platform=NS2')), []);
  assert.deepEqual(named(pick(games, 'upcoming', 'platform=PC&language=english')), []);
});

test("the site search's links that say how many games there are go without what is kept", () => {
  const index = buildIndex(data, D, R, TODAY);
  const tagged = site([{ ...steam(1, '有標籤', '2026-10-09'), tags: ['Horror'] }], []), tags = buildIndex(tagged, D, R, TODAY);
  const links = () => [searchIndex(index, '移植').allURL, ...tags.tags.map(tag => tag.url), searchIndex(tags, 'Horror').tags[0]?.url].map(url => decodeURIComponent(url ?? ''));
  assert.deepEqual(links(), ['./games.html?q=移植', './explore.html?tag=Horror&period=all', './explore.html?tag=Horror&period=all']);
  // Asked when it is followed, not when the search was loaded.
  keepSetting('platforms', ['NS']);
  assert.deepEqual(links(), ['./games.html?q=移植&language=any&platform=any', './explore.html?tag=Horror&period=all&language=any&platform=any', './explore.html?tag=Horror&period=all&language=any&platform=any']);
  keepSetting('platforms', []); keepSetting('language', 'tchinese');
  assert.match(links()[0], /language=any/);
});

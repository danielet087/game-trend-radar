import test from 'node:test';
import assert from 'node:assert/strict';
import { createSSRApp } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { RadarData as D } from '../src/domain/index.mjs';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';
import { FilterState } from '../src/features/catalog/filter-state.ts';
import { selectCatalog } from '../src/features/catalog/selectors.ts';
import { GameCard } from '../src/features/catalog/GameCard.ts';
import { normalizeCatalog } from '../src/features/catalog/boundary.ts';
import { earlyEvents } from '../src/features/catalog/early-play.ts';
import { demoEvents, isDemoEvent } from '../src/features/catalog/demo.ts';
import { buildIndex, searchIndex } from '../src/shared/search/match.ts';

// 2026-12-07 14:20, the owner chose approach A: a Twitch game with a free Steam
// demo out is listed even when Steam gives only a quarter, a year or 「即將推出」.
// Its Steam reference row carries the Steam queue's listing (reference.listing);
// the lists end with it under 「日期未定・有 Demo」, 月曆 has its demo's day, and
// no countdown. Breakout Baby (2027 Q1), Skroll (2027), on 2026-12-09.
const TODAY = '2026-12-09';
const proof = appid => ({
  schema_version: 1, method: 'twitch_igdb_external_steam_v1', appid, twitch_game_id: '250350212', igdb_id: 413175,
  checked_at: '2026-12-09T05:00:00Z', source_database_revision: 'b'.repeat(64), source_database_generation: 40,
  source_database_namespace: 'danielet087/game-trend-radar@main',
  source_enrollment: { min_viewers: 7000, observed_at: '2026-11-20T12:00:00Z', source: 'igdb_first_release_date', viewer_count: 8120 },
});
const estimate = {
  quarter: { release_raw: '2027 第 1 季', release_precision: 'quarter', release_start: '2027-01-01', release_end: '2027-03-31',
    release_display_precision: 'date_quarter' },
  year: { release_raw: '2027', release_precision: 'year', release_start: '2027-01-01', release_end: '2027-12-31',
    release_display_precision: 'date_year' },
  month: { release_raw: '2027 年 3 月', release_precision: 'month', release_start: '2027-03-01', release_end: '2027-03-31',
    release_display_precision: 'date_month' },
  unknown: { release_raw: '即將推出', release_precision: 'unknown', release_start: null, release_end: null,
    release_display_precision: 'text_comingsoon' },
};
function listed(appid, name, window = 'quarter', changes = {}) {
  return {
    appid, name, name_en: name, display_name: name, display_name_source: 'english', steam_type: 'game',
    followers: null, sexual_content_screened: true, language_support: { english: true },
    release_start: null, release_precision: null, release_coming_soon: true,
    header_image: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg?t=1`,
    tags: ['Indie'], tag_labels_zh_tw: { Indie: '獨立' }, genres: ['Indie'], genre_labels_zh_tw: { Indie: '獨立' },
    reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [413175], console_titles: [],
      twitch_game_ids: ['250350212'], twitch_titles: [name], title_match: 'exact',
      listing: { method: 'steam_demo_without_exact_date_v1', name, ...estimate[window], demo_appid: appid + 1,
        verified_at: '2026-12-09T05:00:00Z', twitch_admission: proof(appid) } },
    checked_at: '2026-12-09T05:00:00Z',
    ...changes,
  };
}
const payload = games => ({ schema_version: 1, generated_at: '2026-12-09T05:00:00Z', games });
const steamGame = { appid: 42, name: 'Dated', display_name: 'Dated', followers: 6000, release_start: '2026-12-20',
  language_support: { english: true } };
const references = [listed(4224290, 'Skroll', 'year'), listed(4272560, 'Breakout Baby'), listed(4547180, 'Soon', 'unknown')];
const data = (games = [steamGame], rows = references) => D.datasets({ games }, null, null, payload(rows));
const FACTS = { schema_version: 1, games: {
  4272560: { checked_at: '2026-12-09T05:00:00Z', demo: { appid: 4968480, released_at: '2026-08-11T10:17:00Z' } } } };

function filters(mode, search = '') {
  const result = new FilterState(mode, TODAY, D, R, new URLSearchParams(search));
  result.configure({ minimum: ['0', '5000'], sort: ['date', 'followers', 'name', 'newest'], period: ['', 'future', 'past'],
    language: ['', 'tchinese', 'english'] });
  result.restore(new URLSearchParams(search));
  return result;
}
const names = result => result.items.map(game => game.name);

test('a game listed for its demo is a list row without a day, with Steam\'s estimate and its Twitch proof', () => {
  const result = data([], [listed(4272560, 'Breakout Baby')]);
  assert.deepEqual([result.games.length, result.recent.length, result.pageOnly.length], [0, 0, 1]);
  const [game] = result.demoListed;
  assert.equal(game.date, null);
  assert.deepEqual(game.demoListing, { precision: 'quarter', start: '2027-01-01', end: '2027-03-31', raw: '2027 第 1 季',
    demoAppid: 4272561, verifiedAt: '2026-12-09T05:00:00Z' });
  assert.deepEqual(game.releasePlatforms, ['Steam']);
  assert.deepEqual(game.releases, []);
  assert.equal(game.twitchAdmission.twitch_game_id, '250350212');
  // Its page is the same row (pageOnly), at its Steam address.
  assert.equal(result.pageOnly[0].demoListing.precision, 'quarter');
  assert.equal(D.detailURL(game), './game.html?appid=4272560');
});

test('Steam\'s estimate reads 「2027 年第一季」「2027 年」「2027 年 3 月」, or Steam\'s own 「即將推出」', () => {
  const text = window => D.estimateText(data([], [listed(1, 'X', window)]).demoListed[0].demoListing);
  assert.deepEqual(['quarter', 'year', 'month', 'unknown'].map(text), ['2027 年第一季', '2027 年', '2027 年 3 月', '即將推出']);
  assert.equal(D.estimateText(null), '');
});

test('a malformed listing, or one on a game with a day of its own, lists nothing', () => {
  const broken = changes => { const row = listed(4272560, 'Breakout Baby'); return { ...row,
    reference: { ...row.reference, listing: { ...row.reference.listing, ...changes } } }; };
  for (const row of [
    broken({ method: 'other' }),
    broken({ release_display_precision: 'date_year' }),
    broken({ release_start: null }),
    broken({ release_end: '2026-12-31' }),
    broken({ ...estimate.unknown, release_end: '2027-12-31' }),
    broken({ release_raw: ' ' }),
    broken({ demo_appid: 0 }),
    broken({ verified_at: 'today' }),
    broken({ twitch_admission: proof(1) }),
    broken({ twitch_admission: null }),
  ]) {
    const result = data([], [row]);
    assert.deepEqual(result.demoListed, [], JSON.stringify(row.reference.listing));
    assert.equal(result.pageOnly[0].demoListing, undefined);
  }
  // Steam gave the day: the listing is history (the queue drops it at its next check).
  const dated = listed(4272560, 'Breakout Baby', 'quarter', { release_start: '2027-02-18', release_precision: 'day' });
  assert.deepEqual(data([], [dated]).demoListed, []);
  // Listed on the Steam list with its day: that row wins.
  const catalogRow = { ...steamGame, appid: 4272560, name: 'Breakout Baby' };
  assert.deepEqual(data([catalogRow], [listed(4272560, 'Breakout Baby')]).demoListed, []);
});

test('即將上市, 全部遊戲, 探索 and 我的收藏 end with the listed games, the earliest estimate first', () => {
  const view = mode => normalizeCatalog({ official: { version: 3, generated_at: '2026-12-09T05:00:00Z', games: [steamGame] },
    preview: null, native: null, references: payload(references) }, mode, R).viewModel;
  for (const mode of ['upcoming', 'all', 'explore']) {
    assert.deepEqual(names(selectCatalog(view(mode), filters(mode), D, R, new Set())), ['Dated', 'Breakout Baby', 'Skroll', 'Soon'], mode);
  }
  // Every sort keeps them last, as a group of their own.
  for (const sort of ['followers', 'name', 'newest']) {
    assert.deepEqual(names(selectCatalog(view('all'), filters('all', `sort=${sort}`), D, R, new Set())).at(0), 'Dated', sort);
  }
  // 我的收藏: the saved ones.
  assert.deepEqual(names(selectCatalog(view('saved'), filters('saved'), D, R, new Set([4224290]))), ['Skroll']);
  // Still to come; no Followers to pass a minimum; found by name and tag; 探索's tags.
  assert.deepEqual(names(selectCatalog(view('all'), filters('all', 'period=past'), D, R, new Set())), []);
  assert.equal(names(selectCatalog(view('all'), filters('all', 'period=future'), D, R, new Set())).length, 4);
  assert.deepEqual(names(selectCatalog(view('all'), filters('all', 'min=5000'), D, R, new Set())), ['Dated']);
  assert.deepEqual(names(selectCatalog(view('all'), filters('all', 'q=skroll'), D, R, new Set())), ['Skroll']);
  assert.deepEqual(names(selectCatalog(view('all'), filters('all', 'q=獨立'), D, R, new Set())), ['Breakout Baby', 'Skroll', 'Soon']);
  assert.deepEqual(names(selectCatalog(view('explore'), filters('explore', 'tag=Indie'), D, R, new Set())), ['Breakout Baby', 'Skroll', 'Soon']);
  // The count says them too.
  assert.equal(selectCatalog(view('upcoming'), filters('upcoming'), D, R, new Set()).source.length, 4);
  // 近期上市 lists launches only.
  assert.deepEqual(names(selectCatalog(view('released'), filters('released'), D, R, new Set())), []);
});

test('月曆 and 每日發售 show a listed game on its demo\'s day only, tagged Demo', () => {
  const result = data();
  const both = games => [...earlyEvents(games, FACTS, D, TODAY), ...demoEvents(games, FACTS, D, TODAY)];
  const month = month => selectCatalog(result, filters('home', `month=${month}`), D, R, new Set(), both).items
    .map(game => [game.name, game.date, isDemoEvent(game)]);
  assert.deepEqual(month('2026-08'), [['Breakout Baby', '2026-08-11', true]]);
  assert.deepEqual(month('2026-12'), [['Dated', '2026-12-20', false]]);
  const day = selectCatalog(result, filters('date', 'date=2026-08-11'), D, R, new Set(), both).items;
  assert.deepEqual(day.map(game => [game.name, isDemoEvent(game), D.detailURL(game)]), [['Breakout Baby', true, './game.html?appid=4272560']]);
  // Without the store file there is no demo day, and the undated rows stay off the calendar.
  const plain = month => selectCatalog(result, filters('home', `month=${month}`), D, R, new Set()).items.map(game => game.name);
  assert.deepEqual([plain('2026-08'), plain('2026-12')], [[], ['Dated']]);
});

async function renderCard(game, mode = 'upcoming') {
  return renderToString(createSSRApp(GameCard, { game, options: {}, environment: { domain: D, discovery: R, mode, today: TODAY,
    model: () => null, tags: () => ({ include: [], exclude: [], match: 'all' }), isSaved: () => false,
    subscribeSaved: () => () => {}, artwork: { load() {} } } }));
}

test('a listed card shows Steam\'s estimate and no countdown', async () => {
  const [baby, skroll, soon] = ['quarter', 'year', 'unknown'].map(window => data([], [listed(4272560, 'Breakout Baby', window)]).demoListed[0]);
  const html = await renderCard(baby);
  assert.match(html, /<span class="countdown undated">日期未定<\/span>/);
  assert.match(html, /<time title="Steam 公布的預計時間；公布確定日期後才放上月曆">預計 2027 年第一季<\/time>/);
  assert.match(html, /<span class="card-countdown undated">日期未定<\/span>/);
  assert.match(html, /<span class="card-early-lead card-demo-lead" title="Steam 已經推出免費 Demo，現在就能試玩">有免費 Demo 可以玩<\/span>/);
  assert.match(html, /<span class="card-followers" title="Steam Followers 尚未取得；已通過 Twitch 收錄資格">未取得<small>收錄依據 Twitch<\/small><\/span>/);
  assert.doesNotMatch(html, /datetime=|已上市|NaN|null/);
  assert.match(await renderCard(skroll), />預計 2027 年<\/time>/);
  assert.match(await renderCard(soon), />即將推出<\/time>/);
  // Its demo day's card is the calendar's, with that day.
  const [demo] = demoEvents([baby], FACTS, D, TODAY);
  const day = await renderCard(demo, 'date');
  assert.match(day, /<span class="card-early-tag card-demo-tag"[^>]*>Demo<\/span><time datetime="2026-08-11T10:17:00.000Z"[^>]*>2026\/08\/11 18:17<\/time>/);
  assert.doesNotMatch(day, /預計|日期未定/);
});

test('the header search finds a listed game, with Steam\'s estimate for its status', () => {
  const view = R.enrich(data(), { games: [steamGame] }, null, payload(references));
  const index = buildIndex(view, D, R, TODAY);
  const found = searchIndex(index, 'breakout');
  assert.deepEqual(found.games.map(game => [game.name, game.date, game.status, game.statusKind, game.url]),
    [['Breakout Baby', '', '預計 2027 年第一季', 'unknown', './game.html?appid=4272560']]);
  assert.equal(found.pageCount, 1);
  assert.equal(searchIndex(index, 'soon').games[0].status, '即將推出');
  assert.deepEqual(searchIndex(index, 'dated').games.map(game => game.status), ['11 天後']);
});

// The game page's own sections: Steam media, radar news, the Followers chart and overview cards.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { steamMedia } from '../src/features/detail/media.js';
import { newsItems, chartModel, followerChanges, prelaunchText, weekday } from '../src/features/detail/radar.js';
import { highlightTags, playModes } from '../src/features/detail/overview.js';
import { advanceAccessParts, deckText, money, priceText, ratingText, saleParts, steamReleaseAt, storeFacts, taipeiTime } from '../src/features/detail/store.js';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';

const fixture = name => JSON.parse(readFileSync(new URL(`./fixtures/site-data/${name}`, import.meta.url), 'utf8'));
const number = new Intl.NumberFormat('zh-TW');
const point = (at, followers) => ({ at, followers, source: 'steam_community' });

test('Steam media keeps only Steam CDN addresses for the requested game', () => {
  const doc = fixture('media/3926930.json');
  const media = steamMedia(doc, 3926930);
  assert.equal(media.screenshots.length, doc.screenshots.length);
  assert.equal(media.trailers.length, 1);
  assert.match(media.hero, /^https:\/\/shared\.akamai\.steamstatic\.com\/store_item_assets\//);
  assert.match(media.trailers[0].mp4, /^https:\/\/video\.akamai\.steamstatic\.com\/store_trailers\//);
  // The full trailer's HLS playlist, played on a click (2026-12-06).
  assert.match(media.trailers[0].hls, /^https:\/\/video\.akamai\.steamstatic\.com\/store_trailers\/.+\.m3u8$/);
  assert.deepEqual(media.developers, ['EmilJoes Games']);
  assert.equal(steamMedia(doc, 42), null);
  assert.equal(steamMedia({ ...doc, schema_version: 2 }, 3926930), null);
  const hostile = steamMedia({ ...doc, hero_image: 'javascript:alert(1)', developers: ['', 7, ' A '],
    screenshots: [{ thumbnail: 'https://evil.test/a.jpg', full: doc.screenshots[0].full }, ...Array(20).fill(doc.screenshots[0])],
    trailers: [{ ...doc.trailers[0], microtrailer_mp4: 'https://evil.test/a.mp4', microtrailer_webm: null, hls: 'https://evil.test/a.m3u8' }] }, 3926930);
  assert.equal(hostile.hero, null);
  assert.deepEqual(hostile.developers, ['A']);
  assert.equal(hostile.screenshots.length, 12);
  assert.ok(hostile.screenshots.every(shot => shot.thumb.startsWith('https://shared.akamai.steamstatic.com/')));
  assert.equal(hostile.trailers.length, 0);
  const full = steamMedia({ ...doc, trailers: [{ ...doc.trailers[0], microtrailer_mp4: null, microtrailer_webm: null }] }, 3926930);
  assert.equal(full.trailers.length, 1);
});

test('radar news lists dated records newest first and never invents a measurement', () => {
  const history = [point('2026-09-20T01:56:48Z', 140298), point('2026-10-09T23:17:20Z', 141243),
    point('2026-10-17T17:18:54Z', 141908), point('2026-11-09T17:26:16Z', 143938), point('2026-11-16T17:24:26Z', 144799)];
  const game = { appid: 2769570, source: 'steam', date: '2027-02-24', name: '神鬼寓言' };
  const record = { release_start: '2027-02-24', release_date_verified_at: '2026-09-27T14:18:56Z' };
  const media = { hero: 'x', screenshots: Array(12).fill({}), trailers: [{}], updatedAt: '2026-11-19T02:26:51Z' };
  const items = newsItems({ game, record, history, activity: null, media, today: '2026-11-19', number });
  assert.deepEqual(items.map(item => [item.date, item.kind]), [
    ['2026-11-19', 'media'], ['2026-11-17', 'followers'], ['2026-09-27', 'release'], ['2026-09-20', 'added']]);
  assert.equal(items[0].text, 'Steam 影音更新：主視覺、12 張截圖、1 支預告');
  assert.equal(items[1].text, '關注數來到 144,799 人，7 天 +861、30 天 +2,891');
  assert.equal(items[2].text, 'Steam 確認完整發售日：2027 年 2 月 24 日');
  assert.equal(items[3].text, '第一次量測關注數：140,298 人');
  // A re-check after launch is not news, and a recorded admission replaces the first measurement.
  const released = newsItems({ game: { ...game, date: '2026-09-25' }, record: { ...record, release_start: '2026-09-25' },
    history, media: null, today: '2026-11-19', number,
    activity: { events: [{ type: 'added', appid: 2769570, name: 'Fable', date: '2026-09-25', at: '2026-11-18T04:00:00Z', update_reason: 'steam_daily_search' }] } });
  assert.deepEqual(released.map(item => item.kind), ['added', 'followers']);
  assert.equal(released[0].text, '收錄進雷達（每日 Steam 搜尋）');
  assert.deepEqual(newsItems({ game, record: null, history: [], activity: null, media: null, today: '2026-11-19', number }), []);
  assert.equal(weekday('2027-02-24'), '三');
  // A free Steam demo going up is news too (the owner, 2026-12-04), on the day it went up.
  const demo = newsItems({ game, record: null, history: [], media: null, today: '2026-11-19', number,
    activity: { events: [{ type: 'demo', appid: 2769570, name: 'Fable', date: '2026-11-18', at: '2026-11-18T01:00:00Z', update_reason: 'steam_store' }] } });
  assert.deepEqual(demo.map(item => [item.date, item.kind, item.label, item.text, item.target]),
    [['2026-11-18', 'release', 'Demo', 'Steam 推出免費 Demo，現在就能試玩', null]]);
});

test('console news uses only that game’s IGDB events', () => {
  const game = { source: 'nintendo', igdbId: 42, date: '2026-12-01' };
  const event = (id, type, extra = {}) => ({ source: 'nintendo', type, igdb_id: id, game_id: `igdb:${id}`, name: 'Game',
    date: '2026-12-01', at: '2026-11-18T03:00:00Z', platforms: ['NS2'], ...extra });
  const items = newsItems({ game, history: [], media: null, today: '2026-11-19', number,
    activity: { events: [event(42, 'release_date', { previous_date: '2026-11-20' }), event(7, 'added')] } });
  assert.deepEqual(items.map(item => item.text), ['發售日從 2026/11/20 改成 2026/12/01']);
  // Without a recorded admission, the game's first sighting is its arrival, on that Taiwan day.
  const first = newsItems({ game: { ...game, firstObservedAt: '2026-09-30T18:00:00Z' }, history: [], media: null,
    today: '2026-11-19', number, activity: { events: [event(42, 'release_date', { previous_date: '2026-11-20' })] } });
  assert.deepEqual(first.map(item => [item.date, item.kind, item.text]), [['2026-11-18', 'release', '發售日從 2026/11/20 改成 2026/12/01'],
    ['2026-10-01', 'added', '收錄進雷達（IGDB 主機新作）']]);
  const recorded = newsItems({ game: { ...game, firstObservedAt: '2026-09-30T18:00:00Z' }, history: [], media: null,
    today: '2026-11-19', number, activity: { events: [event(42, 'added')] } });
  assert.equal(recorded.filter(item => item.kind === 'added').length, 1);
  assert.equal(newsItems({ game: { ...game, firstObservedAt: 'not a time' }, history: [], media: null, today: '2026-11-19',
    number, activity: null }).length, 0);
});

test('the Followers chart breaks only where measurements stop for more than a week', () => {
  const history = [point('2026-09-20T01:56:48Z', 140298), point('2026-10-09T23:17:20Z', 141243),
    point('2026-10-10T17:17:38Z', 141306), point('2026-10-17T17:18:54Z', 141908), point('2026-10-24T17:20:02Z', 142468)];
  const model = chartModel(history, '2026-11-19');
  assert.deepEqual(model.segments.map(segment => segment.length), [1, 4]);
  assert.equal(model.gaps, 1);
  assert.equal(model.segments[0][0].x, 0);
  assert.equal(model.latest.x, 100);
  assert.equal(model.latest.followers, 142468);
  assert.ok(model.segments.flat().every(row => row.y >= 0 && row.y <= 100));
  assert.equal(chartModel([point('2026-11-01T00:00:00Z', 9)], '2026-11-19'), null);
  assert.equal(chartModel([], '2026-11-19'), null);
  // Changes use the nearest real baseline and say how many days they actually span.
  assert.deepEqual(followerChanges(history, '2026-10-25').map(({ span, metric }) => [span, metric.delta, metric.days]),
    [[7, 560, 7], [30, 2170, 35]]);
  // A latest measurement more than 8 days old reports no change at all.
  assert.deepEqual(followerChanges(history, '2026-11-19'), []);
});

test('overview highlights TAGs beyond genres and reports verified play modes', () => {
  const game = { genres: ['Action', 'Adventure', 'RPG'], tags: ['RPG', 'Action', 'Adventure', 'Fantasy', 'Singleplayer',
    'Open World', 'Action-Adventure', 'LGBTQ+', 'Choices Matter', 'Character Customization', 'Third Person'] };
  assert.deepEqual(highlightTags(game, R), ['Fantasy', 'Open World', 'Action-Adventure', 'LGBTQ+', 'Choices Matter', 'Character Customization']);
  assert.deepEqual(playModes({ platforms: ['Steam'], platformMultiplayer: { Steam: { status: 'single', source: 'Steam', modes: [] } } }),
    [{ platform: 'Steam', text: '單人', source: 'Steam' }]);
  assert.deepEqual(playModes({ platforms: ['NS2', 'PS5'], platformMultiplayer: {
    NS2: { status: 'multiplayer', source: 'IGDB', scope: 'game', modes: ['多人', '合作'] },
    PS5: { status: 'unknown', source: 'IGDB', scope: 'game', modes: [] } } }),
  [{ platform: 'NS2', text: '多人', source: 'IGDB' }]);
});

// 2026-12-06, the owner: three words only — 單人, 多人 (「單人、多人」 when the game
// also plays alone) and 大型多人 — with the game's traits from any source.
test('play modes are 單人, 多人 or 單人、多人, and 大型多人 on every platform of an MMO', () => {
  const words = platformMultiplayer => playModes({ platforms: Object.keys(platformMultiplayer), platformMultiplayer })
    .map(mode => `${mode.platform}=${mode.text}`);
  // A single-player mode from Steam's category 2 makes the consoles' 多人 「單人、多人」 too.
  assert.deepEqual(words({ Steam: { status: 'multiplayer', source: 'Steam', modes: ['多人', '合作'], singleMode: true },
    NS2: { status: 'multiplayer', source: 'Nintendo 日本 eShop', modes: [] },
    PS5: { status: 'single', source: 'PlayStation Store 台灣', modes: [] },
    NS: { status: 'unknown', source: 'IGDB', modes: [] } }), ['Steam=單人、多人', 'NS2=單人、多人', 'PS5=單人']);
  assert.deepEqual(words({ NS2: { status: 'multiplayer', source: 'IGDB', modes: ['多人'] } }), ['NS2=多人']);
  // Any source calling it an MMO: every platform, even one with no other answer.
  assert.deepEqual(words({ Steam: { status: 'multiplayer', source: 'Steam', modes: ['大型多人'], mmo: true, singleMode: true },
    NS: { status: 'single', source: 'IGDB', modes: [] }, NS2: { status: 'unknown', source: 'IGDB', modes: [] } }),
  ['Steam=大型多人', 'NS=大型多人', 'NS2=大型多人']);
});

test("Steam's and IGDB's traits ride on each platform and survive merging", async () => {
  const { steamMultiplayer, nativeMultiplayer, mergeMultiplayerEvidence } = await import('../src/domain/multiplayer.mjs');
  const steam = steamMultiplayer({ categories_source: 'Steam Store appdetails cc=TW categories',
    categories_checked_at: '2026-12-05T00:00:00Z', categories: [{ id: 2 }, { id: 1 }, { id: 20 }] });
  assert.deepEqual([steam.status, steam.mmo, steam.singleMode, steam.modes], ['multiplayer', true, true, ['多人', '大型多人']]);
  const native = nativeMultiplayer({ game_modes: [{ id: 1, name: 'Single player' }, { id: 5, name: 'Massively Multiplayer Online (MMO)' }],
    multiplayer_modes: [] }, ['NS2']);
  assert.deepEqual([native.NS2.mmo, native.NS2.singleMode, native.NS2.modes], [true, true, ['大型多人']]);
  // Rows that disagree leave the platform unknown, but the game's traits stay.
  const merged = mergeMultiplayerEvidence([{ platformMultiplayer: { NS: { status: 'single', singleMode: true } } },
    { platformMultiplayer: { NS: { status: 'multiplayer', modes: ['多人'], mmo: true } } }], 'NS');
  assert.deepEqual([merged.status, merged.mmo, merged.singleMode], ['unknown', true, true]);
});

test('store facts keep only valid price, CSRR rating and Steam Deck values for the requested game', () => {
  const doc = fixture('store_facts.json');
  const onimusha = storeFacts(doc, 2638890);
  assert.deepEqual(onimusha.price, { free: false, final: 199000 });
  assert.equal(priceText(onimusha.price), 'NT$ 1,990');
  assert.equal(ratingText(onimusha.rating), '限制級（暴力）');
  assert.equal(deckText(onimusha.steamDeck), '可遊玩');
  assert.equal(taipeiTime(onimusha.checkedAt), '11/18 19:30');
  const sale = storeFacts(doc, 499170);
  assert.deepEqual(saleParts(sale.price), { cut: '-20%', regular: 'NT$ 561', ends: '特價到 12/1 02:00' });
  assert.equal(saleParts(onimusha.price), null);
  assert.equal(priceText(storeFacts(doc, 1732430).price), '免費');
  assert.equal(storeFacts(doc, 42), null);
  assert.equal(storeFacts({ ...doc, schema_version: 2 }, 2638890), null);
  const entry = doc.games['2638890'];
  const hostile = storeFacts({ ...doc, games: { 2638890: { ...entry,
    price: { free: false, final_cents: -5 }, rating: { code: 'R', label: '普遍級', descriptors: [] }, steam_deck: 'great' } } }, 2638890);
  assert.equal(hostile, null);
  const noTime = storeFacts({ ...doc, games: { 2638890: { ...entry, checked_at: 'soon' } } }, 2638890);
  assert.equal(noTime, null);
  assert.equal(money(12345), 'NT$ 123.45');
  assert.equal(taipeiTime(Date.parse('2026-11-18T16:05:00Z')), '11/19 00:05');
});

test('Steam Advance Access says how many days early, from when, and in the past tense after the release', () => {
  const doc = { schema_version: 1, games: { 7: { checked_at: '2026-11-25T00:00:00Z',
    advance_access: { starts_at: '2026-12-01T17:00:00Z', editions: ['Deluxe Edition', ' Deluxe Edition ', '', 3] } } } };
  const store = storeFacts(doc, 7);
  assert.deepEqual(store.advanceAccess, { startsAt: Date.parse('2026-12-01T17:00:00Z'), editions: ['Deluxe Edition'] });
  assert.equal(store.price, null);
  const game = { releases: [{ platform: 'Steam', date: '2026-12-05', time_utc: '2026-12-04T17:00:00Z' }] };
  const release = steamReleaseAt(game);
  assert.equal(release, Date.parse('2026-12-04T17:00:00Z'));
  assert.equal(steamReleaseAt({ releases: [{ platform: 'Steam', date: '2026-12-05' }] }), Date.parse('2026-12-05T00:00:00+08:00'));
  assert.equal(steamReleaseAt({ releases: [{ platform: 'NS2', date: '2026-12-05' }] }), null);
  const at = value => Date.parse(value);
  // The day first, like the release day (2026-12-06); open or not yet, the same words; nothing once out.
  const advanceAccessText = (...args) => { const parts = advanceAccessParts(...args); return parts ? `${parts.when} 豪華版 ${parts.lead}` : ''; };
  assert.equal(advanceAccessText(store.advanceAccess, release, at('2026-11-25T00:00:00Z')), '2026/12/02（三） 01:00 豪華版 提前 3 天開放');
  assert.equal(advanceAccessText(store.advanceAccess, release, at('2026-12-02T00:00:00Z')), '2026/12/02（三） 01:00 豪華版 提前 3 天開放');
  assert.equal(advanceAccessText(store.advanceAccess, release, at('2026-12-05T00:00:00Z')), '');
  assert.equal(advanceAccessText({ startsAt: at('2026-12-04T12:00:00Z'), editions: [] }, release, at('2026-11-25T00:00:00Z')), '2026/12/04（五） 20:00 豪華版 提前 5 小時開放');
  assert.equal(advanceAccessText({ startsAt: release, editions: [] }, release), '');
  assert.equal(advanceAccessText(store.advanceAccess, null), '');
  assert.equal(storeFacts({ ...doc, games: { 7: { ...doc.games[7], advance_access: { starts_at: 'soon', editions: [] } } } }, 7), null);
});

test('the Twitch record says when the first stream came before the Steam release', () => {
  const release = Date.parse('2026-12-04T17:00:00Z');
  const entry = { first_hour: '2026-11-20T17:00:00Z', first_live_hour: '2026-11-30T02:00:00Z' };
  assert.equal(prelaunchText(entry, release), '上市前 4 天就有人實況（11/30 10:00 起）。');
  assert.equal(prelaunchText({ ...entry, first_live_hour: entry.first_hour }, release), '開始記錄時（上市前 14 天）就已經有人實況。');
  assert.equal(prelaunchText({ ...entry, first_live_hour: '2026-12-04T13:00:00Z' }, release), '上市前 4 小時就有人實況（12/4 21:00 起）。');
  assert.equal(prelaunchText({ ...entry, first_live_hour: '2026-12-04T17:00:00Z' }, release), '');
  assert.equal(prelaunchText({ first_hour: entry.first_hour }, release), '');
  assert.equal(prelaunchText(entry, null), '');
});

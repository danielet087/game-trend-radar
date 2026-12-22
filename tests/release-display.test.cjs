// One Taiwan release day per platform: which days may be called Taiwan days,
// the clock times sources give, and how the other platforms are described.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const D = require('../src/domain/index.mjs').RadarData;

const TODAY = '2026-12-03';
const steamRow = (date, extra = {}) => ({ platform: 'Steam', date, precision: 'day', source: 'Steam', ...extra });
const igdbRow = (platform, date, region = 'worldwide', extra = {}) =>
  ({ platform, date, precision: 'day', source: 'IGDB', region, ...extra });
const taiwanOfficial = (platform, date, extra = {}) => ({ platform, date, precision: 'day', region: 'taiwan',
  source: 'official_registry', date_basis: 'taiwan_official_calendar_day', time_zone: 'Asia/Taipei',
  timezone_status: 'taiwan_official_date', taiwan_release_confirmed: true,
  official_source_url: 'https://www.nintendo.com/tw/schedule/', official_source_name: 'Nintendo 台灣', ...extra });
const hongKongOfficial = (extra = {}) => ({ platform: 'NS2', date: '2027-01-16', precision: 'day', region: 'hong_kong',
  source: 'official_registry', date_basis: 'hong_kong_official_calendar_day', time_zone: 'Asia/Taipei',
  timezone_status: 'hong_kong_official_date', taiwan_release_confirmed: false,
  official_source_url: 'https://www.nintendo.com/hk/schedule', official_source_name: 'Nintendo 香港',
  official_verified_at: '2026-10-04T15:00:00Z', ...extra });
const japanOfficial = (extra = {}) => ({ platform: 'NS2', date: '2027-01-14', precision: 'day', region: 'japan',
  source: 'official_registry', date_basis: 'japan_official_calendar_day', time_zone: 'Asia/Taipei',
  timezone_status: 'japan_official_date', taiwan_release_confirmed: false,
  official_source_url: 'https://store-jp.nintendo.com/item/software/D70010000101770',
  official_source_name: 'Nintendo 日本 eShop', official_verified_at: '2026-12-05T00:30:00Z', ...extra });
const summary = evidence => [evidence.taiwan, evidence.label, evidence.badge, evidence.short, evidence.source];

test('Steam days and verified Taiwan, Hong Kong and (converted) Japan official days are Taiwan days', () => {
  assert.deepEqual(summary(D.releaseEvidence(steamRow('2026-12-04'))), [true, '台灣時間', '台灣時間', '', 'Steam']);
  assert.deepEqual(summary(D.releaseEvidence(taiwanOfficial('NS2', '2026-12-04'))), [true, '台灣官方', '台灣官方', '', 'official']);
  // A Taiwan claim without a safe official link is still only a claim, and says so once.
  const unsafe = D.releaseEvidence(taiwanOfficial('NS2', '2026-12-04', { official_source_url: 'javascript:alert(1)' }));
  assert.deepEqual(summary(unsafe), [false, '台灣日期待確認', '台灣日期待確認', '待確認', 'other']);
  // Hong Kong's day is Taiwan's time; Nintendo Japan's in Taiwan time (00:00 in Japan, 23:00 the
  // day before here) too (2026-12-06 21:57, the owner: 「統一用 "台灣時間"」).
  assert.deepEqual(summary(D.releaseEvidence(hongKongOfficial())), [true, '台灣時間', '台灣時間', '', 'official']);
  const japan = D.japanInTaipei(japanOfficial());
  assert.deepEqual([japan.date, japan.japan_date, japan.official_release_time_utc], ['2027-01-13', '2027-01-14', '2027-01-13T15:00:00.000Z']);
  assert.deepEqual(summary(D.releaseEvidence(japan)), [true, '台灣時間', '台灣時間', '', 'official']);
  assert.equal(D.releaseEvidence(japan).title, '日本官網 2027/01/14，日本 0 點是台灣前一天晚上 11 點');
  assert.equal(D.releaseClock(japan), null);
  // Not converted, or without its proof, it is Japan's day, not official.
  assert.deepEqual(summary(D.releaseEvidence(japanOfficial())), [false, '日本時間', '日本時間・台灣待確認', '日本', 'other']);
  assert.deepEqual(summary(D.releaseEvidence(D.japanInTaipei(japanOfficial({ official_source_url: 'https://example.com/' })))),
    [false, '日本時間', '日本時間・台灣待確認', '日本', 'other']);
  // Other days name their region's time (21:58: 「全球時間」); the title keeps IGDB's word.
  for (const [region, label, short, origin] of [['worldwide', '全球時間', '全球', '全球日期'], ['japan', '日本時間', '日本', '日本日期'],
    ['north_america', '北美時間', '北美', '北美日期'], [null, '地區未確認的日期', '他區', '地區未確認的日期']]) {
    const evidence = D.releaseEvidence(igdbRow('PS5', TODAY, region));
    assert.deepEqual(summary(evidence), [false, label, `${label}・台灣待確認`, short, 'IGDB']);
    assert.equal(evidence.title, `IGDB ${origin}，台灣上市日待確認`);
  }
});

test('a day shared with Steam is a Taiwan day with only the console part unconfirmed', () => {
  assert.equal(D.dayEvidence([steamRow(TODAY), taiwanOfficial('NS2', TODAY)]), null);
  const alone = D.dayEvidence([igdbRow('NS2', TODAY), igdbRow('PS5', TODAY)]);
  assert.deepEqual([alone.mixed, alone.pending, alone.chip, alone.detail],
    [false, ['NS2', 'PS5'], '全球時間', 'IGDB 全球日期，台灣上市日待確認']);
  const shared = D.dayEvidence([steamRow(TODAY), igdbRow('NS2', TODAY), igdbRow('PS5', TODAY)]);
  assert.deepEqual([shared.mixed, shared.confirmed, shared.pending, shared.chip, shared.detail],
    [true, ['Steam'], ['NS2', 'PS5'], '主機全球時間', 'NS2、PS5：IGDB 全球日期，台灣上市日待確認']);
  assert.equal(D.dayEvidence([]), null);
});

test('a clock time appears only when its source gives one on the same Taiwan day', () => {
  // Steam's planned launch at 17:00 UTC is 01:00 the next day in Taiwan.
  assert.deepEqual(D.releaseClock(steamRow('2026-12-04', { time_utc: '2026-12-03T17:00:00Z' })),
    { time: '01:00', utc: '2026-12-03T17:00:00.000Z', source: 'steam' });
  assert.equal(D.releaseClock(steamRow('2026-12-03', { time_utc: '2026-12-03T17:00:00Z' })), null);
  assert.equal(D.releaseClock(steamRow('2026-12-04')), null);
  // A PS5 version's from the Taiwan PlayStation Store; no NS or NS2 version ever has one (2026-12-22).
  const store = { official_source_url: 'https://www.playstation.com/zh-hant-tw/games/example/',
    official_source_name: 'PlayStation 台灣', official_verified_at: '2026-12-05T00:30:00Z' };
  assert.deepEqual(D.releaseClock(taiwanOfficial('PS5', '2027-01-16', { ...store, official_release_time_utc: '2027-01-15T18:00:00Z' })),
    { time: '02:00', utc: '2027-01-15T18:00:00.000Z', source: 'official' });
  assert.equal(D.releaseClock(hongKongOfficial({ official_release_time_utc: '2027-01-15T18:00:00Z' })), null);
  // An IGDB row never gets an unlock time, whatever it carries.
  assert.equal(D.releaseClock(igdbRow('NS2', '2027-01-16', 'worldwide', { official_release_time_utc: '2027-01-15T18:00:00Z' })), null);
  assert.equal(D.releaseClock(steamRow('2026-02-30', { time_utc: '2026-02-29T17:00:00Z' })), null);
});

test('each tracked platform keeps its own first day, and the others are described apart', () => {
  const game = { platforms: ['Steam', 'NS', 'NS2', 'PS5'], releases: [
    steamRow('2025-02-28'), igdbRow('NS2', '2027-01-01'), igdbRow('NS2', TODAY),
    // The same day from a Taiwan official source wins over the IGDB day.
    igdbRow('NS', '2026-12-10', 'japan'), taiwanOfficial('NS', '2026-12-10'),
    { platform: 'PS5', date: '2027', precision: 'year', source: 'IGDB' },
  ] };
  assert.deepEqual(D.platformFirstReleases(game).map(({ platform, row }) => [platform, row?.date || null, row?.source || null]),
    [['Steam', '2025-02-28', 'Steam'], ['NS', '2026-12-10', 'official_registry'], ['NS2', TODAY, 'IGDB'], ['PS5', null, null]]);
  assert.deepEqual(D.platformsOnDate(game, TODAY), ['NS2']);
  const others = D.otherPlatformReleases(game, ['NS2'], TODAY);
  assert.deepEqual(others.map(entry => [entry.platform, entry.date, entry.state, entry.evidence?.taiwan ?? null]),
    [['Steam', '2025-02-28', 'released', true], ['NS', '2026-12-10', 'upcoming', true], ['PS5', '', 'undated', null]]);
  assert.deepEqual(D.otherPlatformPhrases(others, TODAY), ['Steam 2025/02/28 已上市', 'NS 12/10 發售', 'PS5 日期未定']);
  assert.deepEqual(D.releaseStatusGroups(game, TODAY), [
    { state: 'released', platforms: ['Steam'] }, { state: 'today', platforms: ['NS2'] },
    { state: 'upcoming', platforms: ['NS'] }, { state: 'undated', platforms: ['PS5'] }]);
  assert.equal(D.releaseStateText.today, '今天發售');
  assert.deepEqual(D.otherPlatformReleases(game, [], TODAY), []);
});

test('a tracked version with no release in the data is unlisted, never "date to be announced"', () => {
  // Monster Hunter Wilds: Steam since 2025, NS2 on 12/04, and no PS5 release in the console data.
  const game = { platforms: ['Steam', 'NS2', 'PS5'], releases: [steamRow('2025-02-27'), igdbRow('NS2', '2026-12-04')] };
  assert.deepEqual(D.platformFirstReleases(game).map(({ platform, listed }) => [platform, listed]),
    [['Steam', true], ['NS2', true], ['PS5', false]]);
  const others = D.otherPlatformReleases(game, ['NS2'], TODAY);
  assert.deepEqual(others.map(entry => [entry.platform, entry.state]), [['Steam', 'released'], ['PS5', 'unlisted']]);
  assert.deepEqual(D.otherPlatformPhrases(others, '2026-12-04'), ['Steam 2025/02/27 已上市']);
  assert.deepEqual(D.releaseStatusGroups(game, TODAY), [
    { state: 'released', platforms: ['Steam'] }, { state: 'upcoming', platforms: ['NS2'] }]);
  assert.equal(D.releaseStateText.unlisted, '日期未收錄');
  assert.match(D.unlistedReleaseNote, /可能早已上市/);
});

test('platforms sharing a day and state share one phrase, and unconfirmed days say whose day it is', () => {
  const game = { platforms: ['Steam', 'NS', 'NS2', 'PS5'], releases: [
    steamRow('2026-12-04', { time_utc: '2026-12-03T17:00:00Z' }),
    igdbRow('NS', TODAY), igdbRow('NS2', TODAY), igdbRow('PS5', TODAY)] };
  const fromSteamDay = D.otherPlatformReleases(game, ['Steam'], '2026-12-02');
  assert.deepEqual(D.otherPlatformPhrases(fromSteamDay, '2026-12-04'), ['NS、NS2、PS5 12/03 發售（全球時間）']);
  // Steam's planned time is part of its phrase until launch.
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases(game, ['NS', 'NS2', 'PS5'], '2026-12-02'), TODAY),
    ['Steam 12/04 01:00 發售']);
  const released = { platforms: ['Steam', 'PS5'], releases: [steamRow('2026-10-27', { time_utc: '2026-10-26T17:00:00Z' }),
    igdbRow('PS5', '2026-10-27'), igdbRow('NS2', TODAY)] };
  released.platforms.push('NS2');
  // Released platforms group by day alone: a clock time no longer matters.
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases(released, ['NS2'], TODAY), TODAY), ['Steam、PS5 10/27 已上市']);
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases({ platforms: ['Steam', 'NS2'],
    releases: [steamRow(TODAY), igdbRow('NS2', '2026-12-24')] }, ['NS2'], TODAY), '2026-12-24'), ['Steam 今天發售']);
  assert.equal(D.shortReleaseDay('2026-12-04', TODAY), '12/04');
  assert.equal(D.shortReleaseDay('2025-02-28', TODAY), '2025/02/28');
  assert.equal(D.shortReleaseDay('', TODAY), '');
});

test('the Steam release instant reaches the release row only when it falls on the shown Taiwan day', () => {
  const rows = D.datasets({ games: [
    { appid: 1, name: 'Planned', followers: 6000, release_start: '2026-12-04', release_time_utc: '2026-12-03T17:00:00Z' },
    { appid: 3, name: 'Dated', followers: 6000, release_start: '2026-12-06' },
  ] }, null, null).games;
  const release = appid => rows.find(game => game.appid === appid).releases[0];
  assert.equal(release(1).time_utc, '2026-12-03T17:00:00Z');
  assert.equal(D.releaseClock(release(1)).time, '01:00');
  assert.equal(Object.hasOwn(release(3), 'time_utc'), false);
  // A Taiwan store date that differs from the release instant never borrows its clock time.
  const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'site-data', 'steam_upcoming.json'), 'utf8'));
  const stores = fixture.games.filter(row => row.release_date_normalization === 'steam_taiwan_store_date_authoritative');
  assert.ok(stores.length > 0);
  const games = D.datasets(fixture, null, null).games;
  for (const store of stores) {
    const [row] = games.find(game => game.appid === Number(store.appid)).releases;
    assert.equal(row.date, store.release_start);
    assert.equal(Object.hasOwn(row, 'time_utc'), false);
    assert.equal(D.releaseClock(row), null);
  }
});

test('the Store page day rides along only when it is one day off the Taiwan day', () => {
  const rows = D.datasets({ games: [
    { appid: 1, name: 'Evening', followers: 6000, release_start: '2026-12-04',
      release_time_utc: '2026-12-03T17:00:00Z', release_store_date: '2026-12-03' },
    { appid: 2, name: 'Same', followers: 6000, release_start: '2026-12-05', release_store_date: '2026-12-05' },
    { appid: 3, name: 'Wide', followers: 6000, release_start: '2026-12-06', release_store_date: '2026-12-01' },
  ] }, null, null).games;
  const release = appid => rows.find(game => game.appid === appid).releases[0];
  assert.equal(release(1).store_date, '2026-12-03');
  assert.equal(Object.hasOwn(release(2), 'store_date'), false);
  assert.equal(Object.hasOwn(release(3), 'store_date'), false);
});

// 2026-12-05, the owner (Coral Island): a version out before the calendar's
// first day says when it came out, not 「日期未收錄」.
test('a version out before the calendar is released, with its day', () => {
  const game = { platforms: ['Steam', 'NS2', 'PS5'], releases: [steamRow('2023-11-14'), japanOfficial({ date: '2026-12-08' })],
    earlierReleases: [taiwanOfficial('PS5', '2023-11-14', { official_source_url: 'https://store.playstation.com/zh-hant-tw/product/UP3864-PPSA17225_00-CORALISLANDPS5NA' })] };
  const ps5 = D.otherPlatformReleases(game, ['NS2'], TODAY).find(entry => entry.platform === 'PS5');
  assert.deepEqual([ps5.state, ps5.date], ['released', '2023-11-14']);
  assert.deepEqual(D.releaseStatusGroups(game, TODAY), [{ state: 'released', platforms: ['Steam', 'PS5'] },
    { state: 'upcoming', platforms: ['NS2'] }]);
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases(game, ['NS2'], TODAY), TODAY),
    ['Steam、PS5 2023/11/14 已上市']);
  // A calendar day of the version comes first.
  const both = { ...game, releases: [...game.releases, taiwanOfficial('PS5', '2026-12-20')] };
  assert.equal(D.otherPlatformReleases(both, ['NS2'], TODAY).find(entry => entry.platform === 'PS5').date, '2026-12-20');
});

test("Nintendo Japan's eShop page is a language source for Japan only", () => {
  const url = 'https://store-jp.nintendo.com/item/software/D70010000128617';
  assert.equal(D.nintendoLanguageURL(url, 'japan'), url);
  assert.equal(D.nintendoLanguageURL(url), url);
  for (const [value, region] of [[url, 'taiwan'], [url + '?x=1', 'japan'], [url.replace('D7001', 'D7005'), 'japan'],
    ['https://store-jp.nintendo.com/list/software/', 'japan']]) assert.equal(D.nintendoLanguageURL(value, region), '', value);
  const support = D.platformLanguageSupport({ status: 'confirmed', region: 'japan',
    languages: { tchinese: false, schinese: true, english: true, chinese: true },
    supported_languages: [{ code: 'ja', name: '日文' }, { code: 'zh-Hans', name: '簡體中文' }, { code: 'en', name: '英文' }],
    complete: true, source: 'Nintendo 日本 eShop', source_url: url, checked_at: '2026-12-05T13:10:00Z',
    evidence_type: 'official_product_languages' }, 'NS2');
  assert.equal(support.status, 'confirmed');
  assert.deepEqual(support.languageBadges.map(badge => badge.label), ['支援簡中']);
});

// 2026-12-05, the owner (Coral Island): 「任天堂 eShop（日本）」 and a PS5 「多人」 from the Taiwan store.
test("a Japan eShop link is labelled Japan's, and the PS5 store's play mode comes first", () => {
  const { nativeMultiplayer } = require('../src/domain/multiplayer.mjs');
  assert.equal(D.storeLabel('https://store-jp.nintendo.com/item/software/D70010000128617', 'NS2'), '任天堂 eShop（日本）');
  assert.equal(D.storeLabel('https://store-jp.nintendo.com/list/software/', 'NS2'), 'Nintendo 官網');
  assert.equal(D.storeLabel('https://ec.nintendo.com/HK/zh/titles/70010000112022', 'NS'), '任天堂 eShop（香港）');
  // 2026-12-08, the owner (Wish Upon A Llama): the US stores when Taiwan, Hong Kong and Japan sell none.
  assert.equal(D.storeLabel('https://www.nintendo.com/us/store/products/wish-upon-a-llama-switch/', 'NS'), '任天堂 eShop（美國）');
  assert.equal(D.storeLabel('https://nintendo.com/us/store/products/hela-of-mice-and-magic-switch-2/', 'NS2'), '任天堂 eShop（美國）');
  assert.equal(D.storeLabel('https://www.nintendo.com/games/detail/hela-switch/', 'NS'), 'Nintendo 官網');
  assert.equal(D.storeLabel('https://www.nintendo.com/en-gb/Games/Nintendo-Switch-games/Hela-2911611.html', 'NS'), 'Nintendo 官網');
  assert.equal(D.storeLabel('https://store.playstation.com/en-us/concept/10012345', 'PS5'), 'PlayStation 商店（美國）');
  assert.equal(D.storeLabel('https://store.playstation.com/zh-hant-tw/concept/10012345', 'PS5'), 'PlayStation 商店');
  assert.equal(D.storeLabel('https://www.playstation.com/en-us/games/a-game/', 'PS5'), 'PlayStation 官網');
  const url = 'https://store.playstation.com/zh-hant-tw/product/UP3864-PPSA17225_00-CORALISLANDPS5NA';
  const raw = { game_modes: [{ id: 1, name: 'Single player' }], multiplayer_modes: [],
    platform_play_modes: { PS5: { status: 'multiplayer', local_players: 1, online_players: 4,
      source: 'PlayStation Store 台灣', source_url: url, checked_at: '2026-12-05T15:20:00Z' } } };
  assert.deepEqual(nativeMultiplayer(raw, ['PS5', 'NS2']), {
    PS5: { status: 'multiplayer', source: 'PlayStation Store 台灣', scope: 'platform', modes: [], url,
      players: { local: 1, online: 4 }, singleMode: true },
    NS2: { status: 'single', source: 'IGDB', scope: 'game', modes: [], singleMode: true } });
  // A row that does not add up, or not from the Taiwan store: IGDB's.
  for (const change of [{ status: 'single' }, { local_players: 0 }, { source_url: url.replace('zh-hant-tw', 'en-us') },
    { source: 'IGDB' }, { checked_at: 'yesterday' }]) {
    const odd = { ...raw, platform_play_modes: { PS5: { ...raw.platform_play_modes.PS5, ...change } } };
    assert.equal(nativeMultiplayer(odd, ['PS5']).PS5.source, 'IGDB', JSON.stringify(change));
  }
});

// The owner, 23:44 the same night: a Switch version's 遊玩方式 follows its Nintendo Japan eShop player counts.
test("a Switch version's play mode comes from its Japan eShop player counts", () => {
  const { nativeMultiplayer } = require('../src/domain/multiplayer.mjs');
  const japan = 'https://store-jp.nintendo.com/item/software/D70010000128617';
  const together = { status: 'multiplayer', local_players: 1, wireless_players: null, online_players: 4,
    source: 'Nintendo 日本 eShop', source_url: japan, checked_at: '2026-12-05T16:20:00Z' };
  const raw = { game_modes: [{ id: 1, name: 'Single player' }], multiplayer_modes: [], platform_play_modes: { NS2: together } };
  assert.deepEqual(nativeMultiplayer(raw, ['NS2']).NS2, { status: 'multiplayer', source: 'Nintendo 日本 eShop',
    scope: 'platform', modes: [], url: japan, players: { local: 1, wireless: null, online: 4 }, singleMode: true });
  const alone = { ...together, status: 'single', online_players: 1 };
  assert.equal(nativeMultiplayer({ ...raw, platform_play_modes: { NS: alone } }, ['NS']).NS.status, 'single');
  const wireless = { ...together, online_players: null, wireless_players: 8 };
  assert.equal(nativeMultiplayer({ ...raw, platform_play_modes: { NS2: wireless } }, ['NS2']).NS2.status, 'multiplayer');
  // Not the Japan eShop's product, counts that do not add up, or another store's row: IGDB's.
  for (const change of [{ wireless_players: undefined }, { source_url: 'https://ec.nintendo.com/HK/zh/titles/70010000112022' },
    { source_url: japan + '?x=1' }, { source: 'PlayStation Store 台灣' }, { status: 'single' }, { online_players: 1 },
    { local_players: 100 }]) {
    const odd = { ...raw, platform_play_modes: { NS2: { ...together, ...change } } };
    assert.equal(nativeMultiplayer(odd, ['NS2']).NS2.source, 'IGDB', JSON.stringify(change));
  }
  assert.equal(nativeMultiplayer({ ...raw, platform_play_modes: { PS5: together } }, ['PS5']).PS5.source, 'IGDB');
});

// 2026-12-22 21:10, the owner: every NS and NS2 day, and a PS5 one without a Taiwan store time, is worked out.
test('a day is estimated unless a store gives one of its versions a time', () => {
  const steam = steamRow('2027-01-16'), ns = igdbRow('NS', '2027-01-16'), ns2 = taiwanOfficial('NS2', '2027-01-16'), ps5 = igdbRow('PS5', '2027-01-16');
  assert.deepEqual([steam, ns, ns2, ps5, null, igdbRow('NS2', '2027-02-30')].map(D.estimatedRelease), [false, true, true, true, false, false]);
  assert.deepEqual([[ns, ns2, ps5], [steam, ns2], [], undefined].map(D.estimatedDay), [true, false, false, false]);
});

// Nintendo Japan's eShop opens at 00:00 JST, 23:00 the day before here. A Taiwan or Hong Kong day whose Japan
// day is the next one opens then (2026-12-08 17:16, the owner); with Japan's same day the official day stands
// (2026-12-22 21:10).
test('a Taiwan or Hong Kong day keeps its day, naming Japan\'s when Japan is a day later', () => {
  const next = D.officialInJapanTime(taiwanOfficial('NS2', '2027-01-16', { japan_date: '2027-01-17' }));
  assert.deepEqual([next.date, next.official_date, next.official_release_time_utc], ['2027-01-16', '2027-01-16', '2027-01-16T15:00:00.000Z']);
  assert.equal(D.releaseClock(next), null);
  assert.deepEqual(summary(D.releaseEvidence(next)), [true, '台灣官方', '台灣官方', '', 'official']);
  assert.equal(D.releaseEvidence(next).title, '日本官網 2027/01/17，日本 0 點是台灣前一天晚上 11 點（台灣官網 2027/01/16）');
  const same = taiwanOfficial('NS', '2027-01-16', { japan_date: '2027-01-16' });
  assert.equal(D.officialInJapanTime(same), same);
  assert.equal(D.releaseEvidence(same).title, '台灣官網 2027/01/16');
  const hongKong = D.officialInJapanTime(hongKongOfficial({ japan_date: '2027-01-17' }));
  assert.deepEqual([hongKong.date, D.releaseClock(hongKong)], ['2027-01-16', null]);
  assert.equal(D.releaseEvidence(hongKong).title, '日本官網 2027/01/17，日本 0 點是台灣前一天晚上 11 點（香港官網 2027/01/16）');
  // Two days apart, Japan earlier, no Japan product, or a PS5 version: the official day alone, as before.
  for (const row of [taiwanOfficial('NS2', '2027-01-16', { japan_date: '2027-01-18' }),
    taiwanOfficial('NS2', '2027-01-16', { japan_date: '2027-01-15' }), taiwanOfficial('NS2', '2027-01-16'),
    taiwanOfficial('PS5', '2027-01-16', { japan_date: '2027-01-17' })]) {
    assert.equal(D.officialInJapanTime(row), row);
    assert.equal(D.releaseClock(row), null);
  }
  // A Japan-only version converts as before.
  assert.equal(D.officialInJapanTime(D.japanInTaipei(japanOfficial())).official_release_time_utc, '2027-01-13T15:00:00.000Z');
});

// 2026-12-09 09:19, the owner on a card: 「美東 0 點（台灣 13:00）」.
const igdbDay = (platform, date, region = 'worldwide', extra = {}) => ({ platform, date, precision: 'day', source: 'IGDB',
  region, source_region: region, source_date: date, date_basis: 'igdb_calendar_day', timezone_status: 'date_only',
  time_zone: 'Asia/Taipei', source_timestamp: null, timestamp_taipei_date: null, taiwan_release_confirmed: false, ...extra });

test('IGDB\'s worldwide or North American day is Taiwan\'s day too, without a time', () => {
  const winter = igdbDay('NS2', '2026-12-09');
  const opens = row => new Date(D.usDateInTaipei(row)).toISOString();
  assert.equal(opens(winter), '2026-12-09T05:00:00.000Z');
  assert.equal(D.releaseClock(winter), null);
  assert.deepEqual(summary(D.releaseEvidence(winter)), [true, '台灣時間', '台灣時間', '', 'us_eastern']);
  assert.equal(D.releaseEvidence(winter).title, 'IGDB 的美國日期 2026/12/09，商店還沒公布開賣時間');
  assert.equal(opens(igdbDay('PS5', '2027-07-01', 'north_america')), '2027-07-01T04:00:00.000Z');
  // The days daylight saving time starts and ends: 00:00 is still EST, then still EDT.
  assert.equal(opens(igdbDay('NS', '2027-03-14')), '2027-03-14T05:00:00.000Z');
  assert.equal(opens(igdbDay('NS', '2027-11-07')), '2027-11-07T04:00:00.000Z');
  // Other regions keep their day without a time; so does a day IGDB's timestamp put on the next Taiwan day.
  for (const row of [igdbDay('NS2', '2026-12-09', 'europe'), igdbDay('NS2', '2026-12-09', 'japan'),
    igdbDay('NS2', '2026-12-10', 'worldwide', { source_date: '2026-12-09', date_basis: 'igdb_timestamp_taipei',
      timezone_status: 'converted_to_taipei', source_timestamp: Date.parse('2026-12-09T18:00:00Z') / 1000,
      timestamp_taipei_date: '2026-12-10' })]) {
    assert.equal(D.usDateInTaipei(row), null);
    assert.equal(D.releaseClock(row), null);
    assert.equal(D.releaseEvidence(row).taiwan, false);
  }
  // Official rows are not IGDB's: their own rule.
  assert.equal(D.usDateInTaipei(taiwanOfficial('NS2', '2026-12-09')), null);
});

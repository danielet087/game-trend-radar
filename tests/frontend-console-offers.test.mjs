import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consoleDemo, consoleDemos, consoleEarlyAccess, consoleEarlyAccesses } from '../src/domain/offers.mjs';
import { playstationDemo, playstationEarlyPlay, playstationEarlyWindow, playstationReleaseAt } from '../src/features/detail/console-offers.js';
import { demoDayDetail, earlyChip, earlyChipDetail, earlyDayDetail, earlyHeroText, earlyPlay, earlyStartTitle, earlyStoreNames, earlyTags } from '../src/features/detail/store.js';
import { demoSentence } from '../src/features/detail/early-ticker.js';

// 進擊的巨人３ on the Taiwan PlayStation Store (2026-12-05, the owner): its DEMO went
// up 12/01 00:00 Taiwan time; the 數位豪華版 opens 12/07 00:00, 72 hours before
// the 12/10 00:00 launch.
const page = id => `https://store.playstation.com/zh-hant-tw/product/${id}`;
const DEMO = 'JP0106-PPSA37268_00-DEM052554D424C45', DELUXE = 'JP0106-PPSA25406_00-AOT3DLCDDX000001';
const demoRow = { title: '進擊的巨人３ DEMO', url: page(DEMO), released_at: '2026-11-30T16:00:00Z',
  source: 'PlayStation Store 台灣', checked_at: '2026-12-05T08:27:00Z' };
const earlyRow = { edition: '數位豪華版', title: '進擊的巨人３ 數位豪華版', url: page(DELUXE), starts_at: '2026-12-06T16:00:00Z',
  release_time_utc: '2026-12-09T16:00:00Z', source: 'PlayStation Store 台灣', checked_at: '2026-12-05T08:27:00Z' };
const releasedAt = Date.parse('2026-11-30T16:00:00Z'), startsAt = Date.parse('2026-12-06T16:00:00Z');
const releaseAt = Date.parse('2026-12-09T16:00:00Z');

test('the console catalog gives a PS5 version its demo and its early edition, or none', () => {
  assert.deepEqual(consoleDemo(demoRow, 'PS5'), { releasedAt, url: page(DEMO), title: '進擊的巨人３ DEMO',
    source: 'PlayStation Store 台灣', checkedAt: Date.parse('2026-12-05T08:27:00Z') });
  assert.deepEqual(consoleEarlyAccess(earlyRow, 'PS5'), { startsAt, releaseAt, editions: ['數位豪華版'], url: page(DELUXE),
    title: '進擊的巨人３ 數位豪華版', source: 'PlayStation Store 台灣', checkedAt: Date.parse('2026-12-05T08:27:00Z') });
  assert.deepEqual(consoleEarlyAccess({ ...earlyRow, edition: null }, 'PS5').editions, []);
  for (const broken of [{ url: page(DEMO).replace('zh-hant-tw', 'en-us') }, { url: 'https://example.com/x' },
    { released_at: '2026-11-30' }, { checked_at: null }]) {
    assert.equal(consoleDemo({ ...demoRow, ...broken }, 'PS5'), null);
  }
  for (const broken of [{ starts_at: '2026-12-09T16:00:00Z' }, { release_time_utc: null }, { url: page(DELUXE).replace('product', 'concept') }]) {
    assert.equal(consoleEarlyAccess({ ...earlyRow, ...broken }, 'PS5'), null);
  }
  assert.equal(consoleDemo(demoRow, 'NS2'), null);
  const raw = { platform_demos: { PS5: demoRow, NS2: demoRow }, platform_early_access: { PS5: earlyRow } };
  assert.deepEqual(Object.keys(consoleDemos(raw, ['NS2', 'PS5'])), ['PS5']);
  assert.deepEqual(Object.keys(consoleEarlyAccesses(raw, ['NS2'])), []);
});

test('the PS5 edition and demo speak as Steam\'s do, naming their store', () => {
  const game = { platforms: ['Steam', 'NS2', 'PS5'], platformDemos: { PS5: consoleDemo(demoRow, 'PS5') },
    platformEarlyAccess: { PS5: consoleEarlyAccess(earlyRow, 'PS5') } };
  const before = Date.parse('2026-12-05T12:00:00+08:00');
  const play = playstationEarlyPlay(game, before);
  assert.deepEqual(play, { startsAt, releaseAt, lead: '3 天', edition: '數位豪華版', open: false, platform: 'PS5' });
  assert.equal(earlyHeroText(play, 'PS5 '), 'PS5 數位豪華版 12/7 00:00 起可提前玩（早 3 天）');
  assert.equal(earlyChip(play), 'PS5 可提前 3 天玩');
  assert.equal(earlyChip(play, true), 'PS5 可提前玩');
  assert.equal(earlyChipDetail(play, false, '2026'), '買 PS5 數位豪華版，12/07（一）00:00 起就能玩');
  assert.equal(earlyDayDetail(playstationEarlyWindow(game)), '買 PS5 數位豪華版，這天 00:00 起就能玩，比正式上市早 3 天');
  assert.equal(playstationEarlyPlay(game, Date.parse('2026-12-08T12:00:00+08:00')).open, true);
  assert.equal(playstationEarlyPlay(game, releaseAt), null);
  // Steam's words are as they were.
  assert.equal(earlyChip({ ...play, platform: undefined }), '可提前 3 天玩');
  assert.equal(earlyChip({ ...play, platform: undefined }, true), 'Steam 可提前玩');
  const demo = playstationDemo(game, before);
  assert.deepEqual(demo, { releasedAt, url: page(DEMO), platform: 'PS5' });
  assert.equal(demoDayDetail(demo, before), 'PS5 免費 Demo 這天 00:00 上架，現在就能試玩');
  assert.equal(demoDayDetail(demo, releasedAt - 1), 'PS5 免費 Demo 這天 00:00 上架');
  assert.equal(playstationDemo(game, releasedAt - 1), null);
  assert.equal(demoSentence({ name: '進擊的巨人３', demo: { ...demo, releaseAt }, now: before }),
    '進擊的巨人３：有 PS5 免費 Demo，現在就能玩，12/10（四）正式上市');
  assert.equal(playstationReleaseAt(game), releaseAt);
  assert.equal(playstationReleaseAt({ releases: [{ platform: 'PS5', official_release_time_utc: '2026-12-09T16:00:00Z' }] }), releaseAt);
});

test('one day of several stores names each, the earliest first', () => {
  const ps5 = { startsAt, releaseAt, lead: '3 天', edition: '數位豪華版', platform: 'PS5' };
  const steam = { startsAt: Date.parse('2026-12-07T01:00:00Z'), releaseAt: Date.parse('2026-12-10T01:00:00Z'), lead: '3 天',
    edition: '數位豪華版', platform: 'Steam' };
  const both = { ...ps5, from: '2026-12-10', stores: [ps5, steam] };
  assert.equal(earlyStoreNames(both), 'Steam、PS5');
  assert.equal(earlyDayDetail(both), '買 PS5 數位豪華版，這天 00:00 起就能玩，比正式上市早 3 天；買 Steam 數位豪華版，這天 09:00 起就能玩，比正式上市早 3 天');
  assert.equal(earlyStartTitle(both, '台灣時間 00:00'), '提前玩開始（台灣時間 PS5 00:00、Steam 09:00）');
  // One store: as before.
  assert.equal(earlyStoreNames(steam), 'Steam');
  assert.equal(earlyStartTitle({ ...steam, platform: undefined }, '台灣時間 09:00'), 'Steam 提前玩開始（台灣時間 09:00）');
});

test('the title card names each platform whose edition plays early, open ones first, then the first to open', () => {
  // 進擊的巨人３ (2026-12-06): the PS5 edition opens 12/7 00:00, Steam's 12/7 09:00; both launch 12/10.
  const game = { platformEarlyAccess: { PS5: consoleEarlyAccess(earlyRow, 'PS5') } };
  const steam = { startsAt: Date.parse('2026-12-07T01:00:00Z'), editions: [] }, steamRelease = Date.parse('2026-12-10T01:00:00Z');
  const tags = at => {
    const now = Date.parse(at);
    return earlyTags([{ platform: 'Steam', play: earlyPlay(steam, steamRelease, [], now) },
      { platform: 'PS5', play: playstationEarlyPlay(game, now) }], now);
  };
  // The owner, 19:39: 「PS5 還有 7 小時 STEAM 還有 16 小時」 (opened 17:00 Taiwan time).
  assert.deepEqual(tags('2026-12-06T17:00:00+08:00'), ['PS5 還有 7 小時', 'Steam 還有 16 小時']);
  assert.deepEqual(tags('2026-12-06T19:40:00+08:00'), ['PS5 還有 4 小時', 'Steam 還有 13 小時']);
  // The owner, 19:42: one open, one counting down — the open one first.
  assert.deepEqual(tags('2026-12-07T05:00:00+08:00'), ['PS5 開放中・剩 2 天', 'Steam 還有 4 小時']);
  assert.deepEqual(tags('2026-12-07T08:40:00+08:00'), ['PS5 開放中・剩 2 天', 'Steam 快開放了']);
  // Both open: the one that closes first first; at the same time in the order given.
  assert.deepEqual(tags('2026-12-08T10:00:00+08:00'), ['PS5 開放中・剩 1 天 14 小時', 'Steam 開放中・剩 1 天 23 小時']);
  const same = Date.parse('2026-12-01T00:00:00+08:00');
  assert.deepEqual(earlyTags([{ platform: 'Steam', play: earlyPlay({ startsAt, editions: [] }, releaseAt, [], same) },
    { platform: 'PS5', play: playstationEarlyPlay(game, same) }], same), ['Steam 還有 6 天', 'PS5 還有 6 天']);
  // A platform without an early edition, or once the game is out: no tag.
  assert.deepEqual(earlyTags([{ platform: 'Steam', play: null }, { platform: 'PS5', play: playstationEarlyPlay(game, same) }], same), ['PS5 還有 6 天']);
  assert.deepEqual(tags('2026-12-10T12:00:00+08:00'), []);
});

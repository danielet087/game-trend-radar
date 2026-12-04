import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoDayDetail, demoHeroText, demoStreamText, demoURL, storeFacts } from '../src/features/detail/store.js';
import { prelaunchDemoText } from '../src/features/detail/radar.js';

// Steam demos (2026-12-04, the owner: 「在月曆上標註是TAG上架日期 遊戲頁也會標註有DEMO
// 可以試玩 然後如果圖奇那邊可以提前玩 有可能是玩DEMO」). 進擊的巨人３ DEMO went up
// 12/01 09:00 Taiwan time; the game launches 12/10 09:00.
const releasedAt = Date.parse('2026-12-01T01:00:00Z'), launchAt = Date.parse('2026-12-10T01:00:00Z');
const demo = { appid: 4517540, releasedAt };
const today = Date.parse('2026-12-04T15:00:00+08:00');

test('store_facts.json gives a game its demo, or none', () => {
  const entry = { checked_at: '2026-12-04T07:00:00Z', demo: { appid: 4517540, released_at: '2026-12-01T01:00:00Z' } };
  assert.deepEqual(storeFacts({ schema_version: 1, games: { 2916700: entry } }, 2916700).demo, demo);
  for (const broken of [null, { appid: '4517540', released_at: '2026-12-01T01:00:00Z' }, { appid: 0, released_at: '2026-12-01T01:00:00Z' },
    { appid: 4517540, released_at: 'soon' }, { appid: 4517540 }]) {
    assert.equal(storeFacts({ schema_version: 1, games: { 1: { ...entry, demo: broken } } }, 1), null);
  }
  const priced = { ...entry, demo: null, steam_deck: 'verified' };
  assert.equal(storeFacts({ schema_version: 1, games: { 1: priced } }, 1).demo, null);
});

test('the game page says a demo can be played, and when it went up', () => {
  assert.equal(demoHeroText(demo, '2026'), '有免費 Demo 可以試玩（12/01 上架）');
  assert.equal(demoHeroText(demo, '2026', 'Steam 版'), 'Steam 版有免費 Demo 可以試玩（12/01 上架）');
  assert.equal(demoHeroText(demo, '2027'), '有免費 Demo 可以試玩（2026/12/01 上架）');
  assert.equal(demoURL(demo), 'https://store.steampowered.com/app/4517540/');
  assert.equal(demoDayDetail(demo), 'Steam 免費 Demo 這天 09:00 上架，現在就能試玩');
});

test('a stream before the launch may be of a demo out by then', () => {
  assert.equal(demoStreamText(demo, today, launchAt), '可能是在玩 Demo（12/01 上架）');
  assert.equal(demoStreamText(demo, today), '可能是在玩 Demo（12/01 上架）');
  // Not out yet then, out only after the launch, or none.
  assert.equal(demoStreamText(demo, releasedAt - 1, launchAt), '');
  assert.equal(demoStreamText({ ...demo, releasedAt: launchAt }, today + 9 * 86400000, launchAt), '');
  assert.equal(demoStreamText(null, today, launchAt), '');
  assert.equal(demoStreamText(demo, Date.parse('2027-01-05T00:00:00Z'), Infinity), '可能是在玩 Demo（2026/12/01 上架）');
  // The game page's Twitch section, after 「上市前 3 天就有人實況（…起）。」.
  assert.equal(prelaunchDemoText(demo, launchAt, today), '上市前的實況可能是在玩 Demo（12/01 上架）。');
  assert.equal(prelaunchDemoText(null, launchAt, today), '');
  assert.equal(prelaunchDemoText(demo, releasedAt, today), '');
});

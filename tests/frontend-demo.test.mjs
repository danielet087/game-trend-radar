import { test } from 'node:test';
import assert from 'node:assert/strict';
import { demoDayDetail, demoURL, storeFacts } from '../src/features/detail/store.js';

// Steam demos (2026-12-04, the owner: 「在月曆上標註是TAG上架日期 遊戲頁也會標註有DEMO
// 可以試玩 然後如果圖奇那邊可以提前玩 有可能是玩DEMO」). 進擊的巨人３ DEMO went up
// 12/01 09:00 Taiwan time; the game launches 12/10 09:00.
const releasedAt = Date.parse('2026-12-01T01:00:00Z');
const demo = { appid: 4517540, releasedAt };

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

test('a demo opens on its Steam page, and the calendar says when it went up', () => {
  assert.equal(demoURL(demo), 'https://store.steampowered.com/app/4517540/');
  assert.equal(demoDayDetail(demo), 'Steam 免費 Demo 這天 09:00 上架，現在就能試玩');
});

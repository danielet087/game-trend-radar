import test from 'node:test';
import assert from 'node:assert/strict';
import { playableDemos } from '../src/features/catalog/demo.ts';

const now = Date.parse('2026-12-25T04:00:00Z');
const facts = { schema_version: 1, games: { 2124120: { checked_at: '2026-12-25T00:00:00Z', demo: { appid: 2845200, released_at: '2024-03-07T10:58:36Z' } },
  10: { checked_at: '2026-12-25T00:00:00Z', demo: null } } };
const ps5 = at => ({ PS5: { releasedAt: Date.parse(at), url: 'https://store.playstation.com/' } });

test('a console row names its Steam version\'s demo and the PS5 one, after the launch too', () => {
  const game = { source: 'nintendo', appid: 'igdb:233970', steamAppid: 2124120, date: '2026-12-03', releasePlatforms: ['NS'], platforms: ['NS', 'NS2', 'PS5'] };
  assert.deepEqual(playableDemos(facts, { ...game, platformDemos: ps5('2025-09-03T16:00:00Z') }, now), ['Steam', 'PS5']);
  assert.deepEqual(playableDemos(facts, game, now), ['Steam']);
  assert.deepEqual(playableDemos(null, { ...game, platformDemos: ps5('2025-09-03T16:00:00Z') }, now), ['PS5']);
});

test('no demo on record, or one not up yet, names no platform', () => {
  assert.deepEqual(playableDemos(facts, { source: 'steam', appid: 10 }, now), []);
  assert.deepEqual(playableDemos(facts, { source: 'steam', appid: 11, platformDemos: ps5('2026-12-26T00:00:00Z') }, now), []);
});

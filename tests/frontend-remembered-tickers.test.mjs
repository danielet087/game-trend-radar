import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberedEntries } from '../src/features/catalog/early-play.ts';
import { readRemembered, remember } from '../src/shared/remembered.js';

const HOUR = 3_600_000, now = Date.parse('2026-12-22T04:00:00Z');
const entry = (id, startsAt, releaseAt, extra = {}) => ({ id, name: `Game ${id}`, href: `./game-${id}.html`,
  play: { startsAt, releaseAt, lead: '3 天', edition: '豪華版', open: false }, ...extra });

// A copy from before 2026-12-22 still holds the game page's older addresses.
test('remembered early play is read against the present time: launched ones go, opened ones are playable', () => {
  const { entries, demos } = rememberedEntries([
    entry('1', now - 9 * HOUR, now - HOUR), entry('2', now - HOUR, now + HOUR), entry('3', now + HOUR, now + 9 * HOUR),
    { id: '4', name: 'Demo', href: './game.html?appid=4', demo: { releasedAt: now - 9 * HOUR, releaseAt: now + HOUR } },
    { id: '5', name: 'Old demo', href: './game.html?appid=5', demo: { releasedAt: now - 9 * HOUR, releaseAt: now } },
  ], now);
  assert.deepEqual(entries.map(({ id, play }) => [id, play.open]), [['2', true], ['3', false]]);
  assert.deepEqual(demos.map(({ id }) => id), ['4']);
});

test('a damaged copy is skipped and never becomes a link elsewhere', () => {
  const bad = [null, 7, {}, entry('1', now, NaN), entry('2', NaN, now + HOUR), entry('3', now, now + HOUR, { href: 'javascript:alert(1)' }),
    entry('4', now, now + HOUR, { href: 'https://example.org/game.html?appid=4' }), entry('5', now, now + HOUR, { name: 5 })];
  assert.deepEqual(rememberedEntries(bad, now), { entries: [], demos: [] });
});

test('the browser copy carries a version, and blocked or damaged storage reads as nothing', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); }, removeItem: key => { store.delete(key); } };
  try {
    remember('t', [1, 2]);
    assert.deepEqual(readRemembered('t'), [1, 2]);
    const [key] = store.keys();
    for (const value of ['{', 'null', '[]', '{"version":0,"items":[1]}', '{"version":1,"items":{}}']) {
      store.set(key, value);
      assert.deepEqual(readRemembered('t'), [], value);
    }
    remember('t', []);
    assert.equal(store.size, 0);
    globalThis.localStorage = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    remember('t', [1]);
    assert.deepEqual(readRemembered('t'), []);
  } finally { delete globalThis.localStorage; }
});

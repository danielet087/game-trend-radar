import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carrySettings } from '../src/app/carry-settings.ts';

// Host move (2026-12-21): github.io's redirect pages bring the settings saved there.
function fakes(href, stored = {}) {
  const items = new Map(Object.entries(stored)), replaced = [];
  return {
    location: { href },
    storage: { getItem: key => items.has(key) ? items.get(key) : null, setItem: (key, value) => items.set(key, value) },
    history: { state: null, replaceState: (_state, _title, url) => replaced.push(url) },
    items, replaced,
  };
}
const carried = value => encodeURIComponent(JSON.stringify(value));
const OLD = 'https://danielet087.github.io/';

test('carried settings fill only what this address does not have, then leave the address bar', () => {
  const f = fakes(`https://radar.gametrend.workers.dev/game-trend-radar/game.html?appid=123&radar_carry=${carried({
    'game-trend-radar:saved:v1': '["1","2"]', 'game-trend-radar:motion:v2': 'off', 'other:key': 'x', 'game-trend-radar:compare:v1': 5 })}#prices`,
  { 'game-trend-radar:motion:v2': 'on' });
  assert.equal(carrySettings(f.location, f.storage, f.history, OLD), 1);
  assert.equal(f.items.get('game-trend-radar:saved:v1'), '["1","2"]');
  assert.equal(f.items.get('game-trend-radar:motion:v2'), 'on'); // never overwritten
  assert.equal(f.items.has('other:key'), false);
  assert.equal(f.items.has('game-trend-radar:compare:v1'), false); // not a string
  assert.deepEqual(f.replaced, ['/game-trend-radar/game.html?appid=123#prices']);
});

test('no parameter changes nothing; a broken one is dropped without carrying anything', () => {
  const plain = fakes('https://radar.gametrend.workers.dev/game-trend-radar/index.html?month=2027-01');
  assert.equal(carrySettings(plain.location, plain.storage, plain.history, OLD), 0);
  assert.deepEqual(plain.replaced, []);
  const broken = fakes('https://radar.gametrend.workers.dev/game-trend-radar/index.html?radar_carry=%7Bnot');
  assert.equal(carrySettings(broken.location, broken.storage, broken.history, OLD), 0);
  assert.deepEqual(broken.replaced, ['/game-trend-radar/index.html']);
});

test('only a visit from the old address takes settings in; any other link just loses the parameter', () => {
  for (const referrer of ['', 'https://example.org/', 'https://danielet087.github.io.evil.example/', 'not a url']) {
    const f = fakes(`https://radar.gametrend.workers.dev/game-trend-radar/?radar_carry=${carried({ 'game-trend-radar:saved:v1': '["9"]' })}`);
    assert.equal(carrySettings(f.location, f.storage, f.history, referrer), 0);
    assert.equal(f.items.has('game-trend-radar:saved:v1'), false);
    assert.deepEqual(f.replaced, ['/game-trend-radar/']);
  }
});

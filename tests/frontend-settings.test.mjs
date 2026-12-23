import test from 'node:test';
import assert from 'node:assert/strict';
import { keepSetting, setting } from '../src/shared/settings.js';

test('what a visitor chose is kept on the device, one object for every page', t => {
  const store = new Map();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  t.after(() => { delete globalThis.localStorage; });
  assert.equal(setting('region'), undefined);
  keepSetting('region', 'zh');
  keepSetting('other', [1, 2]);
  assert.deepEqual([...store], [['game-trend-radar:settings:v1', '{"region":"zh","other":[1,2]}']]);
  // Another tab chose since: its choice stands beside this page's next one.
  store.set('game-trend-radar:settings:v1', '{"region":"both","third":true}');
  keepSetting('other', 3);
  assert.deepEqual([setting('region'), setting('other'), setting('third')], ['both', 3, true]);
});

test('without storage a choice lasts for the visit', t => {
  const refuse = () => { throw new Error('blocked'); };
  globalThis.localStorage = { getItem: refuse, setItem: refuse };
  t.after(() => { delete globalThis.localStorage; });
  keepSetting('region', 'zh');
  assert.equal(setting('region'), 'zh');
});

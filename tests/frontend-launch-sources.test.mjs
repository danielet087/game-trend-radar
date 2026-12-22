import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readGames, readLaunches } from '../scripts/launch_sample.mjs';
import { launchAnchor } from '../src/features/twitch/launch-model.js';

// Where a launch's first day starts, on one set of data (tests/fixtures/launch-sources): the pages, the
// monthly review and backtests here, and the forecast's samples in tests/test_twitch_launch_curves.py, must
// all give expected.json. A PS5 version sold before Steam's, an Early Access that started before its planned
// hour, a full release ending Early Access, and a game with a day and no time (2026-12-22).
const HOUR = 3600000, folder = new URL('./fixtures/launch-sources/', import.meta.url), data = fileURLToPath(new URL('data/', folder));
const expected = JSON.parse(readFileSync(new URL('expected.json', folder), 'utf8'));
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
const shape = ({ kind, launchAt, startAt, basis }) => ({ kind, launch_at: iso(launchAt), start_at: iso(startAt), start_basis: basis });

test('the pages start each launch where expected', () => {
  const { games } = readGames(data);
  assert.deepEqual(games.map(({ id }) => id), Object.keys(expected));
  // Asked 30 hours into each launch, as a page open then would.
  for (const { id, game, rows, releaseTime, earlyAt } of games)
    assert.deepEqual(expected[id].map(({ launch_at }) => shape(launchAnchor(game, rows, Date.parse(launch_at) + 30 * HOUR, releaseTime, earlyAt))), expected[id], game.name);
});

test('the monthly review and the backtests start each launch where expected', () => {
  const found = {};
  for (const launch of readLaunches(data).launches) (found[launch.id] ??= []).push(shape(launch));
  assert.deepEqual(found, expected);
});

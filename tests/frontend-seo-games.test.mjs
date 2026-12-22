// The games that get a page of their own for search engines (scripts/seo_games.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { directoryReader } from '../scripts/build_twitch_plan.mjs';
import { seoGames } from '../scripts/seo_games.mjs';
import { RadarData as D } from '../src/domain/index.mjs';
import { parseDetailRoute } from '../src/features/detail/context.js';

const read = directoryReader(fileURLToPath(new URL('./fixtures/site-data', import.meta.url)));
const games = seoGames(read, '2026-11-18');

test('every listed game has one row, console-only games under their IGDB id', () => {
  const data = D.datasets(read('catalog.json'), read('steam_preview.json'), read('nintendo_upcoming.json'), read('steam_references.json'), read('followers.json'));
  const listed = new Set([...data.games, ...data.recent, ...data.demoListed].map(game => game.source === 'nintendo' ? `igdb-${game.igdbId}` : String(game.appid)));
  const ids = games.map(game => game.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of listed) assert.ok(ids.includes(id), id);
  assert.ok(ids.some(id => id.startsWith('igdb-')));
  assert.ok(ids.every(id => /^(igdb-)?[1-9]\d*$/.test(id)));
  // The lists link to those pages.
  for (const game of [...data.games, ...data.recent, ...data.demoListed])
    assert.ok(ids.includes(/^\.\/game-((?:igdb-)?\d+)\.html(?:\?date=[\d-]+)?$/.exec(D.detailURL(game))?.[1]), game.name);
});

test('a row holds the names, description, days and store the game page shows', () => {
  const steam = games.find(game => game.id === '2638890');
  assert.equal(steam.name, '鬼武者 Way of the Sword');
  assert.match(steam.description, /劍鬥/);
  assert.equal(steam.language, 'zh-Hant');
  assert.equal(steam.releases[0].platform, 'PC（Steam）');
  assert.match(steam.releases[0].date, /^2026-09-0\d$/);
  const native = games.find(game => game.id.startsWith('igdb-'));
  assert.ok(native.releases.every(row => !row.platform.includes('Steam')));
  assert.ok(native.releases.every(row => row.date ? row.basis : row.note));
});

test('the file name of a game’s own page names the game', () => {
  const route = (search, path) => { const { appid, igdbId, nintendoRoute } = parseDetailRoute(search, path); return { appid, igdbId, nintendoRoute }; };
  assert.deepEqual(route('', '/game-trend-radar/game-42.html'), { appid: 42, igdbId: null, nintendoRoute: false });
  assert.deepEqual(route('?appid=7', '/game-trend-radar/game-igdb-42.html'), { appid: null, igdbId: 42, nintendoRoute: true });
  assert.deepEqual(route('?appid=7', '/game-trend-radar/game.html'), { appid: 7, igdbId: null, nintendoRoute: false });
});

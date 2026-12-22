// Every launch in a copy of the site's data folder, with the pages' own rules:
// an Early Access start and its full release are two launches, and
// src/features/twitch/launch-model.js says when each one is and where its days
// start.
//
// DATA_DIR holds twitch_series/index.json, twitch_series/<game>/<month>.json,
// catalog.json, store_facts.json (Early Access starts and early play) and
// nintendo_upcoming.json (PS5 versions sold before Steam's).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOUR } from '../src/features/twitch/metrics.js';
import { fullSeriesRows } from '../src/features/twitch/series.js';
import { launchDays, recordLaunches, steamAppOf } from '../src/features/twitch/launch-model.js';
import { consoleOpenings, launchTimes, releaseTimes } from '../src/features/twitch/plan-list.js';

/** The index and its readable games, each with its hourly rows, the stores' launch times and early play's opening. */
export function readGames(dir) {
  const read = path => JSON.parse(readFileSync(join(dir, path), 'utf8'));
  const optional = path => existsSync(join(dir, path)) ? read(path) : null;
  const index = read('twitch_series/index.json');
  const { times, early } = launchTimes(releaseTimes({ public_catalog: optional('catalog.json') }), optional('store_facts.json'),
    consoleOpenings(optional('nintendo_upcoming.json')));
  const games = [];
  for (const [id, game] of Object.entries(index.games)) {
    const chunks = {};
    for (const month of game.months || []) {
      const chunk = optional(`twitch_series/${id}/${month}.json`);
      if (chunk) chunks[month] = chunk;
    }
    let rows;
    try { rows = fullSeriesRows(index, chunks, id); } catch { continue; }
    const appid = steamAppOf(game) ?? '';
    games.push({ id, game, rows, releaseTime: times.get(appid) ?? null, earlyAt: early.get(appid) ?? null });
  }
  return { index, games };
}

export function readLaunches(dir) {
  const { index, games: read } = readGames(dir), games = [], launches = [];
  const latest = Math.max(...Object.values(index.months).flatMap(hours => Object.keys(hours).map(Date.parse))) + HOUR;
  const dataStart = Math.min(...Object.values(index.games).map(game => Date.parse(game.first_hour)).filter(Number.isFinite));
  for (const { id, game, rows, releaseTime, earlyAt } of read) {
    const now = Math.min(Date.parse(game.last_hour) + HOUR, latest), name = game.display_name || game.name;
    games.push({ id, name, game, rows, now, releaseTime, earlyAt });
    for (const launch of recordLaunches(game, rows, now, releaseTime)) {
      if (launch.launchAt < dataStart) continue;
      const days = launchDays(rows, launch.startAt, now);
      launches.push({ id, name, game, ...launch, rows, now, days, value: k => days[k]?.median ?? null });
    }
  }
  return { index, games, launches, latest, dataStart };
}

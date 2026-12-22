// Every launch's instant and where its days start, by the pages' own rules, for
// scripts/build_twitch_launch_curves.py, which runs this and keeps no copy of them.
//
// usage: node scripts/launch_starts.mjs DATA_DIR
//   Prints { game ID: [{ kind, launch_at, start_at, start_basis }] }, launches
//   still ahead included, as known when the series index was generated.
//   DATA_DIR is launch_sample.mjs's.
import { recordLaunches } from '../src/features/twitch/launch-model.js';
import { readGames } from './launch_sample.mjs';

const [dir] = process.argv.slice(2);
if (!dir) { console.error('usage: node scripts/launch_starts.mjs DATA_DIR'); process.exit(2); }
const { index, games } = readGames(dir), now = Date.parse(index.generated_at);
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
process.stdout.write(JSON.stringify(Object.fromEntries(games.map(({ id, game, rows, releaseTime }) => [id,
  recordLaunches(game, rows, now, releaseTime).map(({ kind, launchAt, startAt, basis }) =>
    ({ kind, launch_at: iso(launchAt), start_at: iso(startAt), start_basis: basis }))]))));

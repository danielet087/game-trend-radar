// What each Twitch game page says about its game, worked out in the deploy so
// the page reads a result and judges nothing itself (the owner, 2026-12-22).
//
// usage: node scripts/build_twitch_verdicts.mjs DATA_DIR [--now ISO] [--curves FILE]
//   Writes DATA_DIR/twitch_verdicts/GAME_ID.json.gz for every game with an
//   archive page (twitch_series/index.json). Runs after build_twitch_plan.mjs:
//   both pages say the same because a followed game is judged at the hour of
//   that list. The deploy first puts the live site's twitch_verdicts/ in place
//   (live_site_data.py restore), so a game that fails keeps the file it had,
//   and its page says when that was worked out. FILE is the database's launch
//   curves with the forecast's samples; named but missing, every file stays,
//   so no page loses its forecast. Without it DATA_DIR's own are read, if any.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { RadarData } from '../src/domain/index.mjs';
import { gameResult } from '../src/features/twitch/game-result.js';
import { steamStoreLinks } from '../src/features/twitch/identity.js';
import { forecastModel, steamAppOf } from '../src/features/twitch/launch-model.js';
import { HOUR, canonicalID } from '../src/features/twitch/metrics.js';
import { consoleOpenings, launchTimes, planEntries } from '../src/features/twitch/plan-list.js';
import { dayOf, validChunk, validIndex } from '../src/features/twitch/series.js';
import { currentSnapshot, directoryReader, offersReader } from './build_twitch_plan.mjs';

const FOLDER = 'twitch_verdicts';

/** The games with a page of their own: archived, with months. */
export const archivedGames = index => Object.entries(index.games)
  .filter(([, record]) => record?.archive_eligible === true && Array.isArray(record.months) && record.months.length).map(([id]) => id);

/**
 * Each game's own page on the site, the one its card on 開台選題 links (stream-planning.js):
 * its listed Steam game's, that of its Steam version, the console game's, else the simple
 * one of its Twitch data. A game no longer on that list goes by the archive's Steam AppIDs.
 */
export function gamePages(read) {
  const catalog = read('catalog.json', true), profiles = read('twitch_profiles.json', true)?.games ?? {};
  const listed = new Map(), consoles = new Map(), current = new Map();
  for (const raw of Array.isArray(catalog?.games) ? catalog.games : []) {
    const game = RadarData.normalize(raw, true);
    if (game) listed.set(String(game.appid), RadarData.detailURL(game));
  }
  for (const game of RadarData.nintendoGames(read('nintendo_upcoming.json', true)))
    if (!consoles.has(String(game.igdbId))) consoles.set(String(game.igdbId), RadarData.detailURL(game));
  const admitted = RadarData.twitchCatalogPages(catalog), versions = RadarData.twitchReferencePages(read('steam_references.json', true));
  try { for (const { game } of planEntries(currentSnapshot(read))) current.set(game.game_id, game); } catch { /* Then by the archive alone. */ }
  return (id, record) => {
    const game = current.get(id), appids = [...(game ? steamStoreLinks(game).map(link => link.steam_appid) : []), ...(record.steam_appids ?? []).map(String)];
    return appids.map(appid => listed.get(appid)).find(Boolean) ?? admitted.get(id) ?? versions.get(id)
      ?? consoles.get(canonicalID(game?.igdb_id ?? profiles[id]?.igdb_id)) ?? `./game.html?twitch=${id}`;
  };
}

/** What every game's result reads besides its own months, once. */
export function sharedFacts(read, now = Date.now(), curvesFile = null) {
  const index = read('twitch_series/index.json');
  if (!validIndex(index)) throw new Error('twitch_series/index.json: invalid');
  const plan = read('twitch_plan.json', true), curves = curvesFile ? JSON.parse(readFileSync(curvesFile, 'utf8')) : read('twitch-launch-curves.json', true);
  // The hour today's list was worked out from the same data, so both pages say the same.
  const listed = plan?.index_generated_at === index.generated_at && plan.date === dayOf(now) && Number.isFinite(plan.now) ? plan.now : now;
  const facts = read('store_facts.json', true), openings = consoleOpenings(read('nintendo_upcoming.json', true));
  return { index, at: now, listed, facts, openings, offersOf: offersReader(read, launchTimes(new Map(), facts, openings).offers),
    model: forecastModel(curves?.forecast), pageOf: gamePages(read) };
}

/** One game's result from the files `read` gives. */
export function buildVerdict(read, shared, id) {
  const { index, at, listed, facts, openings, offersOf, model, pageOf } = shared, record = index.games[id], appid = steamAppOf(record), chunks = {};
  for (const month of record.months) {
    const chunk = read(`twitch_series/${id}/${month}.json`);
    if (!validChunk(chunk, id, month)) throw new Error(`${month}: invalid`);
    chunks[month] = chunk;
  }
  // A game no longer followed replays its last recorded day.
  const last = Date.parse(record.last_hour), ended = record.tracking_status === 'ended' && Number.isFinite(last);
  const own = document => document?.[appid] ? { [appid]: document[appid] } : {};
  const { times, early } = launchTimes(new Map(appid ? [[appid, read(`games/${appid}.json`, true)?.release_time_utc]] : []),
    { ...facts, games: own(facts?.games) }, own(openings));
  return { ...gameResult({ id, record, index, chunks, now: ended ? Math.min(at, last + HOUR) : listed, at, model,
    releaseTimes: times.get(appid) ?? null, earlyAt: early.get(appid) ?? null, offers: offersOf(id, record) }), page: pageOf(id, record) };
}

const fileOf = id => `${id}.json.gz`;
function work(dir, out, ids, now, curves) {
  const read = directoryReader(dir), shared = sharedFacts(read, now, curves), failed = [];
  for (const id of ids) {
    try { writeFileSync(join(out, fileOf(id)), gzipSync(JSON.stringify(buildVerdict(read, shared, id)), { level: 9 })); }
    catch (error) { failed.push({ id, message: error.message }); }
  }
  return failed;
}

/** Works the games out on every core; the ones that failed. */
async function workAll(dir, out, ids, now, curves) {
  const count = Math.min(availableParallelism(), 4, ids.length);
  if (count < 2) return work(dir, out, ids, now, curves);
  const run = part => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { dir, out, games: part, now, curves } });
    worker.once('message', resolve); worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`worker stopped (${code})`)));
  });
  return (await Promise.all(Array.from({ length: count }, (_, i) => run(ids.filter((_, at) => at % count === i))))).flat();
}

export async function buildVerdicts(dir, now = Date.now(), curves = null) {
  const out = join(dir, FOLDER), index = directoryReader(dir)('twitch_series/index.json');
  if (!validIndex(index)) throw new Error('twitch_series/index.json: invalid');
  if (curves) readFileSync(curves);
  mkdirSync(out, { recursive: true });
  const games = archivedGames(index), known = new Set(games.map(fileOf));
  for (const name of readdirSync(out)) if (!known.has(name)) rmSync(join(out, name));
  const failed = await workAll(dir, out, games, now, curves);
  return { games: games.length, built: games.length - failed.length, failed };
}

if (!isMainThread && workerData?.games) parentPort.postMessage(work(workerData.dir, workerData.out, workerData.games, workerData.now, workerData.curves));
else if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [dir, ...rest] = process.argv.slice(2), option = name => rest.includes(name) ? rest[rest.indexOf(name) + 1] : null;
  const now = rest.includes('--now') ? Date.parse(option('--now')) : Date.now();
  if (!dir || !Number.isFinite(now)) { console.error('usage: node scripts/build_twitch_verdicts.mjs DATA_DIR [--now ISO] [--curves FILE]'); process.exit(2); }
  const started = Date.now(), { games, built, failed } = await buildVerdicts(dir, now, option('--curves'));
  for (const { id, message } of failed.slice(0, 10)) console.log(`::warning::The game page's result for ${id} was not worked out (${message}); the copy before stays.`);
  console.log(`twitch_verdicts: ${built} of ${games} games worked out, ${failed.length} failed, ${Date.now() - started} ms`);
}

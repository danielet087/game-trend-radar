// 開台選題's list for today, worked out once in the hourly deploy
// (pages-deploy.yml) so the page reads one file instead of every game's
// hourly data and judging every game itself on each visit (plan-list.js).
//
// usage: node scripts/build_twitch_plan.mjs DATA_DIR [--previous FILE] [--now ISO] [--out FILE]
//   DATA_DIR is laid out like the site's ./data/ (twitch_live.json,
//   twitch_tracking.json, twitch_steam_mapping.json, catalog.json,
//   store_facts.json, twitch_series/, twitch_history_close/). Writes
//   DATA_DIR/twitch_plan.json unless --out says otherwise.
//   --previous is the file the live site serves now. The groups it showed at
//   the end of yesterday become `previous`, what each card's 今天新進 and
//   昨天還… compare with. Without it (the first deploy of this step, or when
//   the live site cannot be read) yesterday's groups are worked out again from
//   the same hourly data, as the page does.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalize } from '../src/features/twitch/snapshot.js';
import { latestHistorySnapshot } from '../src/features/twitch/history.js';
import { HOUR } from '../src/features/twitch/metrics.js';
import { dateStart, dayOf, validChunk, validHeatChunk, validIndex } from '../src/features/twitch/series.js';
import { channelRanks } from '../src/features/twitch/plan-ranks.js';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { PLAN_SCHEMA, analyzeGame, consoleOpenings, earlyStarts, launchTimes, listedIds, planEntries, planGroup, recomputedGroups, regionGroups, releaseTimes, storedPlan } from '../src/features/twitch/plan-list.js';

/** Reads `name` under `dir` as JSON; null for a missing or broken optional file. */
export function directoryReader(dir) {
  return (name, optional = false) => {
    const file = join(dir, name);
    if (optional && !existsSync(file)) return null;
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
      if (optional) return null;
      throw new Error(`${name}: ${error.message}`);
    }
  };
}

/** The snapshot the page reads for today (load.js readCurrentTwitchSnapshot). */
export function currentSnapshot(read) {
  const live = read('twitch_live.json');
  let tracking = read('twitch_tracking.json', true), mapping = read('twitch_steam_mapping.json', true), catalog = read('catalog.json', true);
  let data = normalize(live, tracking, mapping, catalog);
  if (data.tracking_registry_invalid || data.steam_mapping_invalid || data.public_catalog_invalid) {
    if (data.tracking_registry_invalid) tracking = null;
    if (data.steam_mapping_invalid) mapping = null;
    if (data.public_catalog_invalid) catalog = null;
    data = normalize(live, tracking, mapping, catalog);
  }
  return data;
}

/** A game's months as the page reads them: the heat file, else the full month. */
function chunksOf(read, index, id, record) {
  const chunks = {};
  for (const month of record.months) {
    if (!Object.hasOwn(index.months, month)) throw new Error('觀測月份無法確認');
    const heat = read(`twitch_series/${id}/${month}-heat.json`, true);
    if (validHeatChunk(heat, id, month)) { chunks[month] = heat; continue; }
    const full = read(`twitch_series/${id}/${month}.json`, true);
    if (!validChunk(full, id, month)) throw new Error('逐時資料暫時無法讀取');
    chunks[month] = full;
  }
  return chunks;
}

/** The games of a day's list as it closed, or null without that day's snapshot. */
export function closingList(read, date) {
  const end = dateStart(date) + 24 * HOUR - 1;
  for (const name of [`twitch_history_close/${date}.json`, `twitch_history/${date}.json`]) {
    const latest = latestHistorySnapshot(read(name, true), end);
    if (latest) return listedIds(latest);
  }
  return null;
}

/** Yesterday's groups: as the live file last showed them, else worked out again. */
function previousGroups(previous, date, yesterday, befores, read) {
  if (previous?.schema_version === PLAN_SCHEMA) {
    if (previous.date === yesterday && previous.groups) return { date: yesterday, source: 'published', groups: previous.groups };
    if (previous.date === date && previous.previous?.date === yesterday) return previous.previous;
  }
  return { date: yesterday, source: 'recomputed', groups: recomputedGroups(befores, closingList(read, yesterday)) };
}

/** Today's list from the files `read` gives, as published in data/twitch_plan.json. */
export function buildPlan(read, { now = Date.now(), previous = null, computedAt = new Date().toISOString() } = {}) {
  const snapshot = currentSnapshot(read), index = read('twitch_series/index.json');
  if (!validIndex(index)) throw new Error('twitch_series/index.json: invalid');
  const date = dayOf(now), yesterday = dayOf(dateStart(date) - 1);
  // Early play's openings stand in for the launch until it (store_facts.json; without it, none).
  // A console version playable before Steam counts from its own opening (nintendo_upcoming.json, 2026-12-06).
  const openings = consoleOpenings(read('nintendo_upcoming.json', true));
  const { times, early } = launchTimes(releaseTimes(snapshot), earlyStarts(read('store_facts.json', true)), openings);
  const channel = { ...SLOT_DEFAULTS };
  const games = {}, groups = {}, befores = [];
  for (const { game, upcoming } of planEntries(snapshot)) {
    const id = game.game_id, record = index.games[id];
    if (!Array.isArray(record?.months) || !record.months.length) {
      games[id] = { state: upcoming ? 'hidden' : 'none', message: '尚無逐時紀錄' };
    } else {
      try {
        const chunks = chunksOf(read, index, id, record);
        const { state, plan } = analyzeGame({ id, record, index, chunks, upcoming, date, now, times, early, compare: true });
        let ranks = null;
        try { ranks = channelRanks(index, chunks, id, plan.asOf, channel); } catch { /* The card shows no place. */ }
        games[id] = { state, plan: storedPlan(plan), ranks };
        befores.push([id, plan.before]);
      } catch {
        games[id] = { state: upcoming ? 'hidden' : 'none', message: '逐時資料暫時無法讀取' };
      }
    }
    const item = games[id];
    if (item.state === 'ready') groups[id] = regionGroups(region => planGroup(item.plan, region));
    else if (item.state === 'none') groups[id] = regionGroups(() => 'none');
  }
  return {
    schema_version: PLAN_SCHEMA, date, now, computed_at: computedAt,
    snapshot_generated_at: snapshot.generated_at, index_generated_at: index.generated_at,
    channel, previous: previousGroups(previous, date, yesterday, befores, read), groups, games, openings,
  };
}

function option(args, name) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : null;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2), dir = args[0];
  if (!dir) {
    console.error('usage: node scripts/build_twitch_plan.mjs DATA_DIR [--previous FILE] [--now ISO] [--out FILE]');
    process.exit(2);
  }
  const nowText = option(args, '--now'), now = nowText ? Date.parse(nowText) : Date.now();
  if (!Number.isFinite(now)) { console.error(`--now: not a time: ${nowText}`); process.exit(2); }
  const previousFile = option(args, '--previous');
  let previous = null;
  if (previousFile && existsSync(previousFile)) {
    try { previous = JSON.parse(readFileSync(previousFile, 'utf8')); } catch { console.log('The live list could not be read; yesterday is worked out again.'); }
  }
  const started = Date.now();
  const plan = buildPlan(directoryReader(dir), { now, previous });
  const out = option(args, '--out') ?? join(dir, 'twitch_plan.json'), text = JSON.stringify(plan);
  writeFileSync(out, text);
  const states = Object.values(plan.games).reduce((counts, item) => ({ ...counts, [item.state]: (counts[item.state] ?? 0) + 1 }), {});
  console.log(`twitch_plan.json for ${plan.date}: ${Object.keys(plan.games).length} games ${JSON.stringify(states)}, `
    + `yesterday ${plan.previous.source} (${Object.keys(plan.previous.groups).length} games), ${Math.round(text.length / 1024)} KB, ${Date.now() - started} ms`);
}

// 開台選題's list for today, worked out once in the hourly deploy
// (pages-deploy.yml) so the page reads one file instead of every game's
// hourly data and judging every game itself on each visit (plan-list.js).
//
// usage: node scripts/build_twitch_plan.mjs DATA_DIR [--previous FILE] [--previous-slots FILE] [--now ISO] [--out FILE] [--out-slots FILE]
//   DATA_DIR is laid out like the site's ./data/ (twitch_live.json,
//   twitch_tracking.json, twitch_steam_mapping.json, catalog.json,
//   steam_references.json, twitch_profiles.json, store_facts.json,
//   twitch_series/, twitch_history_close/). Writes
//   DATA_DIR/twitch_plan.json, the list for the default 我的台, and
//   DATA_DIR/twitch_plan_slots.json, the labels and the slot's hours for every
//   other one, unless --out and --out-slots say otherwise. Both or neither: the
//   page judges nothing itself, so when this fails the deploy keeps the live
//   site's pair, and the page says when that was worked out.
//   --previous is the file the live site serves now. The groups it showed at
//   the end of yesterday become `previous`, what each card's 今天新進 and
//   昨天還… compare with. Without it (the first deploy of this step, or when
//   the live site cannot be read) yesterday's groups are worked out again from
//   the same hourly data, as the page does. --previous-slots is the same for
//   the second file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { normalize } from '../src/features/twitch/snapshot.js';
import { latestHistorySnapshot } from '../src/features/twitch/history.js';
import { HOUR, canonicalID } from '../src/features/twitch/metrics.js';
import { dateStart, dayOf, validChunk, validHeatChunk, validIndex } from '../src/features/twitch/series.js';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { PLAN_SCHEMA, consoleOpenings, fitGame, fitTable, labelsOf, launchTimes, listedBefore, listedIds, packFacts, planEntries,
  releaseTimes, slotViews, storedPlan } from '../src/features/twitch/plan-list.js';
import { steamStoreLinks } from '../src/features/twitch/identity.js';
import { steamAppOf } from '../src/features/twitch/launches.js';
import { analyzeGame } from '../src/features/twitch/plan-analysis.js';
import { forRegion } from '../src/features/twitch/audience-region.js';
import { publicCatalog } from '../src/features/twitch/model.js';
import { largestShare } from '../src/features/twitch/plan-tags.js';
import { storeFacts } from '../src/features/detail/store.js';
import { twitchProfileView } from '../src/features/detail/twitch-profile-view.js';
import { RadarData } from '../src/domain/index.mjs';
import { playTags } from '../src/domain/play-tags.mjs';
import { consoleProfile } from '../src/domain/console-profile.mjs';
import { LANGUAGES, platformsAmong, speaks } from '../src/shared/terms.js';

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

/**
 * What the stores have of a game before its launch (plan-list.js launchTimes),
 * by its record's Steam AppID or, for a record that names none (REST STOP),
 * the current snapshot's verified link.
 */
export function offersReader(read, offers) {
  const links = new Map();
  try {
    for (const { game } of planEntries(currentSnapshot(read))) links.set(game.game_id, steamStoreLinks(game)[0]?.steam_appid);
  } catch { /* Without the current snapshot the records' own AppIDs remain. */ }
  return (id, record) => offers.get(steamAppOf(record) ?? links.get(id)) ?? null;
}

const gamesOf = (read, name) => { const games = read(name, true)?.games; return Array.isArray(games) ? games : []; };

/**
 * The two play TAGs on a game's card (domain/play-tags.mjs), in Steam's Chinese: its Steam record's, in the catalog or
 * as the snapshot has them, or for a game without them IGDB's genres and themes in the same words.
 */
export function playTagsReader(read) {
  const records = new Map([...gamesOf(read, 'steam_references.json'), ...gamesOf(read, 'catalog.json')].map(game => [String(game.appid), game]));
  const words = Object.assign({}, ...[...records.values()].map(game => game.tag_labels_zh_tw));
  const profiles = read('twitch_profiles.json', true)?.games ?? {};
  return (game, record) => {
    const match = game.steam_matches?.[0], profile = profiles[game.game_id];
    const known = { ...match?.tag_labels_zh_tw, ...words };
    const sources = [records.get(steamAppOf(record) ?? steamStoreLinks(game)[0]?.steam_appid)?.tags, match?.tags,
      profile && consoleProfile({ igdb_genres: profile.genres, igdb_themes: profile.themes }).tags];
    for (const tags of sources) {
      const play = playTags((tags ?? []).filter(tag => known[tag]));
      if (play.length) return play.map(tag => known[tag]);
    }
    return [];
  };
}

/**
 * What 我的收藏 may know a game by (src/shared/state/favorites.ts): its Steam AppIDs, also those of the Steam references
 * and of the listed games that name it, and its IGDB number.
 */
export function savedIdsReader(read) {
  const profiles = read('twitch_profiles.json', true)?.games ?? {}, named = new Map();
  const name = (id, appid) => named.set(String(id), [...(named.get(String(id)) ?? []), appid]);
  for (const game of gamesOf(read, 'steam_references.json')) for (const id of game.reference?.twitch_game_ids ?? []) name(id, game.appid);
  for (const game of gamesOf(read, 'catalog.json')) if (game.twitch_admission) name(game.twitch_admission.twitch_game_id, game.appid);
  return (game, record) => {
    const igdb = canonicalID(game.igdb_id ?? profiles[game.game_id]?.igdb_id);
    return [...new Set([...steamStoreLinks(game).map(link => link.steam_appid), ...(record?.steam_appids ?? []), ...(named.get(game.game_id) ?? [])].map(Number)),
      ...(igdb ? [`igdb:${igdb}`] : [])];
  };
}

const listedBy = new WeakMap();
/** The site's games by everything 我的收藏 may know them by, the same for every day that one `read` serves. */
function listedGames(read) {
  if (!listedBy.has(read)) {
    const data = RadarData.datasets(read('catalog.json', true), null, read('nintendo_upcoming.json', true), read('steam_references.json', true));
    listedBy.set(read, new Map([...(data?.pageOnly ?? []), ...(data?.demoListed ?? []), ...(data?.recent ?? []), ...(data?.games ?? [])]
      .flatMap(game => [game.appid, ...game.savedAliases].map(id => [id, game]))));
  }
  return listedBy.get(read);
}

/**
 * What 我的條件 asks of a game (twitch/plan-terms.js): `languages` and `platforms` as its card on the lists has them, or
 * for a game on no list IGDB's platforms, and `price`, what Steam asks for it in Taiwan now. What nobody lists is left out.
 */
export function termsReader(read) {
  const listed = listedGames(read), store = read('store_facts.json', true), profiles = read('twitch_profiles.json', true)?.games ?? {};
  return (game, record, ids) => {
    const own = ids.map(id => listed.get(id)).find(Boolean), profile = profiles[game.game_id], terms = {};
    const chips = RadarData.cardPlatformChips(own ?? { knownPlatforms: profile ? twitchProfileView(profile, null, game.game_id).platforms : [] }, null).chips.map(chip => chip.code);
    if (own?.languageBadges.some(badge => badge.status !== 'unknown')) terms.languages = LANGUAGES.filter(code => speaks(own, code));
    const price = [steamAppOf(record), ...ids].map(id => storeFacts(store, id)?.price).find(Boolean);
    if (price) terms.price = price.free ? 0 : price.final / 100;
    if (!chips.includes('unknown')) terms.platforms = platformsAmong(chips);
    return terms;
  };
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

/** A day's last snapshot, or null. */
function closingSnapshot(read, date) {
  const end = dateStart(date) + 24 * HOUR - 1;
  for (const name of [`twitch_history_close/${date}.json`, `twitch_history/${date}.json`]) {
    const latest = latestHistorySnapshot(read(name, true), end);
    if (latest) return latest;
  }
  return null;
}

/** The games of a day's list as it closed, or null without that day's snapshot. */
export function closingList(read, date) {
  const latest = closingSnapshot(read, date);
  return latest && listedIds(latest);
}

/** Each listed game's result for the default 我的台, and what every other one's depends on. */
function judgeGames(read, index, snapshot, { date, now, times, early, offersOf, compare = false }) {
  const channel = { ...SLOT_DEFAULTS }, games = {}, groups = {}, facts = [], befores = [], playOf = playTagsReader(read), idsOf = savedIdsReader(read), termsOf = termsReader(read);
  for (const { game, upcoming } of planEntries(snapshot)) {
    const id = game.game_id, record = index.games[id];
    if (!Array.isArray(record?.months) || !record.months.length) {
      games[id] = { state: upcoming ? 'hidden' : 'none', message: '尚無逐時紀錄' };
    } else {
      try {
        const chunks = chunksOf(read, index, id, record);
        const { state, plan } = analyzeGame({ id, record, index, chunks, upcoming, date, now, times, early, offers: offersOf(id, record), compare });
        const fit = fitGame(plan.facts, channel);
        games[id] = { state, plan: storedPlan(plan), fit, slot: slotViews(plan.facts, channel) };
        if (state === 'ready') { groups[id] = labelsOf(fit); facts.push([id, plan.facts]); games[id].play = playOf(game, record); }
        befores.push([id, plan.before]);
      } catch {
        games[id] = { state: upcoming ? 'hidden' : 'none', message: '逐時資料暫時無法讀取' };
      }
    }
    if (games[id].state === 'none') groups[id] = { global: 'none', zh: 'none' };
    games[id].ids = idsOf(game, record);
    games[id].terms = termsOf(game, record, games[id].ids);
    // The 現在 line's 最大一台占 X%, of the snapshot's own hour.
    const largest = { global: largestShare(game), zh: largestShare(forRegion(game, 'zh')) };
    if (largest.global || largest.zh) games[id].largest = largest;
  }
  return { channel, games, groups, facts, befores };
}

const hoursOf = facts => Object.fromEntries(facts.filter(([, value]) => !value.pre).map(([id, value]) => [id, packFacts(value)]));

/** Yesterday's part of a published file ("groups" or "today"): as the live file last showed it, else null. */
function publishedBefore(previous, key, date, yesterday) {
  if (previous?.schema_version !== PLAN_SCHEMA) return null;
  if (previous.date === yesterday && previous[key]) return { date: yesterday, source: 'published', ...(key === 'groups' ? { groups: previous.groups } : previous[key]) };
  return previous.date === date && previous.previous?.date === yesterday ? previous.previous : null;
}

/**
 * Today's list from the files `read` gives: `plan` as published in
 * data/twitch_plan.json, and `slots()`, which works out data/twitch_plan_slots.json.
 */
export function buildPlans(read, { now = Date.now(), previous = null, previousSlots = null, computedAt = new Date().toISOString() } = {}) {
  const snapshot = currentSnapshot(read), index = read('twitch_series/index.json');
  if (!validIndex(index)) throw new Error('twitch_series/index.json: invalid');
  const date = dayOf(now), yesterday = dayOf(dateStart(date) - 1);
  // Early play's openings stand in for the launch until it (store_facts.json; without it, none).
  // A console version playable before Steam counts from its own opening (nintendo_upcoming.json, 2026-12-06).
  const openings = consoleOpenings(read('nintendo_upcoming.json', true));
  const { times, early, offers } = launchTimes(releaseTimes(snapshot), read('store_facts.json', true), openings);
  const { channel, games, groups, facts, befores } = judgeGames(read, index, snapshot, { date, now, times, early, offersOf: offersReader(read, offers), compare: true });
  let listed;
  const before = () => listedBefore(befores, listed ??= closingList(read, yesterday));
  const heads = { schema_version: PLAN_SCHEMA, date, now, computed_at: computedAt,
    snapshot_generated_at: snapshot.generated_at, index_generated_at: index.generated_at };
  const plan = { ...heads, channel, previous: publishedBefore(previous, 'groups', date, yesterday)
    ?? { date: yesterday, source: 'recomputed', groups: Object.fromEntries(before().map(([id, facts]) => [id, labelsOf(fitGame(facts, channel))])) },
  groups, games, openings };
  const slots = () => ({ ...heads, today: fitTable(facts), previous: publishedBefore(previousSlots, 'today', date, yesterday)
    ?? { date: yesterday, source: 'recomputed', ...fitTable(before()) },
  hours: hoursOf(facts) });
  return { plan, slots };
}

/**
 * A past date's pair as published in data/twitch_plans/ (build_twitch_plans.mjs),
 * seen from that day's last moment; null without that day's snapshot. The same
 * data gives the same files: nothing in them says when they were worked out.
 */
export function buildPastPlans(read, date) {
  const latest = closingSnapshot(read, date);
  if (!latest) return null;
  const index = read('twitch_series/index.json'), now = dateStart(date) + 24 * HOUR;
  if (!validIndex(index)) throw new Error('twitch_series/index.json: invalid');
  // The current catalog has the games' release times.
  const snapshot = { ...normalize({ ...latest, schema_version: 2, candidate_games: latest.games }), public_catalog: publicCatalog(read('catalog.json', true)) };
  const { times, early, offers } = launchTimes(releaseTimes(snapshot), read('store_facts.json', true), consoleOpenings(read('nintendo_upcoming.json', true)));
  const { channel, games, groups, facts } = judgeGames(read, index, snapshot, { date, now, times, early, offersOf: offersReader(read, offers) });
  const heads = { schema_version: PLAN_SCHEMA, date, now, snapshot_generated_at: snapshot.generated_at };
  return { plan: { ...heads, channel, previous: null, groups, games }, slots: { ...heads, today: fitTable(facts), previous: null, hours: hoursOf(facts) } };
}

/** Today's list as published in data/twitch_plan.json. */
export const buildPlan = (read, options) => buildPlans(read, options).plan;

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
  const live = name => {
    const file = option(args, name);
    if (!file || !existsSync(file)) return null;
    try { return JSON.parse(readFileSync(file, 'utf8')); } catch { console.log(`The live file for ${name} could not be read; yesterday is worked out again.`); return null; }
  };
  const write = (name, fallback, value) => {
    const text = JSON.stringify(value);
    writeFileSync(option(args, name) ?? join(dir, fallback), text);
    return `${Math.round(text.length / 1024)} KB`;
  };
  const started = Date.now();
  const { plan, slots } = buildPlans(directoryReader(dir), { now, previous: live('--previous'), previousSlots: live('--previous-slots') });
  const others = slots(), size = write('--out', 'twitch_plan.json', plan), othersSize = write('--out-slots', 'twitch_plan_slots.json', others);
  const states = Object.values(plan.games).reduce((counts, item) => ({ ...counts, [item.state]: (counts[item.state] ?? 0) + 1 }), {});
  console.log(`twitch_plan.json for ${plan.date}: ${Object.keys(plan.games).length} games ${JSON.stringify(states)}, `
    + `yesterday ${plan.previous.source} (${Object.keys(plan.previous.groups).length} games), ${size}; `
    + `twitch_plan_slots.json: ${others.today.codes.length} results, yesterday ${others.previous.source}, ${othersSize}; ${Date.now() - started} ms`);
}

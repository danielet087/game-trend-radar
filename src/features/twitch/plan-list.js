import { normalize } from './snapshot.js';
import { select } from './selection.js';
import { fullSeriesRows } from './series.js';
import { steamAppOf } from './launch-model.js';
import { combineVerdicts } from './trend-verdict.js';
import { planGame } from './plan-game.js';
import { prereleaseActivity } from './plan-prerelease.js';
import { storeFacts } from '../detail/store.js';

// 開台選題's list, worked out once each hour: scripts/build_twitch_plan.mjs
// runs this in the deploy (pages-deploy.yml) and publishes
// data/twitch_plan.json, so the page reads one file instead of every game's
// hourly data (about 130 files, 13 MB unpacked) and judging every game on each
// visit (2026-11-30: 3-5 seconds on a computer, 12-15 at a phone's speed).
// The page runs the same code itself for other dates, or while today's file
// is missing or from another snapshot than the one it shows.

export const PLAN_SCHEMA = 1;
export const PLAN_PATH = './data/twitch_plan.json';
const REGIONS = ['global', 'zh'];

// The groups worth streaming. A card that moved into one since the list at
// the end of yesterday says 今天新進, one that left them 昨天還…; both go first
// in their group (建議優先).
export const ACTIONABLE = new Set(['hot', 'trial', 'horse']);
const LEFT_TEXT = { hot: '昨天還值得開', trial: '昨天還值得試播', horse: '昨天還是黑馬候選' };

/** The list's games: the snapshot's, then the ones before their release ({ game, upcoming }). */
export function planEntries(snapshot) {
  if (!snapshot || snapshot.legacy) return [];
  return [...select(snapshot.games, { filter: 'all', sort: 'viewers' }).map(game => ({ game, upcoming: false })),
    ...(snapshot.upcoming_games ?? []).map(game => ({ game, upcoming: true }))];
}

/** The games of a day's last snapshot (history.js latestHistorySnapshot), listed or before their release. */
export function listedIds(latest) {
  const snapshot = normalize({ ...latest, schema_version: 2, candidate_games: latest.games });
  return new Set([...snapshot.games, ...(snapshot.upcoming_games ?? [])].map(game => game.game_id));
}

/** Steam release times by AppID, from the snapshot's catalog. */
export function releaseTimes(snapshot) {
  return new Map((snapshot?.public_catalog?.games || []).map(raw => [String(raw.appid), raw.release_time_utc]));
}

/** Early play's openings (Steam Advance Access) by AppID, from data/store_facts.json. */
export function earlyStarts(document) {
  const games = document?.games && typeof document.games === 'object' ? Object.keys(document.games) : [];
  return new Map(games.flatMap(appid => {
    const at = storeFacts(document, appid)?.advanceAccess?.startsAt;
    return Number.isFinite(at) ? [[appid, at]] : [];
  }));
}

/**
 * One game's analysis from its hourly chunks. Before its release a game is
 * listed once streamed (an hour of 100 viewers in the last three days): in
 * 快上市, or among the others once its early play has opened (`early`, from
 * earlyStarts); otherwise it is hidden.
 */
export function analyzeGame({ id, record, index, chunks, upcoming = false, date, now, times, early = null, compare = false }) {
  const rows = fullSeriesRows(index, chunks, id), appid = steamAppOf(record) ?? '';
  const plan = planGame(record, rows, { date, now, releaseTime: times.get(appid), earlyAt: early?.get(appid) ?? null, compare });
  const streamed = plan.pre || (plan.launch.anchor?.kind === 'early_play' && prereleaseActivity(rows, [], plan.asOf));
  return { state: upcoming && !streamed ? 'hidden' : 'ready', plan };
}

/** The group a ready game is listed in for a region. */
export const planGroup = (plan, region) => plan.pre ? 'pre' : combineVerdicts(plan.verdicts, region).main.group;

/** The group the list showed at the end of yesterday, from planGame's `before`. */
export const beforeGroup = (before, region) => !before ? null : before.pre ? 'pre' : combineVerdicts(before, region).main.group;

/** Both regions' groups of a game. */
export const regionGroups = group => Object.fromEntries(REGIONS.map(region => [region, group(region)]));

/**
 * Yesterday's groups worked out again from planGame's `before` (pairs of id
 * and before), for the games yesterday's closing list held (all of them when
 * that list is unknown).
 */
export function recomputedGroups(befores, listed) {
  const groups = {};
  for (const [id, before] of befores) {
    if (before && (!listed || listed.has(id))) groups[id] = regionGroups(region => beforeGroup(before, region));
  }
  return groups;
}

/** What a card says about yesterday's list: { kind: 'new' | 'left', text } or null. */
export function changeMark(today, yesterday) {
  if (ACTIONABLE.has(today) && today !== yesterday) return { kind: 'new', text: '今天新進' };
  if (!ACTIONABLE.has(today) && ACTIONABLE.has(yesterday)) return { kind: 'left', text: LEFT_TEXT[yesterday] };
  return null;
}

/**
 * What the published file keeps of a plan: what the cards, groups and sorts
 * read. The days and the launch's details stay on the game page.
 */
export function storedPlan(plan) {
  const { verdicts, tiles, tags, flags, pre, asOf, launch } = plan, anchor = launch.anchor;
  // Early play keeps its kind and the launch's own instant, for the card's line and the early-play ticker.
  const early = anchor?.kind === 'early_play' ? { kind: anchor.kind, releaseAt: anchor.releaseAt } : {};
  return { verdicts, tiles, tags, flags, pre, asOf,
    launch: { stage: launch.stage, anchor: anchor ? { startAt: anchor.startAt, ...early } : null } };
}

const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Whether a file is a published list this page can use. */
export function validPlan(value) {
  return object(value) && value.schema_version === PLAN_SCHEMA && /^\d{4}-\d{2}-\d{2}$/.test(value.date ?? '')
    && typeof value.snapshot_generated_at === 'string' && object(value.games) && object(value.groups)
    && object(value.channel) && [value.channel.viewers, value.channel.start, value.channel.end].every(Number.isSafeInteger)
    && (value.previous === null || (object(value.previous) && object(value.previous.groups)));
}

import { normalize } from './snapshot.js';
import { select } from './selection.js';
import { fullSeriesRows } from './series.js';
import { steamAppOf } from './launch-model.js';
import { planGame } from './plan-game.js';
import { prereleaseActivity } from './plan-prerelease.js';
import { fitChecks, fitFacts, fitGame, fitTable } from './channel-fit.js';
import { REGIONS, listedGroup } from './fit-words.js';
import { slotView } from './stream-slot-model.js';
import { packHours, unpackHours } from './plan-file.js';
import { storeFacts } from '../detail/store.js';
import { nintendoSteamIdentity } from '../../domain/identity.mjs';
import { nintendoReleaseAudited, officialTaiwanReleaseTime } from '../../domain/release-audit.mjs';
import { consoleEarlyAccess } from '../../domain/offers.mjs';

// 開台選題's list, worked out once each hour: scripts/build_twitch_plan.mjs
// runs this in the deploy (pages-deploy.yml) and publishes
// data/twitch_plan.json, so the page reads one file instead of every game's
// hourly data (about 130 files, 13 MB unpacked) and judging every game on each
// visit (2026-11-30: 3-5 seconds on a computer, 12-15 at a phone's speed).
// The page runs the same code itself for other dates, or while today's file
// is missing or from another snapshot than the one it shows. The labels are for
// 我的台 (channel-fit.js): the file has the default one's, and
// data/twitch_plan_slots.json every other's.

export { PLAN_SCHEMA, PLAN_PATH, PLAN_SLOTS_PATH, tableFit, validPlan, validPlanSlots } from './plan-file.js';
export { fitChecks, fitFacts, fitGame, fitTable };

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

/**
 * Where a console version can be played before Steam's (2026-12-06, the owner:
 * 開台選題用最早能玩的平台 「改」; 進擊的巨人３: PS5 at 00:00, Steam at 09:00
 * Taiwan time, and its PS5 deluxe edition at 00:00 three days before): by Steam
 * AppID, from data/nintendo_upcoming.json, the PS5 release time the Taiwan
 * PlayStation Store lists and when a PS5 edition plays early.
 * { appid: { release_at, early_at } } (ISO times or null), only games with one.
 */
export function consoleOpenings(document) {
  const result = {};
  for (const raw of Array.isArray(document?.games) ? document.games : []) {
    const appid = nintendoSteamIdentity(raw);
    if (!appid || !Array.isArray(raw.releases)) continue;
    const release = raw.releases.filter(row => row?.platform === 'PS5' && row.precision === 'day' &&
      row.timezone_status === 'taiwan_official_date' && nintendoReleaseAudited(row))
      .map(officialTaiwanReleaseTime).filter(Number.isFinite);
    const early = consoleEarlyAccess(raw.platform_early_access?.PS5, 'PS5')?.startsAt;
    const iso = at => Number.isFinite(at) ? new Date(at).toISOString().replace('.000Z', 'Z') : null;
    if (release.length || Number.isFinite(early)) result[String(appid)] = { release_at: iso(release.length ? Math.min(...release) : NaN), early_at: iso(early) };
  }
  return result;
}

/** Release times (lists: Steam's, then a console version's) and early-play openings by AppID, together. */
export function launchTimes(times, early, openings) {
  const release = new Map(times || []), opening = early ? new Map(early) : null;
  for (const [appid, value] of Object.entries(openings && typeof openings === 'object' ? openings : {})) {
    const at = Date.parse(value?.release_at);
    if (Number.isFinite(at)) release.set(appid, [release.get(appid), value.release_at].filter(Boolean));
    const starts = Date.parse(value?.early_at);
    if (opening && Number.isFinite(starts)) opening.set(appid, Math.min(opening.get(appid) ?? Infinity, starts));
  }
  return { times: release, early: opening };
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

/** What a card shows of a channel's slot in both regions (stream-slot-model.js slotView). */
export const slotViews = (facts, channel) => Object.fromEntries(REGIONS.map(region => [region, slotView(facts.hours[region], facts.since, channel)]));

/** Both regions' labels of a result, as the file keeps a day's groups. */
export const labelsOf = fit => Object.fromEntries(REGIONS.map(region => [region, fit[region][0]]));

/**
 * Yesterday's facts by game (pairs of id and planGame's `before`), only of the
 * games yesterday's closing list held (all of them when that list is unknown).
 */
export const listedBefore = (befores, listed) => befores.filter(([id, before]) => before && (!listed || listed.has(id)));

/** The facts another 我的台 needs beside its label: each region's hours and where the launch falls in them. */
export const packFacts = facts => ({ since: facts.since, ...Object.fromEntries(REGIONS.map(region => [region, packHours(facts.hours[region])])) });
export const unpackFacts = packed => ({ since: packed.since, hours: Object.fromEntries(REGIONS.map(region => [region, unpackHours(packed[region])])) });

/** What a card says about yesterday's list, both days as labels by region: { kind: 'new' | 'left', text } or null. */
export function changeMark(now, before, view) {
  const today = listedGroup(now, view), yesterday = before ? listedGroup(before, view) : null;
  if (ACTIONABLE.has(today) && today !== yesterday) return { kind: 'new', text: '今天新進' };
  if (!ACTIONABLE.has(today) && ACTIONABLE.has(yesterday)) return { kind: 'left', text: LEFT_TEXT[yesterday] };
  return null;
}

/**
 * What the published file keeps of a plan: what the cards, groups and sorts
 * read. The days and the launch's details stay on the game page, and the site's
 * own verdicts out of the browser.
 */
export function storedPlan(plan) {
  const { tiles, pre, asOf, launch, horse, facts } = plan, anchor = launch.anchor;
  // Early play keeps its kind and the launch's own instant, for the card's line and the early-play ticker.
  const early = anchor?.kind === 'early_play' ? { kind: anchor.kind, releaseAt: anchor.releaseAt } : {};
  return { tiles, pre, asOf, horse, silent: facts.silent, watched: facts.watched,
    launch: { stage: launch.stage, anchor: anchor ? { startAt: anchor.startAt, ...early } : null } };
}

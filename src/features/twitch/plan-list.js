import { normalize } from './snapshot.js';
import { fitChecks, fitFacts, fitGame, fitTable } from './channel-fit.js';
import { REGIONS } from './fit-words.js';
import { storeTimes } from './launch-model.js';
import { packHours } from './plan-file.js';
import { prereleaseCall, prereleaseTags } from './plan-prerelease.js';
import { prereleaseVerdict } from './trend-verdict.js';
import { storeFacts } from '../detail/store.js';
import { nintendoSteamIdentity } from '../../domain/identity.mjs';
import { nintendoReleaseAudited, officialTaiwanReleaseTime } from '../../domain/release-audit.mjs';
import { consoleDemo, consoleEarlyAccess } from '../../domain/offers.mjs';

// 開台選題's list, worked out once each hour: scripts/build_twitch_plan.mjs
// runs this in the deploy (pages-deploy.yml) and publishes
// data/twitch_plan.json, so the page reads one file instead of every game's
// hourly data (about 130 files, 13 MB unpacked) and judging every game on each
// visit (2026-11-30: 3-5 seconds on a computer, 12-15 at a phone's speed).
// Past dates are worked out the same way, into data/twitch_plans/. The page
// judges nothing itself (the owner, 2026-12-22: 網頁只拿算好的結果): what it
// runs is in plan-view.js. The labels are for 我的台 (channel-fit.js): a list
// has the default one's, and its second file every other's.

export { PLAN_SCHEMA, PLAN_PATH, PLAN_SLOTS_PATH, tableFit, validPlan, validPlanSlots } from './plan-file.js';
export * from './plan-view.js';
export { fitChecks, fitFacts, fitGame, fitTable };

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
 * PlayStation Store lists, when a PS5 edition plays early (its name and the
 * release it is early for) and when a PS5 demo goes up.
 * { appid: { release_at, early_at, early_edition?, early_release_at?, demo_at? } } (ISO times or null), only games with one.
 */
export function consoleOpenings(document) {
  const result = {};
  for (const raw of Array.isArray(document?.games) ? document.games : []) {
    const appid = nintendoSteamIdentity(raw);
    if (!appid || !Array.isArray(raw.releases)) continue;
    const release = raw.releases.filter(row => row?.platform === 'PS5' && row.precision === 'day' &&
      row.timezone_status === 'taiwan_official_date' && nintendoReleaseAudited(row))
      .map(officialTaiwanReleaseTime).filter(Number.isFinite);
    const early = consoleEarlyAccess(raw.platform_early_access?.PS5, 'PS5'), demo = consoleDemo(raw.platform_demos?.PS5, 'PS5');
    const iso = at => Number.isFinite(at) ? new Date(at).toISOString().replace('.000Z', 'Z') : null;
    if (!release.length && !early && !demo) continue;
    result[String(appid)] = { release_at: iso(release.length ? Math.min(...release) : NaN), early_at: iso(early?.startsAt),
      ...(early && { early_edition: early.editions[0] ?? '', early_release_at: iso(early.releaseAt) }), ...(demo && { demo_at: iso(demo.releasedAt) }) };
  }
  return result;
}

/**
 * Each game's launch times (launch-model.js storeTimes), early-play openings and what its stores
 * offer before the launch (`offers`, for prerelease-words.js playableNow) by AppID, from Steam's
 * release times by AppID, data/store_facts.json and consoleOpenings.
 */
export function launchTimes(steam, facts, openings) {
  const early = earlyStarts(facts), started = earlyAccessStarts(facts), consoles = openings && typeof openings === 'object' ? openings : {};
  const release = new Map([...new Set([...steam.keys(), ...started.keys(), ...Object.keys(consoles)])]
    .map(appid => [appid, storeTimes(steam.get(appid), consoles[appid], started.get(appid))]));
  for (const [appid, value] of Object.entries(consoles)) {
    const starts = Date.parse(value?.early_at);
    if (Number.isFinite(starts)) early.set(appid, Math.min(early.get(appid) ?? Infinity, starts));
  }
  const offers = new Map([...new Set([...Object.keys(facts?.games ?? {}), ...Object.keys(consoles)])]
    .map(appid => [appid, { steam: storeFacts(facts, appid), ps5: consoles[appid] ?? null }]));
  return { times: release, early, offers };
}

/** Early play's openings (Steam Advance Access) by AppID, from data/store_facts.json. */
export function earlyStarts(document) {
  const games = document?.games && typeof document.games === 'object' ? Object.keys(document.games) : [];
  return new Map(games.flatMap(appid => {
    const at = storeFacts(document, appid)?.advanceAccess?.startsAt;
    return Number.isFinite(at) ? [[appid, at]] : [];
  }));
}

/** When Steam says each game's Early Access really started, by AppID, from data/store_facts.json. */
export function earlyAccessStarts(document) {
  return new Map(Object.entries(document?.games && typeof document.games === 'object' ? document.games : {})
    .flatMap(([appid, entry]) => Number.isFinite(Date.parse(entry?.early_access?.started_at)) ? [[appid, entry.early_access.started_at]] : []));
}

/**
 * Yesterday's facts by game (pairs of id and planGame's `before`), only of the
 * games yesterday's closing list held (all of them when that list is unknown).
 */
export const listedBefore = (befores, listed) => befores.filter(([id, before]) => before && (!listed || listed.has(id)));

/** The facts another 我的台 needs beside its label: each region's hours and where the launch falls in them. */
export const packFacts = facts => ({ since: facts.since, ...Object.fromEntries(REGIONS.map(region => [region, packHours(facts.hours[region])])) });

/**
 * What the published file keeps of a plan: what the cards, groups and sorts
 * read. The days and the launch's details stay on the game page, and the site's
 * own verdicts out of the browser.
 */
export function storedPlan(plan) {
  const { tiles, pre, asOf, launch, horse, horseWhy, silent, watched } = plan, anchor = launch.anchor;
  // Early play keeps its kind and the launch's own instant, for the card's line and the early-play ticker.
  const early = anchor?.kind === 'early_play' ? { kind: anchor.kind, releaseAt: anchor.releaseAt } : {};
  // 提前試玩: the conclusion and the tags with the hours behind them.
  const judged = pre && { ...pre, call: prereleaseCall(pre), tags: prereleaseTags(pre), verdict: prereleaseVerdict(pre) };
  // The label says why in its ⓘ (stream-planning.js horseLabel).
  return { tiles, pre: judged, asOf, horse, ...(horseWhy && { horseWhy }), silent, watched,
    launch: { stage: launch.stage, anchor: anchor ? { startAt: anchor.startAt, ...early } : null } };
}

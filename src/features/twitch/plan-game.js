import { HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';
import { projectRows } from './region-views.js';
import { analyzeStreamHeat } from './stream-heat-model.js';
import { launchAdvice, launchAnchor, launchDays } from './launch-model.js';
import { launchPeaks } from './launches.js';
import { chineseVerdict, extraTags, globalVerdict, recentHours, regionTile } from './trend-verdict.js';
import { prereleaseActivity } from './plan-prerelease.js';
import { chineseConcentration, chineseGap } from './plan-tags.js';
import { bigLaunchAmong, daysThrough } from './big-launches.js';

const BIG_LAUNCH_SETTLED = 4;

// One 開台選題 card's analysis from a game's hourly rows: both regions'
// verdicts, the tiles, the tags, its 快上市 activity and, for the cards'
// 今天新進 and 昨天還… (plan-list.js), the same verdicts as the list showed
// them at the end of yesterday.

const DAY = 24 * HOUR;
const REGIONS = ['global', 'zh'];

/** Both regions' heat, the launch advice and the verdicts for `date` as known at `now`. */
export function planVerdicts(record, rows, zhRows, { date, now, releaseTime }) {
  const days = Object.fromEntries(REGIONS.map(region => [region,
    analyzeStreamHeat(region === 'global' ? rows : zhRows, { game: record, region, date, now })]));
  // As of the end of the chosen day, so a past date replays what was known then.
  const asOf = Math.min(now, dateStart(date) + DAY), latest = days.global?.outlook.latest;
  // An Early Access game's full release is a launch of its own; streams at
  // launch level just before a launch move where its days start.
  const anchor = launchAnchor(record, rows, asOf, releaseTime), startAt = anchor?.startAt ?? null;
  const launch = { ...launchAdvice({ days: launchDays(rows, startAt, asOf), releaseAt: startAt, now: asOf, rows,
    fallback: latest ? { date: latest.date, median: latest.median } : null }), small: !days.global?.popularAt,
    peaks: launchPeaks(rows, record, asOf), anchor };
  const verdicts = { global: globalVerdict(days.global, launch), zh: chineseVerdict(days.zh) };
  const pre = launch.stage === 'prelaunch' ? prereleaseActivity(rows, zhRows, asOf) : null;
  return { days, launch, verdicts, asOf, pre };
}

/**
 * The card's analysis. With `compare` (today's list), `before` holds the
 * verdicts and 上市前 activity as of the last moment of yesterday, when the
 * list's trends reached the day before yesterday. With `bigLaunches`
 * (big-launches.js), `event` is one among the last three closed days, when the
 * worldwide tile shows a fall (mostly that launch).
 */
export function planGame(record, rows, { date, now, releaseTime, compare = false, bigLaunches = [], gameId = null }) {
  const zhRows = projectRows(rows, 'zh');
  const current = planVerdicts(record, rows, zhRows, { date, now, releaseTime });
  const { days, launch, verdicts, asOf } = current;
  // The tiles' numbers before the first whole day: the hours since the launch, or of the last day.
  const startAt = launch.anchor?.startAt ?? null;
  const from = launch.stage === 'first' && Number.isFinite(startAt) ? startAt : asOf - DAY;
  const sofar = { global: recentHours(rows, asOf, from), zh: recentHours(zhRows, asOf, from) };
  const flags = [];
  if (chineseGap(verdicts.global, zhRows, asOf)) flags.push('gap');
  if (chineseConcentration(days.zh, zhRows, asOf)) flags.push('concentrated');
  let before = null;
  if (compare) {
    const end = dateStart(date) - 1;
    const yesterday = planVerdicts(record, rows, zhRows, { date: dayOf(end), now: end, releaseTime });
    before = { global: yesterday.verdicts.global, zh: yesterday.verdicts.zh, pre: Boolean(yesterday.pre) };
  }
  const tiles = { global: regionTile(days.global, 'global', sofar.global), zh: regionTile(days.zh, 'zh', sofar.zh) };
  const big = bigLaunches.length && days.global?.through ? bigLaunchAmong(bigLaunches, daysThrough(days.global.through), gameId) : null;
  // As in the backtest, only games out for four days or more by then: a newer one falls anyway.
  const launched = launch.anchor?.startAt ?? dateStart(record?.release_reference?.date);
  const settled = big && !(launched > dateStart(big.date) - BIG_LAUNCH_SETTLED * DAY);
  const event = settled && tiles.global.direction === 'down' ? big : null;
  if (event) tiles.global = { ...tiles.global, trend: `${tiles.global.trend}・多半是被 ${event.name} 拉走` };
  return { days, launch, verdicts, pre: current.pre, asOf, before, flags, event, tiles, tags: extraTags(launch, verdicts.global) };
}

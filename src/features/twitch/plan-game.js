import { HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';
import { projectRows } from './region-views.js';
import { analyzeStreamHeat } from './stream-heat-model.js';
import { earlyCall, heatStart, launchAdvice, launchAnchor, launchDays, launchTransition } from './launch-model.js';
import { launchPeaks } from './launches.js';
import { launchPath, recentHours, regionTile, regionVerdicts } from './trend-verdict.js';
import { launchFlagShort } from './launch-advice.js';
import { prereleaseActivity } from './plan-prerelease.js';
import { playableNow } from './prerelease-words.js';
import { fitFacts } from './channel-fit.js';

// One 開台選題 card's analysis from a game's hourly rows: both regions'
// verdicts, what its labels for 我的台 depend on (channel-fit.js fitFacts), the
// tiles of the launch day, its 提前試玩 activity and, for the cards' 今天新進 and
// 昨天還… (plan-list.js), the same facts as of the end of yesterday. `earlyAt` is the opening of the game's early
// play (Steam Advance Access), which stands in for the launch until it
// (launch-model.js launchAnchor).

const DAY = 24 * HOUR;
const REGIONS = ['global', 'zh'];

/** Both regions' heat, the launch advice and the verdicts for `date` as known at `now`. */
export function planVerdicts(record, rows, zhRows, { date, now, releaseTime, earlyAt = null, offers = null }) {
  // As of the end of the chosen day, so a past date replays what was known then.
  const asOf = Math.min(now, dateStart(date) + DAY);
  // An Early Access game's full release is a launch of its own; streams at
  // launch level just before a launch move where its days start.
  const anchor = launchAnchor(record, rows, asOf, releaseTime, earlyAt), startAt = anchor?.startAt ?? null;
  // 中文區's night after a launch or early play's opening needs one hot hour (stream-heat-model.js chineseNight).
  const starts = [anchor?.launchAt, earlyAt].filter(Number.isFinite);
  const days = Object.fromEntries(REGIONS.map(region => [region,
    analyzeStreamHeat(region === 'global' ? rows : zhRows, { game: record, region, date, now: asOf, launchAt: heatStart(anchor), starts })]));
  const latest = days.global?.outlook.latest;
  const launch = { ...launchAdvice({ days: launchDays(rows, startAt, asOf), releaseAt: startAt, now: asOf, rows, times: releaseTime, kind: anchor?.kind,
    fallback: latest ? { date: latest.date, median: latest.median } : null }), small: !days.global?.popularAt,
    peaks: launchPeaks(rows, record, asOf), anchor };
  // The launch day's Chinese hours, for its verdict and tile.
  if (launch.stage === 'first') launch.zhEarly = earlyCall(zhRows, startAt, asOf, launch.early?.since);
  launch.transition = launchTransition(launch, { global: rows, zh: zhRows }, days, asOf);
  // 提前試玩: streamed before the launch; its conclusion is the worldwide verdict.
  const activity = launch.stage === 'prelaunch' ? prereleaseActivity(rows, zhRows, asOf) : null;
  const pre = activity && { ...activity, door: playableNow(offers, anchor?.launchAt, asOf) };
  launch.pre = pre;
  const verdicts = regionVerdicts(days, launch, zhRows, asOf);
  return { days, launch, verdicts, asOf, pre };
}

/**
 * The card's analysis. With `compare` (today's list), `before` holds the
 * facts as of the last moment of yesterday, when the list's trends reached the
 * day before yesterday.
 */
export function planGame(record, rows, { date, now, releaseTime, earlyAt = null, offers = null, compare = false }) {
  const zhRows = projectRows(rows, 'zh');
  const current = planVerdicts(record, rows, zhRows, { date, now, releaseTime, earlyAt, offers });
  const { days, launch, verdicts, asOf } = current;
  // The tiles' numbers before the first whole day: the hours since the launch, or of the last day.
  const startAt = launch.anchor?.startAt ?? null;
  const from = launch.stage === 'first' && Number.isFinite(startAt) ? startAt : asOf - DAY;
  const sofar = { global: recentHours(rows, asOf, from), zh: recentHours(zhRows, asOf, from) };
  let before = null;
  if (compare) {
    const end = dateStart(date) - 1;
    before = fitFacts(planVerdicts(record, rows, zhRows, { date: dayOf(end), now: end, releaseTime, earlyAt }), rows, zhRows);
  }
  const tiles = { global: regionTile(days.global, 'global', sofar.global, launchPath(launch, 'global')),
    zh: regionTile(days.zh, 'zh', sofar.zh, launchPath(launch, 'zh')) };
  const facts = fitFacts(current, rows, zhRows), horse = launchFlagShort(launch.darkHorse);
  // `silent` and `watched` stand beside the facts, as in the published file (plan-list.js storedPlan).
  return { days, launch, verdicts, pre: current.pre, asOf, before, tiles, facts, silent: facts.silent, watched: facts.watched,
    horse: horse?.label ?? null, horseWhy: horse?.lines ?? null };
}

import { HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';
import { gameLaunches } from './launches.js';
import { shortDate } from './trend-verdict.js';

// 超大作上市: a launch whose busiest hour reached a million viewers. On GTA
// VI's launch day and the two days after (2026-11-19, its busiest hour 3.2
// million viewers), the other games streamed for four days or more were 24%,
// 45% and 21% under their own trend (the median of about 25; other days about
// 2%), while launches of 100,000-200,000 viewers (CoD MW4, 影之刃零, 薩爾達時之笛,
// Hellraiser, EA FC 27) showed no difference. The three days are marked: on the
// game page's daily chart, and on a 開台選題 card whose last three days include
// them, where a fall of a game out four days or more is mostly that launch.

export const BIG_LAUNCH = Object.freeze({ peak: 1000000, days: 3 });
const DAY = 24 * HOUR;

/** The big launches in the series index, oldest first: { id, name, date, dates } (the marked Taiwan days). */
export function bigLaunches(index) {
  return Object.entries(index?.games ?? {}).flatMap(([id, game]) => {
    if (!(game?.peak_viewer_count >= BIG_LAUNCH.peak)) return [];
    // An Early Access game's big moment is its full release.
    const launches = gameLaunches(game), reference = game.release_reference;
    const date = launches?.fullRelease?.date ?? launches?.earlyAccess?.date ?? (reference?.precision === 'day' ? reference.date : null);
    const start = dateStart(date);
    if (!Number.isFinite(start)) return [];
    return [{ id, name: game.display_name || game.name || id, date, dates: Array.from({ length: BIG_LAUNCH.days }, (_, i) => dayOf(start + i * DAY)) }];
  }).sort((a, b) => a.date.localeCompare(b.date));
}

/** The last `count` Taiwan days through `through` (a date), oldest first. */
export function daysThrough(through, count = 3) {
  const end = dateStart(through);
  return Number.isFinite(end) ? Array.from({ length: count }, (_, i) => dayOf(end - (count - 1 - i) * DAY)) : [];
}

/** The latest big launch other than the game itself with a marked day among `dates`, or null. */
export function bigLaunchAmong(launches, dates, gameId = null) {
  return launches.findLast(launch => launch.id !== gameId && launch.dates.some(date => dates.includes(date))) ?? null;
}

/** Whether a daily point ({ date, value }) on the launch's days is 15% or more under the best of the three days before them. */
export function fellDuring(points, launch) {
  const first = points.findIndex(item => launch.dates.includes(item.date));
  const before = points.slice(Math.max(0, first - 3), Math.max(0, first)).map(item => item.value).filter(value => value !== null);
  const during = points.filter(item => launch.dates.includes(item.date) && item.value !== null).map(item => item.value);
  return before.length > 0 && during.length > 0 && Math.min(...during) <= Math.max(...before) * 0.85;
}

/** "11/19～11/21". */
export const launchDaysText = launch => `${shortDate(launch.dates[0])}～${shortDate(launch.dates.at(-1))}`;

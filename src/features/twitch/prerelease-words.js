import { HOUR } from './metrics.js';
import { gameLaunches } from './launches.js';
import { dateStart } from './series.js';
import { shortDate } from './verdict-words.js';
import { buyText, earlyPlay, taipeiClock } from '../detail/store.js';

export { editionName, taipeiClock } from '../detail/store.js';

// What a 快上市 card says. Which card says what is worked out in plan-prerelease.js, which the deploy runs.

const DAY = 24 * HOUR;
export const PRE_TAGS = Object.freeze({
  broad: '很多台在播', narrow: '多半是一兩台在播', zh: '中文區也有人播',
});
export const PRE_CALLS = Object.freeze({ plan: '值得試播', wait: '先觀察' });

/** The launch a game waits for: { date, label } (上市 or 開始搶先體驗), or null. */
export function upcomingLaunch(record) {
  const launches = gameLaunches(record);
  if (launches?.earlyAccess) return { date: launches.earlyAccess.date, label: '開始搶先體驗' };
  const reference = record?.release_reference;
  return reference?.precision === 'day' && Number.isFinite(dateStart(reference.date)) ? { date: reference.date, label: '上市' } : null;
}

// "12/03", or "2027/01/20" in another year (as trend-verdict.js launchMeta).
const dateText = (value, today) => value.slice(0, 4) === today.slice(0, 4) ? shortDate(value) : value.replaceAll('-', '/');

/** "12/03 上市・還有 3 天・11/25 起有人播". */
export function prereleaseMeta(record, date) {
  const launch = upcomingLaunch(record), parts = [];
  if (launch) {
    const left = Math.round((dateStart(launch.date) - dateStart(date)) / DAY);
    parts.push(`${dateText(launch.date, date)} ${launch.label}`);
    if (Number.isFinite(left) && left >= 0) parts.push(left ? `還有 ${left} 天` : `今天${launch.label}`);
  }
  const first = Date.parse(record?.first_live_hour);
  if (Number.isFinite(first)) parts.push(`${shortDate(new Date(first + 8 * HOUR).toISOString().slice(0, 10))} 起有人播`);
  return parts.join('・');
}

/**
 * Steam Advance Access on a 快上市 card: "想搶先：買 Commander Edition，12/01
 * 00:00 起可以播", or once open "想搶先：買 Commander Edition 已經可以播
 * （12/01 00:00 起）". Empty without access before the launch.
 */
export function earlyPlayText(access, names, launchAt, now) {
  const play = earlyPlay(access, launchAt, names, now);
  if (!play) return '';
  const buy = buyText(play.edition);
  return play.open ? `想搶先：${buy} 已經可以播（${taipeiClock(play.startsAt)} 起）` : `想搶先：${buy}，${taipeiClock(play.startsAt)} 起可以播`;
}

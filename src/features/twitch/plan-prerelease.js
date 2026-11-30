import { HOUR } from './metrics.js';
import { EARLY_RULES } from './launch-model.js';
import { STREAM_HEAT_FLOORS } from './stream-heat-model.js';
import { gameLaunches } from './launches.js';
import { dateStart } from './series.js';
import { shortDate } from './trend-verdict.js';

// 快上市 (開台選題, called 上市前就有人在播 until 11-30): games before their
// launch (the Steam or IGDB date; an Early Access game launches when Early
// Access starts) with an hour of at least 100 viewers in the last three days:
// demos, playtests, Early Access, an edition that plays early (Steam Advance
// Access) or press previews. The Twitch backend follows Steam games from 14
// days before their release; the list counts them as tracked only from the
// release (model.js sourceActive), so before then they show only in this
// group. 2026-11-30: five of the fifteen such games had one (HUNGER, 10,589
// viewers on 259 channels; Warhammer 40,000: Dawn of War IV, 6,576 on six).
//
// Each card says one thing, whether to plan the launch day. Over the 27
// launches followed through the three days before them (11-30 data, counted
// with this code: scripts/rule_checks.mjs prelaunchOutcome), the 10 with an
// hour of 450 viewers on 15 channels or more then (很多台在播) all reached
// 3,000 viewers on their first day and 8 still had 1,000 on days 7-9; of the
// 12 others streamed then (mostly one or two big streamers), 3 reached 3,000.
// The monthly review reruns it (scripts/rule_review.mjs).

const DAY = 24 * HOUR;
export const PRE_RULES = Object.freeze({ hours: 72, minViewers: 100, zhViewers: STREAM_HEAT_FLOORS.zh });
// The launch-day rule's channels (launch-model.js EARLY_RULES.pass): an hour
// of 450 viewers on fewer than 15 channels is one or two big streamers.
export const PRE_TAGS = Object.freeze({
  broad: '很多台在播', narrow: '多半是一兩台在播', zh: '中文區也有人播',
});

const observed = (row, now) => row?.status === 'observed' && Number.isFinite(row.viewer_count) && !(Date.parse(row.generated_at) > now);

/**
 * The last three days to `now` of a game not yet launched (rows worldwide and
 * projected to the Chinese region): its busiest hour worldwide and its
 * channels then, the Chinese region's busiest hour and most channels, and the
 * hourly viewers of both (null for an hour without a record). Null when no
 * hour reached 100 viewers.
 */
export function prereleaseActivity(rows, zhRows, now) {
  const top = now - now % HOUR, from = top - (PRE_RULES.hours - 1) * HOUR;
  const byHour = list => new Map(list.filter(row => observed(row, now)).map(row => [Date.parse(row.hour), row]));
  const global = byHour(rows), chinese = byHour(zhRows);
  const hours = Array.from({ length: PRE_RULES.hours }, (_, i) => from + i * HOUR);
  let peak = null, zhViewers = 0, zhChannels = 0;
  for (const at of hours) {
    const row = global.get(at), zh = chinese.get(at);
    if (row && (!peak || row.viewer_count > peak.viewer_count)) peak = row;
    if (zh) { zhViewers = Math.max(zhViewers, zh.viewer_count); zhChannels = Math.max(zhChannels, zh.streamer_count ?? 0); }
  }
  if (!peak || peak.viewer_count < PRE_RULES.minViewers) return null;
  return {
    peak: { at: Date.parse(peak.hour), viewers: peak.viewer_count, channels: peak.streamer_count ?? 0 },
    zh: { viewers: zhViewers, channels: zhChannels },
    values: { global: hours.map(at => global.get(at)?.viewer_count ?? null), zh: hours.map(at => chinese.get(at)?.viewer_count ?? null) },
  };
}

export const PRE_CALLS = Object.freeze({ plan: '上市當天可以排', wait: '上市當天再看' });

/** A 快上市 card's conclusion: 'plan' when many channels carried its busiest hour, else 'wait' (the launch day's early call decides). */
export const prereleaseCall = activity => prereleaseTags(activity).includes('broad') ? 'plan' : 'wait';

/** The tags of a 快上市 card: whether the busiest hour was many channels or one or two, and whether Chinese channels play it. */
export function prereleaseTags(activity) {
  const tags = [];
  if (activity.peak.viewers >= EARLY_RULES.pass.viewers) tags.push(activity.peak.channels >= EARLY_RULES.pass.channels ? 'broad' : 'narrow');
  if (activity.zh.viewers >= PRE_RULES.zhViewers) tags.push('zh');
  return tags;
}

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

const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** "12/01 00:00" in Taiwan time. */
export const taipeiClock = at => clock.format(new Date(at)).replace(/\s+/, ' ');

/** An edition's name without the game's name in front or Steam's pre-purchase note behind. */
export function editionName(edition, names = []) {
  let text = String(edition).replace(/\s+with\s+pre-?purchase\s+bonus$/i, '').trim();
  for (const name of [...new Set(names.filter(Boolean).map(String))].sort((a, b) => b.length - a.length)) {
    if (text.length > name.length && text.toLocaleLowerCase().startsWith(name.toLocaleLowerCase())) {
      const rest = text.slice(name.length).replace(/^[\s:：\-–—]+/, '');
      if (rest) { text = rest; break; }
    }
  }
  return text;
}

/**
 * Steam Advance Access on a 快上市 card: "想搶先：買 Commander Edition，12/01
 * 00:00 起可以播", or once open "想搶先：買 Commander Edition 已經可以播
 * （12/01 00:00 起）". Empty without access before the launch.
 */
export function earlyPlayText(access, names, launchAt, now) {
  if (!access || !Number.isFinite(access.startsAt) || !(access.startsAt < launchAt) || !(now < launchAt)) return '';
  const editions = access.editions.map(edition => editionName(edition, names)).filter(Boolean).join(' 或 ');
  // A space only before a Latin name: 「買 Commander Edition」 but 「買怪物大師版」.
  const buy = editions ? `買${/^[A-Za-z0-9]/.test(editions) ? ' ' : ''}${editions}` : '買高級版';
  return now >= access.startsAt ? `想搶先：${buy} 已經可以播（${taipeiClock(access.startsAt)} 起）` : `想搶先：${buy}，${taipeiClock(access.startsAt)} 起可以播`;
}

/** "進擊的巨人３ 數位豪華版 12/07 09:00 起（12/10 上市）" for the group's note on games nobody streams yet. */
export function earlyPlayNote(name, access, names, launch) {
  const editions = access.editions.map(edition => editionName(edition, names)).filter(Boolean);
  const edition = editions.join(' 或 ');
  return `${name}${edition ? ` ${edition}` : ''} ${taipeiClock(access.startsAt)} 起（${shortDate(launch.date)} ${launch.label}）`;
}

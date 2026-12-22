import { HOUR } from './metrics.js';
import { EARLY_RULES } from './launch-model.js';
import { STREAM_HEAT_FLOORS } from './stream-heat-model.js';

export { PRE_CALLS, PRE_TAGS, earlyPlayText, editionName, prereleaseDate, taipeiClock, upcomingLaunch } from './prerelease-words.js';


// 提前試玩 (開台選題, called 上市前就有人在播 until 11-30, 快上市 until 12-23): games before their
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

export const PRE_RULES = Object.freeze({ hours: 72, minViewers: 100, zhViewers: STREAM_HEAT_FLOORS.zh });
// The launch-day rule's channels (launch-model.js EARLY_RULES.pass): an hour
// of 450 viewers on fewer than 15 channels is one or two big streamers.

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


/** A 提前試玩 card's conclusion: 'plan' when many channels carried its busiest hour, else 'wait' (the launch day's early call decides). */
export const prereleaseCall = activity => prereleaseTags(activity).includes('broad') ? 'plan' : 'wait';

/** The tags of a 提前試玩 card: whether the busiest hour was many channels or one or two, and whether Chinese channels play it. */
export function prereleaseTags(activity) {
  const tags = [];
  if (activity.peak.viewers >= EARLY_RULES.pass.viewers) tags.push(activity.peak.channels >= EARLY_RULES.pass.channels ? 'broad' : 'narrow');
  if (activity.zh.viewers >= PRE_RULES.zhViewers) tags.push('zh');
  return tags;
}

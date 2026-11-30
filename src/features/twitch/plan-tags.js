import { HOUR } from './metrics.js';
import { MIN_CONCENTRATION_HOURS, STREAM_HEAT_FLOORS } from './stream-heat-model.js';
import { cooldownThreshold } from './cooldown-model.js';
import { quantile } from './statistics-model.js';

// Two more tags on 開台選題 cards, about the Chinese region, and the share of
// the current hour's biggest channel on the 現在 line.

const DAY = 24 * HOUR;
const WORTH = new Set(['hot', 'trial', 'horse']);
export const PLAN_TAGS = Object.freeze({ gap: '中文區還沒什麼人播', concentrated: '中文區多半是一台在播' });

// 中文區還沒什麼人播: worth streaming worldwide while no Chinese hour of the
// last three days reached 50 viewers (at least a day of hours counted). The
// 2026-11 backtest found no reliable lag between the regions (of 37 November
// launches with both regions only five reached Chinese heat, peaking before
// or after the worldwide peak), so the tag says only that the Chinese region
// is open now, not that it will follow.
export const GAP_RULES = Object.freeze({ hours: 72, minHours: 24, viewers: STREAM_HEAT_FLOORS.zh });

/** Whether the Chinese region has hardly any audience yet for a game worth streaming worldwide. */
export function chineseGap(globalVerdict, zhRows, now) {
  if (!WORTH.has(globalVerdict?.group)) return false;
  const from = now - GAP_RULES.hours * HOUR;
  const hours = zhRows.filter(row => row.status === 'observed' && Number.isFinite(row.viewer_count) &&
    !(Date.parse(row.generated_at) > now) && Date.parse(row.hour) > from && Date.parse(row.hour) <= now);
  return hours.length >= GAP_RULES.minHours && hours.every(row => row.viewer_count < GAP_RULES.viewers);
}

// 中文區多半是一台在播: the latest closed day had Chinese heat (four hours at
// 100 viewers) and in its median hour 80% or more of the Chinese viewers were
// on one channel. 2026-11 backtest: after 35 such days (20 games) the next
// day kept a median 10% of the viewers and 29% still reached 100; after days
// at 40–79% it kept 85–95%, and below 40% every next day reached 100. The
// worldwide biggest channel is counted from 2026-11-30 and is checked the
// same way once two weeks have been collected.
export const CONCENTRATION_SHARE = 0.8;

/** { share, date } of the latest closed Chinese day when one channel carried it, otherwise null. */
export function chineseConcentration(zhDay, zhRows, now) {
  const latest = zhDay?.outlook?.latest;
  if (!latest?.complete || !(latest.fourthHighestViewers >= cooldownThreshold('zh'))) return null;
  const start = Date.parse(latest.startAt), shares = [];
  for (const row of zhRows) {
    const at = Date.parse(row.hour), viewers = row.viewer_count, largest = row.largest_stream_viewer_count;
    if (!(at >= start && at < start + DAY) || row.status !== 'observed' || Date.parse(row.generated_at) > now) continue;
    if (viewers > 0 && Number.isSafeInteger(largest) && largest <= viewers) shares.push(largest / viewers);
  }
  if (shares.length < MIN_CONCENTRATION_HOURS) return null;
  const share = quantile(shares, .5);
  return share >= CONCENTRATION_SHARE ? { share, date: latest.date } : null;
}

// The 現在 line adds 「最大一台占 X%」 when most of the hour's viewers are on
// one channel: from half of at least 100 viewers on two channels or more
// (one channel always has them all, and a few viewers say little).
export const LARGEST_SHARE = Object.freeze({ share: 0.5, viewers: 100, channels: 2 });

/** The current hour's biggest channel as a share of the region's viewers, or null below LARGEST_SHARE. */
export function largestShare(view) {
  const viewers = view?.viewer_count, largest = view?.largest_stream_viewer_count;
  if (!(viewers >= LARGEST_SHARE.viewers) || !(view.streamer_count >= LARGEST_SHARE.channels) || !Number.isSafeInteger(largest) || largest > viewers) return null;
  const share = largest / viewers;
  return share >= LARGEST_SHARE.share ? share : null;
}

import { HOUR } from './metrics.js';
import { quantile } from './statistics-model.js';
import { VIEWER_TIERS, forRegion, tierLayout } from './audience-region.js';

// A stream slot (11:00～15:00 by default) and its numbers for a channel's usual
// viewers (60 by default). 開台選題, 適不適合你開 and 什麼時候開 on the game page
// all read slotNumbers, so one slot never has two numbers.

export const SLOT_DEFAULTS = Object.freeze({ start: 11, end: 15, viewers: 60 });
export const VIEWER_CHOICES = VIEWER_TIERS;
const hh = hour => `${String(hour).padStart(2, '0')}:00`;

/** A start hour 0-23 and an end hour 1-24, from URL values. */
export function slotOf(start, end) {
  const from = /^\d{1,2}$/.test(start ?? '') && Number(start) < 24 ? Number(start) : SLOT_DEFAULTS.start;
  const to = /^\d{1,2}$/.test(end ?? '') && Number(end) >= 1 && Number(end) <= 24 ? Number(end) : SLOT_DEFAULTS.end;
  return { start: from, end: to === from ? (from + 1) % 24 || 24 : to };
}

/** Hours after midnight a slot covers; an end at or before the start passes midnight. */
export function slotHours({ start, end }) {
  const length = end > start ? end - start : end + 24 - start;
  return Array.from({ length }, (_, i) => start + i);
}

export const slotLabel = ({ start, end }) => `${hh(start)}～${hh(end)}`;

function counts(row) {
  const { viewer_count: viewers, streamer_count: streamers } = row ?? {};
  return row?.status === 'observed' && Number.isSafeInteger(viewers) && Number.isSafeInteger(streamers) &&
    viewers >= 0 && streamers >= 0 && !(streamers === 0 && viewers > 0);
}

/** Channels above `viewers` in one hour: exact when that tier was counted, otherwise between the nearest tiers. */
export function channelsAboveRange(tiers, viewers) {
  const layout = tierLayout(tiers);
  if (!layout) return null;
  const at = layout.indexOf(viewers);
  if (at >= 0) return { low: tiers[at], high: tiers[at], exact: true };
  // Tiers rise and counts fall: the nearest tier below bounds the count from
  // above, the nearest tier above from below (none above: at least 0).
  let low = 0, high = null;
  for (const [i, threshold] of layout.entries()) {
    if (threshold < viewers) high = tiers[i];
    else { low = tiers[i]; break; }
  }
  return high === null ? null : { low, high, exact: false };
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const median = values => quantile(values, .5);

// 現在開的話: until the slot has closed once since the launch, the latest
// collected hour, when it is within the last three hours, and the channels
// above `viewers` in each region then.
export const LATEST_HOURS = 3;

/** The latest hour's rank in both regions ({ at, global, zh }, each a channelsAboveRange) and its viewers, or null. `rows` are the game's worldwide hours. */
export function latestRanks(rows, now, viewers) {
  const row = rows.findLast(item => counts(item) && Date.parse(item.generated_at) <= now && channelsAboveRange(item.streamer_counts_above_viewers, viewers));
  const at = Date.parse(row?.hour);
  if (!(at > now - now % HOUR - LATEST_HOURS * HOUR)) return null;
  const zh = forRegion(row, 'zh'), chinese = counts(zh) ? channelsAboveRange(zh.streamer_counts_above_viewers, viewers) : null;
  return { at, global: channelsAboveRange(row.streamer_counts_above_viewers, viewers), zh: chinese,
    viewers: { global: row.viewer_count, zh: chinese ? zh.viewer_count : null } };
}

// 你的時段 for 開台選題 and the game page (2026-12-22): the last three closed
// days, one number a day, then the middle day. The hours are arrays from a
// Taipei midnight, seven closed days and then today so far, one entry an hour:
// null without a record (nothing was collected), zeros when the collection ran
// and nobody streamed the game.
export const FIT_SIZES = VIEWER_TIERS;
export const SLOT_DAYS = 3;
const SLOT_WEEK = 7;
/** The day of the arrays that is today: the closed days before it are 0 to 6. */
export const SLOT_FIRST = SLOT_WEEK;
export const SLOT_SPAN_HOURS = (SLOT_WEEK + 1) * 24;

export const slotLength = ({ start, end }) => slotHours({ start, end }).length;
const middle = values => { const known = values.filter(Number.isFinite); return known.length ? median(known) : null; };

/** A region's hours from `from` (a Taipei midnight) to `now`: rows of that region (region-views.js projectRows). */
export function regionHours(rows, region, from, now) {
  const at = new Map(rows.filter(row => row.status !== 'missing' && !(Date.parse(row.generated_at) > now)).map(row => [Date.parse(row.hour), row]));
  // Worldwide the biggest channel is counted since 2026-11-30, under its own name.
  const key = region === 'zh' ? 'largest_stream_viewer_count' : 'largest_worldwide';
  return Array.from({ length: SLOT_SPAN_HOURS }, (_, i) => {
    const row = from + i * HOUR <= now ? at.get(from + i * HOUR) : null;
    if (!row) return null;
    if (row.status === 'absent') return { viewers: 0, channels: 0, largest: 0, above: FIT_SIZES.map(() => 0) };
    if (!Number.isFinite(row.viewer_count)) return null;
    const largest = row[key], tiers = row.streamer_counts_above_viewers;
    return { viewers: row.viewer_count, channels: row.streamer_count, largest: Number.isFinite(largest) && largest <= row.viewer_count ? largest : null,
      above: tiers ? FIT_SIZES.map(size => channelsAboveRange(tiers, size)?.high ?? null) : null };
  });
}

// One day's slot: the averages of its recorded hours (at least half of them), null before the launch or without enough.
function slotDay(hours, day, start, length, since) {
  const from = day * 24 + start;
  if (since !== null && from + 1 <= since) return null;
  const seen = hours.slice(from, from + length).filter(Boolean);
  if (seen.length < Math.ceil(length / 2)) return null;
  const viewers = mean(seen.map(hour => hour.viewers)), split = seen.filter(hour => hour.largest !== null);
  return { viewers, channels: mean(seen.map(hour => hour.channels)), split: split.length > 0,
    rest: split.length ? mean(split.map(hour => hour.viewers - hour.largest)) : viewers,
    ahead: FIT_SIZES.map((_, i) => { const above = seen.map(hour => hour.above?.[i]).filter(Number.isFinite); return above.length ? mean(above) : null; }) };
}

/**
 * A slot's numbers over three closed days up to `last` (yesterday): viewers,
 * channels, viewers beside the biggest channel (`rest`), its `share`, the
 * channels ahead for each size and those with more than 30 viewers
 * (`watched`). `since` is the launch as an hour of the arrays. Null without a day.
 */
export function slotNumbers(hours, start, length, { since = null, last = SLOT_FIRST - 1 } = {}) {
  const days = [];
  for (let day = last - SLOT_DAYS + 1; day <= last; day++) {
    const found = slotDay(hours, day, start, length, since);
    if (found) days.push(found);
  }
  if (!days.length) return null;
  const pick = value => middle(days.map(value)), viewers = pick(day => day.viewers), rest = pick(day => day.rest);
  const ahead = FIT_SIZES.map((_, i) => { const value = pick(day => day.ahead[i]); return value === null ? null : Math.round(value); });
  // What the two middle days leave: the bar, the words beside it and the rules read the same share.
  return { viewers, channels: pick(day => day.channels), rest, rests: days.map(day => day.rest),
    share: viewers > 0 && days.some(day => day.split) ? Math.max(0, 1 - rest / viewers) : null, ahead, watched: ahead[0] };
}

/** The slot of the same length with the most viewers over the same days that does not overlap `slot`; null when nobody watches the others. */
export function busiestSlot(hours, slot, since) {
  const length = slotLength(slot), own = new Set(slotHours(slot).map(hour => hour % 24));
  let best = null, most = 0;
  for (let start = 0; start < 24; start++) {
    const other = { start, end: (start + length) % 24 || 24 };
    if (slotHours(other).some(hour => own.has(hour % 24))) continue;
    const viewers = slotNumbers(hours, start, length, { since })?.viewers ?? 0;
    if (viewers > most) { best = other; most = viewers; }
  }
  return best;
}

/**
 * What a card shows of 我的台's slot in one region: { viewers, previous (the
 * three days before), share, watched, ahead, week (each day's viewers, null
 * without) }. Before the first closed slot since the launch only `ahead` and
 * the viewers (`latest`) of the latest hour.
 */
export function slotView(hours, since, channel) {
  const length = slotLength(channel), i = FIT_SIZES.indexOf(channel.viewers), now = slotNumbers(hours, channel.start, length, { since });
  const latest = now ? null : hours.findLast(Boolean);
  if (!now) return { viewers: null, ahead: latest?.above?.[i] ?? null, latest: latest?.viewers ?? null };
  const round = value => value === null ? null : Math.round(value * 1000) / 1000;
  const before = slotNumbers(hours, channel.start, length, { since, last: SLOT_FIRST - 1 - SLOT_DAYS });
  return { viewers: round(now.viewers), previous: round(before?.viewers ?? null), share: round(now.share), watched: now.watched, ahead: now.ahead[i],
    week: Array.from({ length: SLOT_WEEK }, (_, day) => { const found = slotDay(hours, day, channel.start, length, since); return found ? Math.round(found.viewers * 10) / 10 : null; }) };
}

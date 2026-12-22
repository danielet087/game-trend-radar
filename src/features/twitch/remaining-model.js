import { count, HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';
import { quantile } from './statistics-model.js';
import { isIndependentChineseMeasurement } from './audience-region.js';
import { dayStartOf, regionDayOf } from './region-day.js';

// The Chinese region without its biggest channel, for the game page's table.
// Plain statistics of the hours, no verdict.

const DAY = 24 * HOUR;
export const STREAM_HEAT_WEEK = 7;
export const MIN_PAIRED_HEAT_HOURS = 6;
export const MIN_CONCENTRATION_HOURS = 3;
const median = values => quantile(values, .5);

export function streamHeatDate(date, now = Date.now(), region = 'global') {
  const start = dayStartOf(date, region);
  return Number.isFinite(start) && start <= now ? date : regionDayOf(now, region);
}

/** The observed hours of [start, end) up to `now`, by time. */
export function observedHours(rows, start, end, now) {
  const samples = new Map();
  for (const row of rows) {
    const at = Date.parse(row.hour);
    if (row.status === 'observed' && Number.isFinite(at) && at % HOUR === 0 &&
        at >= start && at < end && at <= now) {
      samples.set(at, row);
    }
  }
  return samples;
}

/** The hour's viewers outside its biggest channel; null when unknown. */
export function remainingViewers(row) {
  const viewers = count(row?.viewer_count), largest = count(row?.largest_stream_viewer_count);
  return viewers !== null && largest !== null && largest <= viewers ? viewers - largest : null;
}

export function remainingAudienceTrend(rows, { date, now = Date.now(), releaseDate } = {}) {
  const selected = dateStart(streamHeatDate(date, now));
  const currentDay = dateStart(dayOf(now));
  const isToday = selected === currentDay;
  const start = selected - (STREAM_HEAT_WEEK - 1) * DAY;
  const released = dateStart(releaseDate);
  const samples = observedHours(rows.filter(row => !(Date.parse(row.generated_at) > now)),
    Number.isFinite(released) ? Math.max(start - DAY, released) : start - DAY, selected + DAY, now);
  const trend = [];
  for (let day = start; day <= selected; day += DAY) {
    const shares = [], viewers = [], streams = [];
    for (let at = day; at < day + DAY; at += HOUR) {
      const current = samples.get(at), previous = samples.get(at - DAY);
      const currentViewers = remainingViewers(current), previousViewers = remainingViewers(previous);
      if (currentViewers !== null && current.viewer_count > 0) {
        shares.push(current.largest_stream_viewer_count / current.viewer_count * 100);
      }
      const currentStreams = count(current?.streamer_count), previousStreams = count(previous?.streamer_count);
      if ([currentViewers, previousViewers, currentStreams, previousStreams].includes(null)) continue;
      if (isIndependentChineseMeasurement(current) !== isIndependentChineseMeasurement(previous)) continue;
      viewers.push(currentViewers - previousViewers);
      streams.push(currentStreams - previousStreams);
    }
    const share = shares.length >= MIN_CONCENTRATION_HOURS ? median(shares) : null;
    const paired = viewers.length >= MIN_PAIRED_HEAT_HOURS;
    if (share === null && !paired) continue;
    trend.push({ date:dayOf(day), share, viewers:paired ? median(viewers) : null,
      streams:paired ? median(streams) : null, hours:viewers.length, partial:isToday && day === selected });
  }
  return trend;
}

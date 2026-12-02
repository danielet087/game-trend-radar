import { count, HOUR } from './metrics.js';
import { gameLaunches } from './launches.js';
import { dateStart, dayOf } from './series.js';
import { DAY_START_HOURS, analyzeCooldown, cooldownVerdict, nightBreadth } from './cooldown-model.js';
import { quantile } from './statistics-model.js';
import { isIndependentChineseMeasurement } from './audience-region.js';

const DAY = 24 * HOUR;
export const STREAM_HEAT_DAYS = 3;
export const STREAM_HEAT_FLOORS = { global:1000, zh:50 };
export const STREAM_HEAT_WEEK = 7;
export const MIN_PAIRED_HEAT_HOURS = 6;
export const MIN_CONCENTRATION_HOURS = 3;
const median = values => quantile(values, .5);

// A region's day starts at its hour on its Taipei date (cooldown-model.js
// DAY_START_HOURS): in 中文區 the night from 08:00.
export const dayStartOf = (date, region = 'global') => dateStart(date) + (DAY_START_HOURS[region] ?? 0) * HOUR;
/** The date of the region's day that `at` falls in. */
export const regionDayOf = (at, region = 'global') => dayOf(at - (DAY_START_HOURS[region] ?? 0) * HOUR);

export function streamHeatDate(date, now = Date.now(), region = 'global') {
  const start = dayStartOf(date, region);
  return Number.isFinite(start) && start <= now ? date : regionDayOf(now, region);
}

export function streamHeatThrough(date, now = Date.now(), region = 'global') {
  const selected = dayStartOf(streamHeatDate(date, now, region), region);
  return regionDayOf(Math.min(selected, dayStartOf(regionDayOf(now, region), region) - DAY), region);
}

function dailySignal(day, open, minimumHits) {
  if (minimumHits && day?.thresholdHits >= minimumHits) return 'hot';
  if (open) return 'pending';
  if (!day?.complete) return 'insufficient';
  // Either cooldown rule: the fixed threshold, or a quarter of the game's own peak.
  if (day.status === 'cooled' || day.peakStatus === 'cooled') return 'cooled';
  if (!day.belowThreshold) return 'hot';
  return minimumHits && day.thresholdHits > 0 ? 'sporadic' : 'low';
}

function compareHeat(days, recentStart, region, rows, launchDay) {
  const previousStart = recentStart - STREAM_HEAT_DAYS * DAY;
  // Never across the launch: the days before it say nothing about the game played.
  if (previousStart < launchDay) return null;
  const observed = days.flatMap(day => {
    const value = region === 'zh' ? day.fourthHighestViewers : day.median;
    return Number.isFinite(value) ? [{ start:Date.parse(day.startAt), value }] : [];
  });
  const previousValues = observed.filter(day => day.start >= previousStart && day.start < recentStart).map(day => day.value);
  const recentValues = observed.filter(day => day.start >= recentStart).map(day => day.value);
  if (previousValues.length !== STREAM_HEAT_DAYS || recentValues.length !== STREAM_HEAT_DAYS) return null;
  if (region === 'zh') {
    const end = recentStart + STREAM_HEAT_DAYS * DAY;
    const samples = observedHours(rows, previousStart, end, end);
    const methods = new Set([...samples.values()].filter(row => count(row.viewer_count) !== null)
      .map(isIndependentChineseMeasurement));
    if (methods.size > 1) return null;
  }

  const previous = quantile(previousValues, .5), recent = quantile(recentValues, .5);
  const change = previous > 0 ? (recent - previous) / previous * 100 : null;
  const floor = STREAM_HEAT_FLOORS[region], target = Math.max(floor, previous * 1.5, previous + floor / 2);
  // A fall over three days is not labelled: new games fall anyway, so it said
  // nothing about the days after (77% kept falling, 87% without the label).
  // Launch-age comparisons (launch-model.js) say how a game holds up instead.
  // A rise is "back at a high level": 44% kept rising, 75% stayed 1.5x above.
  const signal = recentValues.at(-1) >= target && recentValues.filter(value => value >= target).length >= 2 ? 'rising' : null;
  return { previous, recent, change, signal };
}

function confirmationDate(data) {
  const episode = cooldownVerdict(data).basis === 'peak' ? data.peakCooldown.episodes.at(-1) : data.episodes.at(-1);
  const confirmation = episode?.reconfirmations.at(-1)?.confirmedAt ?? episode?.confirmedAt;
  return confirmation ? dayOf(Date.parse(confirmation)) : null;
}

function heatWeek(days, through) {
  const first = Date.parse(days.find(day => day.validHours > 0)?.startAt);
  if (!Number.isFinite(first) || first > through) return null;
  const start = Math.max(first, through - (STREAM_HEAT_WEEK - 1) * DAY);
  const total = (through - start) / DAY + 1;
  const known = days.filter(day => {
    const at = Date.parse(day.startAt);
    return day.complete && at >= start && at <= through;
  });
  return { total, hot:known.filter(day => !day.belowThreshold).length, unknown:total - known.length };
}

function observedHours(rows, start, end, now) {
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

function todayChange(rows, start, now, region) {
  const samples = observedHours(rows, start - STREAM_HEAT_WEEK * DAY, start + DAY, now);
  const differences = [], baselines = [];
  for (let at = start; at < start + DAY; at += HOUR) {
    const row = samples.get(at);
    const current = count(row?.viewer_count);
    if (current === null) continue;
    const earlier = [];
    for (let day = 1; day <= STREAM_HEAT_WEEK; day++) {
      const prior = samples.get(at - day * DAY);
      if (region === 'zh' && isIndependentChineseMeasurement(row) !== isIndependentChineseMeasurement(prior)) continue;
      const value = count(prior?.viewer_count);
      if (value !== null) earlier.push(value);
    }
    if (earlier.length < STREAM_HEAT_DAYS) continue;
    const baseline = median(earlier);
    baselines.push(baseline);
    differences.push(current - baseline);
  }
  if (differences.length < MIN_PAIRED_HEAT_HOURS) return null;
  const change = median(differences);
  if (Math.abs(change) < Math.max(STREAM_HEAT_FLOORS[region] / 2, median(baselines) * .25)) return null;
  return { change, hours:differences.length };
}

// The day's hours at the heat line, and its latest hour: for a Chinese day that
// turned hot on its own, when and how much (the owner, 2026-12-02: a burst
// after midnight read 中文台今天已經熱起來了 at 35 viewers that evening).
function dayHours(rows, start, end, now, threshold) {
  const hours = [...observedHours(rows, start, end, now).entries()].sort(([a], [b]) => a - b)
    .flatMap(([at, row]) => count(row.viewer_count) === null ? [] : [{ at, viewers: count(row.viewer_count) }]);
  const hot = hours.filter(hour => hour.viewers >= threshold);
  return { hot: hot.length ? { from: hot[0].at, to: hot.at(-1).at, count: hot.length, peak: Math.max(...hot.map(hour => hour.viewers)) } : null,
    last: hours.at(-1) ?? null };
}

// The hours of a night with its channels and biggest channel, oldest first.
function nightHours(rows, start, end, now) {
  return [...observedHours(rows, start, end, now).entries()].sort(([a], [b]) => a - b).flatMap(([at, row]) => {
    const viewers = count(row.viewer_count);
    return viewers === null ? [] : [{ at, viewers, channels: count(row.streamer_count) ?? 0, largest: count(row.largest_stream_viewer_count) }];
  });
}

/**
 * 中文區's advice for the night from `start` as known at `now`, on nights
 * (cooldown-model.js DAY_START_HOURS and NIGHT_RULES; the owner, 2026-12-02
 * 23:12–12-03 00:22): 'hot' (值得開) while confirmed heat holds (the latest
 * night hot), on a second hot night in a row, or on a first one carried by many
 * channels; 'trial' (值得試播) on a first hot night on a few channels; 'watch'
 * (先觀察) on a first one carried by one channel, after a single hot night, or
 * when confirmed heat missed the latest night; 'cooled' after three cold nights
 * of confirmed heat; 'skip' otherwise ('unknown' without a judged night of the
 * three before). Tonight needs four hours at the line, or one in the 24 hours
 * after a launch or early play's opening (`starts`). Replayed on 2026-11-17 to
 * 12-01 at noon, 值得開 was right 65 times in 79 (82%), against 78 in 144 (54%)
 * with days from midnight and heat on its own.
 */
function chineseNight(data, rows, { start, end, now, starts }) {
  const { threshold, minimumHits } = data.settings;
  const closed = data.days.filter(day => day.isClosed && Date.parse(day.startAt) < start);
  const hotNight = day => day?.thresholdHits >= minimumHits;
  const last = closed.findLast(day => (day.complete || hotNight(day)) && Date.parse(day.startAt) >= start - STREAM_HEAT_DAYS * DAY) ?? null;
  const lastNight = closed.at(-1) && Date.parse(closed.at(-1).startAt) === start - DAY ? closed.at(-1) : null;
  const episode = data.episodes.at(-1), cooled = Boolean(episode && !episode.recoveryAt);
  const established = Boolean(data.popularAt) && !cooled, lowNights = closed.at(-1)?.lowDays ?? 0;
  // Tonight so far.
  const hours = nightHours(rows, start, end, now), hot = hours.filter(hour => hour.viewers >= threshold);
  const tonight = { hits: hot.length, hot: hot.length ? { from: hot[0].at, to: hot.at(-1).at, peak: Math.max(...hot.map(hour => hour.viewers)) } : null,
    last: hours.at(-1) ?? null, breadth: nightBreadth(hot), launch: hot.some(hour => starts.some(at => hour.at >= at && hour.at < at + DAY)) };
  // A hot night of the three before that heat never followed (one night alone).
  const once = established || cooled ? null : closed.findLast(day => hotNight(day) && Date.parse(day.startAt) >= start - STREAM_HEAT_DAYS * DAY) ?? null;
  const night = day => day && { date: day.date, hits: day.thresholdHits, hot: day.hot, confirmed: day.confirmed, lastNight: day === lastNight };
  const result = (call, why) => ({ call, why, tonight, last: night(last), once: night(once), lastNight: night(lastNight), lowNights });
  if (hotNight(last) && (last.confirmed || established)) return result('hot', last.status === 'recovered' ? 'recovered' : 'continuing');
  if (tonight.hits >= minimumHits && (established || hotNight(lastNight))) return result('hot', 'second');
  if (tonight.hits >= (tonight.launch ? 1 : minimumHits)) return result({ broad: 'hot', one: 'watch' }[tonight.breadth] ?? 'trial', tonight.breadth);
  if (hotNight(last)) return result('watch', 'once');
  if (established) return result('watch', 'cooling');
  if (cooled) return result('cooled', 'cooled');
  if (!last) return result('unknown', 'unknown');
  return result('skip', once ? 'faded' : last.thresholdHits > 0 ? 'sporadic' : 'low');
}

function remainingViewers(row) {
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

function concentration(rows, start, end, now) {
  const samples = [];
  for (const row of observedHours(rows, start, end, now).values()) {
    const remaining = remainingViewers(row);
    if (remaining !== null && row.viewer_count > 0) {
      samples.push({ share: row.largest_stream_viewer_count / row.viewer_count * 100, remaining });
    }
  }
  return samples.length >= MIN_CONCENTRATION_HOURS ? {
    share: quantile(samples.map(sample => sample.share), .5),
    remaining: quantile(samples.map(sample => sample.remaining), .5),
  } : null;
}

/**
 * One region's heat for `date` as known at `now` (in 中文區 the night of that
 * date, from 08:00). `launchAt` (where the launch's days start,
 * launch-model.js heatStart) keeps the hours before the launch out of its own
 * day and the three days against three from reaching back before it;
 * `afterLaunch` counts the whole days since. In 中文區, `night` is the advice
 * (chineseNight), with `starts` the launch's and early play's instants.
 */
export function analyzeStreamHeat(rows, { game, region = 'global', date, now = Date.now(), launchAt = null, starts = [] }) {
  date = streamHeatDate(date, now, region);
  const start = dayStartOf(date, region), end = start + DAY, open = now < end;
  const launched = Number.isFinite(launchAt) && launchAt <= Math.min(now, end) ? launchAt : null;
  const launchDay = launched === null ? -Infinity : dayStartOf(regionDayOf(launched, region), region);
  const reference = game.release_reference;
  // Before the first launch: an Early Access game launched when it began.
  const releaseDate = gameLaunches(game)?.earlyAccess.date ?? (reference?.precision === 'day' ? reference.date : null);
  // Heat follows the viewers actually observed, before the release date too
  // (demos, betas, early access, a region launching first); only the launch
  // rules count from the release.
  const prelaunch = start < dateStart(releaseDate);
  const available = rows.filter(row => !(Date.parse(row.generated_at) > now));
  const data = analyzeCooldown(available, { region, now: Math.min(now, end), launchAt: launched });
  const day = data.days.find(item => Date.parse(item.startAt) === start);
  const { threshold, minimumHits } = data.settings;
  const hits = day?.thresholdHits ?? 0, validHours = day?.validHours ?? 0;
  const signal = dailySignal(day, open, minimumHits);
  const through = dayStartOf(streamHeatThrough(date, now, region), region);
  const recentStart = through - (STREAM_HEAT_DAYS - 1) * DAY;
  const comparison = compareHeat(data.days, recentStart, region, available, launchDay);
  const latest = data.days.findLast(item => item.complete && Date.parse(item.startAt) >= recentStart);
  const recentSignal = dailySignal(latest, false, minimumHits);
  let outlookSignal = comparison?.signal ?? recentSignal;
  if (recentSignal === 'cooled') outlookSignal = open && signal === 'hot' ? 'recovered' : 'cooled';
  else if (!comparison?.signal) {
    if (latest?.status === 'recovered' || latest?.peakStatus === 'recovered') outlookSignal = 'recovered';
    else if (signal === 'hot') outlookSignal = 'hot';
    else if (latest?.status === 'suspected' || latest?.peakStatus === 'suspected') outlookSignal = 'suspected';
  }
  // Which rule cooled it, and the peak behind the own-peak rule.
  const cooledBy = outlookSignal === 'cooled' ? (latest?.status === 'cooled' ? 'threshold' : 'peak') : null;
  return {
    date, prelaunch, signal, threshold, hits, validHours, median: day?.median ?? null, popularAt: data.popularAt,
    // Every Taipei day of the history and the last closed day the trend reaches.
    days: data.days, through: regionDayOf(through, region),
    afterLaunch: launched === null ? null : data.days.filter(item => item.complete && Date.parse(item.startAt) >= launchDay).length,
    hours: minimumHits ? dayHours(available, start, end, now, threshold) : null,
    week:heatWeek(data.days, through), todayChange:open ? todayChange(available, start, now, region) : null,
    confirmedOn: signal === 'cooled' ? confirmationDate(data) : null,
    concentration: minimumHits && validHours >= MIN_CONCENTRATION_HOURS ? concentration(available, start, end, now) : null,
    night: minimumHits ? chineseNight(data, available, { start, end, now, starts }) : null,
    outlook: { signal:outlookSignal, comparison, latest, cooledBy,
      peak: cooledBy === 'peak' ? data.peakCooldown.peak.median : null,
      confirmedOn: outlookSignal === 'cooled' ? confirmationDate(data) : null },
  };
}

import { HOUR, count, timestamp } from './metrics.js';
import { dateStart } from './series.js';

const DAY = 24 * HOUR, TAIPEI_OFFSET = 8 * HOUR;
const MIN_VALID_HOURS = 12;
export const CONFIRM_DAYS = 3;
export const CHINESE_DAILY_HEAT_HITS = 4;
export const cooldownThreshold = region => region === 'zh' ? 100 : 3000;
// Worldwide, a cooldown is also confirmed relative to the game's own peak:
// once the highest closed-day median reaches 300, three judgeable days in a
// row below a quarter of that peak. Either rule confirms a cooldown. In the
// 11-25 backtest it covered 101 of 250 games (the 3,000 rule 52), 18% came
// back above within a week, and it called a day and a half earlier.
export const PEAK_COOLDOWN = Object.freeze({ share: 0.25, minPeak: 300, confirmDays: CONFIRM_DAYS });

// The Chinese region's day is a night, from 08:00 to 08:00 Taipei time (the
// owner, 2026-12-02 23:12: 中文區半夜跟早上直播的人本來就比較少; 12-03 00:22
// approved). Its busiest hours, 21:00 to 00:00, fall in one day instead of
// two: from 2026-11-15 to 12-02, 100 runs of two hot hours in a row were cut
// at midnight and 22 at 08:00, the hour with the fewest hot games.
export const DAY_START_HOURS = Object.freeze({ global: 0, zh: 8 });
const startOffset = region => (DAY_START_HOURS[region] ?? 0) * HOUR;

// A Chinese night's heat (four hours at 100 viewers) is confirmed by the night
// before it, also hot, or by many channels: at least two of its hot hours on
// 15 channels or more without one channel holding 80% of the viewers (the
// launch day's 15 channels, launch-model.js EARLY_RULES.pass, and plan-tags.js's
// 80%). 2026-11-15 to 12-02: after two hot nights in a row the next was hot
// 58 times in 67, after a first one 8 in 26; after a first night on many
// channels 41 in 42 (6 games), on one channel 15 in 35. Only confirmed heat
// makes a game popular in 中文區 or ends its cooldown; one hot night alone is
// 先觀察 (stream-heat-model.js chineseNight). Recheck in the monthly review.
export const NIGHT_RULES = Object.freeze({ channels: 15, share: 0.8, broadHours: 2 });

/** Who carried a night's hot hours ({ viewers, channels, largest }, oldest first): 'broad', 'one' (the latest on one channel) or 'few'; null without any. */
export function nightBreadth(hot) {
  if (!hot?.length) return null;
  const carried = hour => Number.isFinite(hour.largest) && hour.viewers > 0 && hour.largest >= hour.viewers * NIGHT_RULES.share;
  if (hot.filter(hour => hour.channels >= NIGHT_RULES.channels && !carried(hour)).length >= NIGHT_RULES.broadHours) return 'broad';
  return carried(hot.at(-1)) ? 'one' : 'few';
}

const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
const dayStart = (at, offset = 0) => Math.floor((at + TAIPEI_OFFSET - offset) / DAY) * DAY - TAIPEI_OFFSET + offset;
const median = sorted => {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

function normalize(rows, now, released, launchAt, offset) {
  // The launch's own day counts from the launch hour: before it nobody could
  // play, and those hours would make it a day of zeros (Hela：鼠鼠奇旅,
  // 2026-12-01 18:00: 0 for the day with 6,064 at 21:00).
  const launchDay = Number.isFinite(launchAt) ? dayStart(launchAt, offset) : NaN;
  const unique = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!timestamp(row?.hour)) continue;
    const at = Date.parse(row.hour);
    if (at % HOUR || at > now || at < released || (at >= launchDay && at < launchAt)) continue;
    const observed = row.status === 'observed';
    unique.set(at, { at, hour: iso(at), raw: observed ? count(row.viewer_count) : null,
      channels: observed ? count(row.streamer_count) : null, largest: observed ? count(row.largest_stream_viewer_count) : null });
  }
  return [...unique.values()].sort((a, b) => a.at - b.at);
}

// Retrospective milestones relative to the highest valid closed-day median.
// A new peak rebases this auxiliary history; it never changes cooldown status.
function relativeDecline(days) {
  const valid = days.filter(day => day.median !== null);
  const peak = valid.reduce((best, day) => !best || day.median > best.median ? day : best, null);
  const milestones = [25, 50, 75].map(percent => {
    const thresholdValue = peak?.median > 0 ? peak.median * (1 - percent / 100) : null;
    const day = thresholdValue === null ? null : valid.find(day =>
      day.startAt > peak.startAt && day.median <= thresholdValue);
    return { percent, thresholdValue, date: day?.date ?? null,
      daysFromPeak: day ? Math.round((Date.parse(day.startAt) - Date.parse(peak.startAt)) / DAY) : null,
      startedAt: day?.startAt ?? null, observedAt: day?.endAt ?? null, median: day?.median ?? null };
  });
  return { peak: peak ? { date: peak.date, startAt: peak.startAt, median: peak.median } : null, milestones };
}

// The own-peak rule over the same closed Taipei days; a gap interrupts the
// count the same way it does for the fixed threshold.
function peakTracker() {
  const rule = { status: 'inactive', peak: null, lowDays: 0, active: null, candidate: null,
    suspended: false, recovered: false, episodes: [] };
  return {
    rule,
    day(day) {
      if (!day.isClosed) return;
      if (!day.complete) {
        rule.lowDays = 0; rule.candidate = null; rule.recovered = false;
        if (rule.active) { rule.active.interruptedAt ||= day.startAt; rule.suspended = true; }
        if (rule.peak) rule.status = 'gap';
      } else {
        if (!rule.peak || day.median > rule.peak.median) rule.peak = { date: day.date, startAt: day.startAt, median: day.median };
        const threshold = rule.peak.median * PEAK_COOLDOWN.share;
        if (rule.peak.median < PEAK_COOLDOWN.minPeak) rule.status = 'inactive';
        else if (day.median >= threshold) {
          rule.lowDays = 0; rule.candidate = null;
          if (rule.active) {
            rule.active.recoveryAt = day.startAt; rule.active.recoveryConfirmedAt = day.endAt;
            rule.active = null; rule.suspended = false; rule.recovered = true;
          }
          rule.status = rule.recovered ? 'recovered' : 'watching';
        } else {
          rule.lowDays++;
          if (rule.active) {
            if (!rule.suspended) rule.status = 'cooled';
            else if (rule.lowDays >= PEAK_COOLDOWN.confirmDays) {
              rule.active.reconfirmations.push({ confirmedAt: day.endAt });
              rule.suspended = false; rule.status = 'cooled';
            } else rule.status = 'suspected';
          } else {
            rule.candidate ||= { candidateAt: day.startAt, confirmedAt: null, peak: rule.peak.median, thresholdValue: threshold,
              recoveryAt: null, recoveryConfirmedAt: null, interruptedAt: null, reconfirmations: [] };
            rule.status = 'suspected';
            if (rule.lowDays >= PEAK_COOLDOWN.confirmDays) {
              rule.candidate.confirmedAt = day.endAt; rule.episodes.push(rule.candidate);
              rule.active = rule.candidate; rule.candidate = null; rule.recovered = false; rule.status = 'cooled';
            }
          }
        }
      }
      day.peakStatus = rule.status; day.peakLowDays = rule.lowDays;
    },
    result() {
      return { ...PEAK_COOLDOWN, status: rule.status, lowDays: rule.lowDays,
        peak: rule.peak ? { ...rule.peak } : null,
        thresholdValue: rule.peak ? rule.peak.median * PEAK_COOLDOWN.share : null,
        episodes: rule.episodes, candidate: rule.candidate };
    },
  };
}

/** Either rule confirms a cooldown: the fixed threshold, or (worldwide) a
 * quarter of the game's own peak. `basis` names the rule that decided. */
export function cooldownVerdict(data) {
  if (data?.status === 'cooled' || data?.peakCooldown?.status !== 'cooled') return { status: data?.status, basis: 'threshold' };
  return { status: 'cooled', basis: 'peak' };
}

/**
 * Only closed Taipei days (in 中文區, nights from 08:00, DAY_START_HOURS)
 * confirm cooldown episodes. Missing slots remain unknown. `launchAt` drops
 * the hours before the launch on its own day.
 */
export function analyzeCooldown(rows, { now = Date.now(), region, releaseDate, launchAt = null } = {}) {
  now = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  const threshold = cooldownThreshold(region), offset = startOffset(region);
  const minimumHits = region === 'zh' ? CHINESE_DAILY_HEAT_HITS : null;
  const settings = { threshold, confirmDays: CONFIRM_DAYS, timeZone: 'Asia/Taipei',
    maxMissingHours: 24 - MIN_VALID_HOURS, minValidHours: MIN_VALID_HOURS, dayStartHour: offset / HOUR,
    ...(minimumHits ? { minimumHits } : {}) };
  const slots = normalize(rows, now, dateStart(releaseDate), launchAt, offset), points = slots.map(({ hour, raw }) => ({ hour, raw }));
  const byHour = new Map(slots.map(slot => [slot.at, slot]));
  const peakRule = minimumHits ? null : peakTracker();
  const days = [], episodes = [];
  let status = 'insufficient', candidate = null, active = null, suspended = false;
  let recheckStart = null, lowDays = 0, sawCompleteDay = false, recovered = false;
  let popularAt = null, previousHigh = false;

  if (slots.length) for (let at = dayStart(slots[0].at, offset); at <= dayStart(slots.at(-1).at, offset); at += DAY) {
    const hours = Array.from({ length: 24 }, (_, index) => byHour.get(at + index * HOUR)).filter(slot => typeof slot?.raw === 'number');
    const values = hours.map(slot => slot.raw);
    const isClosed = at + DAY <= now;
    const missingHours = 24 - values.length;
    const thresholdHits = values.filter(value => value >= threshold).length;
    const sorted = isClosed && values.length >= MIN_VALID_HOURS ? values.sort((a, b) => a - b) : null;
    const value = sorted ? median(sorted) : null;
    const fourthHighestViewers = minimumHits && sorted ? sorted.at(-minimumHits) : null, highestViewers = sorted ? sorted.at(-1) : null;
    const high = minimumHits ? thresholdHits >= minimumHits : value !== null && value >= threshold;
    const complete = isClosed && (minimumHits ? high || thresholdHits + missingHours < minimumHits : value !== null);
    const day = { date: iso(at + TAIPEI_OFFSET - offset).slice(0, 10), startAt: iso(at), endAt: iso(at + DAY),
      median: value, fourthHighestViewers, highestViewers, thresholdHits, validHours: values.length, missingHours, totalHours: 24,
      complete, isClosed, belowThreshold: complete ? !high : null, status, lowDays };
    if (minimumHits) {
      // A night's hours at the line, who carried them, and whether its heat is confirmed (NIGHT_RULES).
      const hot = hours.filter(slot => slot.raw >= threshold).map(slot => ({ at: slot.at, viewers: slot.raw, channels: slot.channels ?? 0, largest: slot.largest }));
      day.hot = hot.length ? { from: hot[0].at, to: hot.at(-1).at, peak: Math.max(...hot.map(hour => hour.viewers)) } : null;
      day.breadth = high ? nightBreadth(hot) : null;
      day.confirmed = high && (previousHigh || day.breadth === 'broad');
    }
    previousHigh = high;

    // Today's unfinished observations neither confirm nor reset yesterday's run.
    if (!isClosed) {
      day.status = 'open'; days.push(day); continue;
    }
    peakRule?.day(day);
    if (!complete) {
      if (!minimumHits || missingHours > settings.maxMissingHours) {
        candidate = null; recheckStart = null; lowDays = 0; recovered = false;
        if (active) { active.interruptedAt ||= day.startAt; suspended = true; }
      }
      status = sawCompleteDay ? 'gap' : 'insufficient';
    } else {
      sawCompleteDay = true;
      // In 中文區 a night's heat counts once confirmed, or while the game is popular and not cooled.
      const counts = !minimumHits || day.confirmed || (popularAt && !active);
      if (high && !counts) {
        // A hot night alone: it neither makes the game popular nor ends its cooldown.
        day.unconfirmed = true;
        if (!popularAt) { lowDays = 0; candidate = null; status = 'not_popular'; }
      } else if (high) {
        popularAt ||= day.startAt;
        lowDays = 0; candidate = null; recheckStart = null;
        if (active) {
          // Returning above the fixed boundary ends this episode. It does not
          // claim that the game has regained its previous popularity.
          active.recoveryAt = day.startAt; active.recoveryConfirmedAt = day.endAt;
          active = null; suspended = false; recovered = true;
        }
        status = recovered ? 'recovered' : 'watching';
      } else if (!popularAt) {
        // Never-popular games do not start a cooldown countdown. Earlier low
        // days cannot be retroactively classified after a later breakout.
        lowDays = 0; candidate = null; status = 'not_popular';
      } else {
        lowDays++;
        if (active) {
          if (suspended) {
            recheckStart ||= day.startAt;
            status = 'suspected';
            if (lowDays >= CONFIRM_DAYS) {
              active.reconfirmations.push({ startedAt: recheckStart, confirmedAt: day.endAt });
              recheckStart = null; suspended = false; status = 'cooled';
            }
          } else status = 'cooled';
        } else {
          candidate ||= { candidateAt: day.startAt, confirmedAt: null, thresholdValue: threshold,
            days: 0, recoveryAt: null, recoveryConfirmedAt: null, interruptedAt: null, reconfirmations: [] };
          candidate.days = lowDays; status = 'suspected';
          if (lowDays >= CONFIRM_DAYS) {
            candidate.confirmedAt = day.endAt; episodes.push(candidate); active = candidate;
            candidate = null; recovered = false; status = 'cooled';
          }
        }
      }
    }
    day.status = status; day.lowDays = lowDays; days.push(day);
  }

  const last = points.at(-1), lastClosed = days.findLast(day => day.isClosed);
  const latest = { hour: last?.hour ?? null, raw: last?.raw ?? null,
    day: lastClosed?.date ?? null, median: lastClosed?.median ?? null,
    thresholdHits: lastClosed?.thresholdHits ?? 0,
    lowDays: lastClosed?.lowDays ?? 0, validHours: lastClosed?.validHours ?? 0,
    missingHours: lastClosed?.missingHours ?? null, complete: lastClosed?.complete ?? false };
  const pendingRecheck = suspended && active ? { startedAt: recheckStart, days: lowDays,
    requiredDays: CONFIRM_DAYS, thresholdValue: threshold } : null;
  return { settings, status, points, days, episodes, candidate, latest, popularAt, relativeDecline: relativeDecline(days),
    peakCooldown: peakRule ? peakRule.result() : null,
    coverage: { valid: slots.filter(slot => slot.raw !== null).length, total: slots.length,
      completeDays: days.filter(day => day.complete).length, totalDays: days.length },
    firstHour: points[0]?.hour ?? null, lastHour: last?.hour ?? null, pendingRecheck };
}




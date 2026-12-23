import { count, HOUR } from './metrics.js';
import { dateStart } from './series.js';
import { quantile } from './statistics-model.js';
import { currentLaunch, gameLaunches } from './launches.js';

export { steamAppOf } from './launches.js';

const DAY = 24 * HOUR;

// Thresholds from the 2026-10/11 launch backtest (global viewers, days counted
// every 24 hours from each launch's start, see launchStart). Recompute with
// scripts/backtest_launch_advice.mjs before changing them.
export const LAUNCH_RULES = Object.freeze({
  popular: 3000, // a game that ever reached this daily median keeps the cooldown advice
  firstDay: 300, // first 24 hours
  trialDay: 200, // the latest whole day
  holding: 0.5, // third day against the first day: audience still there
  darkHorse: 1, // third day at least the first day
  burning: 2, // a week on, still twice the first day
  // A first day under firstDay is watched for a dark horse once a whole day
  // reached firstDay and this many times the first day (2026-12-06, the owner:
  // 「改」; Playrooms: 153 viewers on its first day, then 1,071–2,947 a day).
  lateStart: 2,
  burningFrom: 7, // first day index (0-based) of "a week on"
  candidateUntil: 6, // last day index that can still show a fresh candidate
  labelUntil: 13, // labels only cover the first two weeks
  typicalThirdDay: 0.34, // median third day against the first day, all launches (PEER_CURVE[2])
  minHours: 12,
  // A trial day carried by one stream is not worth a trial (2026-12-16, the
  // owner: 加這條規則; claude/trial-report-2026-12-16.md, Slotbound 12/05):
  // the day's median hourly share of the largest stream worldwide, over at
  // least oneStreamHours hours, the same 80% as 中文區's 一台在播.
  oneStreamShare: 80,
  oneStreamHours: 3,
  // The two doubling checks (lateStart's take-off and burning) count a day
  // without its largest stream: the day's median hourly worldwide viewers
  // minus the largest stream, over at least oneStreamHours hours, else the
  // day's median (2026-12-21, the owner: 加這條; claude/dark-horse-2026-12-21.md:
  // the three #189 labels and Am I Nima's 延燒中 were one big stream's day).
});

// Launch-day calls, before the first 24 hours are over (2026-10/11 backtest:
// 102 launches with a known first day, every hour of each first day replayed
// with the hours known by then). With three hours of data, a median hour of
// 6,000 viewers on 150 channels called a first day over 3,000 (15 of 15) and
// 450 viewers on 15 channels one over 300 (43 of 46); with six hours, a
// median under 150 viewers called one under 300 (34 of 34). Channels count
// because right after a launch one big streamer can carry the total: ALYSSA
// had 11,593 viewers on four channels and a first day of 41. From 2026-12-03
// the call starts with the first hour (the owner, 2026-12-02 23:39: 上市第一
// 個小時就有數據，這時候就要開始給建議): over 111 launches with a known first
// day, asked every half past, the first hour on called 首日熱門 right 10 times
// in 11 (the miss had 2,915) and 首日大概過關 51 in 55, about two hours
// earlier, against 17 in 17 and 45 in 49 with three hours; as many calls (14)
// were later taken back either way. Recompute with
// scripts/backtest_launch_advice.mjs before changing them.
export const EARLY_RULES = Object.freeze({
  minHours: 1, failHours: 6,
  hot: { viewers: 6000, channels: 150 },
  pass: { viewers: 450, channels: 15 },
  fail: { viewers: 150 },
});

// Same-age launches: each later day's median as a share of the first 24 hours,
// as [lower quartile, median, upper quartile] by 0-based day index (2026-10/11,
// 88 launches with at least 50 viewers in the first 24 hours, days counted from
// each launch's start and an Early Access game's full release on its own; each
// column made non-increasing with age). Above the upper quartile a game holds
// up better than three in four same-age games, below the lower quartile it
// falls faster. Recompute monthly with scripts/backtest_heat_signals.mjs.
export const PEER_CURVE = Object.freeze({
  2: [0.218, 0.344, 0.692], 3: [0.132, 0.258, 0.592], 4: [0.132, 0.232, 0.592], 5: [0.094, 0.232, 0.420],
  6: [0.091, 0.160, 0.344], 7: [0.064, 0.129, 0.300], 8: [0.051, 0.129, 0.300], 9: [0.050, 0.117, 0.241],
  10: [0.030, 0.089, 0.232], 11: [0.029, 0.089, 0.203], 12: [0.025, 0.078, 0.200], 13: [0.022, 0.077, 0.196],
  14: [0.019, 0.068, 0.165], 15: [0.018, 0.062, 0.165], 16: [0.017, 0.062, 0.153], 17: [0.012, 0.049, 0.116],
  18: [0.012, 0.049, 0.116], 19: [0.012, 0.049, 0.111], 20: [0.012, 0.049, 0.111],
});
// The launches behind PEER_CURVE, for the game page's 同期 note: change both together.
export const PEER_CURVE_BASIS = Object.freeze({ period: '2026 年 10～11 月', launches: 88, firstDay: 50 });

/** How the latest whole day compares with same-age launches (third to 21st day). */
export function peerComparison(days, first = days?.[0]?.median) {
  if (!(first >= LAUNCH_RULES.firstDay)) return null;
  const latest = days.findLast(day => day.median !== null);
  const curve = latest && PEER_CURVE[latest.index];
  if (!curve) return null;
  const ratio = latest.median / first;
  const verdict = ratio >= curve[2] ? 'outlasting' : ratio <= curve[0] ? 'fading' : 'typical';
  return { verdict, day: latest.index, ratio, typical: curve[1] };
}

/** The times stores give a game's launch (plan-list.js launchTimes): Steam's release time, the
 * PS5 Taiwan store's, and when Steam says its Early Access really started. */
export const storeTimes = (steam, opening, started) => ({ steam: steam ?? null, console: opening?.release_at ?? null, started: started ?? null });

/**
 * A launch's instant, to the hour: the earlier of Steam's time and the PS5
 * Taiwan store's, where the game can first be played (2026-12-06, the owner:
 * 開台選題用最早能玩的平台 「改」), of those within 36 hours of the launch's
 * Taiwan date; otherwise 00:00 Taiwan time. An Early Access start (`kind`)
 * counts from when it really started instead of the planned time (2026-12-22).
 * `times` is storeTimes', or Steam's time alone.
 */
export function launchInstant(launch, times) {
  if (launch?.precision !== 'day') return null;
  const midnight = dateStart(launch.date);
  if (!Number.isFinite(midnight)) return null;
  const { steam, console: ps5, started } = times?.constructor === Object ? times : { steam: times };
  const near = value => [value].flat().map(Date.parse).filter(at => Math.abs(at - midnight) <= 36 * HOUR);
  const opened = launch.kind === 'early_access' ? near(started) : [];
  const exact = Math.min(...(opened.length ? opened : near(steam)), ...near(ps5));
  return Number.isFinite(exact) ? exact - exact % HOUR : midnight;
}

// Where a launch's days start. The one place the site, the monthly review, the
// backtests and the forecast's samples get it from: the scripts read it through
// recordLaunches (scripts/launch_sample.mjs, launch_starts.mjs), and
// tests/fixtures/launch-sources/ checks that all three agree (2026-12-22).
// Usually the launch instant itself. When the game was already streamed at
// launch level right before it (deluxe early access, a beta that runs into
// the launch, a staggered unlock), the days start when that run began, so
// "the first 24 hours" mean the same thing for every game. Launch level is a
// quarter of the median of the first 24 hours after the launch and at least
// 300 viewers; 12 hours in a row below it end the run, and at least half of
// the hours from the start to the launch must reach it. A few isolated
// preview streams therefore never move the start. Decided once the first 24
// hours are known; a full release after Early Access never moves.
export const START_RULES = Object.freeze({ share: 0.25, floor: 300, gap: 12, density: 0.5, days: 14 });

function observedViewers(row, now) {
  if (row?.status !== 'observed' || Date.parse(row.generated_at) > now) return null;
  return count(row.viewer_count);
}

/** The hour the launch's days start, and whether streams before the launch moved it there. */
export function launchStart(rows, launchAt, now, { walkBack = true } = {}) {
  const base = { startAt: launchAt, basis: 'launch' };
  if (!Number.isFinite(launchAt) || !walkBack || !(now >= launchAt + DAY)) return base;
  const byHour = new Map();
  for (const row of rows || []) {
    const at = Date.parse(row?.hour);
    if (Number.isFinite(at) && !(at % HOUR)) byHour.set(at, row);
  }
  const first = [];
  for (let at = launchAt; at < launchAt + DAY; at += HOUR) {
    const value = observedViewers(byHour.get(at), now);
    if (value !== null) first.push(value);
  }
  if (first.length < LAUNCH_RULES.minHours) return base;
  const level = Math.max(START_RULES.floor, START_RULES.share * quantile(first, .5));
  let startAt = null, hours = 0, reached = 0, below = 0;
  for (let at = launchAt - HOUR; at >= launchAt - START_RULES.days * DAY; at -= HOUR) {
    const row = byHour.get(at);
    if (!row) break; // before the first tracked hour
    if (row.status === 'missing' || Date.parse(row.generated_at) > now) continue;
    // A collection without this game means nobody streamed it.
    const value = row.status === 'absent' ? 0 : count(row.viewer_count);
    if (value === null) continue;
    hours++;
    if (value >= level) {
      reached++; below = 0;
      if (reached / hours >= START_RULES.density) startAt = at;
    } else if (++below >= START_RULES.gap) break;
  }
  return startAt === null ? base : { startAt, basis: 'pre_launch' };
}

// Early play (Steam Advance Access, `advance_access.starts_at` in
// data/store_facts.json): buyers of an edition play, and stream, before the
// launch. From its opening hour until the launch, the launch rules count from
// the opening as if it were the launch (the owner, 2026-12-02 23:39: 提前開玩
// 的第一天第一個小時就會有數據，這時候也要開始給使用者建議; Warhammer 40,000:
// Dawn of War IV had 33,000 viewers on 509 channels two hours after its early
// play opened, three days before its launch). The launch then judges its own
// first day, and 24 hours on launchStart may take its days back to the
// opening, as for any launch streamed before. Not for a full release after
// Early Access, and never more than START_RULES.days before the launch.

/**
 * The launch the launch rules count from at `now` (an Early Access game's
 * full release is a launch of its own; `earlyAt`, early play's opening, while
 * it is open before the launch), its instant, and where its days start. Early
 * play's anchor is kind 'early_play' with the launch's own instant as
 * `releaseAt`.
 */
export function launchAnchor(record, rows, now, times, earlyAt = null) {
  const launch = currentLaunch(record, now);
  const launchAt = launch ? launchInstant(launch, times) : null;
  if (!Number.isFinite(launchAt)) return null;
  const opening = Number.isFinite(earlyAt) ? earlyAt - earlyAt % HOUR : NaN;
  if (launch.kind !== 'full_release' && opening < launchAt && launchAt - opening <= START_RULES.days * DAY && now >= opening && now < launchAt)
    return { kind: 'early_play', launchAt: opening, releaseAt: launchAt, ...launchStart(rows, opening, now) };
  return { kind: launch.kind, launchAt, ...startOf(launch.kind, rows, launchAt, now) };
}

const startOf = (kind, rows, launchAt, now) => launchStart(rows, launchAt, now, { walkBack: kind !== 'full_release' });

/** Every launch of a game with its instant and where its days start, by launchAnchor's rules: an
 * Early Access start and its full release are two. */
export function recordLaunches(record, rows, now, times) {
  const both = gameLaunches(record);
  const launches = both ? [{ ...both.earlyAccess, kind: 'early_access' }, both.fullRelease && { ...both.fullRelease, kind: 'full_release' }]
    : [{ ...record?.release_reference, kind: 'release' }];
  return launches.filter(Boolean).flatMap(launch => {
    const launchAt = launchInstant(both ? { ...launch, precision: 'day' } : launch, times);
    return Number.isFinite(launchAt) ? [{ kind: launch.kind, launchAt, ...startOf(launch.kind, rows, launchAt, now) }] : [];
  });
}

/**
 * Where the heat's days count from (stream-heat-model.js `launchAt`): the
 * launch's start, but not a full release after Early Access, whose game was
 * played and streamed before it.
 */
export const heatStart = anchor => anchor && anchor.kind !== 'full_release' && Number.isFinite(anchor.startAt) ? anchor.startAt : null;

// The week-later forecast. A launch's level over its first 24 (later 48)
// hours times past launches' ratios of days 7-9 (hours 144-216 after the
// start) to the same hours: the median ratio gives the estimate, the 10th and
// 90th percentiles the 80% range, and the share of ratios that would take this
// launch to 100 / 1,000 / 3,000 viewers the chance of still having them. Only
// the past launches closest in size (the median of those same first hours) are
// used: the closer half, at least 40. Small launches can lose every viewer by
// days 7-9 while big ones never did, so a big launch must not inherit a small
// one's drop to zero. The ratios and sizes come from the launch curves,
// refitted every day from the launches whose days 7-9 had ended; the builder
// (scripts/build_twitch_launch_curves.py) picks them the same way, both checked
// against tests/fixtures/launch-forecast-cases.json. The model's `later` part
// does the same for days 13-15 (hours 288-360), about two weeks on, from the
// launches whose days 13-15 had ended (2026-11-30: 82 launches; its backtest
// missed by a median 2.8 times against 2.7 for days 7-9).
// Once its third day is over, a launch whose first day reached
// LAUNCH_RULES.firstDay is read from that third day alone (hours 48-72,
// checkpoint 72) against the past launches of that size: by then the level it
// settles at shows (2026-12-22, the owner: 「小改那兩個」; on 48 launches the
// miss fell from 2.3 to 1.5 times and the range was half as wide, on days
// 13-15 from 2.5 to 1.9 times). A smaller launch's single day is too noisy,
// so it keeps its first 48 hours. The builder keeps the same bar
// (FORECAST_THIRD_DAY_FLOOR); files from before it have no checkpoint 72.
export const FORECAST_RULES = Object.freeze({
  floor: 50, minLaunches: 20, from: 144, to: 216, thresholds: [100, 1000, 3000], share: 0.5, neighbours: 40,
});

/** A published forecast model, or null when it is missing or malformed. Sizes
 * beside the ratios are optional: without them every past launch is used. */
export function forecastModel(value) {
  const ratios = list => Array.isArray(list) && list.every(ratio => Number.isFinite(ratio) && ratio >= 0) ? list : null;
  const sized = list => Array.isArray(list) && list.length > 0 && list.every(pair => Array.isArray(pair) && pair.length === 2
    && Number.isFinite(pair[0]) && pair[0] > 0 && Number.isFinite(pair[1]) && pair[1] >= 0) ? list : null;
  const target = part => {
    const checkpoints = { 24: ratios(part?.checkpoints?.['24']), 48: ratios(part?.checkpoints?.['48']) };
    if (!checkpoints[24] || !checkpoints[48]) return null;
    const samples = { 24: sized(part.samples?.['24']), 48: sized(part.samples?.['48']) };
    return { checkpoints, samples: samples[24] && samples[48] ? samples : null, thirdDay: sized(part.samples?.['72']) };
  };
  if (!value || typeof value !== 'object' || !Number.isFinite(Date.parse(value.trained_through))) return null;
  const week = target(value);
  if (!week) return null;
  // Days 13-15; files from before it have none.
  const { from, to } = value.later ?? {};
  const later = Number.isSafeInteger(from) && Number.isSafeInteger(to) && from >= FORECAST_RULES.to && to > from ? target(value.later) : null;
  return { ...value, ...week, later: later ? { ...value.later, ...later } : null };
}

/** The past launches ([size, ratio]) closest in size to `base`: the closer half,
 * at least 40. Size is compared as a multiple (100 is as close to 50 as to 200);
 * ties go to the smaller launch, then the lower ratio. */
export function closestLaunches(samples, base) {
  const count = Math.max(FORECAST_RULES.neighbours, Math.ceil(samples.length * FORECAST_RULES.share));
  if (count >= samples.length) return [...samples];
  const distance = size => Math.max(size, base) / Math.min(size, base);
  return [...samples].sort((a, b) => distance(a[0]) - distance(b[0]) || a[0] - b[0] || a[1] - b[1]).slice(0, count);
}

/** Days 7-9 for a launch whose first hours had median `base`, from the past
 * launches closest in size (or all of them when their sizes are unknown). */
export function forecastFrom(samples, base, { bySize = true } = {}) {
  const ratios = (bySize ? closestLaunches(samples, base) : samples).map(([, ratio]) => ratio);
  const share = q => quantile(ratios, q);
  return {
    launches: ratios.length, pool: samples.length, ratio: share(.5), range: [share(.1), share(.9)],
    median: base * share(.5), low: base * share(.1), high: base * share(.9),
    probabilities: Object.fromEntries(FORECAST_RULES.thresholds.map(threshold =>
      [threshold, ratios.filter(ratio => base * ratio >= threshold).length / ratios.length])),
  };
}

function windowMedian(rows, startAt, hours, now) {
  const values = [];
  for (const row of rows || []) {
    const at = Date.parse(row?.hour), value = observedViewers(row, now);
    if (value !== null && at >= startAt && at < startAt + hours * HOUR) values.push(value);
  }
  return values.length >= hours / 2 ? quantile(values, .5) : null;
}

/**
 * The forecast for days 7-9 (or, with `later`, days 13-15) from the hours
 * since the start, or null when it does not apply.
 */
export function launchForecast(rows, startAt, now, model, { later = false } = {}) {
  const rule = FORECAST_RULES, part = later ? model?.later : model;
  const from = later ? part?.from : rule.from, to = later ? part?.to : rule.to;
  if (!part || !Number.isFinite(startAt) || !(now >= startAt + DAY) || now >= startAt + to * HOUR) return null;
  const first = windowMedian(rows, startAt, 24, now);
  if (first === null || first < rule.floor) return null;
  const second = now >= startAt + 2 * DAY ? windowMedian(rows, startAt, 48, now) : null;
  // The third day alone, for a first day at the bar and enough such past launches.
  const third = part.thirdDay?.length >= rule.minLaunches && first >= LAUNCH_RULES.firstDay && now >= startAt + 3 * DAY
    ? windowMedian(rows, startAt + 2 * DAY, 24, now) : null;
  const checkpoint = third > 0 ? 72 : second === null ? 24 : 48, base = third > 0 ? third : second ?? first;
  if (!(base > 0)) return null;
  // Older files have only the ratios: every past launch is then used.
  const sized = checkpoint === 72 ? part.thirdDay : part.samples?.[checkpoint] ?? null;
  const samples = sized ?? part.checkpoints[checkpoint].map(ratio => [null, ratio]);
  if (samples.length < rule.minLaunches) return null;
  return {
    checkpoint, base, first, trainedThrough: model.trained_through, from, to,
    ...forecastFrom(samples, base, { bySize: sized !== null }),
    backtest: part.backtest?.[checkpoint] ?? null,
  };
}

/**
 * Each hour with data from the start until `end`, oldest first ({ at,
 * viewers, channels, largest }), for the launch's live view. The clock
 * (上市 N 小時) runs from `since`: the first hour with viewers, as a date
 * without a time starts at midnight; the worldwide one is passed on to the
 * Chinese region.
 */
export function sinceLaunch(rows, startAt, now, { since = null, end = Infinity } = {}) {
  const path = [];
  for (const row of rows || []) {
    const at = Date.parse(row?.hour), value = observedViewers(row, now);
    if (value === null || !(at >= startAt && at < end)) continue;
    path.push({ at, viewers: value, channels: count(row.streamer_count) ?? 0, largest: count(row.largest_stream_viewer_count) });
  }
  path.sort((a, b) => a.at - b.at);
  return { startAt, since: since ?? (path.find(hour => hour.viewers > 0) ?? path[0])?.at ?? startAt, path };
}

/**
 * The first 24 hours so far, at `now`: the hours with data, their median
 * viewers and channels, and the launch-day call (EARLY_RULES): 'hot' (over
 * 3,000), 'pass' (over 300), 'fail' (under 300) or null while it is unclear.
 * Null outside the first 24 hours.
 */
export function earlyCall(rows, startAt, now, since = null) {
  if (!Number.isFinite(startAt) || !(now >= startAt) || now >= startAt + DAY) return null;
  // The call reads the medians of the hours so far.
  const { path, since: begin } = sinceLaunch(rows, startAt, now, { since, end: startAt + DAY });
  if (!path.length) return { hours: 0, viewers: null, channels: null, call: null, startAt, since: begin, path };
  const rule = EARLY_RULES, hours = path.length;
  const median = quantile(path.map(hour => hour.viewers), .5), streams = quantile(path.map(hour => hour.channels), .5);
  const call = hours < rule.minHours ? null
    : median >= rule.hot.viewers && streams >= rule.hot.channels ? 'hot'
      : median >= rule.pass.viewers && streams >= rule.pass.channels ? 'pass'
        : hours >= rule.failHours && median < rule.fail.viewers ? 'fail' : null;
  return { hours, viewers: median, channels: streams, call, startAt, since: begin, path };
}

// After the first 24 hours the launch rules read whole days, but the region's
// first whole Taipei day since the launch can take up to 36 hours (Hela：鼠鼠
// 奇旅 launched at 18:00: its day had 6 hours, the next one closed at 30). Until
// it is in, the region keeps the hours since the launch, so the tiles and the
// reasons say which way it is going (the owner, 2026-12-02 21:26: 滿一天前的
// 過渡期要有資訊判斷熱度趨勢，不然會跟其他人差一天熱度). Never past two days.
export const TRANSITION_HOURS = 48;

/**
 * Each region's hours since the launch ({ global, zh }, sinceLaunch's, null
 * once that region has a whole day since), from the end of the first 24 hours
 * until the transition ends; null outside it. `heat` holds both regions'
 * analyzeStreamHeat with heatStart's `launchAt`.
 */
export function launchTransition(launch, rows, heat, now) {
  const startAt = launch?.anchor?.startAt;
  if (['first', 'prelaunch'].includes(launch?.stage) || !Number.isFinite(startAt) || heatStart(launch.anchor) === null
    || !(now >= startAt + DAY) || now >= startAt + TRANSITION_HOURS * HOUR) return null;
  const global = sinceLaunch(rows.global, startAt, now);
  const result = { global: heat.global?.afterLaunch === 0 ? global : null,
    zh: heat.zh?.afterLaunch === 0 ? sinceLaunch(rows.zh, startAt, now, { since: global.since }) : null };
  return result.global || result.zh ? result : null;
}

/** Whole 24-hour days since release; a day needs 12 observed hours for a median. */
export function launchDays(rows, releaseAt, now) {
  if (!Number.isFinite(releaseAt) || !Number.isFinite(now) || now < releaseAt + DAY) return [];
  const total = Math.floor((now - releaseAt) / DAY);
  const viewers = Array.from({ length: total }, () => []), channels = Array.from({ length: total }, () => []);
  const shares = Array.from({ length: total }, () => []), rest = Array.from({ length: total }, () => []);
  for (const row of rows) {
    if (row?.status !== 'observed' || Date.parse(row.generated_at) > now) continue;
    const at = Date.parse(row.hour), index = Math.floor((at - releaseAt) / DAY);
    const value = count(row.viewer_count);
    if (!(index >= 0 && index < total) || value === null) continue;
    viewers[index].push(value);
    const streams = count(row.streamer_count);
    if (streams !== null) channels[index].push(streams);
    const largest = count(row.largest_worldwide);
    if (largest !== null && value > 0 && largest <= value) {
      shares[index].push(largest / value * 100);
      rest[index].push(value - largest);
    }
  }
  return viewers.map((values, index) => {
    const whole = values.length >= LAUNCH_RULES.minHours;
    return { index, startAt: releaseAt + index * DAY, validHours: values.length,
      median: whole ? quantile(values, .5) : null,
      channels: whole && channels[index].length ? quantile(channels[index], .5) : null,
      largestShare: shares[index].length >= LAUNCH_RULES.oneStreamHours ? quantile(shares[index], .5) : null,
      withoutLargest: whole && rest[index].length >= LAUNCH_RULES.oneStreamHours ? quantile(rest[index], .5) : null };
  });
}

/** A whole day's viewers for the doubling checks: without its largest stream when known, else the median. */
export function doublingViewers(day) {
  if (!day || day.median === null) return null;
  return Number.isFinite(day.withoutLargest) ? day.withoutLargest : day.median;
}

function darkHorse(days, first) {
  const third = days[2], latest = days.findLast(day => day.median !== null);
  if (!third || third.median === null || !latest || latest.index > LAUNCH_RULES.labelUntil) return null;
  if (latest.index <= LAUNCH_RULES.candidateUntil) {
    if (third.median < first * LAUNCH_RULES.darkHorse || latest.median < first) return null;
    return { kind: 'candidate', ratio: third.median / first, day: 2, channels: [days[0].channels, third.channels] };
  }
  return latest.index >= LAUNCH_RULES.burningFrom && doublingViewers(latest) >= first * LAUNCH_RULES.burning
    ? { kind: 'burning', ratio: latest.median / first, day: latest.index } : null;
}

/** A first day under the bar that took off later: a whole day at the bar and lateStart times the first day
 * (both without the day's largest stream, doublingViewers). */
function tookOff(days, first) {
  return days.some(day => {
    const viewers = day.index >= 1 ? doublingViewers(day) : null;
    return viewers !== null && viewers >= LAUNCH_RULES.firstDay && viewers >= first * LAUNCH_RULES.lateStart;
  });
}

// The candidate label reads the third day (hours 48-72). While that day is
// still running its reading can already be certain: a day holds one record an
// hour, so once more than half of a whole day's hours are in and at or above a
// bar, the finished day's median cannot end below that bar, whatever the hours
// still to come say. The label then shows the hour its own rule is sure to
// pass, not at hour 72, and the whole day cannot take it back (2026-12-22, the
// owner: 「1 第3天一確定就標」). The count is a day's hours, not a threshold to
// tune: with fewer it would be a guess. It is never under what makes a day
// whole (minHours) or gives it its reading without the largest stream
// (oneStreamHours), so the finished day has both.
const SETTLED_HOURS = Math.max(Math.floor(DAY / HOUR / 2) + 1, LAUNCH_RULES.minHours, LAUNCH_RULES.oneStreamHours);
const settled = (values, bar) => values.filter(value => value >= bar).length >= SETTLED_HOURS;

/** The running third day's hours known at `now` (viewers, channels, viewers without the largest stream, as launchDays reads them); null outside that day or without `rows`. */
function thirdDaySoFar(rows, releaseAt, now) {
  const from = releaseAt + 2 * DAY;
  if (!rows || !(now >= from) || now >= from + DAY) return null;
  const viewers = [], channels = [], rest = [];
  for (const row of rows) {
    const at = Date.parse(row?.hour), value = observedViewers(row, now);
    if (value === null || !(at >= from && at < from + DAY)) continue;
    viewers.push(value);
    const streams = count(row.streamer_count), largest = count(row.largest_worldwide);
    if (streams !== null) channels.push(streams);
    if (largest !== null && value > 0 && largest <= value) rest.push(value - largest);
  }
  return { viewers, channels, rest };
}

/** tookOff's bar already certain on the running third day: read without the largest stream, as the whole day will be. */
const takingOff = (soFar, first) => Boolean(soFar) && settled(soFar.rest, Math.max(LAUNCH_RULES.firstDay, first * LAUNCH_RULES.lateStart));

/** darkHorse's candidate from the running third day, once its hours settle it (`settled`; the ratio and channels are the day's so far). */
function settledHorse(days, first, soFar) {
  // At least the first day, whatever darkHorse is: the label also needs the latest day not below it.
  if (!soFar || !settled(soFar.viewers, first * Math.max(LAUNCH_RULES.darkHorse, 1))) return null;
  return { kind: 'candidate', ratio: quantile(soFar.viewers, .5) / first, day: 2, settled: true,
    channels: [days[0].channels, soFar.channels.length ? quantile(soFar.channels, .5) : null] };
}

/**
 * The second platform whose opening came with a 黑馬 label's rise, { platform, at }, or null: a game
 * that takes off once more players can buy it is 黑馬 too, and the label says so (the owner,
 * 2026-12-23). `times` is storeTimes', the stores' own times and never an estimate. The first
 * platform sells the game when its days start; the second opens after half of the first day and
 * before half of the day the label compares; and its first 24 hours have a fifth more viewers than
 * the same hours a day earlier (less is 人數持平, as on the launch day).
 */
export function laterPlatform(rows, day, { kind, startAt }, times, now) {
  // An Early Access game was on Steam long before its full release.
  const steam = kind === 'full_release' ? -Infinity : Date.parse((kind === 'early_access' && times?.started) || times?.steam);
  const ps5 = Date.parse(times?.console), first = Math.min(steam, ps5), later = Math.max(steam, ps5), at = later - later % HOUR;
  if (!(first < startAt + DAY / 2 && at >= startAt + DAY / 2 && at <= startAt + (day + .5) * DAY && now >= at + DAY)) return null;
  const from = Math.max(startAt, at - DAY), hours = (at - from) / HOUR;
  const before = windowMedian(rows, from, hours, now), after = windowMedian(rows, from + DAY, hours, now);
  return before !== null && after > before * 1.2 ? { platform: later === ps5 ? 'PS5' : 'Steam', at } : null;
}

/** The trial day's largest-stream share when one stream carried it (oneStreamShare), else null. */
function oneStream(day) {
  return Number.isFinite(day?.largestShare) && day.largestShare >= LAUNCH_RULES.oneStreamShare ? { share: day.largestShare } : null;
}

/**
 * Trial advice for a game that never reached the popular threshold, and the
 * dark-horse label for any launch: first 24 hours, then the latest whole day.
 * A first day under the bar keeps the trial advice's 先不用排, but once the game
 * took off (tookOff) the same dark-horse rules apply (`late`, with its first day).
 * Without a release instant, `fallback` (the latest whole Taiwan day) decides.
 * A trial day one stream carried (`oneStream`, with its share) is 先不用排.
 * Inside the first 24 hours, `rows` (hourly, worldwide) give the launch-day
 * call as `early` (earlyCall); during the third day they give the candidate
 * label as soon as that day's hours settle it (`settled`, settledHorse).
 * With the stores' `times` and the launch's `kind`, the label also names the
 * platform it rose with (`opened`, laterPlatform).
 */
export function launchAdvice({ days = [], releaseAt = null, now, fallback = null, rows = null, times = null, kind = null } = {}) {
  const rule = LAUNCH_RULES;
  if (!Number.isFinite(releaseAt)) {
    if (!Number.isFinite(fallback?.median)) return { stage: 'insufficient', darkHorse: null };
    return { stage: fallback.median >= rule.trialDay ? 'trial' : 'skip', basis: 'taiwan_day', latest: fallback, darkHorse: null };
  }
  if (now < releaseAt) return { stage: 'prelaunch', darkHorse: null };
  // Before the first 24 hours are over, the hours so far may already call it.
  if (!days.length) return { stage: 'first', early: earlyCall(rows, releaseAt, now), darkHorse: null };
  const first = days[0].median, third = days[2]?.median ?? null;
  const latest = days.findLast(day => day.index >= (first === null ? 1 : 2) && day.median !== null) ?? null;
  if (first === null) {
    if (!latest) return { stage: 'insufficient', darkHorse: null };
    const carried = latest.median >= rule.trialDay ? oneStream(latest) : null;
    return { stage: latest.median >= rule.trialDay && !carried ? 'trial' : 'skip', basis: 'no_first_day', latest, darkHorse: null,
      ...(carried ? { oneStream: carried } : {}) };
  }
  // The third day while it runs: its hours may already settle the label (settledHorse).
  const soFar = thirdDaySoFar(rows, releaseAt, now);
  const late = first < rule.firstDay && (tookOff(days, first) || takingOff(soFar, first));
  const found = first >= rule.firstDay || late ? darkHorse(days, first) ?? settledHorse(days, first, soFar) : null;
  const opened = found && laterPlatform(rows, found.day, { kind, startAt: releaseAt }, times, now);
  const horse = found && { ...found, ...(late && { late: true, first }), ...(opened && { opened }) };
  const base = { first, third, darkHorse: horse, peer: peerComparison(days, first) };
  if (first < rule.firstDay) return { ...base, stage: 'skip', basis: 'first_day' };
  if (days.length < 3) return { ...base, stage: 'wait' };
  if (!latest) return { ...base, stage: 'insufficient' };
  if (latest.median < rule.trialDay) return { ...base, stage: 'skip', basis: 'latest_day', latest };
  const carried = oneStream(latest);
  if (carried) return { ...base, stage: 'skip', basis: 'latest_day', latest, oneStream: carried };
  const trend = third === null || latest.index > rule.labelUntil ? null : third >= first * rule.holding ? 'holding' : 'fading';
  return { ...base, stage: 'trial', basis: 'latest_day', latest, trend };
}

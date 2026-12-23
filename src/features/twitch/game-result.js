import { HOUR } from './metrics.js';
import { fullSeriesRows, dateStart, dayOf } from './series.js';
import { projectRows } from './region-views.js';
import { REGIONS } from './fit-words.js';
import { FIT_SIZES } from './stream-slot-model.js';
import { currentLaunch, launchPeakText, launchPeaks } from './launches.js';
import { STREAM_HEAT_FLOORS, analyzeStreamHeat, dayStartOf, regionDayOf } from './stream-heat-model.js';
import { analyzeCooldown, cooldownVerdict } from './cooldown-model.js';
import { LAUNCH_RULES, earlyCall, heatStart, launchAdvice, launchAnchor, launchDays, launchForecast, launchTransition } from './launch-model.js';
import { launchFlagText } from './launch-advice.js';
import { prereleaseActivity } from './plan-prerelease.js';
import { playableNow } from './prerelease-words.js';
import { BUSY_HOUR, busyHour, dailyValue, launchHours, launchPath, recentHours, regionVerdicts, shortDate } from './trend-verdict.js';
import { fitChecks, fitFacts, fitGame, packFacts } from './plan-list.js';
import { VERDICT_SCHEMA } from './verdict-file.js';

// What the Twitch game page says about one game, worked out in the deploy
// (scripts/build_twitch_verdicts.mjs) from its whole hourly history; the page
// reads the result (verdict-file.js) and judges nothing itself (the owner,
// 2026-12-22: 網頁只拿算好的結果). The rules' thresholds stay out of the file:
// it has the conclusions, the days' numbers and the sentences.

const DAY = 24 * HOUR;

const closedDays = (day, region) => (day?.days ?? []).filter(item => item.isClosed && Date.parse(item.startAt) <= dayStartOf(day.through, region))
  .map(item => ({ date: item.date, value: dailyValue(item, region) }));

/**
 * A region's baseline, as on its tile: the median of the last three whole days
 * (with the three before, for the Chinese trend) once six exist, otherwise the
 * latest whole day. `quiet`: too few viewers for a rise or fall to say anything.
 */
export function forecastBase(day, region) {
  const comparison = day?.outlook?.comparison, unit = region === 'zh' ? '晚' : '天';
  if (Number.isFinite(comparison?.recent) && day?.through) {
    return { value: comparison.recent, previous: comparison.previous, label: `最近 3 ${unit}`,
      dates: `${shortDate(regionDayOf(dayStartOf(day.through, region) - 2 * DAY, region))}～${shortDate(day.through)}`,
      ...(Math.max(comparison.recent, comparison.previous) < STREAM_HEAT_FLOORS[region] ? { quiet: true } : {}) };
  }
  const latest = day?.outlook?.latest, value = dailyValue(latest, region);
  return Number.isFinite(value) ? { value, previous: null, label: `最近一${unit}`, dates: shortDate(latest.date) }
    : { value: null, previous: null, label: '最近', dates: '' };
}

/**
 * The hours that stand in for a region's last whole day until 我的台's slot has
 * closed once since the launch: the launch's latest hour (from the launch until
 * its first whole day), before the launch the latest one when an hour was worth
 * streaming, or without a whole day the last day's middle. Null: the day speaks.
 */
function hoursTile(launch, days, region, rows, now) {
  const path = launchPath(launch, region), last = path?.path?.at(-1);
  if (last) return { kind: 'launch', word: path.word, hours: launchHours(path), viewers: last.viewers, channels: last.channels };
  const latest = closedDays(days[region], region).findLast(item => item.value !== null) ?? null;
  const busy = launch?.stage === 'prelaunch' && !(latest?.value >= BUSY_HOUR[region]) ? busyHour(rows, now, region) : null;
  if (busy) return { kind: 'latest', viewers: busy.viewers, channels: busy.channels };
  const sofar = latest ? null : recentHours(rows, now, now - DAY);
  return sofar && { kind: 'hours', viewers: sofar.viewers, channels: sofar.channels };
}

// One region's four things without the numbers the page has from the slot's
// hours: [key, ok, code] and for the days how many had viewers.
const checkCodes = checks => checks && checks.map(({ key, ok, code, seen }) => [key, ok ? 1 : 0, code, ...(code === 'days' ? [seen] : [])]);

/** Every 我的台's label and four things: { codes: [[fit, checks]], global, zh }, a character a cell as in plan-list.js fitTable. */
function channelTable(facts) {
  const codes = [], known = new Map(), cache = new Map(), cells = { global: '', zh: '' };
  for (const viewers of FIT_SIZES) for (let start = 0; start < 24; start++) for (let end = 1; end <= 24; end++) {
    const channel = { viewers, start, end }, fit = end === start ? null : fitGame(facts, channel, cache);
    for (const region of REGIONS) {
      if (!fit) { cells[region] += cells[region].at(-1); continue; }
      const cell = [fit[region], checkCodes(fitChecks(facts, channel, region))], key = JSON.stringify(cell);
      if (!known.has(key)) { known.set(key, String.fromCharCode(48 + codes.length)); codes.push(cell); }
      cells[region] += known.get(key);
    }
  }
  return { codes, ...Object.fromEntries(REGIONS.map(region => [region, [...cells[region]].every(cell => cell === cells[region][0]) ? cells[region][0] : cells[region]])) };
}

/** 接下來會怎樣: the same-age comparison, the lines, the windows ahead, and why there is nothing. */
function nextResult(launch, days) {
  const { peer, forecast, laterForecast, peaks } = launch, test = forecast?.backtest;
  const reason = launch.latest?.index > 20 ? 'old' : launch.basis === 'no_first_day' ? 'no_first_day'
    : ['first', 'prelaunch'].includes(launch.stage) ? 'soon' : launch.first !== undefined && launch.first < LAUNCH_RULES.firstDay ? 'small' : 'none';
  return {
    peer: peer ? { verdict: peer.verdict, day: peer.day, ratio: peer.ratio } : null,
    lines: [launchFlagText(launch.darkHorse), launchPeakText(peaks)?.text].filter(Boolean),
    windows: [forecast, laterForecast].filter(Boolean).map(({ from, median, low, high }) => ({ from, median, low, high })),
    base: Object.fromEntries(REGIONS.map(region => [region, forecastBase(days[region], region)])),
    reason, ...(test?.launches ? { checked: { launches: test.launches, miss: test.median_miss, within: test.within_range } } : {}),
  };
}

/** A region's whole cooldown record as 熱度退潮時間點 shows it (cooldown.js), from the real time. */
export function cooldownResult(rows, region, now = Date.now()) {
  const data = analyzeCooldown(rows, { region, now }), { peakCooldown: own, candidate, pendingRecheck, latest } = data;
  const event = ({ candidateAt, confirmedAt, recoveryAt, recoveryConfirmedAt, interruptedAt, reconfirmations }) =>
    ({ candidateAt, confirmedAt, recoveryAt, recoveryConfirmedAt, interruptedAt, reconfirmations });
  const today = data.days.at(-1), hot = today && !today.isClosed && data.settings.minimumHits && today.thresholdHits >= data.settings.minimumHits;
  return {
    status: data.status, verdict: cooldownVerdict(data), popular: Boolean(data.popularAt), hot: Boolean(hot),
    days: data.days.map(day => ({ date: day.date, median: day.median, ...(region === 'zh' ? { busy: day.fourthHighestViewers } : {}), valid: day.validHours, missing: day.missingHours,
      closed: day.isClosed, complete: day.complete, below: day.belowThreshold,
      ...(day.unconfirmed ? { unconfirmed: true } : {}), ...(day.status === 'not_popular' ? { unpopular: true } : {}) })),
    episodes: data.episodes.map(event), candidate: candidate && { ...event(candidate), days: candidate.days },
    low: pendingRecheck?.days ?? latest.lowDays ?? candidate?.days ?? 0, recheck: Boolean(pendingRecheck),
    decline: data.relativeDecline, coverage: data.coverage, firstHour: data.firstHour, lastHour: data.lastHour,
    own: own && { status: own.peak && own.peak.median >= own.minPeak ? own.status : 'small', lowDays: own.lowDays, peak: own.peak && { date: own.peak.date, median: own.peak.median } },
  };
}

/**
 * One game's file. `now` is when the verdicts are asked (the hour of today's
 * list, or just after the last record of a game no longer followed), `at` the
 * real time, for the cooldown's record. `releaseTimes` are the stores' times
 * (launch-model.js storeTimes), `earlyAt` early play's opening, `offers` what its stores have before the launch (plan-list.js launchTimes) and `model` the forecast's ratios.
 */
export function gameResult({ id, record, index, chunks, now, at = now, releaseTimes = null, earlyAt = null, offers = null, model = null }) {
  const full = fullSeriesRows(index, chunks, id), date = dayOf(now), rows = Object.fromEntries(REGIONS.map(region => [region, projectRows(full, region)]));
  // Early play is read around a launch still ahead or just past.
  const early = dateStart(currentLaunch(record, now)?.date) + 2 * DAY > now ? earlyAt : null;
  // Launch advice, dark-horse labels and the forecast always read worldwide viewers.
  const anchor = launchAnchor(record, rows.global, now, releaseTimes, early), startAt = anchor?.startAt ?? null, launchAt = heatStart(anchor);
  // 中文區's night after a launch or early play's opening needs one hot hour (stream-heat-model.js chineseNight).
  const starts = [anchor?.launchAt, early].filter(Number.isFinite);
  const days = { global: analyzeStreamHeat(rows.global, { game: record, region: 'global', date, now, launchAt }),
    zh: analyzeStreamHeat(rows.zh, { game: record, region: 'zh', date, now, launchAt, starts }) };
  const latest = days.global.outlook.latest;
  const launch = { ...launchAdvice({ days: launchDays(rows.global, startAt, now), releaseAt: startAt, now, rows: rows.global, times: releaseTimes, kind: anchor?.kind,
    fallback: latest ? { date: latest.date, median: latest.median } : null }),
  peaks: launchPeaks(rows.global, record, now), anchor, forecast: launchForecast(rows.global, startAt, now, model),
  laterForecast: launchForecast(rows.global, startAt, now, model, { later: true }) };
  // The launch day's Chinese hours, for its verdict and tile.
  if (launch.stage === 'first') launch.zhEarly = earlyCall(rows.zh, startAt, now, launch.early?.since);
  launch.transition = launchTransition(launch, rows, days, now);
  // Streamed before the launch (提前試玩): the list's conclusion here too.
  // What can be streamed before the launch, whether anyone does yet or not.
  const door = launch.stage === 'prelaunch' ? playableNow(offers, anchor?.launchAt, now) : null;
  const activity = door && prereleaseActivity(rows.global, rows.zh, now);
  if (activity) launch.pre = { ...activity, door };
  const verdicts = regionVerdicts(days, launch, rows.zh, now);
  const fit = fitFacts({ verdicts, launch, days, asOf: now, pre: launch.pre }, full, rows.zh);
  return {
    schema_version: VERDICT_SCHEMA, game_id: id, now, index_generated_at: index.generated_at,
    anchor: anchor && { kind: anchor.kind, launchAt: anchor.launchAt, startAt }, heatAt: launchAt, door,
    pre: launch.pre ? verdicts : null, silent: fit.silent, fit: channelTable(fit), hours: packFacts(fit),
    watched: fit.watched, narrow: !fit.broad, age: fit.age,
    days: Object.fromEntries(REGIONS.map(region => [region, closedDays(days[region], region).map(({ date: day, value }) => [day, value])])),
    cooledOn: Object.fromEntries(REGIONS.map(region => [region, days[region].outlook.signal === 'cooled' ? days[region].outlook.confirmedOn : null])),
    tiles: Object.fromEntries(REGIONS.map(region => [region, hoursTile(launch, days, region, rows[region], now)])),
    next: nextResult(launch, days),
    cooldown: Object.fromEntries(REGIONS.map(region => [region, cooldownResult(rows[region], region, at)])),
  };
}

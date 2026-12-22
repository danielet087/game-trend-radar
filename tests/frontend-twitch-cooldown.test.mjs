import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeCooldown, cooldownVerdict } from '../src/features/twitch/cooldown-model.js';
import { cooldownPresentation, releaseDayIndex } from '../src/features/twitch/cooldown.js';
import { cooldownResult } from '../src/features/twitch/game-result.js';
import { cooldownRecord } from '../src/features/twitch/verdict-file.js';

// Taipei 2026-10-01 00:00. Tests freeze the clock instead of depending on today.
const HOUR = 3600000, start = Date.parse('2026-09-30T16:00:00Z');
const hour = n => new Date(start + n * HOUR).toISOString().replace('.000Z', 'Z');
const rows = values => values.map((viewer_count, n) => ({ hour: hour(n), status: 'observed', viewer_count }));
const sequence = (...segments) => segments.flatMap(([length, value]) => Array(length).fill(value));
const analyze = (data, now = start + 1000 * HOUR) => analyzeCooldown(data, { now });
// A full earlier popular day establishes eligibility for cooldown-specific tests.
const analyzeEstablished = (data, now) => analyze([
  ...Array.from({ length: 24 }, (_, n) => ({ hour: hour(n - 24), status: 'observed', viewer_count: 10000 })), ...data,
], now);
// What the page is given of a record, as published and read back.
const shown = (data, region, now) => cooldownRecord({ cooldown: { [region]: JSON.parse(JSON.stringify(cooldownResult(data, region, now))) } }, region, data);
const daily = (...values) => rows(values.flatMap(value => Array(24).fill(value)));
const omitDayHours = (data, day, missing) => data.filter(row => {
  const n = (Date.parse(row.hour) - start) / HOUR;
  return n < day * 24 || n >= day * 24 + missing;
});

test('中文區 counts nights from 08:00, and its heat counts once confirmed: two hot nights or many channels', () => {
  // Nights from 2026-10-01 08:00 Taipei (the owner, 2026-12-02 23:12–12-03 00:22).
  const first = Date.parse('2026-10-01T00:00:00Z'), at = n => new Date(first + n * HOUR).toISOString().replace('.000Z', 'Z');
  const nights = (...values) => values.flatMap((value, n) => Array.from({ length: 24 }, (_, h) => ({ hour: at(n * 24 + h), status: 'observed', viewer_count: value })));
  const now = first + 9 * 24 * HOUR, zh = data => analyzeCooldown(data, { now, region: 'zh' });
  const data = nights(99, 100, 100, 99, 99, 99);
  assert.equal(analyze(data, now).popularAt, null);
  const chinese = zh(data);
  assert.deepEqual([chinese.settings.threshold, chinese.settings.dayStartHour], [100, 8]);
  assert.deepEqual([chinese.days[1].date, chinese.days[1].startAt, chinese.days[1].endAt], ['2026-10-02', at(24), at(48)]);
  // The first hot night is not confirmed; the second, after it, is.
  assert.deepEqual(chinese.days.slice(1, 3).map(day => [day.unconfirmed ?? false, day.confirmed]), [[true, false], [false, true]]);
  assert.equal(chinese.popularAt, at(48));
  assert.equal(chinese.status, 'cooled');
  assert.equal(chinese.episodes[0].candidateAt, at(72));
  assert.equal(chinese.episodes[0].confirmedAt, at(144));
  // One hot night alone is never popular, and never ends a cooldown; two in a row do.
  assert.equal(zh(nights(99, 100, 99, 99, 99)).status, 'not_popular');
  assert.equal(zh(nights(99, 100, 100, 99, 99, 99, 100)).status, 'cooled');
  const recovered = zh(nights(99, 100, 100, 99, 99, 99, 100, 100));
  assert.equal(recovered.status, 'recovered');
  assert.equal(cooldownPresentation(shown(nights(99, 100, 100, 99, 99, 99, 100, 100), 'zh', now)).label, '又確認有熱度');
  // Many channels confirm a first night: two hot hours on 15 channels, no channel with 80% of the viewers.
  const wide = nights(99, 100).map((row, n) => n >= 24 ? { ...row, streamer_count: 20, largest_stream_viewer_count: 30 } : row);
  assert.deepEqual([zh(wide).days[1].breadth, zh(wide).popularAt], ['broad', at(24)]);
  const carried = wide.map(row => row.streamer_count ? { ...row, largest_stream_viewer_count: 90 } : row);
  assert.deepEqual([zh(carried).days[1].breadth, zh(carried).popularAt], ['one', null]);
  assert.equal(zh(nights(99, 99, 99, 99)).status, 'not_popular');
});

test('relative decline records first inclusive 25/50/75 percent milestones without declaring cooldown', () => {
  const result = analyze(daily(100000, 80000, 75000, 50000, 25000, 90000, 20000));
  assert.equal(result.status, 'watching'); assert.equal(result.episodes.length, 0);
  assert.equal(result.relativeDecline.peak.median, 100000);
  assert.deepEqual(result.relativeDecline.milestones.map(item => [item.percent, item.thresholdValue, item.date, item.daysFromPeak, item.observedAt]), [
    [25, 75000, '2026-10-03', 2, hour(72)], [50, 50000, '2026-10-04', 3, hour(96)], [75, 25000, '2026-10-05', 4, hour(120)],
  ]);
});

test('relative milestones exclude incomplete and open days and do not infer missing crossings', () => {
  const data = omitDayHours(daily(100000, 10000, 50000, 1000), 1, 13);
  const result = analyze(data, start + 95 * HOUR);
  assert.deepEqual(result.relativeDecline.milestones.map(item => item.date), ['2026-10-03', '2026-10-03', null]);
  assert.equal(result.relativeDecline.milestones[0].observedAt, hour(72));
  const tolerated = analyze(omitDayHours(daily(100000, 75000), 1, 12));
  assert.equal(tolerated.relativeDecline.milestones[0].date, '2026-10-02');
});

test('relative history rebases after a new high while fixed cooldown events remain unchanged', () => {
  const result = analyze(daily(10000, 1000, 1000, 1000, 20000, 15000, 10000, 5000));
  assert.equal(result.episodes[0].candidateAt, hour(24));
  assert.equal(result.episodes[0].confirmedAt, hour(96));
  assert.equal(result.relativeDecline.peak.date, '2026-10-05');
  assert.deepEqual(result.relativeDecline.milestones.map(item => item.date), ['2026-10-06', '2026-10-07', '2026-10-08']);
  assert.deepEqual(result.relativeDecline.milestones.map(item => item.daysFromPeak), [1, 2, 3]);
  assert.equal(analyze(daily(10000, 10000, 75000)).relativeDecline.milestones[0].date, null);
});

test('a new high resets all relative milestone dates and elapsed days until new crossings occur', () => {
  const data = daily(100000, 75000, 50000, 25000, 200000, 180000, 150000, 100000, 50000);
  const before = analyze(data, start + 96 * HOUR).relativeDecline;
  assert.equal(before.peak.date, '2026-10-01');
  assert.deepEqual(before.milestones.map(item => item.daysFromPeak), [1, 2, 3]);
  const reset = analyze(data, start + 120 * HOUR).relativeDecline;
  assert.equal(reset.peak.date, '2026-10-05');
  assert.deepEqual(reset.milestones.map(item => item.thresholdValue), [150000, 100000, 50000]);
  assert.ok(reset.milestones.every(item => item.date === null && item.daysFromPeak === null));
  const after = analyze(data).relativeDecline;
  assert.deepEqual(after.milestones.map(item => item.daysFromPeak), [2, 3, 4]);
  assert.deepEqual(after.milestones.map(item => item.date), ['2026-10-07', '2026-10-08', '2026-10-09']);
});

test('elapsed days start at the peak calendar date, include missing days, and do not reset for a tied high', () => {
  const data = omitDayHours(daily(40000, 100000, 100000, 1000, 75000, 50000, 25000), 3, 24);
  const result = analyze(data).relativeDecline;
  assert.equal(result.peak.date, '2026-10-02');
  assert.equal(releaseDayIndex(result.peak.startAt, '2026-10-01'), 1);
  assert.deepEqual(result.milestones.map(item => item.daysFromPeak), [3, 4, 5]);
  assert.equal(result.milestones[0].date, '2026-10-05');
  // The statistic becomes available at the following midnight, not an extra elapsed day.
  assert.equal(result.milestones[0].observedAt, hour(120));
});

test('zero or missing peak has no relative milestones; a real zero after a positive peak reaches all levels', () => {
  for (const data of [[], daily(0, 0, 0)]) {
    assert.ok(analyze(data).relativeDecline.milestones.every(item => item.date === null && item.thresholdValue === null));
  }
  assert.deepEqual(analyze(daily(10000, 0)).relativeDecline.milestones.map(item => item.date), Array(3).fill('2026-10-02'));
});

test('three low Taipei days confirm at the third day end, distinct from the start date', () => {
  const result = analyze(daily(10000, 2999, 2999, 2999));
  assert.equal(result.status, 'cooled'); assert.equal(result.episodes.length, 1);
  const event = result.episodes[0];
  assert.equal(event.candidateAt, hour(24)); assert.equal(event.confirmedAt, hour(96));
  assert.equal(event.thresholdValue, 3000); assert.equal(event.days, 3);
  assert.equal(result.latest.median, 2999); assert.equal(result.latest.lowDays, 3);
  assert.equal(result.latest.day, '2026-10-04'); assert.equal(result.candidate, null);
  assert.equal(result.days[0].date, '2026-10-01'); assert.equal(result.days[0].startAt, hour(0));
  assert.equal(result.days[0].endAt, hour(24));
  assert.deepEqual(result.settings, { threshold: 3000, confirmDays: 3, timeZone: 'Asia/Taipei', maxMissingHours: 12, minValidHours: 12, dayStartHour: 0 });
});

test('never-popular games remain not popular and never accumulate cooldown days', () => {
  for (const length of [1, 2, 3, 10]) {
    const result = analyze(daily(...Array(length).fill(1000)));
    assert.equal(result.status, 'not_popular'); assert.equal(result.episodes.length, 0);
    assert.equal(result.candidate, null); assert.equal(result.latest.lowDays, 0);
    assert.equal(result.popularAt, null);
    assert.ok(result.days.every(day => day.lowDays === 0));
  }
});

test('a later breakout enables cooldown prospectively and does not count earlier low days', () => {
  const data = daily(1000, 1000, 1000, 5000, 2000, 2000, 2000);
  const before = analyze(data, start + 72 * HOUR);
  assert.equal(before.status, 'not_popular'); assert.equal(before.latest.lowDays, 0);
  const breakout = analyze(data, start + 96 * HOUR);
  assert.equal(breakout.status, 'watching'); assert.equal(breakout.popularAt, hour(72));
  const pending = analyze(data, start + 144 * HOUR);
  assert.equal(pending.status, 'suspected'); assert.equal(pending.latest.lowDays, 2);
  assert.equal(pending.episodes.length, 0); assert.equal(pending.candidate.candidateAt, hour(96));
  const cooled = analyze(data);
  assert.equal(cooled.status, 'cooled'); assert.equal(cooled.episodes.length, 1);
  assert.equal(cooled.episodes[0].candidateAt, hour(96)); assert.equal(cooled.episodes[0].confirmedAt, hour(168));
});

test('an hourly spike, incomplete high day or open high day cannot establish popularity', () => {
  const spike = daily(1000, 1000, 1000, 1000); spike[24].viewer_count = 100000;
  const result = analyze(spike);
  assert.equal(result.status, 'not_popular'); assert.equal(result.popularAt, null);
  assert.equal(result.latest.lowDays, 0);
  const incomplete = analyze(omitDayHours(daily(1000, 5000, 1000, 1000, 1000), 1, 13));
  assert.equal(incomplete.status, 'not_popular'); assert.equal(incomplete.popularAt, null);
  const open = analyze(daily(1000, 5000), start + 47 * HOUR);
  assert.equal(open.status, 'not_popular'); assert.equal(open.popularAt, null);
});

test('exactly 3000 establishes the threshold and missing days do not erase earlier eligibility', () => {
  const data = omitDayHours(daily(3000, 1000, 1000, 1000, 1000), 1, 13);
  const result = analyze(data);
  assert.equal(result.popularAt, hour(0)); assert.equal(result.status, 'cooled');
  assert.equal(result.episodes[0].candidateAt, hour(48));
  assert.equal(result.episodes[0].confirmedAt, hour(120));
});

test('exactly 3000 breaks a low run and begins no decline of its own', () => {
  const result = analyze(daily(2999, 2999, 3000, 2999, 2999));
  assert.equal(result.status, 'suspected'); assert.equal(result.episodes.length, 0);
  assert.equal(result.candidate.candidateAt, hour(72)); assert.equal(result.latest.lowDays, 2);
  assert.equal(result.days[2].belowThreshold, false); assert.equal(result.days[2].lowDays, 0);
  assert.equal(analyze(daily(3000, 3000, 3000)).status, 'watching');
});

test('falling from 100000 to 50000 never satisfies the fixed audience rule', () => {
  const result = analyze(daily(100000, 100000, 50000, 50000, 50000, 50000));
  assert.equal(result.status, 'watching'); assert.equal(result.episodes.length, 0);
  assert.equal(result.latest.median, 50000); assert.equal(result.candidate, null);
});

test('up to twelve missing hourly observations per closed day do not reset the run', () => {
  for (const missing of [0, 1, 11, 12]) {
    const result = analyzeEstablished(omitDayHours(daily(2000, 2000, 2000), 1, missing));
    assert.equal(result.status, 'cooled', `missing ${missing}`);
    assert.equal(result.episodes[0].candidateAt, hour(0));
    assert.equal(result.episodes[0].confirmedAt, hour(72));
    assert.equal(result.days[2].validHours, 24 - missing);
    assert.equal(result.days[2].missingHours, missing);
    assert.equal(result.days[2].median, 2000); assert.equal(result.days[2].complete, true);
  }
});

test('thirteen missing hours reset the run instead of joining nonconsecutive valid days', () => {
  const result = analyzeEstablished(omitDayHours(daily(2000, 2000, 2000, 2000, 2000), 2, 13));
  assert.equal(result.status, 'suspected'); assert.equal(result.episodes.length, 0);
  assert.equal(result.days[3].validHours, 11); assert.equal(result.days[3].median, null);
  assert.equal(result.days[3].complete, false); assert.equal(result.days[3].status, 'gap');
  assert.equal(result.candidate.candidateAt, hour(72)); assert.equal(result.latest.lowDays, 2);
});

test('a wholly omitted day is an explicit gap and is not replaced with zero', () => {
  const result = analyzeEstablished(omitDayHours(daily(1000, 1000, 1000, 1000, 1000), 2, 24));
  assert.equal(result.days.length, 6); assert.equal(result.days[3].median, null);
  assert.equal(result.days[3].missingHours, 24); assert.equal(result.episodes.length, 0);
  assert.equal(result.candidate.candidateAt, hour(72));
});

test('invalid and missing statuses share the same twelve-hour tolerance', () => {
  for (const status of ['missing', 'absent']) {
    const data = daily(1000, 1000, 1000);
    for (let n = 24; n < 36; n++) data[n].status = status;
    const allowed = analyzeEstablished(data);
    assert.equal(allowed.status, 'cooled'); assert.equal(allowed.points[48].raw, null);
    data[36].status = status;
    const interrupted = analyzeEstablished(data);
    assert.equal(interrupted.status, 'suspected'); assert.equal(interrupted.episodes.length, 0);
    assert.equal(interrupted.latest.lowDays, 1);
  }
});

test('medians use observed values only, with correct odd and even sample sizes', () => {
  // Twelve true observations at 4000 must not become a median of 2000 by padding.
  const padded = analyze(omitDayHours(daily(4000, 4000, 4000), 1, 12));
  assert.equal(padded.days[1].median, 4000); assert.equal(padded.days[1].belowThreshold, false);
  const even = analyze(rows(sequence([12, 0], [12, 6000])));
  assert.equal(even.latest.median, 3000); assert.equal(even.status, 'watching');
  const odd = analyze(rows(sequence([6, 0], [1, 2000], [6, 9000])));
  assert.equal(odd.latest.median, 2000); assert.equal(odd.days[0].validHours, 13);
  assert.equal(odd.status, 'not_popular');
});

test('an unfinished day cannot confirm even when all 24 hourly slots exist', () => {
  const data = daily(1000, 1000, 1000);
  const before = analyzeEstablished(data, start + 71.5 * HOUR);
  assert.equal(before.status, 'suspected'); assert.equal(before.episodes.length, 0);
  assert.equal(before.latest.lowDays, 2); assert.equal(before.latest.day, '2026-10-02');
  assert.equal(before.days[3].isClosed, false); assert.equal(before.days[3].complete, false);
  assert.equal(before.days[3].validHours, 24); assert.equal(before.days[3].median, null);
  const after = analyzeEstablished(data, start + 72 * HOUR);
  assert.equal(after.status, 'cooled'); assert.equal(after.episodes[0].confirmedAt, hour(72));
});

test('an open day does not reset the established run or provide early evidence of recovery', () => {
  const data = daily(1000, 1000, 1000, 3000);
  const before = analyzeEstablished(data, start + 73 * HOUR);
  assert.equal(before.status, 'cooled'); assert.equal(before.latest.lowDays, 3);
  assert.equal(before.episodes[0].recoveryAt, null); assert.equal(before.days.at(-1).status, 'open');
  const after = analyzeEstablished(data, start + 96 * HOUR);
  assert.equal(after.status, 'recovered'); assert.equal(after.episodes[0].recoveryAt, hour(72));
  assert.equal(after.episodes[0].recoveryConfirmedAt, hour(96));
});

test('a gap preserves the earlier confirmed event but requires three fresh low days', () => {
  const data = omitDayHours(daily(1000, 1000, 1000, 1000, 1000, 1000, 1000), 3, 13);
  const atGap = analyzeEstablished(data.filter(row => Date.parse(row.hour) < start + 96 * HOUR));
  assert.equal(atGap.status, 'gap'); assert.equal(atGap.episodes.length, 1);
  assert.equal(atGap.episodes[0].interruptedAt, hour(72)); assert.equal(atGap.episodes[0].recoveryAt, null);
  assert.equal(atGap.pendingRecheck.days, 0); assert.equal(atGap.pendingRecheck.startedAt, null);
  const pending = analyzeEstablished(data.filter(row => Date.parse(row.hour) < start + 144 * HOUR));
  assert.equal(pending.status, 'suspected'); assert.equal(pending.candidate, null);
  assert.equal(pending.pendingRecheck.startedAt, hour(96)); assert.equal(pending.pendingRecheck.days, 2);
  const result = analyzeEstablished(data);
  assert.equal(result.status, 'cooled'); assert.equal(result.episodes.length, 1);
  assert.equal(result.episodes[0].candidateAt, hour(0)); assert.equal(result.episodes[0].confirmedAt, hour(72));
  assert.deepEqual(result.episodes[0].reconfirmations, [{ startedAt: hour(96), confirmedAt: hour(168) }]);
  assert.equal(result.pendingRecheck, null);
});

test('a tolerated gap after confirmation keeps the original episode active', () => {
  const result = analyzeEstablished(omitDayHours(daily(1000, 1000, 1000, 1000), 3, 12));
  assert.equal(result.status, 'cooled'); assert.equal(result.episodes.length, 1);
  assert.equal(result.episodes[0].interruptedAt, null); assert.equal(result.latest.lowDays, 4);
});

test('a completed day at 3000 resolves an episode, including after a gap, then a new wave starts afresh', () => {
  const data = omitDayHours(daily(1000, 1000, 1000, 1000, 3000, 1000, 1000, 1000), 3, 13);
  const recovered = analyzeEstablished(data.filter(row => Date.parse(row.hour) < start + 120 * HOUR));
  assert.equal(recovered.status, 'recovered'); assert.equal(recovered.pendingRecheck, null);
  assert.equal(recovered.episodes[0].recoveryAt, hour(96));
  assert.equal(recovered.episodes[0].recoveryConfirmedAt, hour(120));
  const result = analyzeEstablished(data);
  assert.equal(result.episodes.length, 2); assert.equal(result.status, 'cooled');
  assert.equal(result.episodes[1].candidateAt, hour(120)); assert.equal(result.episodes[1].confirmedAt, hour(192));
});

test('future peaks do not rewrite the beginning or confirmation of an earlier event', () => {
  const before = analyzeEstablished(daily(1000, 1000, 1000)).episodes[0];
  const after = analyzeEstablished(daily(1000, 1000, 1000, 100000, 100000)).episodes[0];
  for (const key of ['candidateAt', 'confirmedAt', 'thresholdValue']) assert.equal(after[key], before[key]);
});

test('zero is a real observation and can confirm three days below the fixed threshold', () => {
  const result = analyzeEstablished(daily(0, 0, 0));
  assert.equal(result.status, 'cooled'); assert.equal(result.coverage.valid, 96);
  assert.equal(result.latest.median, 0); assert.equal(result.episodes.length, 1);
});

test('end of tracking does not invent days beyond the saved record or turn a large game cold', () => {
  const result = analyze(daily(50000, 50000, 50000));
  assert.equal(result.days.length, 3); assert.equal(result.status, 'watching');
  assert.equal(result.firstHour, hour(0)); assert.equal(result.lastHour, hour(71));
  const short = analyze(rows(Array(11).fill(1000)));
  assert.equal(short.days.length, 1); assert.equal(short.status, 'insufficient');
  assert.equal(short.latest.median, null);
});

test('future timestamps are ignored rather than completing a three-day window', () => {
  const result = analyzeEstablished(daily(1000, 1000, 1000), start + 48 * HOUR);
  assert.equal(result.points.length, 73); assert.equal(result.days[3].validHours, 1);
  assert.equal(result.episodes.length, 0); assert.equal(result.latest.lowDays, 2);
});

test('duplicate hourly timestamps do not add coverage, timezone aliases share one slot, and input stays unchanged', () => {
  const data = rows(Array(11).fill(1000));
  data.push({ hour: '2026-10-01T00:00:00+08:00', status: 'observed', viewer_count: 500 });
  const snapshot = JSON.stringify(data), result = analyze([...data].reverse().reverse());
  assert.equal(JSON.stringify(data), snapshot); assert.equal(result.points.length, 11);
  assert.equal(result.points[0].raw, 500); assert.equal(result.days[0].validHours, 11);
  assert.equal(result.status, 'insufficient');
});

test('invalid values are missing evidence and invalid or fractional-hour timestamps are ignored', () => {
  const data = rows(Array(24).fill(1000));
  for (const [n, value] of [-1, '100', NaN, Infinity, null, undefined].entries()) data[n].viewer_count = value;
  data.push({ hour: 'invalid', status: 'observed', viewer_count: 1000 },
    { hour: '2026-10-01T00:30:00Z', status: 'observed', viewer_count: 1000 });
  const result = analyze(data);
  assert.equal(result.coverage.valid, 18); assert.equal(result.coverage.total, 24);
  assert.equal(result.days[0].missingHours, 6); assert.equal(result.latest.median, 1000);
  assert.equal(analyze([]).status, 'insufficient'); assert.equal(analyze(null).latest.hour, null);
  assert.equal(analyze([]).days.length, 0);
});

test('release day zero uses Taiwan calendar dates, including pre-release and uncertain dates', () => {
  assert.equal(releaseDayIndex('2026-09-30T16:00:00Z', '2026-10-01'), 0);
  assert.equal(releaseDayIndex('2026-10-01T15:59:00Z', '2026-10-01'), 0);
  assert.equal(releaseDayIndex('2026-10-01T16:00:00Z', '2026-10-01'), 1);
  assert.equal(releaseDayIndex('2026-10-08T04:00:00Z', '2026-10-01'), 7);
  assert.equal(releaseDayIndex('2026-09-30T04:00:00Z', '2026-10-01'), -1);
  assert.equal(releaseDayIndex('2026-10-01T00:00:00Z', '2026-02-30'), null);
  assert.equal(releaseDayIndex('invalid', '2026-10-01'), null);
  assert.equal(releaseDayIndex('2026-10-01T00:00:00Z', undefined), null);
});




test('worldwide, three days below a quarter of the own peak cool a game that never reached 3,000', () => {
  const now = start + 10 * 24 * HOUR;
  const data = analyze(daily(800, 1200, 600, 250, 200, 150, 400, 100), now);
  assert.equal(data.status, 'not_popular');
  assert.deepEqual(data.days.slice(0, 8).map(day => day.peakStatus),
    ['watching', 'watching', 'watching', 'suspected', 'suspected', 'cooled', 'recovered', 'suspected']);
  const [episode] = data.peakCooldown.episodes;
  assert.equal(episode.candidateAt, hour(72));
  assert.equal(episode.confirmedAt, hour(144));
  assert.equal(episode.recoveryAt, hour(144));
  assert.equal(episode.peak, 1200);
  assert.equal(data.peakCooldown.thresholdValue, 300);
  // Exactly a quarter of the peak is not below it.
  assert.deepEqual(cooldownVerdict(analyze(daily(1200, 300, 300, 300), now)), { status: 'not_popular', basis: 'threshold' });
  const cooled = analyze(daily(800, 1200, 600, 250, 200, 150), now);
  assert.deepEqual(cooldownVerdict(cooled), { status: 'cooled', basis: 'peak' });
  const presentation = cooldownPresentation(shown(daily(800, 1200, 600, 250, 200, 150), 'global', now));
  assert.equal(presentation.status, 'cooled');
  assert.equal(presentation.basis, 'peak');
  assert.equal(presentation.label, '已退燒（比自己的高峰少很多）');
});

test('the own-peak rule needs a 300-viewer peak, three judgeable days in a row, and stays out of the Chinese region', () => {
  const now = start + 10 * 24 * HOUR;
  assert.equal(analyze(daily(299, 10, 10, 10, 10), now).peakCooldown.status, 'inactive');
  const gap = omitDayHours(daily(1200, 200, 200, 200, 200), 2, 13);
  const interrupted = analyze(gap, now);
  assert.equal(interrupted.days[2].peakStatus, 'gap');
  assert.equal(interrupted.peakCooldown.status, 'suspected');
  assert.equal(interrupted.peakCooldown.lowDays, 2);
  assert.equal(analyzeCooldown(daily(1200, 200, 200, 200, 200), { now, region: 'zh' }).peakCooldown, null);
});

test('a big game cools on its own peak while still above 3,000; the fixed rule keeps its own basis', () => {
  const now = start + 10 * 24 * HOUR;
  const big = analyze(daily(50000, 30000, 12000, 11000, 10000), now);
  assert.equal(big.status, 'watching');
  assert.deepEqual(cooldownVerdict(big), { status: 'cooled', basis: 'peak' });
  const both = analyzeEstablished(daily(2000, 2000, 2000), now);
  assert.equal(both.status, 'cooled');
  assert.equal(both.peakCooldown.status, 'cooled');
  assert.deepEqual(cooldownVerdict(both), { status: 'cooled', basis: 'threshold' });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateStart } from '../src/features/twitch/series.js';
import { EARLY_RULES, LAUNCH_RULES, earlyCall, launchAdvice, launchDays, launchInstant, steamAppOf } from '../src/features/twitch/launch-model.js';
import { launchFlagShort, launchFlagText } from '../src/features/twitch/launch-advice.js';
import { globalVerdict } from '../src/features/twitch/trend-verdict.js';
import { analyzeStreamHeat } from '../src/features/twitch/stream-heat-model.js';

const HOUR = 3600000, DAY = 24 * HOUR;
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
const release = Date.parse('2026-11-05T01:00:00+08:00');
// One observed row per hour from the release instant; `daily[k]` viewers on day k (0-based).
const series = (daily, { start = release, channels = () => 10, skip = () => false } = {}) => daily.flatMap((viewers, day) =>
  Array.from({ length: 24 }, (_, hour) => {
    const at = start + day * DAY + hour * HOUR;
    return { hour: iso(at), generated_at: iso(at + 600000), status: skip(day, hour) ? 'missing' : 'observed',
      viewer_count: viewers, streamer_count: channels(day) };
  }));
const advise = (daily, days = daily.length, options = {}) => {
  const now = release + days * DAY;
  return launchAdvice({ days: launchDays(series(daily, options), release, now), releaseAt: release, now });
};

test('the release instant uses Steam time to the hour near the Taiwan date, otherwise Taiwan midnight', () => {
  const reference = { date: '2026-11-05', precision: 'day', steam_appid: '4262460' };
  assert.equal(iso(launchInstant(reference, '2026-11-04T17:42:10Z')), '2026-11-04T17:00:00Z');
  assert.equal(launchInstant(reference, '2026-11-08T17:00:00Z'), dateStart('2026-11-05'));
  assert.equal(launchInstant(reference, null), dateStart('2026-11-05'));
  assert.equal(launchInstant({ date: '2026-11', precision: 'month' }, null), null);
  // Several times (Steam's and a console version's, 2026-12-06): the earliest within the 36 hours.
  const titan = { date: '2026-12-10', precision: 'day' };
  assert.equal(iso(launchInstant(titan, ['2026-12-10T01:00:00Z', '2026-12-09T16:00:00Z'])), '2026-12-09T16:00:00Z');
  assert.equal(iso(launchInstant(titan, ['2026-12-10T01:00:00Z', '2026-12-01T16:00:00Z'])), '2026-12-10T01:00:00Z');
  assert.equal(iso(launchInstant(titan, ['2026-12-10T01:00:00Z'])), '2026-12-10T01:00:00Z');
  assert.equal(launchInstant(titan, []), dateStart('2026-12-10'));
  // An Early Access start counts from when it really started, not Steam's planned time; other launches don't (2026-12-22).
  const times = { steam: '2026-12-10T09:00:00Z', console: null, started: '2026-12-10T04:12:00Z' };
  assert.equal(iso(launchInstant({ ...titan, kind: 'early_access' }, times)), '2026-12-10T04:00:00Z');
  assert.equal(iso(launchInstant({ ...titan, kind: 'full_release' }, times)), '2026-12-10T09:00:00Z');
  assert.equal(iso(launchInstant({ ...titan, kind: 'early_access' }, { ...times, started: '2025-12-10T04:12:00Z' })), '2026-12-10T09:00:00Z');
  assert.equal(steamAppOf({ release_reference: reference }), '4262460');
  assert.equal(steamAppOf({ admission_sources: ['twitch_new', 'steam:88001'] }), '88001');
  assert.equal(steamAppOf({}), null);
});

test('launch days need 12 observed hours and ignore anything published after the as-of time', () => {
  const rows = series([500, 300, 200], { skip: (day, hour) => day === 1 && hour < 13, channels: day => 10 + day });
  const days = launchDays(rows, release, release + 3 * DAY);
  assert.deepEqual(days.map(day => day.median), [500, null, 200]);
  assert.deepEqual(days.map(day => day.validHours), [24, 11, 24]);
  assert.deepEqual(days.map(day => day.channels), [10, null, 12]);
  assert.deepEqual(launchDays(rows, release, release + 2 * DAY - 1).map(day => day.index), [0]);
  const late = rows.map(row => ({ ...row, generated_at: iso(release + 9 * DAY) }));
  assert.deepEqual(launchDays(late, release, release + 3 * DAY).map(day => day.median), [null, null, null]);
});

test('small games pass two gates: 300 in the first 24 hours, then 200 on the latest whole day', () => {
  assert.equal(launchAdvice({ days: [], releaseAt: release, now: release - HOUR }).stage, 'prelaunch');
  assert.equal(launchAdvice({ days: [], releaseAt: release, now: release + HOUR }).stage, 'first');
  assert.deepEqual([advise([299, 900, 900]).stage, advise([299, 900, 900]).basis], ['skip', 'first_day']);
  assert.equal(advise([300, 250], 2).stage, 'wait');
  const holding = advise([400, 300, 250]);
  assert.deepEqual([holding.stage, holding.trend, holding.latest.index, holding.latest.median], ['trial', 'holding', 2, 250]);
  assert.equal(advise([1000, 600, 300]).trend, 'fading');
  const dropped = advise([1000, 600, 300, 150]);
  assert.deepEqual([dropped.stage, dropped.basis, dropped.latest.median], ['skip', 'latest_day', 150]);
  // A missing latest day falls back to the last whole one.
  assert.equal(advise([1000, 600, 300, 150], 4, { skip: day => day === 3 }).latest.median, 300);
  // After two weeks the trend label is dropped.
  assert.equal(advise([400, 300, 300, ...Array(13).fill(250)]).trend, null);
});

// The first hours after the release: [viewers, channels] per hour.
const opening = hours => hours.map(([viewers, channels], hour) => ({ hour: iso(release + hour * HOUR),
  generated_at: iso(release + hour * HOUR + 600000), status: 'observed', viewer_count: viewers, streamer_count: channels }));
const callAfter = (hours, at = hours.length) => earlyCall(opening(hours), release, release + at * HOUR);

test('the launch day calls the first day from its first hour of viewers and channels', () => {
  // From the first hour (the owner, 2026-12-02 23:39; three hours until then).
  assert.deepEqual(EARLY_RULES, { minHours: 1, failHours: 6, hot: { viewers: 6000, channels: 150 }, pass: { viewers: 450, channels: 15 }, fail: { viewers: 150 } });
  const summary = early => early && { hours: early.hours, viewers: early.viewers, channels: early.channels, call: early.call };
  assert.deepEqual(summary(callAfter([[500, 20], [600, 25], [450, 15]])), { hours: 3, viewers: 500, channels: 20, call: 'pass' });
  // Each hour so far, oldest first, and the hour its clock (上市 N 小時) starts: the first with viewers.
  const climbing = callAfter([[0, 0], [22, 2], [1004, 26]]);
  assert.deepEqual(climbing.path.map(hour => [hour.viewers, hour.channels]), [[0, 0], [22, 2], [1004, 26]]);
  assert.equal(climbing.since, climbing.path[1].at);
  assert.equal(earlyCall(opening([[0, 0], [5, 1]]), release, release + 3 * HOUR, release - HOUR).since, release - HOUR);
  assert.equal(callAfter([[7000, 200], [9000, 190], [6500, 160]]).call, 'hot');
  // One hour is enough; none is not.
  assert.equal(callAfter([[9000, 300]]).call, 'hot');
  assert.equal(callAfter([[500, 20]]).call, 'pass');
  assert.equal(callAfter([[9000, 300]], 0.05).call, null);
  // One big streamer is not heat: thousands of viewers on a few channels.
  const carried = callAfter([[11593, 4], [13055, 11], [4433, 10]]);
  assert.deepEqual([carried.call, carried.viewers, carried.channels], [null, 11593, 10]);
  // Under 150 viewers calls a quiet first day only after six hours.
  const quiet = [[40, 3], [80, 5], [120, 6], [90, 4], [60, 3]];
  assert.equal(callAfter(quiet).call, null);
  assert.equal(callAfter([...quiet, [70, 4]]).call, 'fail');
  // Only hours published by `now` count; nothing before the release or after its first day.
  assert.deepEqual(summary(callAfter([[500, 20], [600, 25], [300, 10]], 2.05)), { hours: 2, viewers: 550, channels: 22.5, call: 'pass' });
  assert.equal(earlyCall(opening([[500, 20]]), release, release - HOUR), null);
  assert.equal(earlyCall(opening([[500, 20]]), release, release + 24 * HOUR), null);
  assert.deepEqual(earlyCall([], release, release + HOUR), { hours: 0, viewers: null, channels: null, call: null, startAt: release, since: release, path: [] });
  // The advice carries the call while the first day runs.
  const advice = launchAdvice({ days: [], releaseAt: release, now: release + 3 * HOUR, rows: opening([[500, 20], [600, 25], [450, 15]]) });
  assert.deepEqual([advice.stage, advice.early.call], ['first', 'pass']);
});

test('a missing first day or release time falls back to the latest day only', () => {
  const noFirst = advise([500, 250, 220], 3, { skip: day => day === 0 });
  assert.deepEqual([noFirst.stage, noFirst.basis, noFirst.latest.index], ['trial', 'no_first_day', 2]);
  assert.deepEqual(launchAdvice({ fallback: { date: '2026-11-10', median: 199 } }), {
    stage: 'skip', basis: 'taiwan_day', latest: { date: '2026-11-10', median: 199 }, darkHorse: null });
  assert.equal(launchAdvice({ fallback: null }).stage, 'insufficient');
  assert.equal(advise([500, 400, 300], 3, { skip: day => day === 2 }).stage, 'insufficient');
});

test('dark horses: the third day at least the first, then twice the first a week on', () => {
  const candidate = advise([600, 700, 900, 800]);
  assert.equal(candidate.darkHorse.kind, 'candidate');
  assert.equal(candidate.darkHorse.ratio, 1.5);
  // The candidate label goes once the latest day falls below the first day.
  assert.equal(advise([600, 700, 900, 500]).darkHorse, null);
  assert.equal(advise([600, 500, 590]).darkHorse, null);
  const burning = advise([6000, 13000, 24000, 33000, 31000, 55000, 62000, 69000]);
  assert.deepEqual([burning.darkHorse.kind, burning.darkHorse.day], ['burning', 7]);
  assert.equal(advise([600, 700, 900, 800, 700, 700, 700, 1100]).darkHorse, null);
  assert.equal(advise([600, ...Array(14).fill(1500)]).darkHorse, null);
  // Under 300 viewers on the first day there is no label until a whole day reaches 300 and twice the first.
  assert.equal(advise([200, 300, 350]).darkHorse, null);
  assert.equal(LAUNCH_RULES.firstDay, 300);
});

// 2026-12-06, the owner: 「改」 (the dark-horse report: Playrooms had 153 viewers on its first day,
// then 1,071–2,947 a day, while the site said 先不用排).
test('a first day under 300 that takes off later is watched with the same dark-horse rules', () => {
  const playrooms = advise([153, 1071, 1596, 2000]);
  assert.deepEqual([playrooms.stage, playrooms.basis], ['skip', 'first_day']);
  assert.deepEqual([playrooms.darkHorse.kind, playrooms.darkHorse.late, playrooms.darkHorse.first], ['candidate', true, 153]);
  assert.match(launchFlagText(playrooms.darkHorse), /^黑馬候選：首日只有 153 人，上市第 3 天（48～72 小時）是首日的 /);
  const burning = advise([153, 1071, 1596, 2000, 2500, 2947, 2500, 6005]);
  assert.deepEqual([burning.darkHorse.kind, burning.darkHorse.day, burning.darkHorse.late], ['burning', 7, true]);
  assert.match(launchFlagText(burning.darkHorse), /^延燒中：首日只有 153 人，上市第 8 天仍是首日的 /);
  // 200 then 600 on day 3 (twice 200 and at least 300): a candidate too.
  assert.equal(advise([200, 300, 600]).darkHorse.kind, 'candidate');
  // Never a day at 300 and twice the first; or one, but day 3 below the first (遊牧車旅): nothing, still 先不用排.
  for (const days of [[100, 150, 199, 180], [200, 500, 150, 300]]) {
    const advice = advise(days);
    assert.deepEqual([advice.darkHorse, advice.stage, advice.basis], [null, 'skip', 'first_day']);
  }
  // A first day at 300 or more is unchanged.
  assert.equal(advise([600, 700, 900, 800]).darkHorse.late, undefined);
});

test('dark-horse lines read in Traditional Chinese with 1-based launch days', () => {
  const flag = advise([600, 700, 900, 800], 4, { channels: day => [44, 50, 60][day] ?? 60 }).darkHorse;
  assert.equal(launchFlagText(flag), '黑馬候選：上市第 3 天（48～72 小時）是首日的 1.5 倍，一般新作這時已經少很多。開台數 44→60。');
  assert.match(launchFlagText(flag, 'zh'), /^黑馬候選（全球觀眾）：/);
  assert.deepEqual(launchFlagShort(flag), { label: '黑馬候選', text: '第 3 天是首日 1.5 倍 · 開台 44→60' });
  assert.deepEqual(launchFlagShort({ kind: 'burning', ratio: 11.5, day: 7 }), { label: '延燒中', text: '第 8 天是首日 11.5 倍' });
});

test('the verdicts use the launch rules only for games never popular worldwide', () => {
  const days = [{ complete: true }];
  const launch = { stage: 'trial', basis: 'latest_day', first: 400, third: 250, trend: 'holding', latest: { index: 2, median: 250 }, darkHorse: null };
  const small = { popularAt: null, days, outlook: { signal: 'low', comparison: null, latest: { date: '2026-11-07', median: 250 } } };
  assert.deepEqual(globalVerdict(small, { ...launch, small: true }), { group: 'trial', label: '值得試播', headline: '值得試播一場',
    reason: '首日過關，到第 3 天觀眾還留著。' });
  const popular = { ...small, popularAt: '2026-11-05T16:00:00Z', outlook: { ...small.outlook, signal: 'hot', latest: { date: '2026-11-07', median: 4000 } } };
  assert.equal(globalVerdict(popular, { ...launch, small: false }).label, '還很熱');
});

test('a first rise above the trend floor is an ordinary rise, not a separate label', () => {
  const now = Date.parse('2026-11-12T09:00:00+08:00');
  const rows = ['2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11'].flatMap((date, day) =>
    Array.from({ length: 24 }, (_, hour) => {
      const at = dateStart(date) + hour * HOUR;
      return { hour: iso(at), generated_at: iso(at + 600000), status: 'observed', viewer_count: day < 4 ? 400 : 1800 };
    }));
  const result = analyzeStreamHeat(rows, { game: { tracking_status: 'active' }, region: 'global', date: '2026-11-11', now });
  assert.equal(result.outlook.comparison.signal, 'rising');
  assert.equal(result.popularAt, null);
});

test('the latest whole day is compared with same-age launches from the third to the 21st day', async () => {
  const { peerComparison, PEER_CURVE, launchAdvice } = await import('../src/features/twitch/launch-model.js');
  const { launchPeerShort } = await import('../src/features/twitch/launch-advice.js');
  const days = medians => medians.map((median, index) => ({ index, median }));
  assert.deepEqual(peerComparison(days([1000, 700, 500, 400, 350, 330, 330, 330])),
    { verdict: 'outlasting', day: 7, ratio: 0.33, typical: 0.129 });
  assert.equal(peerComparison(days([1000, 700, 300, 100, 50, 30, 20, 10])).verdict, 'fading');
  assert.equal(peerComparison(days([1000, 700, 300, 250])).verdict, 'typical');
  assert.equal(peerComparison(days([299, 700, 300, 250])), null, 'first day under 300');
  assert.equal(peerComparison(days([1000, 700])), null, 'before the third day');
  assert.equal(peerComparison(days(Array(22).fill(1000))), null, 'after the 21st day');
  assert.equal(peerComparison(days([1000, 700, 300, null])).day, 2, 'the latest day with a median');
  for (const [day, [low, middle, high]] of Object.entries(PEER_CURVE)) {
    assert.ok(low <= middle && middle <= high, `day ${day}`);
    if (PEER_CURVE[+day + 1]) assert.ok(PEER_CURVE[+day + 1].every((value, i) => value <= [low, middle, high][i]), `day ${day} never rises`);
  }
  const now = Date.parse('2026-11-20T00:00:00Z'), releaseAt = now - 9 * 24 * 3600000;
  assert.equal(launchAdvice({ days: days([1000, 900, 800, 700, 600, 500, 400, 350, 340]), releaseAt, now }).peer.verdict, 'outlasting');
  assert.deepEqual(launchPeerShort({ verdict: 'outlasting', day: 3, ratio: 1.3, typical: 0.29 }),
    { label: '比同期撐得久', text: '第 4 天是首日的 1.3 倍 · 同期一般 29%' });
  assert.equal(launchPeerShort({ verdict: 'typical', day: 3, ratio: 0.3, typical: 0.29 }), null);
  assert.deepEqual(launchPeerShort({ verdict: 'fading', day: 9, ratio: 0.03, typical: 0.125 }),
    { label: '掉得比同期快', text: '第 10 天是首日的 3% · 同期一般 13%' });
});

test('a trial day one stream carried (median largest share at least 80%, 3 hours) is 先不用排', () => {
  // `largest(day)` is the largest stream worldwide on day k; null leaves it out.
  const carried = (daily, largest) => series(daily).map(row => {
    const day = Math.floor((Date.parse(row.hour) - release) / DAY), value = largest(day);
    return value === null ? row : { ...row, largest_worldwide: value };
  });
  const at = (rows, days) => launchAdvice({ days: launchDays(rows, release, release + days * DAY), releaseAt: release, now: release + days * DAY });
  const one = at(carried([400, 300, 250], day => day === 2 ? 200 : 50), 3);
  assert.deepEqual([one.stage, one.basis, one.oneStream.share], ['skip', 'latest_day', 80]);
  const small = { popularAt: null, days: [{ complete: true }], outlook: { signal: 'low', comparison: null, latest: { date: '2026-11-07', median: 250 } } };
  assert.deepEqual(globalVerdict(small, { ...one, small: true }), { group: 'skip', label: '先不用排', headline: '先不用排',
    reason: '最大一台占 80%，像是一台撐。' });
  // Under 80%, or without the largest stream, the trial stays.
  assert.equal(at(carried([400, 300, 250], () => 199), 3).stage, 'trial');
  assert.equal(at(carried([400, 300, 250], () => null), 3).stage, 'trial');
  // The dark-horse label is not touched.
  const horse = at(carried([400, 300, 450], () => 400), 3);
  assert.equal(horse.stage, 'skip');
  assert.equal(horse.darkHorse.kind, 'candidate');
  // Without a first day (the fallback path) too.
  const noFirst = carried([400, 300, 250], day => day === 2 ? 240 : null).filter(row => Date.parse(row.hour) >= release + 13 * HOUR);
  const fallback = at(noFirst, 3);
  assert.deepEqual([fallback.stage, fallback.basis, Math.round(fallback.oneStream.share)], ['skip', 'no_first_day', 96]);
  // Fewer than 3 hours with the largest stream: no share, the trial stays.
  const few = series([400, 300, 250]).map((row, i) => i >= 48 && i < 50 ? { ...row, largest_worldwide: 250 } : row);
  const short = launchDays(few, release, release + 3 * DAY);
  assert.equal(short[2].largestShare, null);
  assert.equal(at(few, 3).stage, 'trial');
});

// 2026-12-21, the owner: 加這條 (claude/dark-horse-2026-12-21.md): the two doubling checks count
// each day without its largest stream, so one big stream's day no longer reads as a dark horse.
test('the take-off and 延燒中 doubling count the day without its largest stream', () => {
  const withLargest = (daily, largest) => series(daily).map(row => {
    const day = Math.floor((Date.parse(row.hour) - release) / DAY), value = largest(day);
    return value === null ? row : { ...row, largest_worldwide: value };
  });
  const at = (rows, days) => launchAdvice({ days: launchDays(rows, release, release + days * DAY), releaseAt: release, now: release + days * DAY });
  // Put Out The Sun (day 5: 483 viewers, the largest stream 55%, 137 without it; first day 153).
  const sun = withLargest([153, 160, 170, 180, 483], day => day === 4 ? 346 : 20);
  assert.equal(launchDays(sun, release, release + 5 * DAY)[4].withoutLargest, 137);
  assert.equal(at(sun, 5).darkHorse, null);
  // Am I Nima (first day 567; day 11: 1,894 viewers, 226 without the largest stream): no 延燒中.
  const nimaDays = [567, 500, 600, 550, 500, 450, 400, 420, 430, 440, 1894];
  assert.equal(at(withLargest(nimaDays, day => day === 10 ? 1668 : 100), 11).darkHorse, null);
  // Many streams together, still twice the first without the largest one: labelled as before.
  const many = withLargest([153, 1071, 1596, 2000], day => day === 0 ? 30 : 200);
  assert.deepEqual([at(many, 4).darkHorse.kind, at(many, 4).darkHorse.late], ['candidate', true]);
  const burning = withLargest(nimaDays.map((v, k) => k === 10 ? 1894 : v), day => day === 10 ? 300 : 100);
  assert.equal(at(burning, 11).darkHorse.kind, 'burning');
  // No largest-stream record (Playrooms, ROB RUN): the day's median, as before.
  assert.equal(at(withLargest([153, 1071, 1596, 2000], () => null), 4).darkHorse.kind, 'candidate');
  assert.equal(at(withLargest(nimaDays, () => null), 11).darkHorse.kind, 'burning');
  // Fewer than 3 hours with the record: the median decides.
  const few = series([153, 160, 170, 180, 483]).map((row, i) => i >= 96 && i < 98 ? { ...row, largest_worldwide: 346 } : row);
  assert.equal(launchDays(few, release, release + 5 * DAY)[4].withoutLargest, null);
  assert.equal(at(few, 5).darkHorse.kind, 'candidate');
});

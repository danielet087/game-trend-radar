import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORECAST_RULES, START_RULES, closestLaunches, forecastFrom, forecastModel, launchAnchor, launchForecast, launchStart } from '../src/features/twitch/launch-model.js';

const HOUR = 3600000, DAY = 24 * HOUR;
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
const fixture = JSON.parse(readFileSync(new URL('./fixtures/launch-start-cases.json', import.meta.url), 'utf8'));
const launchAt = Date.parse(fixture.launch_at);
const forecastCases = JSON.parse(readFileSync(new URL('./fixtures/launch-forecast-cases.json', import.meta.url), 'utf8'));

// Rows like fullSeriesRows: one per tracked hour, later runs override earlier ones.
function rowsFrom(runs, base = launchAt) {
  const hours = new Map();
  for (const [from, to, status, viewers] of runs) {
    for (let offset = from; offset < to; offset++) {
      const at = base + offset * HOUR;
      hours.set(at, { hour: iso(at), generated_at: status === 'missing' ? null : iso(at + 600000), status,
        viewer_count: status === 'observed' ? viewers : null, streamer_count: status === 'observed' ? 10 : null });
    }
  }
  return [...hours.entries()].sort(([a], [b]) => a - b).map(([, row]) => row);
}

for (const item of fixture.cases) {
  test(`launch start: ${item.name}`, () => {
    const result = launchStart(rowsFrom(item.runs), launchAt, launchAt + item.now * HOUR, { walkBack: item.walk_back });
    assert.deepEqual(result, { startAt: launchAt + item.start * HOUR, basis: item.basis });
  });
}

test('the start rule is the one the analysis settled on', () => {
  assert.deepEqual({ ...START_RULES }, { share: 0.25, floor: 300, gap: 12, density: 0.5, days: 14 });
});

test('rows published after the as-of time do not count', () => {
  const rows = rowsFrom([[-72, 0, 'observed', 800], [0, 30, 'observed', 2000]])
    .map(row => Date.parse(row.hour) < launchAt ? { ...row, generated_at: iso(launchAt + 40 * HOUR) } : row);
  assert.deepEqual(launchStart(rows, launchAt, launchAt + 30 * HOUR), { startAt: launchAt, basis: 'launch' });
  assert.equal(launchStart(rows, launchAt, launchAt + 41 * HOUR).startAt, launchAt - 72 * HOUR);
});

test('the anchor follows the current launch, and a full release keeps its own instant', () => {
  const rows = rowsFrom([[-72, 0, 'observed', 800], [0, 30, 'observed', 2000]]);
  const single = { release_reference: { date: '2026-11-05', precision: 'day', steam_appid: '1' } };
  const anchor = launchAnchor(single, rows, launchAt + 30 * HOUR, '2026-11-05T00:20:00Z');
  assert.deepEqual(anchor, { kind: 'release', launchAt, startAt: launchAt - 72 * HOUR, basis: 'pre_launch' });
  const twice = { ...single, launches: { early_access: { date: '2025-03-01', source: 'Steam 台灣商店' },
    full_release: { date: '2026-11-05', source: 'Steam 台灣商店' } } };
  assert.deepEqual(launchAnchor(twice, rows, launchAt + 30 * HOUR, '2026-11-05T00:20:00Z'),
    { kind: 'full_release', launchAt, startAt: launchAt, basis: 'launch' });
  assert.equal(launchAnchor({}, rows, launchAt + 30 * HOUR, null), null);
});

test('early play stands in for the launch from its opening hour until the launch', () => {
  // Streams from early play's opening, 72 hours before the launch (Warhammer 40,000: Dawn of War IV, 2026-12-01).
  const rows = rowsFrom([[-72, 30, 'observed', 2000]]);
  const game = { release_reference: { date: '2026-11-05', precision: 'day', steam_appid: '1' } };
  const opening = launchAt - 72 * HOUR, anchor = (now, earlyAt = opening + 20 * 60000, record = game) =>
    launchAnchor(record, rows, now, '2026-11-05T00:20:00Z', earlyAt);
  // Before the opening, the launch; from the opening hour, early play with the launch's own instant.
  assert.deepEqual(anchor(opening - HOUR), { kind: 'release', launchAt, startAt: launchAt, basis: 'launch' });
  assert.deepEqual(anchor(opening + HOUR), { kind: 'early_play', launchAt: opening, releaseAt: launchAt, startAt: opening, basis: 'launch' });
  // The launch judges its own first day; 24 hours on, its days go back to the opening, as for any launch streamed before.
  assert.deepEqual(anchor(launchAt + HOUR), { kind: 'release', launchAt, startAt: launchAt, basis: 'launch' });
  assert.deepEqual(anchor(launchAt + 26 * HOUR), { kind: 'release', launchAt, startAt: opening, basis: 'pre_launch' });
  // Not for a full release after Early Access, not more than 14 days before the launch, and not without an opening.
  const twice = { ...game, launches: { early_access: { date: '2025-03-01', source: 'Steam 台灣商店' },
    full_release: { date: '2026-11-05', source: 'Steam 台灣商店' } } };
  assert.equal(anchor(launchAt - 2 * HOUR, opening, twice).kind, 'full_release');
  assert.equal(anchor(launchAt - 2 * HOUR, launchAt - 15 * DAY).kind, 'release');
  assert.equal(anchor(launchAt - 2 * HOUR, null).kind, 'release');
});

const model = forecastModel({ trained_through: '2026-11-24T16:00:00Z', launches: 40,
  checkpoints: { 24: Array.from({ length: 40 }, (_, i) => (i + 1) / 100), 48: Array.from({ length: 40 }, (_, i) => (i + 1) / 50) },
  backtest: { 48: { launches: 30, median_miss: 2.5, within_range: 0.7, thresholds: {} } } });

test('a forecast model needs both checkpoints of non-negative ratios', () => {
  assert.ok(model);
  assert.equal(forecastModel(null), null);
  assert.equal(forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: { 24: [0.1] } }), null);
  assert.equal(forecastModel({ trained_through: 'later', checkpoints: { 24: [], 48: [] } }), null);
  assert.equal(forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: { 24: [-1], 48: [0.2] } }), null);
});

test('the forecast uses 24 hours first, then 48, and stops when days 7-9 end', () => {
  const rows = rowsFrom([[0, 24, 'observed', 1000], [24, 48, 'observed', 500], [48, 220, 'observed', 100]]);
  assert.equal(launchForecast(rows, launchAt, launchAt + 23 * HOUR, model), null);
  const early = launchForecast(rows, launchAt, launchAt + 30 * HOUR, model);
  assert.equal(early.checkpoint, 24);
  assert.equal(early.base, 1000);
  assert.equal(early.launches, 40);
  assert.ok(Math.abs(early.median - 1000 * 0.205) < 1e-9);
  assert.ok(Math.abs(early.low - 1000 * 0.049) < 1e-9 && Math.abs(early.high - 1000 * 0.361) < 1e-9);
  // 100 viewers needs a ratio of 0.1 or more: 31 of the 40 past launches.
  assert.deepEqual(early.probabilities, { 100: 31 / 40, 1000: 0, 3000: 0 });
  const later = launchForecast(rows, launchAt, launchAt + 50 * HOUR, model);
  assert.equal(later.checkpoint, 48);
  assert.equal(later.base, 750);
  assert.equal(later.first, 1000);
  assert.deepEqual(later.backtest, { launches: 30, median_miss: 2.5, within_range: 0.7, thresholds: {} });
  assert.equal(launchForecast(rows, launchAt, launchAt + FORECAST_RULES.to * HOUR, model), null);
});

test('two weeks on: days 13-15 from their own past launches, until those days end', () => {
  const ratios = Array.from({ length: 40 }, (_, i) => (i + 1) / 200), sizes = ratios.map(ratio => [800, ratio]);
  const later = { from: 288, to: 360, launches: 40, checkpoints: { 24: ratios, 48: ratios }, samples: { 24: sizes, 48: sizes },
    backtest: { 48: { launches: 25, median_miss: 3.1, within_range: 0.7, thresholds: {} } } };
  const both = forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: model.checkpoints, later });
  assert.deepEqual([both.later.from, both.later.to, both.later.launches], [288, 360, 40]);
  // Files from before have no days 13-15; a part that does not reach past days 7-9 is ignored.
  assert.equal(model.later, null);
  assert.equal(forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: model.checkpoints, later: { ...later, from: 100 } }).later, null);
  const rows = rowsFrom([[0, 24, 'observed', 1000], [24, 48, 'observed', 500], [48, 400, 'observed', 100]]);
  const twoWeeks = launchForecast(rows, launchAt, launchAt + 220 * HOUR, both, { later: true });
  assert.deepEqual([twoWeeks.checkpoint, twoWeeks.base, twoWeeks.from, twoWeeks.to, twoWeeks.launches], [48, 750, 288, 360, 40]);
  assert.ok(Math.abs(twoWeeks.median - 750 * 0.1025) < 1e-9);
  assert.equal(twoWeeks.backtest.median_miss, 3.1);
  // Days 7-9 have ended, days 13-15 have not.
  assert.equal(launchForecast(rows, launchAt, launchAt + 220 * HOUR, both), null);
  assert.equal(launchForecast(rows, launchAt, launchAt + 360 * HOUR, both, { later: true }), null);
  assert.equal(launchForecast(rows, launchAt, launchAt + 30 * HOUR, model, { later: true }), null);
});

test('once its third day is over, a launch whose first day reached the bar is read from that day alone', () => {
  const ratios = Array.from({ length: 40 }, (_, i) => (i + 1) / 100), sizes = ratios.map(ratio => [800, ratio]);
  const thirdDays = Array.from({ length: 30 }, (_, i) => [300, (i + 1) / 10]);
  const part = { checkpoints: { 24: ratios, 48: ratios }, samples: { 24: sizes, 48: sizes, 72: thirdDays },
    backtest: { 48: { launches: 30, median_miss: 2.3, within_range: 0.7, thresholds: {} },
      72: { launches: 25, median_miss: 1.5, within_range: 0.73, thresholds: {} } } };
  const withThird = forecastModel({ trained_through: '2026-11-24T16:00:00Z', ...part, later: { from: 288, to: 360, launches: 40, ...part } });
  assert.equal(withThird.thirdDay.length, 30);
  const rows = rowsFrom([[0, 24, 'observed', 1000], [24, 48, 'observed', 500], [48, 400, 'observed', 100]]);
  // The third day is not over yet: the first 48 hours.
  assert.equal(launchForecast(rows, launchAt, launchAt + 71 * HOUR, withThird).checkpoint, 48);
  const settled = launchForecast(rows, launchAt, launchAt + 72 * HOUR, withThird);
  assert.deepEqual([settled.checkpoint, settled.base, settled.first, settled.launches, settled.pool], [72, 100, 1000, 30, 30]);
  assert.ok(Math.abs(settled.median - 100 * 1.55) < 1e-9);
  assert.equal(settled.backtest.median_miss, 1.5);
  // Days 13-15 read the same day against their own past launches.
  const twoWeeks = launchForecast(rows, launchAt, launchAt + 220 * HOUR, withThird, { later: true });
  assert.deepEqual([twoWeeks.checkpoint, twoWeeks.base, twoWeeks.from, twoWeeks.to], [72, 100, 288, 360]);
  // A first day under the bar keeps its first 48 hours: a single day of a small launch says too little.
  const small = rowsFrom([[0, 24, 'observed', 299], [24, 48, 'observed', 150], [48, 220, 'observed', 100]]);
  assert.deepEqual([launchForecast(small, launchAt, launchAt + 80 * HOUR, withThird).checkpoint,
    launchForecast(small, launchAt, launchAt + 80 * HOUR, withThird).base], [48, 224.5]);
  // So does a third day with fewer than half its hours, or one without viewers,
  const gap = rowsFrom([[0, 24, 'observed', 1000], [24, 48, 'observed', 500], [48, 59, 'observed', 100]]);
  assert.equal(launchForecast(gap, launchAt, launchAt + 80 * HOUR, withThird).checkpoint, 48);
  const empty = rowsFrom([[0, 24, 'observed', 1000], [24, 48, 'observed', 500], [48, 220, 'observed', 0]]);
  assert.equal(launchForecast(empty, launchAt, launchAt + 80 * HOUR, withThird).checkpoint, 48);
  // too few past launches with a third day, and a file from before the third day was kept.
  const few = forecastModel({ trained_through: '2026-11-24T16:00:00Z', ...part, samples: { ...part.samples, 72: thirdDays.slice(0, FORECAST_RULES.minLaunches - 1) } });
  assert.equal(launchForecast(rows, launchAt, launchAt + 80 * HOUR, few).checkpoint, 48);
  assert.equal(model.thirdDay, null);
  assert.equal(launchForecast(rows, launchAt, launchAt + 80 * HOUR, model).checkpoint, 48);
});

const close = (actual, expected) => Math.abs(actual - expected) <= 1e-12 * Math.max(1, Math.abs(expected));
const bySize = (a, b) => a[0] - b[0] || a[1] - b[1];

for (const item of forecastCases.cases) {
  test(`forecast from the closest past launches (shared with the builder): ${item.name}`, () => {
    assert.deepEqual(closestLaunches(item.samples, item.base).sort(bySize), item.chosen);
    const result = forecastFrom(item.samples, item.base);
    assert.equal(result.launches, item.launches);
    assert.equal(result.pool, item.samples.length);
    for (const key of ['ratio', 'median', 'low', 'high']) assert.ok(close(result[key], item[key]), `${key}: ${result[key]} vs ${item[key]}`);
    assert.deepEqual(Object.fromEntries(Object.entries(result.probabilities).map(([key, value]) => [String(key), value])), item.chances);
  });
}

test('with sizes a big launch is compared with big launches only; without them every launch counts', () => {
  assert.deepEqual({ share: FORECAST_RULES.share, neighbours: FORECAST_RULES.neighbours }, { share: 0.5, neighbours: 40 });
  // Twenty small launches lost every viewer; sixty bigger ones kept a fifth.
  const sizes = [...Array.from({ length: 20 }, (_, i) => [50 + i, 0]), ...Array.from({ length: 60 }, (_, i) => [1000 * (i + 1), 0.2])];
  const sized = forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: { 24: sizes.map(([, r]) => r), 48: sizes.map(([, r]) => r) },
    samples: { 24: sizes, 48: sizes } });
  const rows = rowsFrom([[0, 30, 'observed', 100000]]);
  const big = launchForecast(rows, launchAt, launchAt + 30 * HOUR, sized);
  assert.deepEqual([big.launches, big.pool, big.probabilities[3000]], [40, 80, 1]);
  assert.ok(close(big.median, 20000));
  const pooled = launchForecast(rows, launchAt, launchAt + 30 * HOUR, { ...sized, samples: null });
  assert.deepEqual([pooled.launches, pooled.pool, pooled.probabilities[3000]], [80, 80, 0.75]);
  // Malformed sizes fall back to every launch.
  const broken = forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: { 24: [0.2], 48: [0.2] }, samples: { 24: [[0, 0.2]], 48: [[10, 0.2]] } });
  assert.equal(broken.samples, null);
});

test('no forecast below 50 viewers in the first 24 hours, without enough hours or past launches', () => {
  const quiet = rowsFrom([[0, 48, 'observed', 49]]);
  assert.equal(launchForecast(quiet, launchAt, launchAt + 30 * HOUR, model), null);
  const sparse = rowsFrom([[0, 11, 'observed', 900], [11, 48, 'missing', null]]);
  assert.equal(launchForecast(sparse, launchAt, launchAt + 30 * HOUR, model), null);
  // Too few hours in the first 48 keep the 24-hour forecast.
  const gap = rowsFrom([[0, 23, 'observed', 900], [23, 48, 'missing', null]]);
  assert.equal(launchForecast(gap, launchAt, launchAt + 50 * HOUR, model).checkpoint, 24);
  const thin = forecastModel({ trained_through: '2026-11-24T16:00:00Z', checkpoints: { 24: [0.2], 48: [0.2] } });
  assert.equal(launchForecast(rowsFrom([[0, 30, 'observed', 900]]), launchAt, launchAt + 30 * HOUR, thin), null);
  assert.equal(launchForecast(rowsFrom([[0, 30, 'observed', 900]]), launchAt, launchAt + 30 * HOUR, null), null);
});


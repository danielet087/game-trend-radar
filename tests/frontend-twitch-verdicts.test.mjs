import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { buildVerdict, buildVerdicts, sharedFacts } from '../scripts/build_twitch_verdicts.mjs';
import { directoryReader } from '../scripts/build_twitch_plan.mjs';
import { analyzeCooldown } from '../src/features/twitch/cooldown-model.js';
import { analyzeStreamHeat } from '../src/features/twitch/stream-heat-model.js';
import { fitChecks, fitFacts, fitGame } from '../src/features/twitch/channel-fit.js';
import { checkText, slotTrend } from '../src/features/twitch/fit-words.js';
import { projectRows } from '../src/features/twitch/region-views.js';
import { regionVerdicts } from '../src/features/twitch/trend-verdict.js';
import { launchAdvice, launchAnchor, launchDays } from '../src/features/twitch/launch-model.js';
import { fullSeriesRows, dayOf } from '../src/features/twitch/series.js';
import { channelResult, cooldownRecord, validVerdict } from '../src/features/twitch/verdict-file.js';

// The game pages' results, worked out in the deploy (scripts/build_twitch_verdicts.mjs, game-result.js) and
// read by the page (verdict-file.js).
const HOUR = 3600000, NOW = Date.parse('2026-11-20T04:30:00Z'), FIRST = Date.parse('2026-11-05T16:00:00Z');
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');

/** A site's data folder: game 1 is followed, busier in the evening; 2 ended and has one big channel. */
function site() {
  const dir = mkdtempSync(join(tmpdir(), 'radar-verdicts-')), hours = {}, rows = { 1: {}, 2: {} };
  for (let at = FIRST; at <= NOW - 30 * 60000; at += HOUR) {
    const hour = iso(at), generated_at = iso(at + 600000), evening = new Date(at + 8 * HOUR).getUTCHours() >= 18;
    hours[hour] = generated_at;
    const viewers = evening ? 5200 : 2600, day = Math.floor((at - FIRST) / HOUR / 24);
    rows[1][hour] = { generated_at, viewer_count: viewers, streamer_count: evening ? 90 : 40, streamer_counts_above_viewers: evening ? [40, 25, 12, 6] : [9, 6, 4, 2],
      largest_stream_viewer_count: 500 };
    if (day < 8) rows[2][hour] = { generated_at, viewer_count: day < 2 ? 4000 : 90, streamer_count: 5, streamer_counts_above_viewers: [2, 1, 1, 1], largest_stream_viewer_count: 80 };
  }
  const record = (id, more) => ({ name: `Game ${id}`, archive_eligible: true, tracking_status: 'active', months: ['2026-11'], first_hour: Object.keys(rows[id])[0],
    last_hour: Object.keys(rows[id]).at(-1), release_reference: { date: '2026-11-06', precision: 'day', source: 'Steam', steam_appid: 10 + id }, ...more });
  const index = { schema_version: 1, timezone: 'Asia/Taipei', generated_at: iso(NOW - 10 * 60000), months: { '2026-11': hours },
    games: { 1: record(1), 2: record(2, { tracking_status: 'ended' }), 3: { ...record(1), archive_eligible: false } } };
  const write = (name, value) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(value)); };
  write('twitch_series/index.json', index);
  for (const id of [1, 2]) write(`twitch_series/${id}/2026-11.json`, { schema_version: 1, timezone: 'Asia/Taipei', game_id: String(id), month: '2026-11', hours: rows[id] });
  return { dir, index, write, out: join(dir, 'twitch_verdicts') };
}
const readResult = file => JSON.parse(gunzipSync(readFileSync(file)));

test('the deploy writes every archived game, drops the others and keeps the copy of one that fails', async () => {
  const { dir, out, write } = site();
  try {
    mkdirSync(out);
    writeFileSync(join(out, '99.json.gz'), 'a game no longer archived');
    assert.deepEqual(await buildVerdicts(dir, NOW), { games: 2, built: 2, failed: [] });
    assert.deepEqual(readdirSync(out).sort(), ['1.json.gz', '2.json.gz']);
    for (const id of ['1', '2']) assert.equal(validVerdict(readResult(join(out, `${id}.json.gz`)), id), true);
    assert.equal(validVerdict(readResult(join(out, '1.json.gz')), '2'), false);
    // A game no longer followed is asked just after its last record, the others now.
    assert.deepEqual(['1', '2'].map(id => readResult(join(out, `${id}.json.gz`)).now), [NOW, FIRST + 8 * 24 * HOUR]);
    const before = readFileSync(join(out, '2.json.gz'));
    write('twitch_series/2/2026-11.json', { broken: true });
    const { built, failed } = await buildVerdicts(dir, NOW + HOUR);
    assert.deepEqual([built, failed.map(({ id }) => id)], [1, ['2']]);
    assert.deepEqual(readFileSync(join(out, '2.json.gz')), before);
    assert.ok(existsSync(join(out, '1.json.gz')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a followed game is judged at the hour of today\'s list when both read the same records', () => {
  const { dir, index, write } = site();
  try {
    const at = NOW - 5 * 60000, now = () => sharedFacts(directoryReader(dir), NOW).listed;
    write('twitch_plan.json', { index_generated_at: index.generated_at, date: dayOf(NOW), now: at });
    assert.equal(now(), at);
    write('twitch_plan.json', { index_generated_at: '2026-11-20T03:00:00Z', date: dayOf(NOW), now: at });
    assert.equal(now(), NOW);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the page reads the same labels, four things and cooldown out of the file as the rules give', () => {
  const { dir, index } = site();
  try {
    const read = directoryReader(dir), shared = sharedFacts(read, NOW);
    for (const id of ['1', '2']) {
      const file = JSON.parse(JSON.stringify(buildVerdict(read, shared, id))), record = index.games[id], now = file.now;
      const full = fullSeriesRows(index, { '2026-11': read(`twitch_series/${id}/2026-11.json`) }, id);
      const rows = { global: projectRows(full, 'global'), zh: projectRows(full, 'zh') }, anchor = launchAnchor(record, rows.global, now, null);
      const heat = region => analyzeStreamHeat(rows[region], { game: record, region, date: dayOf(now), now, launchAt: anchor.startAt, starts: [anchor.launchAt] });
      const days = { global: heat('global'), zh: heat('zh') };
      const launch = { ...launchAdvice({ days: launchDays(rows.global, anchor.startAt, now), releaseAt: anchor.startAt, now, rows: rows.global }), anchor };
      const facts = fitFacts({ verdicts: regionVerdicts(days, launch, rows.zh, now), launch, days, asOf: now }, full, rows.zh), labels = new Set();
      for (const viewers of [30, 50, 60, 100]) for (const [start, end] of [[11, 15], [20, 24], [22, 3], [0, 24], [5, 6]]) {
        const channel = { viewers, start, end }, shown = channelResult(file, channel);
        assert.deepEqual(shown.fit, fitGame(facts, channel));
        labels.add(shown.fit.global[0]);
        for (const region of ['global', 'zh']) {
          const words = checks => checks && checks.map(check => [check.key, check.ok, checkText(check, slotTrend(shown.slot[region]))]);
          assert.deepEqual(words(shown.checks[region]), words(fitChecks(facts, channel, region)));
        }
      }
      if (id === '1') assert.ok(labels.size > 1, 'the label follows 我的台');
      for (const region of ['global', 'zh']) {
        const data = analyzeCooldown(rows[region], { region, now: NOW }), shown = cooldownRecord(file, region, rows[region]);
        assert.deepEqual(shown.points, data.points);
        assert.deepEqual(shown.days.map(({ date, startAt, endAt, median, complete }) => [date, startAt, endAt, median, complete]),
          data.days.map(({ date, startAt, endAt, median, complete }) => [date, startAt, endAt, median, complete]));
        assert.equal(shown.status, data.status);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no file carries a rule\'s setting', () => {
  const { dir } = site();
  try {
    const read = directoryReader(dir), shared = sharedFacts(read, NOW), names = new Set();
    const collect = value => { if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { if (!Array.isArray(value)) names.add(key); collect(item); } };
    for (const id of ['1', '2']) collect(buildVerdict(read, shared, id));
    for (const name of ['settings', 'threshold', 'minimumHits', 'hits', 'thresholdHits', 'minPeak', 'share', 'samples', 'backtest', 'thresholds', 'typical'])
      assert.equal(names.has(name), false, name);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the game page loads no module that judges, but for the launch curves\'', () => {
  const root = resolve(import.meta.dirname, '../src/features/twitch'), seen = new Set();
  const follow = file => {
    if (seen.has(file)) return;
    seen.add(file);
    // 同類新作的上市曲線 still says its own rules; it moves next.
    if (file === join(root, 'launch-curves.js')) return;
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.[^"']+)["']/g)) if (/\.(?:js|mjs|ts)$/.test(name)) follow(resolve(dirname(file), name));
  };
  follow(join(root, 'detail.js'));
  for (const name of ['game-verdict', 'cooldown', 'verdict-file']) assert.ok(seen.has(join(root, `${name}.js`)), name);
  const judging = ['launch-model', 'launch-advice', 'cooldown-model', 'stream-heat-model', 'trend-verdict', 'channel-fit', 'plan-list', 'plan-game', 'plan-analysis',
    'plan-prerelease', 'plan-tags', 'game-result'];
  assert.deepEqual(judging.filter(name => seen.has(join(root, `${name}.js`))), []);
});

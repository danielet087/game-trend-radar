import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, closingList } from '../scripts/build_twitch_plan.mjs';
import { normalize } from '../src/features/twitch/snapshot.js';
import { bigLaunches } from '../src/features/twitch/big-launches.js';
import { channelRanks } from '../src/features/twitch/plan-ranks.js';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { analyzeGame, releaseTimes, storedPlan, validPlan } from '../src/features/twitch/plan-list.js';

// The hourly deploy's 開台選題 list (scripts/build_twitch_plan.mjs) on
// 2026-11-30 13:30 Taiwan time, from hourly records since 11-20.
const HOUR = 3600000, DAY = 24 * HOUR;
const stamp = at => new Date(at).toISOString().replace('.000Z', 'Z');
const taipei = text => Date.parse(`${text}+08:00`);
const START = taipei('2026-11-20T00:00:00'), END = taipei('2026-11-30T13:00:00'), NOW = taipei('2026-11-30T13:30:00');
const generated = '2026-11-30T05:15:00Z';
const zh = (viewer_count, streamer_count) => ({ viewer_count, streamer_count, measurement_source:'helix_language_filter', streamer_counts_above_viewers:[1, 0, 0, 0] });
const games = {
  // Popular since 11-20: 6,000 viewers on 300 channels.
  '1':{ name:'主力遊戲', release:'2026-11-20', row:() => ({ viewer_count:6000, streamer_count:300, streamer_counts_above_viewers:[20, 12, 7, 4], audience_regions:{ zh:zh(4200, 30) } }) },
  // A small launch on 11-24: 400 on its first day, 150 on 11-28 and 300 again on 11-29 (先不用排 yesterday, 值得試播 today).
  '2':{ name:'試播小遊戲', release:'2026-11-24', from:taipei('2026-11-24T00:00:00'), row:at => ({
    viewer_count:[400, 300, 300, 250, 150][Math.floor((at - taipei('2026-11-24T00:00:00')) / DAY)] ?? 300, streamer_count:10,
    streamer_counts_above_viewers:[3, 2, 1, 0], audience_regions:{ zh:zh(0, 0) } }) },
};

function files() {
  const months = {}, chunks = {};
  for (let at = START; at <= END; at += HOUR) {
    months[stamp(at)] = stamp(at + 600000);
    for (const [id, game] of Object.entries(games)) {
      if (at < (game.from ?? START)) continue;
      (chunks[id] ||= {})[stamp(at)] = { generated_at:stamp(at + 600000), ...game.row(at) };
    }
  }
  const candidate = (id, viewer_count) => ({ game_id:id, game_name:games[id]?.name ?? '新進遊戲', viewer_count, streamer_count:30,
    verification:{ status:'new', observed_at:generated } });
  const record = id => ({ name:games[id].name, display_name:games[id].name, archive_eligible:true, tracking_status:'active', months:['2026-11'],
    first_hour:stamp(games[id].from ?? START), last_hour:stamp(END), release_reference:{ date:games[id].release, precision:'day', source:'Steam 台灣商店' } });
  const closing = '2026-11-29T15:18:00Z';
  return {
    'twitch_live.json':{ schema_version:2, generated_at:generated, min_viewers:7000, coverage:{ collection_complete:true },
      candidate_games:[candidate('1', 8000), candidate('2', 7500), candidate('4', 7200)] },
    'twitch_series/index.json':{ schema_version:1, timezone:'Asia/Taipei', generated_at:generated, months:{ '2026-11':months },
      games:{ '1':record('1'), '2':record('2'),
        '20':{ name:'超大作', archive_eligible:true, tracking_status:'ended', months:[], peak_viewer_count:3000000,
          release_reference:{ date:'2026-11-28', precision:'day', source:'Steam 台灣商店' } } } },
    ...Object.fromEntries(Object.keys(games).map(id => [`twitch_series/${id}/2026-11-heat.json`,
      { schema_version:1, timezone:'Asia/Taipei', game_id:id, month:'2026-11', projection:'stream_heat_v2', hours:chunks[id] }])),
    // Yesterday's list held game 1 only.
    'twitch_history_close/2026-11-29.json':{ schema_version:1, date:'2026-11-29', timezone:'Asia/Taipei',
      hours:{ '2026-11-29T15:00:00Z':{ generated_at:closing, min_viewers:7000, games:[{ ...candidate('1', 8000), verification:{ status:'new', observed_at:closing } }] } } },
  };
}

function reader(map) {
  return (name, optional = false) => {
    if (Object.hasOwn(map, name)) return structuredClone(map[name]);
    if (optional) return null;
    throw new Error(`${name}: missing`);
  };
}

test('the deploy works out each game once, as the page would, with the places of the default 我的台', () => {
  const data = files(), read = reader(data);
  const plan = buildPlan(read, { now:NOW, computedAt:'2026-11-30T05:31:00Z' });
  assert.equal(validPlan(plan), true);
  assert.deepEqual([plan.date, plan.snapshot_generated_at, plan.index_generated_at], ['2026-11-30', generated, generated]);
  assert.deepEqual(plan.channel, { viewers:60, start:11, end:15 });
  assert.deepEqual(Object.fromEntries(Object.entries(plan.games).map(([id, item]) => [id, item.state])), { '1':'ready', '2':'ready', '4':'none' });
  assert.equal(plan.games['4'].message, '尚無逐時紀錄');
  assert.deepEqual(plan.groups, { '1':{ global:'hot', zh:'hot' }, '2':{ global:'trial', zh:'skip' }, '4':{ global:'none', zh:'none' } });
  // The same analysis and places the page works out from the same hours.
  const index = read('twitch_series/index.json'), snapshot = normalize(read('twitch_live.json'));
  for (const id of ['1', '2']) {
    const chunks = { '2026-11':read(`twitch_series/${id}/2026-11-heat.json`) };
    const { plan: own } = analyzeGame({ id, record:index.games[id], index, chunks, date:'2026-11-30', now:NOW, times:releaseTimes(snapshot), big:bigLaunches(index) });
    assert.deepEqual(plan.games[id].plan, JSON.parse(JSON.stringify(storedPlan(own))));
    assert.deepEqual(plan.games[id].ranks, JSON.parse(JSON.stringify(channelRanks(index, chunks, id, own.asOf, SLOT_DEFAULTS))));
  }
  assert.deepEqual(plan.games['1'].ranks.global, { low:7, high:7, viewers:6000 });
  // Without the live file, yesterday is worked out again for the games yesterday's list held.
  assert.deepEqual(plan.previous, { date:'2026-11-29', source:'recomputed', groups:{ '1':{ global:'hot', zh:'hot' } } });
  assert.deepEqual([...closingList(read, '2026-11-29')], ['1']);
  assert.equal(closingList(read, '2026-11-28'), null);
});

test('yesterday comes from the live file: its groups after midnight, then carried through the day', () => {
  const read = reader(files());
  const yesterday = { ...buildPlan(read, { now:NOW }), date:'2026-11-29', groups:{ '1':{ global:'hot', zh:'hot' }, '2':{ global:'skip', zh:'skip' } } };
  const today = buildPlan(read, { now:NOW, previous:yesterday });
  assert.deepEqual(today.previous, { date:'2026-11-29', source:'published', groups:yesterday.groups });
  const later = buildPlan(read, { now:NOW + HOUR, previous:today });
  assert.deepEqual(later.previous, today.previous);
  // A file of another schema, or older than yesterday, is worked out again.
  assert.equal(buildPlan(read, { now:NOW, previous:{ ...yesterday, schema_version:2 } }).previous.source, 'recomputed');
  assert.equal(buildPlan(read, { now:NOW, previous:{ ...yesterday, date:'2026-11-28' } }).previous.source, 'recomputed');
});

test('the monthly review counts the launch days 快上市 would have planned and how they went', async () => {
  const { prelaunchOutcome } = await import('../scripts/rule_checks.mjs');
  const launchAt = taipei('2026-11-10T00:00:00');
  // Hourly rows from three days before a launch to nine days after it.
  const rows = (before, first, week) => Array.from({ length:12 * 24 }, (_, i) => {
    const at = launchAt - 3 * DAY + i * HOUR, after = at - launchAt;
    const [viewer_count, streamer_count] = after < 0 ? before(after) : after < DAY ? [first, 40] : after >= 6 * DAY && after < 9 * DAY ? [week, 30] : [500, 20];
    return { hour:stamp(at), generated_at:stamp(at + 600000), status:'observed', viewer_count, streamer_count };
  });
  const launches = [
    // 1,200 viewers on 20 channels the day before: planned, 4,000 on the first day and 1,500 a week later.
    { kind:'release', launchAt, rows:rows(after => after === -DAY ? [1200, 20] : [50, 2], 4000, 1500) },
    // 600 viewers on 3 channels: wait, and the first day stayed small.
    { kind:'early_access', launchAt, rows:rows(after => after === -2 * HOUR ? [600, 3] : [20, 1], 200, 50) },
    // Nobody before the launch: followed, not counted on either side.
    { kind:'release', launchAt, rows:rows(() => [0, 0], 900, 100) },
    // A full release after Early Access is not before a launch.
    { kind:'full_release', launchAt, rows:rows(() => [5000, 100], 9000, 3000) },
    // No hour followed before the launch.
    { kind:'release', launchAt, rows:rows(() => [0, 0], 4000, 1500).filter(row => Date.parse(row.hour) >= launchAt) },
  ];
  assert.deepEqual(prelaunchOutcome(launches), { followed:3, plan:{ said:1, hot:1, lasting:1 }, wait:{ said:1, hot:0, lasting:0 } });
});

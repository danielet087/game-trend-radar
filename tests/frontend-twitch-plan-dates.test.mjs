import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { buildPastPlans } from '../scripts/build_twitch_plan.mjs';
import { buildAll, codeDigest, daysToBuild } from '../scripts/build_twitch_plans.mjs';
import { createRadarStorage } from '../src/data/storage.ts';
import { cooldownThreshold } from '../src/features/twitch/cooldown-model.js';
import { analyzeGame } from '../src/features/twitch/plan-analysis.js';
import { fitGame, planDate, planThrough, slotViews, storedPlan, tableFit, unpackFacts, validPlan, validPlanSlots } from '../src/features/twitch/plan-list.js';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { streamHeatDate, streamHeatThrough } from '../src/features/twitch/stream-heat-model.js';
import { CHART_SPAN } from '../src/features/twitch/verdict-words.js';

// 開台選題's past dates, worked out in the deploy (scripts/build_twitch_plans.mjs)
// on 2026-11-30 13:30 Taiwan time, from hourly records since 11-20.
const HOUR = 3600000, taipei = text => Date.parse(`${text}+08:00`), stamp = at => new Date(at).toISOString().replace('.000Z', 'Z');
const START = taipei('2026-11-20T00:00:00'), END = taipei('2026-11-30T13:00:00'), NOW = taipei('2026-11-30T13:30:00');

function files({ heat = true } = {}) {
  const months = {}, hours = {};
  for (let at = START; at <= END; at += HOUR) {
    months[stamp(at)] = stamp(at + 600000);
    hours[stamp(at)] = { generated_at:stamp(at + 600000), viewer_count:6000, streamer_count:300, streamer_counts_above_viewers:[20, 12, 7, 4],
      audience_regions:{ zh:{ viewer_count:4200, streamer_count:30, measurement_source:'helix_language_filter', streamer_counts_above_viewers:[9, 6, 4, 2] } } };
  }
  const month = { schema_version:1, timezone:'Asia/Taipei', game_id:'1', month:'2026-11', hours };
  const closing = date => ({ schema_version:1, date, timezone:'Asia/Taipei', hours:{ [`${date}T15:00:00Z`]:{ generated_at:`${date}T15:18:00Z`, min_viewers:7000,
    games:[{ game_id:'1', game_name:'主力遊戲', viewer_count:8000, streamer_count:30, largest_stream_viewer_count:6000,
      verification:{ status:'new', observed_at:`${date}T15:18:00Z` } }] } } });
  return {
    'twitch_series/index.json':{ schema_version:1, timezone:'Asia/Taipei', generated_at:stamp(END + 900000), months:{ '2026-11':months },
      games:{ '1':{ name:'主力遊戲', archive_eligible:true, tracking_status:'active', months:['2026-11'], first_hour:stamp(START), last_hour:stamp(END),
        release_reference:{ date:'2026-11-20', precision:'day', source:'Steam 台灣商店' } } } },
    'twitch_series/1/2026-11.json':month,
    ...(heat ? { 'twitch_series/1/2026-11-heat.json':{ ...month, projection:'stream_heat_v2' } } : {}),
    ...Object.fromEntries(['2026-11-27', '2026-11-28', '2026-11-29'].map(date => [`twitch_history_close/${date}.json`, closing(date)])),
  };
}
const reader = map => (name, optional) => {
  if (Object.hasOwn(map, name)) return structuredClone(map[name]);
  if (optional) return null;
  throw new Error(`${name}: missing`);
};
const plain = value => JSON.parse(JSON.stringify(value));

test('a past date is judged from its last moment, for every 我的台, and always the same', () => {
  const map = files(), { plan, slots } = plain(buildPastPlans(reader(map), '2026-11-28'));
  assert.equal(validPlan(plan), true);
  assert.equal(validPlanSlots(slots, plan), true);
  assert.deepEqual([plan.date, plan.snapshot_generated_at, plan.previous, plan.computed_at], ['2026-11-28', '2026-11-28T15:18:00Z', null, undefined]);
  assert.deepEqual(plan.games['1'].largest, { global:0.75, zh:null });
  // As working the day out from today gives.
  const index = map['twitch_series/index.json'];
  const { plan:own } = analyzeGame({ id:'1', record:index.games['1'], index, chunks:{ '2026-11':map['twitch_series/1/2026-11-heat.json'] }, date:'2026-11-28', now:NOW, times:new Map() });
  assert.deepEqual(plan.games['1'].plan, plain(storedPlan(own)));
  for (const channel of [SLOT_DEFAULTS, { viewers:100, start:22, end:2 }]) {
    assert.deepEqual(tableFit(slots.today, '1', channel), plain(fitGame(own.facts, channel)));
    assert.deepEqual(slotViews(unpackFacts(slots.hours['1']), channel), slotViews(own.facts, channel));
  }
  // The full month stands in for a missing heat file, and a day without a snapshot has no list.
  assert.deepEqual(plain(buildPastPlans(reader(files({ heat:false })), '2026-11-28')).plan, plan);
  assert.equal(buildPastPlans(reader(map), '2026-11-20'), null);
});

test('every day is worked out in the first deploy of a day or after a change of the code, otherwise only yesterday', () => {
  const days = ['2026-11-27', '2026-11-28', '2026-11-29'], live = { schema_version:1, built_for:'2026-11-30', code:'a' };
  assert.deepEqual(daysToBuild(days, '2026-11-30', 'a', live), ['2026-11-29']);
  assert.deepEqual(daysToBuild(days, '2026-11-30', 'a', live, day => day !== '2026-11-27'), ['2026-11-27', '2026-11-29']);
  for (const other of [null, { ...live, built_for:'2026-11-29' }, { ...live, built_for:null }, { ...live, schema_version:0 }]) assert.deepEqual(daysToBuild(days, '2026-11-30', 'a', other), days);
  assert.deepEqual(daysToBuild(days, '2026-11-30', 'b', live), days);
  assert.match(codeDigest(), /^[0-9a-f]{16}$/);
});

test('the deploy writes a packed pair for each day, and a day that fails keeps the one it had', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'radar-dates-')), out = join(dir, 'twitch_plans');
  const write = (name, value) => { mkdirSync(dirname(join(dir, name)), { recursive:true }); writeFileSync(join(dir, name), JSON.stringify(value)); };
  try {
    for (const [name, json] of Object.entries(files())) write(name, json);
    assert.deepEqual(await buildAll(dir, NOW), { days:3, built:3, failed:[] });
    assert.deepEqual(readdirSync(out).sort(), ['2026-11-27', '2026-11-28', '2026-11-29'].flatMap(day => [`${day}-slots.json.gz`, `${day}.json.gz`]).concat('index.json').sort());
    const packed = readFileSync(join(out, '2026-11-28.json.gz'));
    assert.equal(validPlan(JSON.parse(gunzipSync(packed))), true);
    assert.equal((await buildAll(dir, NOW + HOUR)).built, 1);
    // A broken index: nothing can be worked out the next day, and the files stay.
    write('twitch_series/index.json', {});
    const { built, failed } = await buildAll(dir, NOW + 24 * HOUR);
    assert.deepEqual([built, failed.length], [0, 3]);
    assert.deepEqual(readFileSync(join(out, '2026-11-28.json.gz')), packed);
    assert.equal(JSON.parse(readFileSync(join(out, 'index.json'))).built_for, null);
  } finally { rmSync(dir, { recursive:true, force:true }); }
});

test('the page reads a packed file, unpacked by the server or not, and does not keep it in the session', async () => {
  const kept = [], value = { date:'2026-11-28' };
  for (const body of [gzipSync(JSON.stringify(value)), Buffer.from(JSON.stringify(value))]) {
    const storage = createRadarStorage({ fetch:async () => new Response(body), sessionStorage:{ getItem:() => null, setItem:key => kept.push(key) } });
    assert.deepEqual((await storage.readJSONResult('./data/twitch_plans/2026-11-28.json.gz')).data, value);
  }
  assert.deepEqual(kept, []);
});

test('the page shows the same day and the same small charts as the rules go by', () => {
  for (const date of [null, 'x', '2026-11-20', '2026-11-29', '2026-11-30', '2026-12-05']) {
    assert.equal(planDate(date, NOW), streamHeatDate(date, NOW));
    assert.equal(planThrough(date, NOW), streamHeatThrough(date, NOW));
  }
  assert.equal(CHART_SPAN.zh, cooldownThreshold('zh'));
});

test('開台選題 loads no module that judges', () => {
  const root = resolve(import.meta.dirname, '../src/features/twitch'), seen = new Set();
  const follow = file => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.[^"']+)["']/g)) if (/\.(?:js|mjs|ts)$/.test(name)) follow(resolve(dirname(file), name));
  };
  follow(join(root, 'stream-planning.js'));
  assert.ok(seen.has(join(root, 'plan-view.js')));
  const judging = ['launch-model', 'launch-advice', 'launch-curves', 'cooldown-model', 'stream-heat-model', 'trend-verdict', 'game-verdict', 'channel-fit',
    'plan-list', 'plan-game', 'plan-analysis', 'plan-prerelease', 'plan-tags', 'game-result'];
  assert.deepEqual(judging.filter(name => seen.has(join(root, `${name}.js`))), []);
});

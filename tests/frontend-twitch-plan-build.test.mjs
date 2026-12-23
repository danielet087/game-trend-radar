import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPastPlans, buildPlan, buildPlans, closingList } from '../scripts/build_twitch_plan.mjs';
import { normalize } from '../src/features/twitch/snapshot.js';
import { SLOT_DEFAULTS } from '../src/features/twitch/stream-slot-model.js';
import { analyzeGame } from '../src/features/twitch/plan-analysis.js';
import { consoleOpenings, earlyStarts, fitGame, launchTimes, releaseTimes, slotViews, storedPlan, tableFit, unpackFacts, validPlan, validPlanSlots } from '../src/features/twitch/plan-list.js';
import { launchAnchor } from '../src/features/twitch/launch-model.js';
import { adviceOf } from '../src/features/twitch/trend-verdict.js';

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
      games:{ '1':record('1'), '2':record('2') } },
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

test('the deploy works out each game once, as the page would, with the labels for the default 我的台', () => {
  const data = files(), read = reader(data);
  const plan = buildPlan(read, { now:NOW, computedAt:'2026-11-30T05:31:00Z' });
  assert.equal(validPlan(plan), true);
  assert.deepEqual([plan.date, plan.snapshot_generated_at, plan.index_generated_at], ['2026-11-30', generated, generated]);
  assert.deepEqual(plan.channel, { viewers:60, start:11, end:15 });
  assert.deepEqual(Object.fromEntries(Object.entries(plan.games).map(([id, item]) => [id, item.state])), { '1':'ready', '2':'ready', '4':'none' });
  assert.equal(plan.games['4'].message, '尚無逐時紀錄');
  // 20 channels over 30 viewers, 7 over 60: worth streaming. In Chinese the night is one channel's. The small game is thin, and nobody streams it in Chinese in its first week.
  assert.deepEqual(plan.games['1'].fit, { global:['hot', 'clear'], zh:['watch', 'zh_one_night'] });
  assert.deepEqual(plan.games['2'].fit, { global:['trial', 'few_channels'], zh:['watch', 'week_nobody'] });
  assert.deepEqual(plan.groups, { '1':{ global:'hot', zh:'watch' }, '2':{ global:'trial', zh:'watch' }, '4':{ global:'none', zh:'none' } });
  // The same analysis and labels the page works out from the same hours.
  const index = read('twitch_series/index.json'), snapshot = normalize(read('twitch_live.json'));
  for (const id of ['1', '2']) {
    const chunks = { '2026-11':read(`twitch_series/${id}/2026-11-heat.json`) };
    const { plan: own } = analyzeGame({ id, record:index.games[id], index, chunks, date:'2026-11-30', now:NOW, times:releaseTimes(snapshot) });
    assert.deepEqual(plan.games[id].plan, JSON.parse(JSON.stringify(storedPlan(own))));
    assert.deepEqual(plan.games[id].fit, fitGame(own.facts, SLOT_DEFAULTS));
    assert.deepEqual(plan.games[id].slot, JSON.parse(JSON.stringify(slotViews(own.facts, SLOT_DEFAULTS))));
  }
  assert.deepEqual([plan.games['1'].slot.global.viewers, plan.games['1'].slot.global.ahead, plan.games['1'].slot.global.watched], [6000, 7, 20]);
  assert.equal(plan.games['2'].plan.silent, true);
  // Without the live file, yesterday is worked out again for the games yesterday's list held.
  assert.deepEqual(plan.previous, { date:'2026-11-29', source:'recomputed', groups:{ '1':{ global:'hot', zh:'watch' } } });
  assert.deepEqual([...closingList(read, '2026-11-29')], ['1']);
  assert.equal(closingList(read, '2026-11-28'), null);
});

test('each game has the two play TAGs of its card in Steam\'s Chinese, today and on a past day', () => {
  const data = files(), played = (map = data) => { const { games } = buildPlan(reader(map), { now:NOW }); return [games['1'].play, games['2'].play]; };
  // No Steam record, no TAGs of its own and no profile: nothing to say.
  assert.deepEqual(played(), [[], []]);
  const labels = { FPS:'第一人稱射擊', PvP:'玩家對戰', 'Sci-fi':'科幻', Horror:'恐怖', Shooter:'射擊', Puzzle:'解謎' };
  // On no Steam (Path of Exile 2 at first), IGDB's genres and themes, in the words the store has for other games.
  data['twitch_profiles.json'] = { schema_version:1, games:{ '1':{ genres:['Puzzle'], themes:[] }, '2':{ genres:['Shooter', 'Music', 'Indie'], themes:['Horror'] } } };
  data['steam_references.json'] = { schema_version:1, games:[{ appid:900, tags:['Horror'], tag_labels_zh_tw:labels }] };
  assert.deepEqual(played(), [['解謎'], ['射擊', '恐怖']]);
  // The snapshot's match, then the catalog's record, which is read again when the store changes.
  Object.assign(data['twitch_live.json'].candidate_games[0], { steam_matches:[{ steam_appid:'77', display_name:'主力遊戲', tags:['Horror', 'Co-op'], tag_labels_zh_tw:{ Horror:'恐怖', 'Co-op':'合作' } }] });
  assert.deepEqual(played()[0], ['恐怖', '合作']);
  data['catalog.json'] = { version:3, generated_at:generated, count:1, games:[{ appid:77, name:'主力遊戲', release_start:'2026-11-20', tags:['Sci-fi', 'PvP', 'FPS', 'Racing'], tag_labels_zh_tw:labels }] };
  assert.deepEqual(played()[0], ['第一人稱射擊', '玩家對戰']);
  // A record names its own Steam edition: the one its launch counts from.
  data['twitch_series/index.json'].games['1'].release_reference.steam_appid = '900';
  assert.deepEqual(played()[0], ['恐怖']);
  data['twitch_series/index.json'].games['1'].release_reference.steam_appid = '77';
  // A TAG without a Chinese name yet is passed over, and a past day has the TAGs too.
  data['catalog.json'].games[0].tags = ['Hero Shooter', 'PvP', 'FPS'];
  assert.deepEqual(played()[0], ['第一人稱射擊', '玩家對戰']);
  assert.deepEqual(buildPastPlans(reader(data), '2026-11-29').plan.games['1'].play, ['第一人稱射擊', '玩家對戰']);
  assert.equal(buildPlan(reader(data), { now:NOW }).games['4'].play, undefined);
});

test('each game has the numbers 我的收藏 may know it by, today and on a past day', () => {
  const data = files(), ids = (map = data) => { const { games } = buildPlan(reader(map), { now:NOW }); return ['1', '2', '4'].map(id => games[id].ids); };
  assert.deepEqual(ids(), [[], [], []]);
  // Its Steam match, then the one the launch counts from; the snapshot's IGDB number, else the profile's. A game without hourly records too.
  Object.assign(data['twitch_live.json'].candidate_games[0], { igdb_id:'501', steam_matches:[{ steam_appid:'77', display_name:'主力遊戲' }] });
  data['twitch_series/index.json'].games['1'].steam_appids = ['77', '78'];
  data['twitch_profiles.json'] = { schema_version:1, games:{ '1':{ igdb_id:999 }, '2':{ igdb_id:502 }, '4':{ igdb_id:504 } } };
  assert.deepEqual(ids(), [[77, 78, 'igdb:501'], ['igdb:502'], ['igdb:504']]);
  // A Steam page that names the Twitch game: a reference, or a game listed for its Twitch viewers.
  data['steam_references.json'] = { schema_version:1, games:[{ appid:900, reference:{ igdb_ids:[502], twitch_game_ids:['2'] } }, { appid:901, reference:{ igdb_ids:[9] } }] };
  data['catalog.json'] = { version:3, generated_at:generated, count:2, games:[{ appid:77, name:'主力遊戲' }, { appid:940, name:'新進遊戲', twitch_admission:{ twitch_game_id:'4', igdb_id:504 } }] };
  assert.deepEqual(ids(), [[77, 78, 'igdb:501'], [900, 'igdb:502'], [940, 'igdb:504']]);
  // That day's snapshot has no IGDB number of its own.
  assert.deepEqual(buildPastPlans(reader(data), '2026-11-29').plan.games['1'].ids, [77, 78, 'igdb:999']);
});

test('each game has what 我的條件 may ask of it, as its card and Steam in Taiwan have it, today and on a past day', () => {
  const data = files(), terms = (map = data) => { const { games } = buildPlan(reader(map), { now:NOW }); return ['1', '2', '4'].map(id => games[id].terms); };
  // On no list and without a profile: nothing is known, so nothing is said.
  assert.deepEqual(terms(), [{}, {}, {}]);
  // A listed Steam game with its price now, one listed for its consoles (GTA VI on PS5), and one that only IGDB knows.
  data['twitch_series/index.json'].games['1'].steam_appids = ['77'];
  data['catalog.json'] = { version:3, generated_at:generated, count:1, games:[{ appid:77, name:'主力遊戲', followers:9000, release_start:'2026-11-20', language_support:{ tchinese:true, english:true } }] };
  data['store_facts.json'] = { schema_version:1, checked_at:generated, currency:'TWD', country:'TW',
    games:{ '77':{ checked_at:generated, price:{ free:false, final_cents:44800, original_cents:56000, discount_pct:20 } } } };
  data['nintendo_upcoming.json'] = JSON.parse(readFileSync('tests/fixtures/site-data/nintendo_upcoming.json', 'utf8'));
  data['twitch_profiles.json'] = { schema_version:1, games:{ '2':{ igdb_id:52189 }, '4':{ twitch_game_id:'4', igdb_id:504, name:'新進遊戲', platforms:[{ id:39, name:'iOS' }, { id:6, name:'PC (Microsoft Windows)' }] } } };
  const first = { languages:['tchinese', 'chinese', 'english'], price:448, platforms:['PC'] };
  assert.deepEqual(terms(), [first, { platforms:['PS5'] }, { platforms:['PC'] }]);
  assert.deepEqual(buildPastPlans(reader(data), '2026-11-29').plan.games['1'].terms, first);
  // Free is a price; a game for phones only is known to be on none of the platforms asked for.
  data['store_facts.json'].games['77'].price = { free:true };
  data['twitch_profiles.json'].games['4'].platforms = [{ id:39, name:'iOS' }];
  assert.deepEqual(terms(), [{ ...first, price:0 }, { platforms:['PS5'] }, { platforms:[] }]);
});

test('yesterday comes from the live file: its groups after midnight, then carried through the day', () => {
  const read = reader(files());
  const yesterday = { ...buildPlan(read, { now:NOW }), date:'2026-11-29', groups:{ '1':{ global:'hot', zh:'hot' }, '2':{ global:'skip', zh:'skip' } } };
  const today = buildPlan(read, { now:NOW, previous:yesterday });
  assert.deepEqual(today.previous, { date:'2026-11-29', source:'published', groups:yesterday.groups });
  const later = buildPlan(read, { now:NOW + HOUR, previous:today });
  assert.deepEqual(later.previous, today.previous);
  // A file of another schema, or older than yesterday, is worked out again.
  assert.equal(buildPlan(read, { now:NOW, previous:{ ...yesterday, schema_version:1 } }).previous.source, 'recomputed');
  assert.equal(buildPlan(read, { now:NOW, previous:{ ...yesterday, date:'2026-11-28' } }).previous.source, 'recomputed');
});

test('the second file has every other 我的台, today and at the end of yesterday, in the same words as working it out', () => {
  const read = reader(files()), { plan, slots } = buildPlans(read, { now:NOW }), file = JSON.parse(JSON.stringify(slots()));
  assert.equal(validPlanSlots(file, plan), true);
  assert.equal(validPlanSlots(file, { ...plan, now:NOW + HOUR }), false);
  assert.equal(validPlanSlots({ ...file, schema_version:1 }), false);
  const index = read('twitch_series/index.json'), snapshot = normalize(read('twitch_live.json'));
  for (const id of ['1', '2']) {
    const { plan: own } = analyzeGame({ id, record:index.games[id], index, chunks:{ '2026-11':read(`twitch_series/${id}/2026-11-heat.json`) },
      date:'2026-11-30', now:NOW, times:releaseTimes(snapshot) });
    for (const channel of [SLOT_DEFAULTS, { viewers:30, start:11, end:15 }, { viewers:100, start:19, end:23 }, { viewers:50, start:22, end:2 }, { viewers:60, start:0, end:24 }]) {
      assert.deepEqual(tableFit(file.today, id, channel), JSON.parse(JSON.stringify(fitGame(own.facts, channel))), JSON.stringify(channel));
      assert.deepEqual(slotViews(unpackFacts(file.hours[id]), channel), slotViews(own.facts, channel));
    }
  }
  assert.equal(tableFit(file.today, '4', SLOT_DEFAULTS), null);
  // Yesterday's list held game 1 only; tomorrow carries today's table as published.
  assert.deepEqual([file.previous.source, Object.keys(file.previous.games)], ['recomputed', ['1']]);
  const carried = buildPlans(read, { now:NOW, previousSlots:{ ...file, date:'2026-11-29' } }).slots();
  assert.deepEqual(carried.previous, { date:'2026-11-29', source:'published', ...file.today });
  assert.deepEqual(buildPlans(read, { now:NOW + HOUR, previousSlots:carried }).slots().previous, carried.previous);
});

test('the monthly review counts the launch days 提前試玩 would have planned and how they went', async () => {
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

test('a game whose early play has opened leaves 提前試玩 and is judged from the opening', () => {
  // Like Warhammer 40,000: Dawn of War IV (the owner, 2026-12-02 23:39): early play from 12/05 00:00, launch 12/08.
  const opening = taipei('2026-12-05T00:00:00'), from = taipei('2026-12-02T00:00:00'), appid = '2272360';
  const busy = { [taipei('2026-12-04T23:00:00')]:[1719, 36], [opening]:[10507, 137], [opening + HOUR]:[28099, 446], [opening + 2 * HOUR]:[33053, 509] };
  const index = (viewers = true) => {
    const months = {}, hours = {};
    for (let at = from; at <= opening + 2 * HOUR; at += HOUR) {
      const [viewer_count, streamer_count] = viewers ? busy[at] ?? [0, 0] : [0, 0];
      months[stamp(at)] = stamp(at + 600000);
      hours[stamp(at)] = { generated_at:stamp(at + 600000), viewer_count, streamer_count, streamer_counts_above_viewers:[0, 0, 0, 0], audience_regions:{ zh:zh(0, 0) } };
    }
    const record = { name:'提前玩遊戲', display_name:'提前玩遊戲', archive_eligible:true, tracking_status:'active', months:['2026-12'],
      first_hour:stamp(from), last_hour:stamp(opening + 2 * HOUR),
      release_reference:{ date:'2026-12-08', precision:'day', source:'Steam 台灣商店', steam_appid:appid } };
    return { index:{ schema_version:1, timezone:'Asia/Taipei', generated_at:generated, months:{ '2026-12':months }, games:{ '9':record } },
      chunks:{ '2026-12':{ schema_version:1, timezone:'Asia/Taipei', game_id:'9', month:'2026-12', projection:'stream_heat_v2', hours } }, record };
  };
  const facts = { schema_version:1, games:{ [appid]:{ checked_at:'2026-12-04T00:00:00Z',
    advance_access:{ starts_at:'2026-12-04T16:00:00Z', editions:['提前玩遊戲 Commander Edition'] } } } };
  const early = earlyStarts(facts);
  assert.deepEqual([...early], [[appid, opening]]);
  assert.deepEqual([...earlyStarts(null)], []);
  const times = new Map([[appid, '2026-12-07T16:00:00Z']]);
  const judge = (now, early, viewers) => analyzeGame({ id:'9', ...index(viewers), upcoming:true, date:'2026-12-05', now, times, early });
  // Before the opening it is 提前試玩.
  const before = judge(taipei('2026-12-04T23:30:00'), early);
  assert.deepEqual([before.state, before.plan.launch.stage, adviceOf(before.plan.verdicts.global)], ['ready', 'prelaunch', '首日值得排']);
  assert.ok(before.plan.pre);
  // From the opening it is judged as a launch day among the others, by 提前玩 hours.
  const open = judge(opening + 2.5 * HOUR, early);
  assert.deepEqual([open.state, open.plan.pre, open.plan.launch.stage], ['ready', null, 'first']);
  assert.deepEqual([adviceOf(open.plan.verdicts.global), open.plan.verdicts.global.label], ['值得開', '首日熱門']);
  assert.equal(open.plan.tiles.global.per, '提前玩 3 小時');
  assert.deepEqual(storedPlan(open.plan).launch, { stage:'first', anchor:{ startAt:opening, kind:'early_play', releaseAt:taipei('2026-12-08T00:00:00') } });
  // Without store facts it stays 提前試玩, and nobody streaming it keeps it hidden, as before its release.
  assert.ok(judge(opening + 2.5 * HOUR, null).plan.pre);
  assert.equal(judge(opening + 2.5 * HOUR, early, false).state, 'hidden');
});

// 2026-12-06, the owner: 開台選題用最早能玩的平台 「改」 — 進擊的巨人３ plays on PS5 at 00:00 and on
// Steam at 09:00 Taiwan time, and its PS5 deluxe edition three days before at 00:00.
const titanPS5 = { date:'2026-12-10', platform:'PS5', precision:'day', region:'taiwan', source:'official_registry',
  date_basis:'taiwan_official_calendar_day', source_date:'2026-12-10', source_timestamp:null, source_region:'taiwan',
  time_zone:'Asia/Taipei', timestamp_taipei_date:null, timezone_status:'taiwan_official_date', taiwan_release_confirmed:true,
  official_source_url:'https://store.playstation.com/zh-hant-tw/product/JP0106-PPSA25406_00-APP052554D424C45',
  official_source_name:'PlayStation Store 台灣', official_verified_at:'2026-12-05T16:00:39Z',
  official_product_id:'JP0106-PPSA25406_00-APP052554D424C45', official_concept_id:null, official_release_time_utc:'2026-12-09T16:00:00Z' };
const titanEarly = { edition:'數位豪華版', title:'進擊的巨人３ 數位豪華版', url:'https://store.playstation.com/zh-hant-tw/product/JP0106-PPSA25406_00-AOT3DLCDDX000001',
  starts_at:'2026-12-06T16:00:00Z', release_time_utc:'2026-12-09T16:00:00Z', source:'PlayStation Store 台灣', checked_at:'2026-12-05T16:00:39Z' };
const titan = (changes = {}) => ({ schema_version:1, games:[{ id:'igdb:404715', igdb_id:404715,
  websites:[{ url:'https://store.steampowered.com/app/2916700' }], releases:[titanPS5], platform_early_access:{ PS5:titanEarly }, ...changes }] });

test('a console version playable before Steam opens the launch, and its early edition early play', () => {
  assert.deepEqual(consoleOpenings(titan()), { '2916700':{ release_at:'2026-12-09T16:00:00Z', early_at:'2026-12-06T16:00:00Z',
    early_edition:'數位豪華版', early_release_at:'2026-12-09T16:00:00Z' } });
  // Only the Taiwan store's audited time, an early edition that holds up, and one Steam game.
  assert.deepEqual(consoleOpenings(titan({ releases:[{ ...titanPS5, official_release_time_utc:'2026-12-11T16:00:00Z' }], platform_early_access:{} })), {});
  assert.deepEqual(consoleOpenings(titan({ websites:[{ url:'https://store.steampowered.com/app/2916700' }, { url:'https://store.steampowered.com/app/1' }] })), {});
  assert.deepEqual(consoleOpenings(null), {});
  // A PS5 demo alone counts too, and leaves the launch and early play as they were.
  const demo = consoleOpenings(titan({ releases:[], platform_early_access:{}, platform_demos:{ PS5:{ released_at:'2026-12-01T01:00:00Z', url:titanEarly.url, checked_at:titanEarly.checked_at } } }));
  assert.deepEqual(demo, { '2916700':{ release_at:null, early_at:null, demo_at:'2026-12-01T01:00:00Z' } });
  const only = launchTimes(new Map(), null, demo);
  assert.deepEqual([only.early.size, only.times.get('2916700'), only.offers.get('2916700').ps5.demo_at], [0, { steam:null, console:null, started:null }, '2026-12-01T01:00:00Z']);
  const steam = new Map([['2916700', '2026-12-10T01:00:00Z']]);
  const facts = { games:{ 2916700:{ advance_access:{ starts_at:'2026-12-07T01:00:00Z' } }, 801:{ early_access:{ started_at:'2026-12-05T04:12:00Z' } } } };
  const { times, early } = launchTimes(steam, facts, consoleOpenings(titan()));
  assert.deepEqual(times.get('2916700'), { steam:'2026-12-10T01:00:00Z', console:'2026-12-09T16:00:00Z', started:null });
  assert.deepEqual(times.get('801'), { steam:null, console:null, started:'2026-12-05T04:12:00Z' });
  assert.equal(early.get('2916700'), Date.parse('2026-12-06T16:00:00Z'));
  assert.equal(launchTimes(steam, null, {}).early.size, 0);
  // The launch counts from PS5's 00:00, early play from the PS5 edition's.
  const record = { release_reference:{ date:'2026-12-10', precision:'day', source:'Steam 台灣商店', steam_appid:'2916700' } };
  const at = launchAnchor(record, [], Date.parse('2026-12-10T05:00:00Z'), times.get('2916700'), early.get('2916700'));
  assert.deepEqual([at.kind, stamp(at.launchAt)], ['release', '2026-12-09T16:00:00Z']);
  const before = launchAnchor(record, [], Date.parse('2026-12-07T00:00:00Z'), times.get('2916700'), early.get('2916700'));
  assert.deepEqual([before.kind, stamp(before.launchAt), stamp(before.releaseAt)], ['early_play', '2026-12-06T16:00:00Z', '2026-12-09T16:00:00Z']);
  // Steam alone counted from 09:00.
  assert.equal(stamp(launchAnchor(record, [], Date.parse('2026-12-10T05:00:00Z'), steam.get('2916700'), null).launchAt), '2026-12-10T01:00:00Z');
});

test('the deploy carries the console openings it used, and the list works the same with them', () => {
  const data = { ...files(), 'nintendo_upcoming.json':titan() }, read = reader(data);
  const plan = buildPlan(read, { now:NOW, computedAt:'2026-11-30T05:31:00Z' });
  assert.equal(validPlan(plan), true);
  assert.deepEqual(plan.openings, { '2916700':{ release_at:'2026-12-09T16:00:00Z', early_at:'2026-12-06T16:00:00Z',
    early_edition:'數位豪華版', early_release_at:'2026-12-09T16:00:00Z' } });
  assert.deepEqual(buildPlan(reader(files()), { now:NOW, computedAt:'2026-11-30T05:31:00Z' }).openings, {});
  // A list from before the openings still reads.
  assert.equal(validPlan({ ...plan, openings:undefined }), true);
  assert.equal(validPlan({ ...plan, openings:[] }), false);
});

test('a 黑馬 label keeps why beside it, on today\'s list and on a past date', () => {
  // On PS5 from 11/26 00:00 and on Steam 25 hours later: 600 viewers on its first day, 1,200 on its third.
  const data = files(), from = taipei('2026-11-26T00:00:00'), appid = 2916700, index = data['twitch_series/index.json'];
  const hours = Object.fromEntries(Array.from({ length:(END - from) / HOUR + 1 }, (_, i) => {
    const at = from + i * HOUR, day = Math.floor(i / 24);
    return [stamp(at), { generated_at:stamp(at + 600000), viewer_count:[600, 900, 1200][day] ?? 1300, streamer_count:44 + 10 * day,
      streamer_counts_above_viewers:[3, 2, 1, 0], audience_regions:{ zh:zh(0, 0) } }];
  }));
  data['twitch_series/6/2026-11-heat.json'] = { ...data['twitch_series/1/2026-11-heat.json'], game_id:'6', hours };
  index.games['6'] = { ...index.games['1'], name:'黑馬遊戲', display_name:'黑馬遊戲', first_hour:stamp(from),
    release_reference:{ date:'2026-11-26', precision:'day', source:'Steam 台灣商店', steam_appid:String(appid) } };
  const listed = { ...data['twitch_live.json'].candidate_games[0], game_id:'6', game_name:'黑馬遊戲' };
  data['twitch_live.json'].candidate_games.push(listed);
  const [closing] = Object.values(data['twitch_history_close/2026-11-29.json'].hours);
  closing.games.push({ ...listed, verification:{ status:'new', observed_at:closing.generated_at } });
  data['catalog.json'] = { version:3, generated_at:generated, count:1, games:[{ appid, name:'黑馬遊戲', followers:1000, release_start:'2026-11-27', release_time_utc:'2026-11-26T17:00:00Z' }] };
  data['nintendo_upcoming.json'] = titan({ platform_early_access:{},
    releases:[{ ...titanPS5, date:'2026-11-26', source_date:'2026-11-26', official_release_time_utc:'2026-11-25T16:00:00Z' }] });
  const why = ['11/27 Steam 也開賣後變多', '第 3 天是首日 2 倍，開台 44→64'];
  const today = buildPlan(reader(data), { now:NOW }), past = buildPastPlans(reader(data), '2026-11-29').plan;
  for (const plan of [today, past]) {
    assert.deepEqual([plan.games['6'].plan.horse, plan.games['6'].plan.horseWhy], ['黑馬候選', why]);
    // No label, no lines: the file does not grow for the other games.
    assert.deepEqual([plan.games['1'].plan.horse, Object.hasOwn(plan.games['1'].plan, 'horseWhy')], [null, false]);
    assert.equal(validPlan(plan), true);
  }
  // Without the PS5 store's time only the numbers are left.
  delete data['nintendo_upcoming.json'];
  data['catalog.json'].games[0].release_time_utc = '2026-11-25T16:00:00Z';
  assert.deepEqual(buildPlan(reader(data), { now:NOW }).games['6'].plan.horseWhy, why.slice(1));
});

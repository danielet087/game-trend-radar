import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateStart, dayOf } from '../src/features/twitch/series.js';
import { trialWindow } from '../src/features/twitch/stream-planning-model.js';
import { latestRanks } from '../src/features/twitch/stream-slot-model.js';
import { MY_CHANNEL_KEY, channelKey, channelOf, onMyChannelChange, readMyChannel, saveMyChannel } from '../src/features/twitch/my-channel.js';
import { channelRanks, compareMine, mineKey, placeKind, placeNote, placeText } from '../src/features/twitch/plan-ranks.js';
import { PRE_CALLS, editionName, earlyPlayNote, earlyPlayText, prereleaseActivity, prereleaseCall, prereleaseMeta, prereleaseTags } from '../src/features/twitch/plan-prerelease.js';
import { earlyPlay } from '../src/features/detail/store.js';
import { chineseConcentration, chineseGap, largestShare } from '../src/features/twitch/plan-tags.js';
import { ACTIONABLE, changeMark, planGroup, recomputedGroups, storedPlan, validPlan } from '../src/features/twitch/plan-list.js';
import { planGame } from '../src/features/twitch/plan-game.js';
import { normalize } from '../src/features/twitch/snapshot.js';
import { projectRows } from '../src/features/twitch/region-views.js';
import { bigLaunchAmong, bigLaunches, daysThrough, fellDuring, launchDaysText } from '../src/features/twitch/big-launches.js';

const HOUR = 3600000, DAY = 24 * HOUR;
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
const now = Date.parse('2026-11-30T13:30:00+08:00');

test('我的台 keeps valid settings in this browser and tells every page when they change', () => {
  const store = new Map();
  globalThis.localStorage = { getItem:key => store.get(key) ?? null, setItem:(key, value) => store.set(key, String(value)) };
  globalThis.document = new EventTarget();
  globalThis.window = new EventTarget();
  try {
    assert.deepEqual(readMyChannel(), { viewers:60, start:11, end:15 });
    assert.deepEqual(channelOf({ viewers:45, start:'25', end:'x' }), { viewers:60, start:11, end:15 });
    assert.deepEqual(channelOf({ viewers:'100', start:22, end:2 }), { viewers:100, start:22, end:2 });
    // An end equal to the start is one hour.
    assert.deepEqual(channelOf({ viewers:30, start:9, end:9 }), { viewers:30, start:9, end:10 });
    const heard = [];
    const events = new AbortController();
    onMyChannelChange(channel => heard.push(channelKey(channel)), events.signal);
    saveMyChannel({ viewers:30, start:20, end:24 });
    assert.deepEqual(JSON.parse(store.get(MY_CHANNEL_KEY)), { viewers:30, start:20, end:24 });
    assert.deepEqual(readMyChannel(), { viewers:30, start:20, end:24 });
    // Another tab's change arrives as a storage event.
    store.set(MY_CHANNEL_KEY, JSON.stringify({ viewers:100, start:0, end:3 }));
    const other = new Event('storage');
    other.key = MY_CHANNEL_KEY;
    window.dispatchEvent(other);
    assert.deepEqual(heard, ['30:20:24', '100:0:3']);
    events.abort();
    store.set(MY_CHANNEL_KEY, '{oops');
    assert.deepEqual(readMyChannel(), { viewers:30, start:20, end:24 });
  } finally {
    delete globalThis.localStorage; delete globalThis.document; delete globalThis.window;
  }
});

// Seven closed days of one slot hour (11:00) and the hours after it, with the
// four viewer tiers (30, 50, 60, 100) in both regions.
function slotFixture(days, { through = now } = {}) {
  const period = trialWindow(0, through);
  const index = { months:{}, games:{ '1':{ tracking_status:'active', release_reference:{ date:'2026-11-01', precision:'day' } } } }, chunks = {};
  const put = (at, row) => {
    const stamp = iso(at), month = dayOf(at).slice(0, 7), generated_at = iso(at + 60000);
    (index.months[month] ||= {})[stamp] = generated_at;
    if (row) (chunks[month] ||= { hours:{} }).hours[stamp] = { generated_at, ...row };
  };
  period.slots.forEach((day, i) => put(day + 11 * HOUR, days[i]));
  return { index, chunks, period, put };
}
const hourRow = (viewers, tiers, zh = [0, 0, [0, 0, 0, 0]]) => ({ viewer_count:viewers, streamer_count:Math.max(tiers[0], 1) + 2,
  streamer_counts_above_viewers:tiers, audience_regions:{ zh:{ viewer_count:zh[0], streamer_count:zh[1], streamer_counts_above_viewers:zh[2],
    measurement_source:'helix_language_filter' } } });

test('a card ranks the channel in its slot in both regions, or by the latest hour before three days', () => {
  const channel = { viewers:60, start:11, end:12 };
  const days = Array.from({ length:7 }, () => hourRow(6300, [20, 12, 7, 4], [4200, 30, [9, 6, 4, 2]]));
  const { index, chunks } = slotFixture(days);
  const ranks = channelRanks(index, chunks, '1', now, channel);
  assert.deepEqual(ranks, { basis:'slot', global:{ low:7, high:7, viewers:6300 }, zh:{ low:4, high:4, viewers:4200 } });
  assert.equal(placeText(ranks.global), '第 8 名');
  assert.equal(placeKind(ranks.global, channel), 'seen');
  assert.equal(placeNote(ranks.global, 'seen', 'slot'), '這段約 6,300 人在看');
  // 30 viewers: the 30 tier counts 20 channels ahead.
  const small = channelRanks(index, chunks, '1', now, { ...channel, viewers:30 });
  assert.equal(placeKind(small.global, { ...channel, viewers:30 }), 'buried');
  assert.equal(placeNote(small.global, 'buried', 'slot'), '前面 20 台比你多人');
  // Two days only: the latest hour within three hours, with its viewers.
  const fresh = slotFixture([null, null, null, null, null, hourRow(500, [3, 2, 1, 0]), hourRow(500, [3, 2, 1, 0])]);
  const top = now - now % HOUR;
  fresh.put(top - HOUR, hourRow(2739, [9, 5, 4, 1], [3, 1, [0, 0, 0, 0]]));
  const latest = channelRanks(fresh.index, fresh.chunks, '1', now, channel);
  assert.deepEqual(latest, { basis:'latest', at:top - HOUR, global:{ low:4, high:4, viewers:2739 }, zh:{ low:0, high:0, viewers:3 } });
  assert.equal(placeNote(latest.global, placeKind(latest.global, channel), 'latest'), '這一小時 2,739 人在看');
  assert.equal(placeNote(latest.zh, placeKind(latest.zh, channel), 'latest'), '這一小時幾乎沒人看');
  assert.deepEqual(latestRanks(fresh.index, fresh.chunks, '1', now, 60).viewers, { global:2739, zh:3 });
  assert.equal(channelRanks(fresh.index, fresh.chunks, '1', now + 4 * HOUR, channel), null);
});

test('我開的話排得前面 puts the seen places first by viewers, then the others by place, the empty slots last', () => {
  const channel = { viewers:60 };
  const place = (low, viewers) => ({ global:{ low, high:low, viewers } });
  const games = { busy:place(7, 6300), quiet:place(1, 135), small:place(0, 20), buried:place(46, 38650), near:place(12, 900),
    grand:place(374, 318635), none:null, tight:place(1, 100) };
  const order = Object.keys(games).sort((a, b) => compareMine(mineKey(games[a], 'global', channel), mineKey(games[b], 'global', channel)));
  assert.deepEqual(order, ['busy', 'quiet', 'tight', 'near', 'buried', 'grand', 'small', 'none']);
  assert.equal(placeKind(games.tight.global, channel), 'top');
  assert.equal(placeNote(games.tight.global, 'top', 'slot'), '這段約 100 人在看');
  assert.equal(placeNote(games.small.global, 'empty', 'slot'), '這段幾乎沒人看');
  assert.equal(placeText({ low:5, high:8 }), '第 6～9 名');
  assert.equal(placeNote({ low:12, high:15, viewers:3000 }, 'buried', 'slot'), '前面 12～15 台比你多人');
});

// Hourly rows of the last days before `end`, worldwide and in Chinese.
function hours(end, count, make) {
  return Array.from({ length:count }, (_, i) => {
    const at = end - (count - i) * HOUR;
    return { hour:iso(at), generated_at:iso(at + 60000), status:'observed', ...make(at, i) };
  });
}

test('上市前 activity is the last three days with an hour of 100 viewers, and its tags follow the launch-day rule', () => {
  const top = now - now % HOUR;
  const rows = hours(top + HOUR, 80, (at, i) => ({ viewer_count:i === 60 ? 10589 : i === 5 ? 99999 : 900, streamer_count:i === 60 ? 259 : 40,
    audience_regions:{ zh:{ viewer_count:i === 61 ? 26 : i === 62 ? 10 : 0, streamer_count:i === 61 ? 3 : i === 62 ? 5 : 0, measurement_source:'helix_language_filter' } } }));
  const activity = prereleaseActivity(rows, projectRows(rows, 'zh'), now);
  // The 99,999 hour is older than three days.
  assert.deepEqual(activity.peak, { at:Date.parse(rows[60].hour), viewers:10589, channels:259 });
  assert.deepEqual(activity.zh, { viewers:26, channels:5 });
  assert.equal(activity.values.global.length, 72);
  assert.equal(activity.values.global.at(-1), 900);
  assert.deepEqual(prereleaseTags(activity), ['broad']);
  assert.deepEqual(prereleaseTags({ peak:{ viewers:6576, channels:6 }, zh:{ viewers:0 } }), ['narrow']);
  assert.deepEqual(prereleaseTags({ peak:{ viewers:111, channels:4 }, zh:{ viewers:93 } }), ['zh']);
  // 快上市's one conclusion: plan the launch day only when many channels carried the busiest hour.
  assert.equal(prereleaseCall(activity), 'plan');
  assert.equal(prereleaseCall({ peak:{ viewers:7269, channels:2 }, zh:{ viewers:0 } }), 'wait');
  assert.equal(prereleaseCall({ peak:{ viewers:160, channels:4 }, zh:{ viewers:0 } }), 'wait');
  assert.deepEqual(PRE_CALLS, { plan:'上市當天可以排', wait:'上市當天再看' });
  const quiet = hours(top + HOUR, 72, () => ({ viewer_count:99, streamer_count:1 }));
  assert.equal(prereleaseActivity(quiet, projectRows(quiet, 'zh'), now), null);
  // An hour collected after `now` does not count.
  const late = hours(top + HOUR, 2, () => ({ viewer_count:500, streamer_count:3 })).map(row => ({ ...row, generated_at:iso(now + HOUR) }));
  assert.equal(prereleaseActivity(late, [], now), null);
});

test('上市前 cards say when the game launches, who streams it already and which edition plays early', () => {
  const record = { first_live_hour:'2026-11-25T08:00:00Z', release_reference:{ date:'2026-12-03', precision:'day' } };
  assert.equal(prereleaseMeta(record, '2026-11-30'), '12/03 上市・還有 3 天・11/25 起有人播');
  assert.equal(prereleaseMeta({ ...record, launches:{ early_access:{ date:'2026-11-30' } } }, '2026-11-30'), '11/30 開始搶先體驗・今天開始搶先體驗・11/25 起有人播');
  const names = ['Warhammer 40,000: Dawn of War IV'];
  assert.equal(editionName('Warhammer 40,000: Dawn of War IV Commander Edition', names), 'Commander Edition');
  assert.equal(editionName('進擊的巨人３ 數位豪華版 with Pre-purchase Bonus', ['進擊的巨人３']), '數位豪華版');
  assert.equal(editionName('Deluxe Edition', names), 'Deluxe Edition');
  const access = { startsAt:Date.parse('2026-11-30T16:00:00Z'), editions:['Warhammer 40,000: Dawn of War IV Commander Edition'] };
  const launchAt = Date.parse('2026-12-03T16:00:00Z');
  assert.equal(earlyPlayText(access, names, launchAt, now), '想搶先：買 Commander Edition，12/01 00:00 起可以播');
  assert.equal(earlyPlayText(access, names, launchAt, Date.parse('2026-12-02T00:00:00Z')), '想搶先：買 Commander Edition 已經可以播（12/01 00:00 起）');
  assert.equal(earlyPlayText(access, names, launchAt, launchAt), '');
  assert.equal(earlyPlayText({ ...access, editions:[] }, names, launchAt, now), '想搶先：買高級版，12/01 00:00 起可以播');
  assert.equal(earlyPlayText({ ...access, editions:['勇者鬥惡龍怪物仙境4 怪物大師版'] }, ['勇者鬥惡龍怪物仙境4'], launchAt, now), '想搶先：買怪物大師版，12/01 00:00 起可以播');
  // Above the list: 還沒人播 for a game not in 快上市, 已開放 once it opens.
  const titan = { startsAt:Date.parse('2026-12-07T01:00:00Z'), editions:['進擊的巨人３ 數位豪華版 with Pre-purchase Bonus'] };
  const titanLaunch = Date.parse('2026-12-10T01:00:00Z'), launch = { date:'2026-12-10', label:'上市' };
  assert.equal(earlyPlayNote('進擊的巨人３', earlyPlay(titan, titanLaunch, ['進擊的巨人３'], now), launch, false), '進擊的巨人３ 數位豪華版 12/07 09:00 起（12/10 上市・還沒人播）');
  assert.equal(earlyPlayNote('進擊的巨人３', earlyPlay(titan, titanLaunch, ['進擊的巨人３'], now), launch, true), '進擊的巨人３ 數位豪華版 12/07 09:00 起（12/10 上市）');
  assert.equal(earlyPlayNote('進擊的巨人３', earlyPlay(titan, titanLaunch, ['進擊的巨人３'], Date.parse('2026-12-08T00:00:00Z')), launch, true),
    '進擊的巨人３ 數位豪華版 已開放（12/07 09:00 起，12/10 上市）');
});

test('the Chinese tags: hardly any Chinese audience for a game worth streaming, and a day carried by one channel', () => {
  const top = now - now % HOUR;
  const zh = viewers => projectRows(hours(top + HOUR, 72, () => ({ viewer_count:5000, streamer_count:50,
    audience_regions:{ zh:{ viewer_count:viewers, streamer_count:viewers ? 1 : 0, measurement_source:'helix_language_filter' } } })), 'zh');
  assert.equal(chineseGap({ group:'trial' }, zh(3), now), true);
  assert.equal(chineseGap({ group:'skip' }, zh(3), now), false);
  assert.equal(chineseGap({ group:'hot' }, zh(50), now), false);
  assert.equal(chineseGap({ group:'hot' }, zh(3).slice(-20), now), false);
  const day = dateStart('2026-11-29');
  const rows = projectRows(Array.from({ length:24 }, (_, hour) => {
    const at = day + hour * HOUR;
    return { hour:iso(at), generated_at:iso(at + 60000), status:'observed', viewer_count:9000, streamer_count:90,
      audience_regions:{ zh:{ viewer_count:hour < 6 ? 120 : 10, streamer_count:2, largest_stream_viewer_count:hour < 6 ? 110 : 9,
        measurement_source:'helix_language_filter' } } };
  }), 'zh');
  const heat = { outlook:{ latest:{ date:'2026-11-29', startAt:iso(day), complete:true, fourthHighestViewers:120 } } };
  assert.deepEqual(chineseConcentration(heat, rows, now), { share:0.9, date:'2026-11-29' });
  assert.equal(chineseConcentration({ outlook:{ latest:{ ...heat.outlook.latest, fourthHighestViewers:99 } } }, rows, now), null);
  assert.equal(chineseConcentration(heat, rows.map(row => ({ ...row, largest_stream_viewer_count:Math.round(row.viewer_count * .7) })), now), null);
  assert.equal(largestShare({ viewer_count:178818, streamer_count:2000, largest_stream_viewer_count:15532 }), null);
  assert.equal(largestShare({ viewer_count:1000, streamer_count:6, largest_stream_viewer_count:640 }), 0.64);
  // One channel always has every viewer, and a few viewers say little.
  assert.equal(largestShare({ viewer_count:24, streamer_count:1, largest_stream_viewer_count:24 }), null);
  assert.equal(largestShare({ viewer_count:1000, streamer_count:1, largest_stream_viewer_count:1000 }), null);
  assert.equal(largestShare({ viewer_count:80, streamer_count:7, largest_stream_viewer_count:50 }), null);
});

const v = (group, label) => ({ group, label });

test('a card marks what changed since the end of yesterday: newly worth streaming, or no longer', () => {
  assert.deepEqual([...ACTIONABLE], ['hot', 'trial', 'horse']);
  assert.deepEqual(changeMark('trial', 'skip'), { kind:'new', text:'今天新進' });
  // Just added, or just launched from 快上市.
  assert.deepEqual(changeMark('hot', null), { kind:'new', text:'今天新進' });
  assert.deepEqual(changeMark('hot', 'pre'), { kind:'new', text:'今天新進' });
  assert.deepEqual(changeMark('hot', 'trial'), { kind:'new', text:'今天新進' });
  assert.equal(changeMark('hot', 'hot'), null);
  assert.deepEqual(changeMark('cooled', 'hot'), { kind:'left', text:'昨天還值得開' });
  assert.deepEqual(changeMark('skip', 'trial'), { kind:'left', text:'昨天還值得試播' });
  assert.deepEqual(changeMark('unknown', 'horse'), { kind:'left', text:'昨天還是黑馬候選' });
  assert.equal(changeMark('skip', 'unknown'), null);
  assert.equal(changeMark('pre', null), null);
  assert.equal(changeMark('skip', null), null);
});

test('a card compares today with the list as it stood at the end of yesterday', () => {
  // A small game launched 11-24: 400 on its first day, 150 on 11-28 and 300 again on 11-29.
  const start = dateStart('2026-11-24');
  const viewersOn = at => [400, 300, 300, 250, 150][Math.floor((at - start) / DAY)] ?? 300;
  const rows = Array.from({ length:(dateStart('2026-11-30') + 13 * HOUR - start) / HOUR }, (_, i) => {
    const at = start + i * HOUR;
    return { hour:iso(at), generated_at:iso(at + 60000), status:'observed', viewer_count:viewersOn(at), streamer_count:10,
      streamer_counts_above_viewers:null, filtered_audience:{}, audience_regions:{ zh:{ viewer_count:0, streamer_count:0, measurement_source:'helix_language_filter' } } };
  });
  const record = { tracking_status:'active', release_reference:{ date:'2026-11-24', precision:'day' } };
  const plan = planGame(record, rows, { date:'2026-11-30', now, releaseTime:null, compare:true });
  assert.equal(plan.verdicts.global.label, '值得試播');
  assert.deepEqual([plan.before.global.label, plan.before.pre], ['先不用排', false]);
  assert.deepEqual(plan.flags, ['gap']);
  assert.equal(planGame(record, rows, { date:'2026-11-30', now, releaseTime:null }).before, null);
  // Yesterday's groups worked out again, only for the games yesterday's list held.
  assert.deepEqual(recomputedGroups([['2', plan.before], ['3', null], ['4', plan.before]], new Set(['2', '3'])), { '2':{ global:'skip', zh:'skip' } });
  assert.deepEqual(Object.keys(recomputedGroups([['2', plan.before], ['4', plan.before]], null)), ['2', '4']);
  assert.equal(planGroup(plan, 'global'), 'trial');
  assert.equal(changeMark(planGroup(plan, 'global'), recomputedGroups([['2', plan.before]], null)['2'].global).text, '今天新進');
  // What the published list keeps of a card, and what the page accepts.
  const kept = storedPlan(plan);
  assert.deepEqual(Object.keys(kept).sort(), ['asOf', 'event', 'flags', 'launch', 'pre', 'tags', 'tiles', 'verdicts']);
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), kept);
  const file = { schema_version:1, date:'2026-11-30', snapshot_generated_at:'2026-11-30T05:15:00Z', channel:{ viewers:60, start:11, end:15 },
    previous:{ date:'2026-11-29', source:'published', groups:{} }, groups:{}, games:{} };
  assert.equal(validPlan(file), true);
  assert.equal(validPlan({ ...file, previous:null }), true);
  assert.equal(validPlan({ ...file, schema_version:2 }), false);
  assert.equal(validPlan({ ...file, channel:{ viewers:60 } }), false);
});

test('the snapshot keeps Steam games followed before their release apart from the list', () => {
  const asOf = '2026-11-30T05:15:00Z', release = '2026-12-03T10:00:00Z', expires = '2027-01-02T10:00:00Z';
  const steamSource = { status:'active', first_seen_at:'2026-11-19T10:00:00Z', release_at:release, expires_at:expires };
  const registry = { schema_version:1, updated_at:asOf, games:{
    '10':{ status:'active', tracking_sources:{ 'steam:1752080':steamSource } },
    '11':{ status:'active', tracking_sources:{ 'steam:1':{ ...steamSource, release_at:'2026-11-20T00:00:00Z' } } },
    '12':{ status:'excluded', tracking_sources:{ 'steam:2':steamSource } },
  } };
  const payload = { schema_version:2, generated_at:asOf, min_viewers:7000, candidate_games:[], tracked_games:[
    { game_id:'10', game_name:'HUNGER', viewer_count:1081, streamer_count:59, largest_stream_viewer_count:233 },
    { game_id:'11', game_name:'Out now', viewer_count:50, streamer_count:3 },
    { game_id:'12', game_name:'Excluded', viewer_count:9000, streamer_count:3 },
  ] };
  const snapshot = normalize(payload, registry);
  assert.deepEqual(snapshot.games.map(game => game.game_id), ['11']);
  assert.deepEqual(snapshot.upcoming_games.map(game => [game.game_id, game.is_tracked, game.is_upcoming, game.largest_stream_viewer_count]), [['10', false, true, 233]]);
});

test('a launch with a million-viewer hour marks its three days, and a fall around it on other cards', () => {
  const index = { games: {
    '1867279146': { display_name: 'Grand Theft Auto VI', peak_viewer_count: 3202820, release_reference: { date: '2026-11-19', precision: 'day' } },
    '5': { name: 'CoD', peak_viewer_count: 200000, release_reference: { date: '2026-11-10', precision: 'day' } },
    '6': { name: 'Early', peak_viewer_count: 1500000, launches: { early_access: { date: '2026-10-01' }, full_release: { date: '2026-12-01' } } },
  } };
  const launches = bigLaunches(index);
  assert.deepEqual(launches.map(item => [item.id, item.date, item.dates.join(',')]), [
    ['1867279146', '2026-11-19', '2026-11-19,2026-11-20,2026-11-21'], ['6', '2026-12-01', '2026-12-01,2026-12-02,2026-12-03']]);
  assert.equal(launchDaysText(launches[0]), '11/19～11/21');
  assert.deepEqual(daysThrough('2026-11-22'), ['2026-11-20', '2026-11-21', '2026-11-22']);
  assert.equal(bigLaunchAmong(launches, daysThrough('2026-11-22'))?.name, 'Grand Theft Auto VI');
  assert.equal(bigLaunchAmong(launches, daysThrough('2026-11-25')), null);
  // The launch itself is not explained by its own launch.
  assert.equal(bigLaunchAmong(launches, daysThrough('2026-11-20'), '1867279146'), null);
  // The game page says a fall there may not be a cooldown only where the line falls on those days.
  const daily = values => values.map((value, i) => ({ date:`2026-11-${String(16 + i).padStart(2, '0')}`, value }));
  assert.equal(fellDuring(daily([84000, 86000, 84000, 27000, 19000, 25000]), launches[0]), true);
  assert.equal(fellDuring(daily([6000, 6000, 3500, 3500, 3500, 3500]), launches[0]), true);
  assert.equal(fellDuring(daily([20, 22, 20, 21, 20, 22]), launches[0]), false);
  assert.equal(fellDuring(daily([null, null, null, 300, 200, 100]), launches[0]), false);
  // A popular game: 6,000 viewers until 11-19, 3,500 from then on, against a big launch on 11-19.
  const start = dateStart('2026-11-10'), end = dateStart('2026-11-23');
  const rows = Array.from({ length:(end - start) / HOUR }, (_, i) => {
    const at = start + i * HOUR;
    return { hour:iso(at), generated_at:iso(at + 60000), status:'observed', viewer_count:at < dateStart('2026-11-19') ? 6000 : 3500, streamer_count:100,
      filtered_audience:{}, audience_regions:{ zh:{ viewer_count:200, streamer_count:5, measurement_source:'helix_language_filter' } } };
  });
  const record = { tracking_status:'active', release_reference:{ date:'2026-11-10', precision:'day' } };
  const options = { date:'2026-11-22', now:Date.parse('2026-11-22T13:00:00+08:00'), releaseTime:null, bigLaunches:launches, gameId:'1' };
  const plan = planGame(record, rows, options);
  assert.equal(plan.event.name, 'Grand Theft Auto VI');
  assert.equal(plan.tiles.global.trend, '↓ 比前 3 天少 42%・多半是被 Grand Theft Auto VI 拉走');
  assert.equal(planGame(record, rows, { ...options, gameId:'1867279146' }).event, null);
  assert.equal(planGame(record, rows, { ...options, bigLaunches:[] }).tiles.global.trend, '↓ 比前 3 天少 42%');
  // A game out for less than four days by the big launch falls anyway.
  const young = { ...record, release_reference:{ date:'2026-11-16', precision:'day' } };
  assert.equal(planGame(young, rows.filter(row => Date.parse(row.hour) >= dateStart('2026-11-16')), options).event, null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { channelFit, chineseFit, fitChecks, fitGame, fitTable } from '../src/features/twitch/channel-fit.js';
import { GROUP_SUMMARY, LABELS, afterText, checkText, fitHeadline, fitText, groupInfo, leadRegion, listedGroup, slotTrend, spreadText, watchedText } from '../src/features/twitch/fit-words.js';
import { packHours, tableFit, unpackHours } from '../src/features/twitch/plan-file.js';
import { FIT_SIZES, SLOT_FIRST, SLOT_SPAN_HOURS, busiestSlot, regionHours, slotNumbers, slotView } from '../src/features/twitch/stream-slot-model.js';

// 開台選題 for 我的台 (2026-12-22): a channel of 60 viewers unless a test says otherwise.
const N = 60, HOUR = 3600000;
const slot = (changes = {}) => ({ viewers:1000, channels:80, rest:800, rests:[800, 800, 800], share:.2, ahead:[14, 9, 7, 3], watched:14, ...changes });
const world = (group, changes = {}) => channelFit({ base:{ group }, why:['base'], slot:slot(), ...changes }, N);
const chinese = (group, changes = {}) => chineseFit({ base:{ group }, why:['base'], broad:true, slot:slot(), ...changes }, N);

test('全球: every label and reason, in the order they are judged', () => {
  // The site's own verdict comes first where it says there is nothing to weigh.
  assert.deepEqual(world('unknown', { why:['new'] }), ['unknown', 'new']);
  assert.deepEqual(world('skip', { why:['prelaunch'], slot:null }), ['skip', 'prelaunch']);
  assert.deepEqual(world('skip'), ['skip', 'small']);
  assert.deepEqual(world('skip', { slot:slot({ viewers:500, rest:50, share:.9 }) }), ['skip', 'one_stream']);
  assert.deepEqual(world('skip', { slot:slot({ viewers:50, rest:30, share:.4 }) }), ['skip', 'quiet']);
  // No slot has closed since the launch.
  assert.deepEqual(world('trial', { slot:null, young:true }), ['trial', 'fresh']);
  assert.deepEqual(world('trial', { slot:null, young:true, latest:[90, 60, 20, 9] }), ['crowded', 'crowded']);
  assert.deepEqual(channelFit({ base:{ group:'trial', pulse:true }, why:['launch_day', 'up'], slot:null, young:true }, N), ['watch', 'launch_day', 'up']);
  assert.deepEqual(world('cooled', { slot:null, young:true }), ['cooled', 'quiet']);
  assert.deepEqual(world('hot', { slot:null }), ['unknown', 'gap']);
  // Hardly anyone in the slot: another one, else what the game was.
  const empty = slot({ viewers:100, rest:80, share:.2 }), carried = slot({ viewers:900, rest:100, share:.89 });
  assert.deepEqual(world('hot', { slot:empty, better:() => ({ start:21 }) }), ['shift', 'quiet', 21]);
  assert.deepEqual(world('trial', { slot:carried, better:() => ({ start:21 }) }), ['shift', 'one_stream', 21]);
  assert.deepEqual(world('hot', { slot:empty }), ['cooled', 'quiet']);
  assert.deepEqual(world('cooled', { slot:carried }), ['cooled', 'one_stream']);
  assert.deepEqual(world('trial', { slot:empty }), ['skip', 'quiet']);
  // Watched: crowded, then 值得開 or the first thing it misses.
  assert.deepEqual(world('hot', { slot:slot({ ahead:[60, 40, 20, 9] }) }), ['crowded', 'crowded']);
  assert.deepEqual(world('cooled'), ['hot', 'clear']);
  assert.deepEqual(world('hot', { slot:slot({ ahead:[30, 20, 10, 5] }) }), ['trial', 'behind']);
  assert.deepEqual(world('hot', { slot:slot({ share:.6 }) }), ['trial', 'one_stream']);
  assert.deepEqual(world('hot', { slot:slot({ rest:239 }) }), ['trial', 'thin']);
  assert.deepEqual(world('hot', { slot:slot({ channels:24 }) }), ['trial', 'few_channels']);
  assert.deepEqual(world('hot', { young:true }), ['trial', 'fresh']);
  assert.deepEqual(world('horse', { why:['horse_burning'], slot:slot({ rest:200 }) }), ['horse', 'horse_burning']);
  assert.deepEqual(world('horse', { why:['horse'] }), ['hot', 'clear']);
});

test('中文區: a night worth streaming then passes two gates, more than one channel and the slot', () => {
  assert.deepEqual(chinese('skip', { why:['zh_none'] }), ['skip', 'zh_none']);
  assert.deepEqual(chinese('cooled', { why:['cooled'] }), ['cooled', 'cooled']);
  assert.deepEqual(chinese('trial', { why:['few'] }), ['trial', 'few']);
  assert.deepEqual(chineseFit({ base:{ group:'trial', pulse:true }, why:['once'], broad:true, slot:slot() }, N), ['watch', 'once']);
  assert.deepEqual(chinese('hot', { broad:false }), ['watch', 'zh_one_night']);
  assert.deepEqual(chinese('hot', { broad:false, slot:slot({ viewers:59, rest:50 }) }), ['watch', 'zh_one_late']);
  assert.deepEqual(chinese('hot'), ['hot', 'clear']);
  // One times the channel's viewers is enough here, and the channels streaming do not count.
  assert.deepEqual(chinese('hot', { slot:slot({ viewers:80, rest:60, channels:3, share:.25 }) }), ['hot', 'clear']);
  const alone = slot({ viewers:200, rest:59, share:.7 }), empty = slot({ viewers:50, rest:40, share:.2 });
  assert.deepEqual(chinese('hot', { slot:alone, better:() => ({ start:21 }) }), ['shift', 'one_stream', 21]);
  assert.deepEqual(chinese('hot', { slot:empty, better:() => ({ start:21 }) }), ['shift', 'quiet', 21]);
  assert.deepEqual(chinese('hot', { slot:alone }), ['watch', 'one_stream']);
  assert.deepEqual(chinese('hot', { slot:empty }), ['watch', 'quiet']);
  assert.deepEqual(chinese('hot', { slot:slot({ ahead:[60, 40, 20, 9] }) }), ['crowded', 'crowded']);
  assert.deepEqual(chinese('hot', { slot:slot({ ahead:[30, 20, 10, 5] }) }), ['trial', 'behind']);
  assert.deepEqual(chinese('hot', { slot:slot({ share:.6 }) }), ['trial', 'one_stream']);
  assert.deepEqual(chinese('hot', { young:true }), ['trial', 'fresh']);
  assert.deepEqual(chinese('hot', { slot:null, young:true }), ['trial', 'fresh']);
  assert.deepEqual(chinese('hot', { slot:null }), ['unknown', 'gap']);
});

// Hours of the arrays: `make(day, hour)` gives viewers, channels, the biggest and the channels above each tier, or null.
const hoursOf = make => Array.from({ length:SLOT_SPAN_HOURS }, (_, i) => {
  const day = Math.floor(i / 24), hour = i % 24, row = day < SLOT_FIRST ? make(day, hour) : null;
  return row && { viewers:row[0], channels:row[1], largest:row[2], above:row[3] };
});

test('a slot takes three closed days, one number a day, and says 0 for an hour nobody streamed', () => {
  const day = { 4:1000, 5:100, 6:400 };
  const hours = hoursOf((d, h) => h < 11 || h > 14 ? [9999, 1, 0, [1, 1, 1, 1]] : [day[d] ?? 50, 20, (day[d] ?? 50) / 4, [5, 4, d === 6 ? 3 : 2, 1]]);
  const now = slotNumbers(hours, 11, 4);
  assert.deepEqual([now.viewers, now.rest, now.share, now.ahead, now.watched], [400, 300, .25, [5, 4, 2, 1], 5]);
  assert.deepEqual(now.rests, [750, 75, 300]);
  // A day with under half its hours is left out, and so is one before the launch.
  const gaps = hours.map((hour, i) => Math.floor(i / 24) === 6 && i % 24 > 11 ? null : hour);
  assert.equal(slotNumbers(gaps, 11, 4).viewers, 550);
  assert.deepEqual(slotNumbers(hours, 11, 4, { since:6 * 24 + 9 }).rests, [300]);
  assert.equal(slotNumbers(hours, 11, 4, { since:7 * 24 + 9 }), null);
  // Past midnight belongs to the day it began.
  const late = hoursOf((d, h) => [d === 6 && h < 2 ? 900 : 100, 5, 0, [0, 0, 0, 0]]);
  assert.deepEqual(slotNumbers(late, 22, 4).rests, [100, 500, 100]);
  const view = slotView(hours, null, { viewers:60, start:11, end:15 });
  assert.deepEqual([view.viewers, view.previous, view.ahead, view.week], [400, 50, 2, [50, 50, 50, 50, 1000, 100, 400]]);
  assert.deepEqual(slotView(hours, 7 * 24 + 9, { viewers:60, start:11, end:15 }), { viewers:null, ahead:1, latest:9999 });
});

test('the comparison is the busiest slot of the same length that does not overlap, over the same three days', () => {
  // 12:00 is the busiest hour but overlaps, 16:00 had one big day and 04:00 was big a week ago: 20:00 to midnight.
  const hours = hoursOf((d, h) => [h === 12 ? 9000 : h >= 20 ? 800 : h >= 16 ? (d === 5 ? 5000 : 300) : h >= 4 && h < 8 && d < 4 ? 7000 : 100, 5, 0, [1, 1, 1, 1]]);
  assert.deepEqual(busiestSlot(hours, { start:11, end:15 }, null), { start:20, end:24 });
  // Nobody watches the other hours: nothing to compare with.
  assert.equal(busiestSlot(hoursOf((d, h) => [h === 12 ? 50 : 0, 1, 0, [0, 0, 0, 0]]), { start:11, end:15 }, null), null);
});

test('the hours come from the records: nobody streaming is 0, nothing collected is null, and they pack away whole', () => {
  const from = Date.parse('2026-12-15T00:00:00+08:00'), at = i => new Date(from + i * HOUR).toISOString(), now = from + 5 * HOUR;
  const row = (i, more) => ({ hour:at(i), generated_at:at(i), status:'observed', viewer_count:500, streamer_count:9, streamer_counts_above_viewers:[4, 3, 2, 1], largest_worldwide:200, ...more });
  const hours = regionHours([row(0), row(1, { status:'absent', viewer_count:null }), row(2, { status:'missing' }), row(3, { largest_worldwide:undefined, streamer_counts_above_viewers:[4, 3, 1] }), row(4, { generated_at:at(9) })], 'global', from, now);
  assert.deepEqual(hours.slice(0, 5), [{ viewers:500, channels:9, largest:200, above:[4, 3, 2, 1] }, { viewers:0, channels:0, largest:0, above:[0, 0, 0, 0] }, null,
    { viewers:500, channels:9, largest:null, above:[4, 3, 3, 1] }, null]);
  assert.equal(hours.length, SLOT_SPAN_HOURS);
  assert.deepEqual(unpackHours(JSON.parse(JSON.stringify(packHours(hours)))), hours);
  // Before a count existed it stays unknown; nobody at all packs into zeros.
  const unknown = [{ viewers:5, channels:1, largest:null, above:null }, null], quiet = [{ viewers:0, channels:0, largest:0, above:[0, 0, 0, 0] }, null];
  assert.deepEqual(unpackHours(packHours(unknown))[0], { viewers:5, channels:1, largest:null, above:[null, null, null, null] });
  assert.deepEqual(packHours(quiet), { recorded:'10', viewers:0, channels:0, largest:0, above:[0, 0, 0, 0] });
  assert.deepEqual(unpackHours(packHours(quiet)), quiet);
});

// A game busy in the evening and quiet by day, in both regions.
const facts = (changes = {}) => {
  const hours = hoursOf((d, h) => h >= 19 && h < 23 ? [2000, 90, 400, [30, 12, 6, 2]] : [40, 30, 10, [0, 0, 0, 0]]);
  return { pre:false, base:{ global:{ group:'hot' }, zh:{ group:'hot' } }, why:{ global:['base'], zh:['base'] }, hours:{ global:hours, zh:hours }, since:null,
    silent:false, broad:true, young:false, age:null, watched:{ night:'last', count:5 }, ...changes };
};

test('the same game is worth another time of day, and the table says so for every 我的台', () => {
  const game = facts(), day = { viewers:60, start:11, end:15 }, evening = { viewers:60, start:19, end:23 };
  assert.deepEqual(fitGame(game, day), { global:['shift', 'quiet', 19], zh:['shift', 'quiet', 19] });
  assert.deepEqual(fitGame(game, evening), { global:['hot', 'clear'], zh:['hot', 'clear'] });
  assert.deepEqual(fitGame(facts({ pre:true }), day), { global:['pre', 'pre'], zh:['pre', 'pre'] });
  const quiet = facts({ base:{ global:{ group:'skip' }, zh:{ group:'skip' } }, why:{ global:['small'], zh:['low'] } });
  const table = JSON.parse(JSON.stringify(fitTable([['1', game], ['2', quiet]])));
  for (const viewers of FIT_SIZES) for (const [start, end] of [[0, 24], [11, 15], [19, 23], [22, 2], [23, 24], [23, 1], [5, 4]]) {
    const channel = { viewers, start, end };
    assert.deepEqual(tableFit(table, '1', channel), fitGame(game, channel), JSON.stringify(channel));
    assert.deepEqual(tableFit(table, '2', channel), fitGame(quiet, channel));
  }
  // A region alike everywhere is one character.
  assert.equal(table.games['2'].zh.length, 1);
});

test('the four things all pass exactly for 值得開', () => {
  const evening = { viewers:60, start:19, end:23 }, day = { viewers:60, start:11, end:15 };
  const passes = (game, channel, region) => fitChecks(game, channel, region)?.map(check => check.ok);
  for (const region of ['global', 'zh']) assert.deepEqual(passes(facts(), evening, region), [true, true, true, true]);
  // Hardly anyone in the slot: only the first line.
  assert.deepEqual(fitChecks(facts(), day, 'global'), [{ key:'seen', ok:false, code:'quiet', viewers:40 }]);
  assert.deepEqual(passes(facts({ young:true, age:2 }), evening, 'global'), [true, true, true, false]);
  assert.deepEqual(passes(facts({ broad:false }), evening, 'zh'), [true, true, false, true]);
  assert.equal(fitChecks(facts({ silent:true }), evening, 'zh'), null);
  assert.equal(fitChecks(facts({ pre:true }), evening, 'global'), null);
  assert.equal(fitChecks(facts({ since:SLOT_FIRST * 24 }), evening, 'global'), null);
  const lines = game => fitChecks(game, evening, 'global').map(check => checkText(check, slotTrend({ viewers:200, previous:300 })));
  assert.deepEqual(lines(facts()), ['約 2,000 人在看', '你大約排第 7', '30 台有人看，觀眾分散', '最近 3 天都有人看，比前 3 天少 33%']);
  assert.equal(lines(facts({ young:true, age:2 }))[3], '剛上市 2 天，還看不出來');
  // One channel has most of the viewers and few stream: the label's reason (one_stream) comes first here too.
  const alone = hoursOf(() => [2000, 22, 1300, [5, 3, 2, 1]]);
  assert.deepEqual(fitGame(facts({ hours:{ global:alone, zh:alone } }), evening).global, ['trial', 'one_stream']);
  assert.equal(lines(facts({ hours:{ global:alone, zh:alone } }))[2], '5 台有人看，多半在同一台');
  assert.deepEqual(fitChecks(facts(), evening, 'zh').map(check => checkText(check, {})).slice(2), ['昨晚 5 台有人看，觀眾分散', '最近幾晚都有人看']);
});

test('a card goes by the better region, and by 全球 when neither is worth it', () => {
  assert.equal(listedGroup({ global:'crowded', zh:'hot' }), 'hot');
  assert.equal(listedGroup({ global:'trial', zh:'watch' }), 'trial');
  assert.equal(listedGroup({ global:'cooled', zh:'skip' }), 'cooled');
  assert.equal(listedGroup({ global:'skip', zh:'cooled' }), 'skip');
  assert.equal(listedGroup({ global:'unknown', zh:'skip' }), 'skip');
  assert.equal(listedGroup({ global:'none', zh:'none' }), 'none');
  assert.equal(listedGroup({ global:'crowded', zh:'hot' }, 'global'), 'crowded');
  assert.equal(leadRegion({ global:'hot', zh:'hot' }), 'global');
});

test('the words say why and never the thresholds', () => {
  assert.equal(fitText(['hot', 'clear'], { ahead:8 }), '有人看，你大約排第 9');
  assert.equal(fitText(['crowded', 'crowded'], { ahead:100 }), '很多人看，但你大約排第 101');
  assert.equal(fitText(['shift', 'quiet', 21]), '晚上 9 點後比較多人');
  assert.equal(fitText(['shift', 'one_stream', 0]), '凌晨 12 點後比較好');
  assert.deepEqual([6, 11, 12, 13, 18].map(afterText), ['早上 6 點後', '中午 11 點後', '中午 12 點後', '下午 1 點後', '晚上 6 點後']);
  assert.equal(fitText(['trial', 'fresh']), '剛上市，先試一場');
  assert.equal(fitText(['trial', 'fresh'], { early:true }), '剛開放提前玩，先試一場');
  assert.equal(fitText(['watch', 'launch_day', 'nobody']), '剛上市，還沒人播');
  assert.deepEqual([fitText(['cooled', 'quiet']), fitText(['cooled', 'one_stream']), fitText(['cooled', 'cooled'])], ['這段沒什麼人看', '看的人多半在同一台', '最近幾晚沒什麼人看']);
  assert.equal(fitText(['skip', 'zh_none']), '最近沒有中文台開，看不出來');
  assert.equal(fitHeadline('hot', 'zh'), '中文區你的時段適合開');
  assert.deepEqual([.39, .4, .6, null].map(spreadText), ['觀眾分散', '近半在同一台', '多半在同一台', '']);
  assert.deepEqual([watchedText({ night:'tonight', count:3 }), watchedText({ night:'2026-12-20', count:2 }), watchedText({ night:null, count:0 })], ['今晚 3 台有人看', '12/20 晚上 2 台有人看', '']);
  assert.deepEqual(slotTrend({ viewers:22, previous:10 }), { text:'↑ 多 12 人', direction:'up' });
  assert.deepEqual(slotTrend({ viewers:12, previous:10 }), { text:'持平', direction:'flat' });
  assert.deepEqual(slotTrend({ viewers:139, previous:100 }), { text:'↑ 比前 3 天多 39%', direction:'up' });
  // A percentage of a handful of people says nothing: people when either side is small.
  assert.deepEqual([[140, 0], [8, 80], [80, 500], [12040, 40]].map(([viewers, previous]) => slotTrend({ viewers, previous }).text), ['↑ 多 140 人', '↓ 少 72 人', '↓ 少 420 人', '↑ 多 1.2 萬人']);
  assert.equal(slotTrend({ viewers:139, previous:null }).text, '還不能比較');
  for (const label of Object.keys(LABELS)) assert.ok(GROUP_SUMMARY.both[label] && groupInfo(label)[0], label);
  const words = readFileSync(new URL('../src/features/twitch/fit-words.js', import.meta.url), 'utf8') + readFileSync(new URL('../src/pages/stream-planning.html', import.meta.url), 'utf8');
  assert.doesNotMatch(words, /3,000 人|300 人|200 人|100 人以上，|25 台|六成|4 個小時|15 台/);
});

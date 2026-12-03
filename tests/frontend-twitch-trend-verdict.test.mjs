import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeStreamHeat } from '../src/features/twitch/stream-heat-model.js';
import { projectRows } from '../src/features/twitch/region-views.js';
import { heatStart, launchAdvice, launchDays, launchAnchor, launchTransition, sinceLaunch } from '../src/features/twitch/launch-model.js';
import { launchPeaks } from '../src/features/twitch/launches.js';
import { adviceOf, busyHour, chineseVerdict, combineVerdicts, compactCount, extraTags, firstWeekChinese, gameMeta, globalVerdict, lastDays, launchHours, launchMeta,
  launchPath, launchPulse, recentHours, regionTile, regionVerdicts, sortEntries, sparkPoints, trendOf, verdictState } from '../src/features/twitch/trend-verdict.js';
import { busiestSlot, channelsAboveRange, latestRanks, slotHours, slotLabel, slotOf, slotPeriod, slotStats } from '../src/features/twitch/stream-slot-model.js';
import { trialWindow } from '../src/features/twitch/stream-planning-model.js';

const HOUR = 3600000;
const now = Date.parse('2026-11-11T12:00:00+08:00');
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');

// Hourly rows from one value per Taipei day, with the Chinese counts per hour.
function hourly(daily, { from = '2026-11-01', zh = () => ({ viewer_count: 0, streamer_count: 0 }) } = {}) {
  const start = Date.parse(`${from}T00:00:00+08:00`), rows = [];
  daily.forEach((value, day) => {
    for (let hour = 0; hour < 24; hour++) {
      const at = start + (day * 24 + hour) * HOUR;
      if (at > now) return;
      rows.push({ hour: iso(at), generated_at: iso(at + 600000), status: 'observed', viewer_count: value, streamer_count: 20,
        audience_regions: { zh: zh(day, hour) } });
    }
  });
  return rows;
}

function judge(daily, { from = '2026-11-01', zh, record } = {}) {
  const rows = hourly(daily, { from, zh });
  const game = record ?? { release_reference: { date: from, precision: 'day' } };
  const days = Object.fromEntries(['global', 'zh'].map(region => [region,
    analyzeStreamHeat(region === 'global' ? rows : projectRows(rows, region), { game, region, date: '2026-11-11', now })]));
  const anchor = launchAnchor(game, rows, now, null), startAt = anchor?.startAt ?? null;
  const launch = { ...launchAdvice({ days: launchDays(rows, startAt, now), releaseAt: startAt, now }),
    small: !days.global.popularAt, peaks: launchPeaks(rows, game, now) };
  return { days, launch, global: globalVerdict(days.global, launch), zh: chineseVerdict(days.zh) };
}

test('counts read in two significant figures and 萬 from 10,000', () => {
  assert.deepEqual([5, 28, 170.4, 2240, 9960, 28123, 36000, 570123, 1234567].map(compactCount),
    ['5', '28', '170', '2,200', '1 萬', '2.8 萬', '3.6 萬', '57 萬', '120 萬']);
  assert.equal(compactCount(null), '—');
});

test('trends compare the last three days with the three before, holding small changes flat', () => {
  assert.deepEqual(trendOf({ previous: 100, recent: 150, change: 50 }, 'global'), { text: '↑ 比前 3 天多 50%', direction: 'up' });
  assert.deepEqual(trendOf({ previous: 1000, recent: 500, change: -50 }, 'zh'), { text: '↓ 少 50%', direction: 'down' });
  assert.deepEqual(trendOf({ previous: 100, recent: 98, change: -2 }, 'global'), { text: '持平', direction: 'flat' });
  // Below 50 Chinese viewers the change is in viewers, not percent.
  assert.deepEqual(trendOf({ previous: 20, recent: 35, change: 75 }, 'zh'), { text: '↑ 多 15 人', direction: 'up' });
});

test('under six days of records a tile shows the busiest hour of the same day instead of the trend', () => {
  const fresh = judge([20000, 20000, 20000], { from: '2026-11-09',
    zh: (day, hour) => ({ viewer_count: hour === 5 ? 14000 : hour < 5 ? 150 : 10, streamer_count: 2 }) });
  assert.deepEqual([regionTile(fresh.days.global, 'global').trend, regionTile(fresh.days.zh, 'zh').trend], ['最高 2 萬人', '最高 1.4 萬人']);
  assert.equal(regionTile(fresh.days.zh, 'zh').value, '150');
  assert.equal(regionTile(fresh.days.zh, 'zh').direction, null);
});

test('a popular game still above 3,000 a day is worth streaming', () => {
  const { global, days } = judge([8000, 7000, 6500, 6000, 6000, 5800, 5600, 5500, 5400, 5300, 5200]);
  // The reason in words; the numbers are the tile's.
  assert.deepEqual(global, { group: 'hot', label: '還很熱', headline: '可以繼續播', reason: '還是很多人在看，雖然比前幾天少一些。' });
  const tile = regionTile(days.global, 'global');
  assert.equal(tile.value, '5,400');
  assert.equal(tile.trend, '↓ 比前 3 天少 7%');
  assert.deepEqual(lastDays(days.global, 'global'), [6000, 6000, 5800, 5600, 5500, 5400, 5300]);
  assert.equal(tile.spark.split(' ').length, 7);
});

test('a popular game three days under 3,000 has cooled, by the fixed line or its own peak', () => {
  const cooled = judge([8000, 6000, 4000, 2500, 2400, 2300, 2200, 2100, 2000, 1900, 1800]).global;
  assert.deepEqual(cooled, { group: 'cooled', label: '已退燒', headline: '建議收尾或換題', reason: '連續幾天都掉到熱門線以下，已經退燒。' });
  const suspected = judge([8000, 7000, 6500, 6000, 6000, 5800, 5600, 5500, 5400, 2900, 2800]).global;
  assert.equal(suspected.label, '開始降溫');
  assert.equal(suspected.reason, '這幾天掉到熱門線以下，再這樣幾天就算退燒。');
});

test('small games follow the launch rules and an own-peak cooldown', () => {
  const faded = judge([2000, 1500, 600, 300, 200, 150, 120, 100, 90, 80, 80]);
  assert.equal(faded.launch.stage, 'skip');
  assert.deepEqual(faded.global, { group: 'cooled', label: '已退燒', headline: '建議收尾或換題',
    reason: '跟最熱的時候比，現在看的人少很多，已經退燒。' });
  const holding = judge([400, 380, 350, 330, 300, 290, 280, 270, 260, 250, 240]).global;
  assert.deepEqual(holding, { group: 'trial', label: '值得試播', headline: '值得試播一場', reason: '首日過關，到第 3 天觀眾還留著。' });
  const small = judge([120, 110, 100, 90, 80, 80, 80, 80, 80, 80, 80]).global;
  assert.deepEqual(small, { group: 'skip', label: '先不用排', headline: '先不用排', reason: '首日看的人不多，沒過第一關。' });
  const horse = judge([400, 450, 500, 520, 530, 540, 560], { from: '2026-11-05' }).global;
  assert.deepEqual(horse, { group: 'horse', label: '黑馬候選', headline: '可以趁早試播',
    reason: '第 3 天看的人沒有比首日少，一般新作這時已經掉很多。' });
  // No reason names viewers, a share or a multiple: those are the tiles'.
  for (const verdict of [faded.global, holding, small, horse]) assert.doesNotMatch(verdict.reason, /\d[\d,.]*\s*(萬|人|%|倍)/);
});

// A launch at 00:00 on 11-11 seen at 12:00: [viewers, channels] for its first hours.
function launchDay(hours) {
  const game = { release_reference: { date: '2026-11-11', precision: 'day' } }, start = Date.parse('2026-11-11T00:00:00+08:00');
  const rows = hours.map(([viewers, channels], hour) => ({ hour: iso(start + hour * HOUR), generated_at: iso(start + hour * HOUR + 600000),
    status: 'observed', viewer_count: viewers, streamer_count: channels, audience_regions: { zh: { viewer_count: 0, streamer_count: 0 } } }));
  const day = analyzeStreamHeat(rows, { game, region: 'global', date: '2026-11-11', now });
  const anchor = launchAnchor(game, rows, now, null);
  const launch = launchAdvice({ days: launchDays(rows, anchor.startAt, now), releaseAt: anchor.startAt, now, rows });
  return globalVerdict(day, launch);
}

test('on the launch day the hours so far call the first day', () => {
  assert.deepEqual(launchDay([[500, 20], [600, 25], [700, 30], [650, 28]]), { group: 'trial', label: '首日大概過關', headline: '可以先試播一場',
    reason: '剛上市就有一定人氣，也有不少台在播，第 3 天再決定要不要長播。' });
  assert.deepEqual(launchDay([[7800, 129], [11900, 186], [9000, 200], [9400, 195], [6700, 204]]), { group: 'hot', label: '首日熱門', headline: '值得開',
    reason: '剛上市就很熱，而且很多台一起在播，不是靠一兩台撐的。' });
  assert.deepEqual(launchDay([[40, 3], [80, 5], [120, 6], [90, 4], [60, 3], [70, 4]]), { group: 'skip', label: '先不用排', headline: '先不用排',
    reason: '上市好幾個小時都沒什麼人看，首日大概過不了關。' });
  // Until the hours call it, where the launch day stands, not 等首日數據 (the owner, 2026-12-01 21:29).
  assert.deepEqual(launchDay([[11593, 4], [13055, 11], [4433, 10]]), { group: 'trial', label: '一兩台在撐', headline: '先觀察', pulse: true,
    reason: '上市 3 小時，每小時 1.2 萬 → 1.3 萬 → 4,433 人，但現在只有 10 台在播，人數大多是一兩台大實況主帶起來的。' });
  assert.deepEqual(launchDay([[300, 12], [320, 13], [280, 11]]), { group: 'trial', label: '人數持平', headline: '先觀察', pulse: true,
    reason: '上市 3 小時，每小時 300 → 320 → 280 人，現在 11 台在播。' });
  // The first hour already calls it (the owner, 2026-12-02 23:39); one that does not says 剛上市.
  assert.deepEqual(launchDay([[500, 20]]), { group: 'trial', label: '首日大概過關', headline: '可以先試播一場',
    reason: '剛上市就有一定人氣，也有不少台在播，第 3 天再決定要不要長播。' });
  assert.deepEqual(launchDay([[300, 12]]), { group: 'trial', label: '剛上市', headline: '先觀察', pulse: true, reason: '上市 1 小時，這一小時 300 人、12 台在播。' });
  // Hela: 22 → 142 → 1,004 with 26 channels was 等首日數據 at 20:30 (the median, 142, under 450).
  assert.deepEqual(launchDay([[22, 2], [142, 11], [1004, 26]]), { group: 'trial', label: '人數上升中', headline: '先觀察', pulse: true,
    reason: '上市 3 小時，每小時 22 → 142 → 1,004 人，現在 26 台在播。' });
  assert.equal(launchDay([[90, 6], [140, 8], [120, 7], [60, 4], [40, 3]]).label, '人數下滑中');
  assert.equal(launchDay([[90, 6], [140, 8], [120, 7], [60, 4], [40, 3]]).reason, '上市 5 小時，最近 4 小時 140 → 120 → 60 → 40 人，現在 3 台在播。');
  assert.deepEqual(launchDay([[0, 0], [0, 0]]), { group: 'trial', label: '還沒人播', headline: '先觀察', pulse: true, reason: '上市 2 小時，還沒有人在播。' });
  // Hours before the first viewers do not count (a date without a time starts at midnight).
  assert.equal(launchDay([[0, 0], [0, 0], [30, 2], [80, 4]]).reason, '上市 2 小時，每小時 0 → 0 → 30 → 80 人，現在 4 台在播。');
  // The list sorts a launch-day pass after the games that passed the whole first day.
  const entry = (label, viewers) => ({ verdicts: { global: { label } }, tiles: { global: { raw: viewers } } });
  assert.deepEqual(sortEntries([entry('人數上升中', 900), entry('首日大概過關', 500), entry('第 3 天後再確認', 400)], 'advice', 'global')
    .map(item => item.verdicts.global.label), ['第 3 天後再確認', '首日大概過關', '人數上升中']);
});

test('a chip says the advice; the state behind it is the label, or the headline when the label is the advice', () => {
  // The owner, 2026-12-01 22:05: 「到底是推薦要播 還是不推薦」; 22:28 「標籤還是要統一」.
  const cases = [
    [{ group: 'hot', label: '開始降溫', headline: '先暫緩加開場次' }, '值得開', '開始降溫'],
    [{ group: 'trial', label: '首日大概過關', headline: '可以先試播一場' }, '值得試播', '首日大概過關'],
    [{ group: 'trial', label: '值得試播', headline: '值得試播一場' }, '值得試播', '值得試播一場'],
    [{ group: 'cooled', label: '已退燒', headline: '建議收尾或換題' }, '已退燒', '建議收尾或換題'],
    [{ group: 'skip', label: '先不用排', headline: '先不用排' }, '先不用排', ''],
    [{ group: 'horse', label: '延燒中', headline: '可以趁早試播' }, '黑馬候選', '延燒中'],
    [{ group: 'trial', label: '人數上升中', headline: '先觀察', pulse: true }, '先觀察', '人數上升中'],
    [{ group: 'skip', label: '人數上升中', headline: '先觀察', pulse: true }, '先觀察', '人數上升中'],
    [{ group: 'unknown', label: '剛開始記錄', headline: '先等滿一天' }, '還不能判斷', '剛開始記錄'],
  ];
  for (const [verdict, word, state] of cases) assert.deepEqual([adviceOf(verdict), verdictState(verdict)], [word, state]);
});

test('the launch day shows its hours: the tiles and the Chinese region', () => {
  const start = Date.parse('2026-11-11T09:00:00+08:00');
  const hour = (at, viewers, channels, largest = null) => ({ at: start + at * HOUR, viewers, channels, largest });
  const early = { startAt: start, since: start, path: [hour(0, 22, 2), hour(1, 142, 11), hour(2, 1004, 26)] };
  // The latest hour and each hour since the launch, not the days before it (0 when it was tracked before the launch).
  const tile = regionTile(null, 'global', null, early);
  assert.equal(tile.per, '上市 3 小時'); assert.equal(tile.value, '1,000'); assert.equal(tile.raw, 1004);
  assert.equal(tile.trend, '26 台在播'); assert.equal(tile.hourly, true); assert.ok(tile.spark);
  assert.equal(launchHours({ since: start, path: [hour(4, 10, 1)] }), 5);
  // The Chinese region on the launch day: its hours, the rule's group.
  const zhEarly = { startAt: start, since: start, path: [hour(0, 0, 0), hour(1, 17, 1, 17), hour(2, 4233, 6, 2000)] };
  const zhDay = judge(Array(11).fill(0)).days.zh;
  const base = chineseVerdict(zhDay);
  assert.equal(base.label, '熱度偏低');
  assert.deepEqual(chineseVerdict(zhDay, { stage: 'first', zhEarly }), { group: base.group, label: '人數上升中', headline: '先觀察', pulse: true,
    reason: '上市 3 小時，中文區每小時 0 → 17 → 4,233 人，現在 6 台在播。' });
  assert.equal(launchPulse({ ...zhEarly, path: [...zhEarly.path.slice(0, 2), hour(2, 4233, 2, 4000)] }, 'zh').label, '一兩台在撐');
  // No Chinese viewers yet, or another stage: the rule's verdict.
  assert.equal(chineseVerdict(zhDay, { stage: 'first', zhEarly: { ...zhEarly, path: [hour(0, 0, 0)] } }).label, '熱度偏低');
  assert.equal(chineseVerdict(zhDay, { stage: 'wait', zhEarly }).label, '熱度偏低');
});

test('early play open before the launch goes by 提前玩, on the card and the game page', () => {
  // Warhammer 40,000: Dawn of War IV: early play from 12/01 00:00, launch 12/04 (the owner, 2026-12-02 23:39).
  const start = Date.parse('2026-12-01T00:00:00+08:00'), hour = (at, viewers, channels) => ({ at: start + at * HOUR, viewers, channels, largest: null });
  const anchor = { kind: 'early_play', launchAt: start, releaseAt: Date.parse('2026-12-04T00:00:00+08:00'), startAt: start, basis: 'launch' };
  const early = { hours: 1, viewers: 10507, channels: 137, call: 'pass', startAt: start, since: start, path: [hour(0, 10507, 137)] };
  const launch = { stage: 'first', early, zhEarly: { ...early, call: null, path: [hour(0, 583, 5)] }, anchor };
  const path = launchPath(launch, 'global');
  assert.equal(path.word, '提前玩');
  assert.equal(launchPath({ ...launch, anchor: { ...anchor, kind: 'release' } }, 'global').word, '上市');
  assert.equal(regionTile(null, 'global', null, path).per, '提前玩 1 小時');
  const day = { outlook: { signal: 'low' }, days: [] };
  assert.deepEqual(globalVerdict(day, launch), { group: 'trial', label: '首日大概過關', headline: '可以先試播一場',
    reason: '提前玩一開放就有一定人氣，也有不少台在播，第 3 天再決定要不要長播。' });
  assert.equal(globalVerdict(day, { ...launch, early: { ...early, call: 'hot' } }).reason, '提前玩一開放就很熱，而且很多台一起在播，不是靠一兩台撐的。');
  assert.deepEqual(launchPulse({ ...path, call: null }), { label: '剛開放', reason: '提前玩 1 小時，這一小時 1.1 萬人、137 台在播。', direction: null });
  assert.equal(chineseVerdict(day, launch).reason, '提前玩 1 小時，中文區這一小時 583 人、5 台在播。');
  // The card's line and the game page's say so; at the launch they say 上市 again.
  const record = { release_reference: { date: '2026-12-04', precision: 'day', source: 'Steam 台灣商店' } };
  assert.equal(launchMeta(record, '2026-12-01', anchor), '提前玩中・12/04 上市');
  assert.equal(gameMeta(record, '2026-12-01', anchor), 'Steam 12/04 上市・提前玩中');
  assert.equal(launchMeta(record, '2026-12-01', { ...anchor, kind: 'release' }), '還沒上市・12/04 上市');
});

test('until its first whole day since the launch a region keeps the hours since it', () => {
  // Like Hela：鼠鼠奇旅 (the owner, 2026-12-02 21:26): followed at 0 from 11/28, launched 12/01 18:00, seen 12/02 20:40.
  const launchAt = Date.parse('2026-12-01T18:00:00+08:00'), seen = Date.parse('2026-12-02T20:40:00+08:00');
  const global = [22, 142, 1004, 6064, 5656, 2716, 4928, 4099, 2984, 2404, 2133, 4424, 3201, 3622, 2875, 724, 985, 1027, 608, 606, 501, 81, 118,
    255, 177, 391, 286];
  const chinese = [0, 0, 17, 4233, 3710, 160, 228, 180, 217, 337, ...Array(15).fill(0), 23, 35];
  const rows = [];
  for (let at = Date.parse('2026-11-28T00:00:00+08:00'); at <= Date.parse('2026-12-02T20:00:00+08:00'); at += HOUR) {
    const i = (at - launchAt) / HOUR;
    rows.push({ hour: iso(at), generated_at: iso(at + 600000), status: 'observed', viewer_count: i >= 0 ? global[i] : 0,
      streamer_count: i >= 0 ? 20 : 0, audience_regions: { zh: { viewer_count: i >= 0 ? chinese[i] : 0, streamer_count: i >= 0 && chinese[i] ? 4 : 0 } } });
  }
  const zhRows = projectRows(rows, 'zh'), regions = { global: rows, zh: zhRows };
  const game = { release_reference: { date: '2026-12-01', precision: 'day' } };
  const anchor = { kind: 'release', launchAt, startAt: launchAt, basis: 'launch' };
  const heat = (region, date = '2026-12-02', now = seen) => analyzeStreamHeat(regions[region], { game, region, date, now, launchAt: heatStart(anchor) });
  const days = { global: heat('global'), zh: heat('zh') };
  // The launch day counts from 18:00, 6 hours and no whole day; the days of 0 before it are no baseline.
  const launchDay = days.global.days.find(day => day.date === '2026-12-01');
  assert.deepEqual([launchDay.validHours, launchDay.median, days.global.afterLaunch, days.global.outlook.comparison], [6, null, 0, null]);
  // It used to read 0 for the launch day, and 0 against 0 (持平).
  assert.equal(analyzeStreamHeat(rows, { game, region: 'global', date: '2026-12-02', now: seen }).days.find(day => day.date === '2026-12-01').median, 0);
  const launch = { ...launchAdvice({ days: launchDays(rows, launchAt, seen), releaseAt: launchAt, now: seen, rows }), anchor };
  assert.equal(launch.stage, 'wait');
  launch.transition = launchTransition(launch, regions, days, seen);
  // 中文區's launch night (18:00 to 08:00) was whole by morning: its night, not the hours since the launch.
  assert.deepEqual([launch.transition.global.since, launch.transition.global.path.length, launch.transition.zh], [launchAt, 27, null]);
  const tile = regionTile(days.global, 'global', null, launchPath(launch, 'global'));
  assert.deepEqual([tile.per, tile.raw, tile.trend], ['上市 27 小時', 286, '20 台在播']);
  const zhTile = regionTile(days.zh, 'zh', null, launchPath(launch, 'zh'));
  assert.deepEqual([zhTile.per, zhTile.value, zhTile.trend], ['每晚', '230', '最高 4,200 人']);
  // The worldwide reason ends with which way the hours go; one Chinese night alone is 先觀察, with when it was hot
  // (the owner, 2026-12-02 22:34: 這遊戲中文區 為何是推薦?).
  assert.deepEqual(globalVerdict(days.global, launch), { group: 'trial', label: '第 3 天後再確認', headline: '第 3 天後再確認',
    reason: '首日過了第一關，第 3 天還有人看就值得試播。人數下滑中：上市 27 小時，最近 4 小時 255 → 177 → 391 → 286 人，現在 20 台在播。' });
  assert.deepEqual(chineseVerdict(days.zh, launch), { group: 'trial', label: '只熱了一晚', headline: '先觀察', pulse: true,
    reason: '昨晚 21:00～03:00 有 7 小時過 100 人，最高 4,233 人；今晚到現在還沒有一小時過 100 人（最近一小時 35 人）。今晚到 4 小時過 100 人就值得開。' });
  // Followed only from the launch: the launch rules decide instead of 剛開始記錄.
  const fresh = rows.filter(row => Date.parse(row.hour) >= launchAt);
  const freshDays = { global: analyzeStreamHeat(fresh, { game, region: 'global', date: '2026-12-02', now: seen, launchAt }) };
  assert.equal(globalVerdict(freshDays.global, { ...launch, transition: launchTransition(launch, { global: fresh, zh: [] }, freshDays, seen) }).group, 'trial');
  assert.equal(globalVerdict(freshDays.global, { ...launch, transition: null }).label, '剛開始記錄');
  // Not in the first 24 hours (the launch day's own view), not past 48, not after Early Access, not once each day is whole.
  assert.equal(launchTransition({ ...launch, stage: 'first' }, regions, days, seen), null);
  assert.equal(launchTransition(launch, regions, days, launchAt + 48 * HOUR), null);
  assert.equal(launchTransition({ ...launch, anchor: { ...anchor, kind: 'full_release' } }, regions, days, seen), null);
  assert.equal(heatStart({ ...anchor, kind: 'full_release' }), null);
  assert.deepEqual(launchTransition(launch, regions, { global: days.global, zh: { afterLaunch: 1 } }, seen).zh, null);
  assert.equal(launchTransition(launch, regions, { global: { afterLaunch: 1 }, zh: { afterLaunch: 1 } }, seen), null);
  // At midnight 12/02 is whole: the day, the busiest hour instead of three days against three across the launch.
  const midnight = Date.parse('2026-12-03T00:30:00+08:00'), after = heat('global', '2026-12-03', midnight);
  assert.deepEqual([after.afterLaunch, after.outlook.comparison], [1, null]);
  assert.deepEqual([regionTile(after, 'global').per, regionTile(after, 'global').trend], ['每天', '最高 4,900 人']);
  // An hour counts once it is published (ten minutes after it starts here).
  assert.deepEqual(sinceLaunch(rows, launchAt, launchAt + 2 * HOUR + 600000).path.map(hour => hour.viewers), [22, 142, 1004]);
});

test('before a launch, the latest hour once one of the last 24 reached 450 viewers (中文區 100)', () => {
  const seen = Date.parse('2026-12-02T20:40:00+08:00');
  const row = (ago, viewers, zh = 0) => ({ hour: iso(seen - 40 * 60000 - ago * HOUR), generated_at: iso(seen - 30 * 60000 - ago * HOUR),
    status: 'observed', viewer_count: viewers, streamer_count: viewers ? 37 : 0, audience_regions: { zh: { viewer_count: zh, streamer_count: zh ? 3 : 0 } } });
  const rows = [row(30, 9000), row(2, 0), row(1, 3930, 20), row(0, 4472, 120)];
  assert.deepEqual(busyHour(rows, seen, 'global'), { at: Date.parse('2026-12-02T20:00:00+08:00'), viewers: 4472, channels: 37 });
  assert.equal(busyHour(projectRows(rows, 'zh'), seen, 'zh').viewers, 120);
  // An hour from more than a day ago does not count.
  assert.equal(busyHour(rows.slice(0, 2), seen, 'global'), null);
});

test('中文區 needs four hours at 100 viewers in a night, and two hot nights in a row for 值得開', () => {
  // Nights run from 08:00 (the owner, 2026-12-02 23:12–12-03 00:22); here every evening from 20:00 to 23:00.
  const daily = Array(11).fill(5000), evening = days => (day, hour) => days(day) && hour >= 20
    ? { viewer_count: 150, streamer_count: 2 } : { viewer_count: 10, streamer_count: 1 };
  const hot = judge(daily, { zh: evening(() => true) });
  assert.deepEqual(hot.zh, { group: 'hot', label: '有熱度', headline: '中文台可以繼續播',
    reason: '最近每晚都有熱度：昨晚 20:00～23:00 有 4 小時過 100 人，最高 150 人。' });
  assert.deepEqual([regionTile(hot.days.zh, 'zh').per, regionTile(hot.days.zh, 'zh').value], ['每晚', '150']);
  // The Chinese tile draws its seven nights too: the same 150 every night is a flat line at the bottom.
  assert.match(regionTile(hot.days.zh, 'zh').spark, /^(\S+,28\.0 ){6}\S+,28\.0$/);
  // Confirmed heat holds over one cold night; nights hot one at a time never confirm it.
  assert.equal(judge(daily, { zh: evening(day => day !== 8) }).zh.reason, '最近大部分的晚上有熱度：昨晚 20:00～23:00 有 4 小時過 100 人，最高 150 人。');
  assert.deepEqual(judge(daily, { zh: evening(day => [5, 7, 9].includes(day)) }).zh, { group: 'trial', label: '只熱了一晚', headline: '先觀察', pulse: true,
    reason: '昨晚 20:00～23:00 有 4 小時過 100 人，最高 150 人；今天到現在還沒有一小時過 100 人（最近一小時 10 人）。今晚到 4 小時過 100 人就值得開。' });
  assert.deepEqual(judge(daily, { zh: evening(day => [5, 8].includes(day)) }).zh, { group: 'skip', label: '只熱過一晚', headline: '中文台先不用排',
    reason: '中文區只有 11/09 晚上熱過，之後就沒熱度了。' });
  const sporadic = judge(daily, { zh: (day, hour) => hour >= 22 ? { viewer_count: 150, streamer_count: 2 } : { viewer_count: 10, streamer_count: 1 } });
  assert.deepEqual(sporadic.zh, { group: 'skip', label: '零星有熱度', headline: '中文台先不用排',
    reason: '中文台只偶爾有幾個小時比較多人看，還不算有熱度。' });
  const cooled = judge(daily, { zh: (day, hour) => day < 6 && hour >= 20 ? { viewer_count: 150, streamer_count: 2 } : { viewer_count: 0, streamer_count: 0 } });
  assert.deepEqual(cooled.zh, { group: 'cooled', label: '已退燒', headline: '中文台建議收尾或換題', reason: '中文區連續 3 晚沒有熱度，已經退燒。' });
  // Confirmed heat that missed the last night: 先觀察, and how many more cold nights make it cooled.
  assert.deepEqual(judge(daily, { zh: evening(day => day < 9) }).zh, { group: 'trial', label: '開始降溫', headline: '中文台先暫緩加開', pulse: true,
    reason: '中文區昨晚沒有熱度，再 2 晚沒熱度就算退燒。' });
});

test('中文區 calls a night on its own: many channels, a few, or one carrying it; one hot hour after a launch', () => {
  const daily = Array(11).fill(5000);
  // Tonight from 08:00 to 12:00 (now), four hours at 100 viewers on channels as given.
  const tonight = (channels, largest) => (day, hour) => day === 10 && hour >= 8 && hour < 12
    ? { viewer_count: 300, streamer_count: channels, largest_stream_viewer_count: largest } : { viewer_count: 10, streamer_count: 1 };
  assert.deepEqual(judge(daily, { zh: tonight(20, 60) }).zh, { group: 'hot', label: '很多台一起播', headline: '中文台值得開',
    reason: '今天到現在 08:00～11:00 有 4 小時過 100 人，最高 300 人，很多台一起在播，不是靠一兩台撐的。' });
  assert.deepEqual(judge(daily, { zh: tonight(4, 150) }).zh, { group: 'trial', label: '剛熱起來', headline: '中文台可以先試播一場',
    reason: '今天到現在 08:00～11:00 有 4 小時過 100 人，最高 300 人，有幾台在播；明晚再熱就值得開。' });
  assert.deepEqual(judge(daily, { zh: tonight(2, 290) }).zh, { group: 'trial', label: '一兩台在撐', headline: '先觀察', pulse: true,
    reason: '今天到現在 08:00～11:00 有 4 小時過 100 人，最高 300 人，但人大多在同一台，隔晚不一定還熱。' });
  // In the 24 hours after a launch one hour is enough.
  const launched = { release_reference: { date: '2026-11-11', precision: 'day' } };
  const once = (day, hour) => day === 10 && hour === 10 ? { viewer_count: 3766, streamer_count: 18, largest_stream_viewer_count: 1781 } : { viewer_count: 0, streamer_count: 0 };
  const rows = hourly(daily, { zh: once }), zhRows = projectRows(rows, 'zh');
  const launchAt = Date.parse('2026-11-11T00:00:00+08:00');
  const night = starts => chineseVerdict(analyzeStreamHeat(zhRows, { game: launched, region: 'zh', date: '2026-11-11', now, starts }));
  assert.deepEqual([night([launchAt]).label, night([launchAt]).reason], ['剛熱起來', '上市當天，今天到現在 10:00 有 1 小時過 100 人（3,766 人），有幾台在播；明晚再熱就值得開。']);
  assert.equal(night([]).label, '熱度偏低');
});

test('one verdict shows when both regions agree, both when they differ', () => {
  const zhHot = (day, hour) => hour < 5 ? { viewer_count: 150, streamer_count: 2 } : { viewer_count: 10, streamer_count: 1 };
  const same = judge([8000, 7000, 6500, 6000, 6000, 5800, 5600, 5500, 5400, 5300, 5200], { zh: zhHot });
  const both = combineVerdicts({ global: same.global, zh: same.zh });
  assert.equal(both.split, false);
  assert.equal(both.main, same.global);
  const differ = judge([8000, 6000, 4000, 2500, 2400, 2300, 2200, 2100, 2000, 1900, 1800], { zh: zhHot });
  const split = combineVerdicts({ global: differ.global, zh: differ.zh });
  assert.equal(split.split, true);
  assert.equal(combineVerdicts({ global: differ.global, zh: differ.zh }, 'zh').main.group, 'hot');
  // No Chinese data: the worldwide verdict alone.
  assert.equal(combineVerdicts({ global: differ.global, zh: chineseVerdict(null) }).split, false);
  // The advice decides, not the group (2026-12-03): 值得試播 and 先觀察 are both in 值得試播's group.
  const trial = { group: 'trial', label: '值得試播', reason: '', headline: '值得試播一場' };
  const watch = { group: 'trial', label: '只熱了一晚', reason: '', headline: '先觀察', pulse: true };
  assert.equal(combineVerdicts({ global: trial, zh: watch }).split, true);
  // The launch day's 先觀察 in both regions is one chip, whichever group each sits in.
  assert.equal(combineVerdicts({ global: watch, zh: { ...watch, group: 'skip', label: '人數上升中' } }).split, false);
});

test('in a launch\'s first week, 中文區 without heat is 先觀察 while the worldwide verdict is worth streaming', () => {
  const at = text => Date.parse(`${text}+08:00`), startAt = at('2026-12-01T18:00:00'), now = at('2026-12-03T13:30:00');
  const launch = { stage: 'wait', anchor: { kind: 'release', startAt } };
  const trial = { group: 'trial', label: '第 3 天後再確認', reason: '首日過了第一關…', headline: '第 3 天後再確認' };
  const skip = { group: 'skip', label: '只熱過一晚', reason: '中文區只有 12/01 晚上熱過，之後就沒熱度了。', headline: '中文台先不用排' };
  const row = (text, viewer_count, streamer_count) => ({ hour: iso(at(text)), generated_at: iso(at(text) + 600000), status: 'observed', viewer_count, streamer_count });
  const hela = [row('2026-12-01T21:00:00', 4233, 4), row('2026-12-02T22:00:00', 106, 6), row('2026-12-02T23:00:00', 80, 3), row('2026-12-03T10:00:00', 0, 0)];
  const first = zhRows => firstWeekChinese(skip, trial, launch, zhRows, now);
  assert.deepEqual(first(hela), { group: 'trial', label: '有人播但人不多', headline: '先觀察', pulse: true, firstWeek: true,
    reason: '上市一週內、全球值得試播；最近 24 小時最多 6 台、最高 106 人。' });
  assert.equal(adviceOf(first(hela)), '先觀察');
  // Nobody since the start, or nobody in the last 24 hours.
  assert.deepEqual([first(hela.map(item => ({ ...item, viewer_count: 0, streamer_count: 0 }))).label, first(hela.map(item => ({ ...item, viewer_count: 0, streamer_count: 0 }))).reason],
    ['還沒人播', '上市一週內、全球值得試播；你開的話會是中文區少數幾台。']);
  assert.deepEqual([first(hela.slice(0, 1)).label, first(hela.slice(0, 1)).reason], ['最近沒人播', '上市一週內、全球值得試播；最近 24 小時沒人播，你開的話會是中文區少數幾台。']);
  // A later hour, or one not collected yet at `now`, does not count.
  assert.equal(first([...hela.slice(0, 1), { ...row('2026-12-03T14:00:00', 50, 2) }]).label, '最近沒人播');
  // Within 24 hours of the start it says 當天, and early play says 提前玩開放.
  const fresh = { stage: 'first', anchor: { kind: 'early_play', startAt: at('2026-12-03T01:00:00') } };
  assert.equal(firstWeekChinese(skip, trial, fresh, [row('2026-12-03T09:00:00', 12, 1)], now).reason, '提前玩開放當天、全球值得試播；提前玩開放到現在最多 1 台、最高 12 人。');
  // The launch day's own 先觀察 joins 值得試播's group; the others keep the base verdict.
  const pulse = { group: 'skip', label: '人數上升中', reason: '上市 5 小時…', headline: '先觀察', pulse: true };
  assert.deepEqual(firstWeekChinese(pulse, trial, fresh, [], now), { ...pulse, group: 'trial', firstWeek: true });
  const unchanged = [
    [skip, trial, { ...launch, anchor: { kind: 'release', startAt: now - 7 * 24 * HOUR } }],   // a week on
    [skip, { ...trial, group: 'skip' }, launch], [skip, { ...trial, group: 'cooled' }, launch],   // not worth it worldwide
    [{ ...skip, group: 'cooled' }, trial, launch], [{ ...skip, group: 'unknown' }, trial, launch], // 中文區 cooled, or unknown
    [skip, trial, { ...launch, stage: 'prelaunch' }], [skip, trial, { stage: 'wait', anchor: null }],
    [skip, trial, { ...launch, anchor: { kind: 'release', startAt: now + HOUR } }],             // before the start
  ];
  for (const [zh, global, when] of unchanged) assert.equal(firstWeekChinese(zh, global, when, hela, now), zh);
  // Without any Chinese hour since the start, the rule's own words follow.
  assert.equal(first([]).reason, '上市一週內、全球值得試播；中文區只有 12/01 晚上熱過，之後就沒熱度了。');
  // Both pages take their verdicts from regionVerdicts.
  const page = regionVerdicts({ global: null, zh: null }, null, [], now);
  assert.deepEqual([page.global.group, page.zh.group], ['unknown', 'unknown']);
});

test('a list sorts each group by advice, viewers or the recent change', () => {
  const entry = (label, raw, change) => ({ verdicts: { global: { label } }, tiles: { global: { raw, change } } });
  const entries = [entry('開始降溫', 9000, -40), entry('還很熱', 4000, 5), entry('回到高檔', 6000, 60)];
  assert.deepEqual(sortEntries(entries, 'advice', 'global').map(item => item.tiles.global.raw), [4000, 6000, 9000]);
  assert.deepEqual(sortEntries(entries, 'viewers', 'global').map(item => item.tiles.global.raw), [9000, 6000, 4000]);
  assert.deepEqual(sortEntries(entries, 'change', 'global').map(item => item.tiles.global.raw), [6000, 4000, 9000]);
});

test('the launch line counts Taiwan calendar days from each launch', () => {
  assert.equal(launchMeta({ release_reference: { date: '2026-11-01', precision: 'day' } }, '2026-11-11'), '上市第 11 天・11/01 上市');
  assert.equal(launchMeta({ release_reference: { date: '2027-01-20', precision: 'day' } }, '2026-11-11'), '還沒上市・2027/01/20 上市');
  const earlyAccess = { launches: { early_access: { date: '2026-10-20' }, full_release: { date: '2026-11-05' } } };
  assert.equal(launchMeta(earlyAccess, '2026-11-11'), '正式上市第 7 天・11/05 上市');
  assert.equal(launchMeta(earlyAccess, '2026-11-01'), '搶先體驗中・10/20 開始');
  assert.equal(launchMeta({}, '2026-11-11'), '');
  const steam = { release_reference: { date: '2026-11-16', precision: 'day', source: 'Steam 台灣商店' } };
  assert.equal(gameMeta(steam, '2026-11-25'), 'Steam 11/16 上市・今天第 10 天');
  assert.equal(gameMeta({ ...earlyAccess, release_reference: steam.release_reference }, '2026-11-11'), 'Steam 11/05 正式上市・今天第 7 天');
  assert.equal(gameMeta(earlyAccess, '2026-11-01'), '10/20 開始搶先體驗・今天第 13 天');
});

test('cards add the same-age, peak and dark-horse labels as tags, without their numbers', () => {
  assert.deepEqual(extraTags({ peer: { verdict: 'outlasting', day: 19, ratio: 5.7, typical: 0.05 } }, { group: 'hot' }), ['比同期撐得久']);
  assert.deepEqual(extraTags({ peer: { verdict: 'fading', day: 9, ratio: 0.03, typical: 0.125 },
    peaks: { earlyAccess: 2000, fullRelease: 5000, ratio: 2.5, newPeak: true }, darkHorse: { kind: 'horse', ratio: 1.5 } }, { group: 'trial' }),
  ['掉得比同期快', '正式上市新高峰', '黑馬候選']);
  // The dark horse's own verdict already says so.
  assert.deepEqual(extraTags({ darkHorse: { kind: 'burning', ratio: 11.5, day: 7 } }, { group: 'horse' }), []);
  assert.deepEqual(extraTags(null, { group: 'hot' }), []);
  assert.equal(sparkPoints([1, null]), null);
  assert.equal(sparkPoints([2, 2, 2]), '4.0,16.0 60.0,16.0 116.0,16.0');
  // With a least height of 100 viewers, 0 to 20 stays low and flat; a bigger range fills the box.
  assert.equal(sparkPoints([0, 20, 0], 100), '4.0,28.0 60.0,23.2 116.0,28.0');
  assert.equal(sparkPoints([20, 20, 20], 100), '4.0,28.0 60.0,28.0 116.0,28.0');
  assert.equal(sparkPoints([100, 400, 250], 100), '4.0,28.0 60.0,4.0 116.0,16.0');
});

function slotFixture({ legacyDays = 3 } = {}) {
  const period = trialWindow(0, now);
  const index = { months: {}, games: { '1': { release_reference: { date: '2026-11-01', precision: 'day' } } } }, chunks = {};
  for (const [i, day] of [...period.slots, period.today].entries()) {
    for (let hour = 0; hour < 24; hour++) {
      const at = day + hour * HOUR;
      if (at > now) break;
      const stamp = iso(at), month = new Date(at + 8 * HOUR).toISOString().slice(0, 7), generated_at = iso(at + 60000);
      (index.months[month] ||= {})[stamp] = generated_at;
      (chunks[month] ||= { hours: {} }).hours[stamp] = { generated_at, viewer_count: 100 * hour + 1000, streamer_count: 10,
        streamer_counts_above_viewers: i < legacyDays ? [9, 6, 2] : [9, 6, 4, 2] };
    }
  }
  return { period, index, chunks };
}

test('a slot averages its hours each day and takes the median day', () => {
  assert.deepEqual(slotOf(undefined, undefined), { start: 11, end: 15 });
  assert.deepEqual(slotOf('22', '2'), { start: 22, end: 2 });
  assert.deepEqual(slotHours({ start: 22, end: 2 }), [22, 23, 24, 25]);
  assert.equal(slotLabel({ start: 20, end: 24 }), '20:00～24:00');
  const { period, index, chunks } = slotFixture();
  const stats = slotStats(index, chunks, '1', period, { start: 11, end: 15 }, 'global', 60);
  assert.equal(stats.days, 7);
  assert.equal(stats.viewers, 2250);
  assert.equal(stats.streamers, 10);
  assert.equal(stats.perStream, 225);
  // Four days counted the 60-viewer tier: the rank is exact.
  assert.deepEqual(stats.rank, { ahead: 4, days: 4 });
  assert.equal(slotPeriod({ tracking_status: 'ended', last_hour: '2026-11-05T03:00:00Z' }, now).slots.length, 7);
});

test('before the 60-viewer tier the rank is a range between the 50 and 100 tiers', () => {
  assert.deepEqual(channelsAboveRange([9, 6, 2], 60), { low: 2, high: 6, exact: false });
  assert.deepEqual(channelsAboveRange([9, 6, 4, 2], 60), { low: 4, high: 4, exact: true });
  assert.equal(channelsAboveRange([9, 6, 2], 20), null);
  assert.deepEqual(channelsAboveRange([9, 6, 2], 150), { low: 0, high: 2, exact: false });
  const { period, index, chunks } = slotFixture({ legacyDays: 5 });
  assert.deepEqual(slotStats(index, chunks, '1', period, { start: 11, end: 15 }, 'global', 60).rank, { low: 2, high: 6, days: 7 });
  assert.deepEqual(slotStats(index, chunks, '1', period, { start: 11, end: 15 }, 'global', 50).rank, { ahead: 6, days: 7 });
});

test('the comparison takes the busiest slot of the same length that does not overlap', () => {
  const { period, index, chunks } = slotFixture();
  const best = busiestSlot(index, chunks, '1', period, { start: 11, end: 15 }, 'global', 60);
  assert.deepEqual(best.slot, { start: 20, end: 24 });
  assert.equal(best.viewers, 3150);
});

test('without three days of slot records, the latest hour gives 現在開的話 in both regions', () => {
  const { index, chunks } = slotFixture();
  // 11:00 was collected at 11:01; the 12:00 hour is not in yet at 12:00.
  const latest = latestRanks(index, chunks, '1', now, 60);
  assert.equal(iso(latest.at), '2026-11-11T03:00:00Z');
  assert.deepEqual(latest.global, { low: 4, high: 4, exact: true });
  // The fixture has no Chinese counts.
  assert.equal(latest.zh, null);
  // Between tiers the place is a range; an hour older than three hours or an ended game gives none.
  assert.deepEqual(latestRanks(index, chunks, '1', now, 70).global, { low: 2, high: 4, exact: false });
  assert.equal(latestRanks(index, chunks, '1', now + 4 * HOUR, 60), null);
  assert.equal(latestRanks({ ...index, games: { '1': { ...index.games['1'], tracking_status: 'ended' } } }, chunks, '1', now, 60), null);
});

test('before the first whole day the tiles show the hours so far instead of a blank', () => {
  const start = Date.parse('2026-11-11T08:00:00+08:00'), at = start + 5 * HOUR + 300000;
  const rows = [[7800, 129], [11900, 186], [9000, 200], [9400, 195], [6700, 204], [8400, 190]].map(([viewers, channels], hour) => ({
    hour: iso(start + hour * HOUR), generated_at: iso(start + hour * HOUR + 600000), status: 'observed', viewer_count: viewers, streamer_count: channels }));
  const hours = recentHours(rows, at, start);
  // At 13:05 the 13:00 hour is not published yet (13:10).
  assert.deepEqual(hours, { hours: 5, viewers: 9000, channels: 195 });
  assert.deepEqual(regionTile(null, 'global', hours), { per: '每小時', value: '9,000', raw: 9000, trend: '195 台在播', direction: null, change: null, spark: null });
  // Only the last 24 hours, and a whole day keeps the daily tile.
  assert.equal(recentHours(rows, start + 40 * HOUR, start), null);
  assert.equal(regionTile(null, 'global', null).value, '—');
  const { days } = judge([8000, 7000, 6500, 6000, 6000, 5800, 5600, 5500, 5400, 5300, 5200]);
  assert.equal(regionTile(days.global, 'global', hours).per, '每天');
});

test('before two whole days the daily chart draws the last 48 hours, from the first hour anyone streamed', async () => {
  const { hourlyPoints } = await import('../src/features/twitch/game-verdict.js');
  const start = Date.parse('2026-11-11T08:00:00+08:00');
  const row = (hour, status, viewers, zh = 0) => ({ hour: iso(start + hour * HOUR), generated_at: iso(start + hour * HOUR + 600000), status,
    viewer_count: viewers, streamer_count: viewers === null ? null : 10, audience_regions: { zh: { viewer_count: zh, streamer_count: zh ? 2 : 0 } } });
  const rows = [row(0, 'absent', null), row(1, 'observed', 500, 120), row(2, 'missing', null), row(3, 'absent', null, 0), row(4, 'observed', 800, 300)];
  // At 12:05 the 12:00 hour is not published yet: the line ends at the last known hour.
  assert.deepEqual(hourlyPoints(rows, 'global', start + 4 * HOUR + 300000), [
    { date: '2026-11-11 09:00', value: 500 }, { date: '2026-11-11 10:00', value: null }, { date: '2026-11-11 11:00', value: 0 }]);
  assert.deepEqual(hourlyPoints(rows, 'global', start + 5 * HOUR).map(point => point.value), [500, null, 0, 800]);
  assert.deepEqual(hourlyPoints(rows, 'zh', start + 5 * HOUR).map(point => point.value), [120, null, 0, 300]);
  assert.deepEqual(hourlyPoints([], 'global', start), []);
});

test('每小時 keeps every raw hour of whole Taipei days, and 30 days become each day\'s quietest and busiest hour', async () => {
  const { hourValues, spanWindow, dayRanges, dayLabel } = await import('../src/features/twitch/game-verdict.js');
  assert.equal(dayLabel('2026-11-30'), '11/30（一）');
  const week = spanWindow('2026-11-30', 'week');
  assert.deepEqual([iso(week.start), iso(week.end)], ['2026-11-23T16:00:00Z', '2026-11-30T15:00:00Z']);
  assert.equal((week.end - week.start) / HOUR + 1, 168);
  const { start, end } = spanWindow('2026-11-30', 'day');
  const row = (hour, status, viewers) => ({ hour: iso(start + hour * HOUR), generated_at: iso(start + hour * HOUR + 600000), status,
    viewer_count: viewers, streamer_count: viewers === null ? null : 7, audience_regions: { zh: { viewer_count: 0, streamer_count: 0 } } });
  const rows = [row(0, 'observed', 177), row(2, 'absent', null), row(3, 'observed', 223), row(13, 'observed', 178), row(15, 'observed', 59)];
  // At 14:05 the 15:00 hour is still to come: it stays empty like the hours never collected.
  const points = hourValues(rows, 'global', start, end, start + 14 * HOUR + 300000);
  assert.equal(points.length, 24);
  assert.deepEqual(points.slice(0, 4).map(({ value, channels }) => [value, channels]), [[177, 7], [null, null], [0, 0], [223, 7]]);
  assert.equal(points[15].value, null);
  const all = hourValues(rows, 'global', start, end, end + HOUR);
  const ranges = dayRanges([...hourValues([], 'global', start - 24 * HOUR, start - HOUR, end), ...all]);
  assert.deepEqual(ranges, [{ date: '2026-11-29', low: null, high: null, highAt: null },
    { date: '2026-11-30', low: 0, high: 223, highAt: start + 3 * HOUR }]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REVIEW_RULES, reviewChecks } from '../scripts/rule_review.mjs';
import { darkHorseOutcome, lateDarkHorse, releaseDayOutcome } from '../scripts/rule_checks.mjs';
import { PEER_CURVE } from '../src/features/twitch/launch-model.js';

const calls = (count, back) => Array.from({ length: count }, (_, i) => ({ back7: i < back, day: 10 }));
const curve = factor => Object.fromEntries(Object.entries(PEER_CURVE).map(([k, row]) => [k, row.map(value => value * factor)]));
const healthy = {
  trial: { small: 54, flagged: 24, held: 19, rest: 30, restHeld: 2 },
  dark: { watched: 78, dark: 7, lasting: 2, eligible: 4, flagged: 9, caught: 4, caughtLasting: 2, late: { eligible: 3, flagged: 2, caught: 2 }, labels: { said: 14, right: 9 } },
  cooldown: { games: 267, rules: { peak: { covered: 102, calls: calls(98, 19) }, threshold: { covered: 52, calls: calls(48, 7) } }, earlier: [] },
  sameAge: { launches: 60, outcome: { outlasting: { labels: 214, above: 205 }, fading: { labels: 147, above: 3 } } },
  curve: { sample: 88, curve: curve(1) },
  forecast: { backtest: { 48: { launches: 47, median_miss: 2.74, within_range: 0.64,
    thresholds: { 1000: { reached: 9, likely: 7, likely_reached: 6 } } } } },
  early: { launches: 102, open: 7, hot: { said: 15, right: 15 }, pass: { said: 46, right: 43 }, fail: { said: 34, right: 34 } },
  prelaunch: { followed: 27, plan: { said: 10, hot: 10, lasting: 8 }, wait: { said: 12, hot: 3, lasting: 3 } },
  chinese: {
    noon: { nights: 15, from: '2026-11-17', to: '2026-12-01', hotNights: 105, missed: 37, said: { 值得開: { said: 83, right: 68 }, 先觀察: { said: 51, right: 13 } } },
    evening: { nights: 15, from: '2026-11-17', to: '2026-12-01', hotNights: 105, missed: 27, said: { 值得開: { said: 92, right: 77 } } },
  },
  firstWeek: { asks: 14, from: '2026-11-17', to: '2026-11-30', rule: { said: 29, reached: 10 }, control: { said: 108, reached: 15 } },
  releaseDay: { nintendo: { measured: 12, right: 11 }, steam: { measured: 283, right: 270 } },
  channelFit: { days: 21, from: '2026-12-01', to: '2026-12-21', games: 22, noon: { said: 130, right: 121 }, evening: { said: 94, right: 84 } },
};
const byId = checks => Object.fromEntries(checks.map(check => [check.id, check]));

test('the rules as validated on 11-25 all pass, each with a plain summary and what it was validated on', () => {
  const checks = byId(reviewChecks(healthy));
  assert.deepEqual(Object.keys(checks), ['trial', 'dark_horse', 'dark_horse_right', 'peak_cooldown', 'threshold_cooldown', 'same_age', 'same_age_curve', 'forecast', 'early_call', 'prelaunch', 'chinese_night', 'chinese_first_week', 'release_day', 'channel_fit']);
  for (const check of Object.values(checks)) {
    assert.equal(check.status, 'ok', check.id);
    assert.ok(check.title && check.rule && check.summary && check.baseline && check.advice, check.id);
  }
  assert.equal(checks.trial.summary, '標出 24 款，19 款（79%）接下來一週還有 100 人；沒標出的 30 款裡 2 款有。');
  // 2026-12-06: first days under 300 that took off later are counted on their own.
  assert.match(checks.dark_horse.summary, /首日不到 300 人、後來衝起來的（2026-12-06 起）另列：黑馬 3 款標出 2 款，共標出 2 款。$/);
  assert.equal(checks.same_age_curve.summary, '用 88 款重算：第 3 天一般剩 34%（網站用 34%）、第 7 天一般剩 16%（網站用 16%）、第 14 天一般剩 8%（網站用 8%）。');
  assert.equal(checks.forecast.summary, '回測 47 款：差距中位數 2.7 倍，64% 落在八成範圍內；說「還有 1,000 人」機率過半的 7 款，6 款真的有。');
  // The third-day version of the forecast is reported beside the 48-hour one once it has a backtest.
  const settled = byId(reviewChecks({ ...healthy, forecast: { backtest: { ...healthy.forecast.backtest,
    72: { launches: 48, median_miss: 1.47, within_range: 0.73, thresholds: {} } } } })).forecast;
  assert.equal(settled.status, 'ok');
  assert.equal(settled.summary, '回測 47 款：差距中位數 2.7 倍，64% 落在八成範圍內；說「還有 1,000 人」機率過半的 7 款，6 款真的有。'
    + '第 3 天版回測 48 款：差距中位數 1.5 倍，73% 落在八成範圍內。');
  assert.equal(checks.early_call.summary, '重播 102 次上市：說首日會過 300 人 46 次、對 43 次；說熱門 15 次、對 15 次；說不到 300 人 34 次、對 34 次；7 次到 24 小時還看不出來。');
  assert.equal(checks.prelaunch.summary, '上市前 3 天有追蹤的 27 次上市：說「值得試播」的 10 款，10 款首日到每天 3,000 人（8 款一週後還有 1,000 人）；其他有人播的 12 款，3 款到。');
  assert.equal(checks.chinese_night.summary, '重播 2026-11-17～2026-12-01 的 15 晚：中午問的值得開 83 次、當晚有熱度 68 次（82%），22:30 問的 92 次、當晚有熱度 77 次（84%）；有熱度的 105 晚裡，中午沒標值得開或值得試播的 37 晚。');
  assert.equal(checks.chinese_first_week.summary, '重播 2026-11-17～2026-11-30 每天 12:30：改標先觀察的 29 次，3 晚內中文區有一小時過 100 人 10 次（34%）；上市一週內、全球先不用排或已退燒的 108 次裡 15 次（14%）。');
  assert.equal(checks.dark_horse_right.summary, '看滿兩週的標了 14 款，9 款（64%）真的是黑馬。');
  assert.equal(checks.channel_fit.summary, '重播 2026-12-01～2026-12-21 每天 10:30、預設的我的台：中午標值得開 130 次、真的適合 121 次（93%），晚上 94 次、真的適合 84 次（89%）；合起來 224 次、真的適合 205 次（92%），共 22 款。');
});

test("中文區's first week needs another look when its 先觀察 finds a Chinese audience no more often than the games left 先不用排", () => {
  const week = (rule, control) => byId(reviewChecks({ ...healthy, firstWeek: { ...healthy.firstWeek, rule, control } })).chinese_first_week.status;
  assert.equal(week({ said: 30, reached: 4 }, { said: 100, reached: 14 }), 'watch');
  assert.equal(week({ said: 30, reached: 5 }, { said: 100, reached: 14 }), 'ok');
  assert.equal(week({ said: 19, reached: 0 }, { said: 100, reached: 14 }), 'few');
  assert.equal(week({ said: 30, reached: 0 }, { said: 19, reached: 14 }), 'few');
  assert.equal(byId(reviewChecks({ ...healthy, firstWeek: undefined })).chinese_first_week.summary, '還沒有上市一週內的重播。');
});

test('中文區 needs another look when its 值得開 nights at noon end without heat too often', () => {
  const chinese = said => byId(reviewChecks({ ...healthy, chinese: { ...healthy.chinese, noon: { ...healthy.chinese.noon, said: { 值得開: said } } } })).chinese_night;
  assert.equal(chinese({ said: 80, right: 59 }).status, 'watch');
  assert.equal(chinese({ said: 80, right: 60 }).status, 'ok');
  assert.equal(chinese({ said: 20, right: 10 }).status, 'few');
  assert.equal(byId(reviewChecks({ ...healthy, chinese: undefined })).chinese_night.summary, '還沒有中文區的重播。');
});

test('提前試玩 needs another look when the launch days it plans miss 3,000 viewers too often', () => {
  const prelaunch = plan => byId(reviewChecks({ ...healthy, prelaunch: { followed: 27, plan, wait: { said: 12, hot: 3, lasting: 3 } } })).prelaunch;
  assert.equal(prelaunch({ said: 10, hot: 7, lasting: 5 }).status, 'watch');
  assert.equal(prelaunch({ said: 10, hot: 8, lasting: 6 }).status, 'ok');
  assert.equal(prelaunch({ said: 5, hot: 1, lasting: 0 }).status, 'few');
  assert.equal(byId(reviewChecks({ ...healthy, prelaunch: undefined })).prelaunch.summary, '還沒有上市前有追蹤的上市。');
});

test('the launch-day calls need another look when a pass or a sure call goes wrong too often', () => {
  const early = (pass, hot, fail) => byId(reviewChecks({ ...healthy, early: { launches: 102, open: 7, pass, hot, fail } })).early_call.status;
  assert.equal(early({ said: 46, right: 41 }, { said: 15, right: 15 }, { said: 34, right: 34 }), 'watch', 'passes under 90% right');
  assert.equal(early({ said: 46, right: 43 }, { said: 15, right: 14 }, { said: 34, right: 34 }), 'watch', 'a hot call wrong');
  assert.equal(early({ said: 46, right: 43 }, { said: 4, right: 3 }, { said: 34, right: 34 }), 'ok', 'four hot calls are too few to judge');
  assert.equal(early({ said: 6, right: 6 }, { said: 2, right: 2 }, { said: 3, right: 3 }), 'few');
  assert.equal(byId(reviewChecks({ ...healthy, early: undefined })).early_call.summary, '還沒有提早判斷的重播。');
});

test('a rule that drifted past its line needs another look', () => {
  const checks = byId(reviewChecks({ ...healthy,
    trial: { small: 60, flagged: 30, held: 15, rest: 30, restHeld: 2 },
    cooldown: { ...healthy.cooldown, rules: { ...healthy.cooldown.rules, peak: { covered: 110, calls: calls(100, 35) } } },
    curve: { sample: 120, curve: curve(1.5) },
  }));
  assert.deepEqual(Object.entries(checks).filter(([, check]) => check.status === 'watch').map(([id]) => id),
    ['trial', 'peak_cooldown', 'same_age_curve']);
  // Untested sides stay quiet: few cases is not a failure.
  const sparse = byId(reviewChecks({ ...healthy, trial: { small: 8, flagged: 4, held: 0, rest: 4, restHeld: 4 }, forecast: null }));
  assert.equal(sparse.trial.status, 'few');
  assert.equal(sparse.forecast.status, 'few');
  assert.equal(sparse.forecast.summary, '還沒有預估的回測。');
  assert.equal(REVIEW_RULES.trial.held, 0.65);
});

test('the Chinese replay asks each night with the pages\' own code and scores it on whether the night ended hot', async () => {
  const { chineseOutcome } = await import('../scripts/rule_checks.mjs');
  const HOUR = 3600000, first = Date.parse('2026-11-01T08:00:00+08:00'), end = first + 10 * 24 * HOUR;
  const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
  // Ten nights from 11-01 08:00; a hot night has 20:00 to 23:00 at 150 Chinese viewers.
  const rows = hot => Array.from({ length: 240 }, (_, i) => ({ hour: iso(first + i * HOUR), generated_at: iso(first + i * HOUR + 600000), status: 'observed',
    viewer_count: 1000, streamer_count: 20, audience_regions: { zh: { viewer_count: hot(Math.floor(i / 24)) && i % 24 >= 12 && i % 24 < 16 ? 150 : 5, streamer_count: 2 } } }));
  const game = { release_reference: { date: '2026-10-01', precision: 'day' } };
  const games = [rows(() => true), rows(night => night === 5), rows(() => false)].map(data => ({ game, rows: data, now: end }));
  const result = chineseOutcome(games, { nights: 5, clocks: [4.5] });
  assert.deepEqual([result.from, result.to, result.hotNights, result.missed], ['2026-11-06', '2026-11-10', 6, 1]);
  // Every night hot: 值得開 each noon. One hot night: 先不用排 that noon, 先觀察 the next, then 先不用排. Never hot: left out.
  assert.deepEqual(result.said, { 值得開: { said: 5, right: 5 }, 先不用排: { said: 4, right: 1 }, 先觀察: { said: 1, right: 0 } });
});

test('the first-week replay asks each day with the pages\' own code and counts a Chinese hour of 100 in the three nights after', async () => {
  const { firstWeekOutcome } = await import('../scripts/rule_checks.mjs');
  const HOUR = 3600000, DAY = 24 * HOUR, start = Date.parse('2026-11-01T08:00:00+08:00'), end = start + 12 * DAY;
  const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
  // Twelve nights from 11-01 08:00 at 400 viewers worldwide, a launch on 11-04 and, in some, a Chinese hour of 150 at 11-07 20:00.
  const rows = (worldwide, busy) => Array.from({ length: 12 * 24 }, (_, i) => {
    const at = start + i * HOUR, launched = at >= Date.parse('2026-11-04T00:00:00+08:00');
    const viewers = !launched ? 0 : busy && at === Date.parse('2026-11-07T20:00:00+08:00') ? 150 : 0;
    return { hour: iso(at), generated_at: iso(at + 600000), status: 'observed', viewer_count: launched ? worldwide : 0, streamer_count: launched ? 20 : 0,
      audience_regions: { zh: { viewer_count: viewers, streamer_count: viewers ? 2 : 0, measurement_source: 'helix_language_filter' } } };
  });
  const game = { release_reference: { date: '2026-11-04', precision: 'day' } };
  const games = [rows(400, true), rows(400, false), rows(30, true)].map((data, i) => ({ id: String(i), game, rows: data, now: end }));
  const result = firstWeekOutcome(games, { asks: 6 });
  // The asks whose night and the two after it closed by 11-13 08:00.
  assert.deepEqual([result.from, result.to], ['2026-11-05', '2026-11-10']);
  // At 400 a day the game is worth a trial worldwide, so 中文區 is 先觀察 every day of its first week; the hour at 150 falls in
  // the three nights of the 11-05, 11-06 and 11-07 asks. At 30 a day it is 先不用排 in both regions.
  assert.deepEqual([result.rule, result.control], [{ said: 12, reached: 3 }, { said: 6, reached: 3 }]);
  // The launches list leaves the games without a launch near the span out.
  assert.deepEqual(firstWeekOutcome(games, { asks: 6, launches: [] }), { ...result, rule: { said: 0, reached: 0 }, control: { said: 0, reached: 0 } });
});

// 2026-12-06, the owner: 「改」 — a first day under 300 that took off later is a dark horse under the same rules.
test('the monthly review replays late-starting dark horses as the site labels them, counted on their own', () => {
  const launch = (values, dark = true) => ({ value: k => values[k] ?? null, days: values, dark, lasting: false });
  // Playrooms: 153, then 1,071 and 1,596 — a candidate from day 3.
  assert.equal(lateDarkHorse(launch([153, 1071, 1596, 2000])), true);
  // Never a day at 300 and twice the first; day 3 under the first (遊牧車旅); a first day at 300 or more.
  assert.equal(lateDarkHorse(launch([100, 150, 199, 180, 250, 299, 250, 290])), false);
  assert.equal(lateDarkHorse(launch([200, 500, 150, 180, 190, 150, 100, 160])), false);
  assert.equal(lateDarkHorse(launch([600, 700, 900, 800])), false);
  // Took off only in the second week: burning when the latest day is twice the first.
  assert.equal(lateDarkHorse(launch([150, 140, 100, 120, 130, 140, 150, 400])), true);
  const outcome = darkHorseOutcome([launch([153, 1071, 1596, 2000]), launch([200, 500, 150, 180, 190, 150, 100, 160]),
    launch([600, 700, 900, 800], false)]);
  assert.deepEqual([outcome.flagged, outcome.late], [1, { eligible: 2, flagged: 1, caught: 1 }]);
});

test('the release times need another look when either side opened on another day too often', () => {
  const day = (nintendo, steam) => byId(reviewChecks({ ...healthy, releaseDay: { nintendo, steam } })).release_day;
  assert.equal(day({ measured: 12, right: 11 }, { measured: 283, right: 270 }).summary,
    'NS、NS2 量到 12 款、日期對 11 款（92%）；Steam 量到 283 款、日期對 270 款（95%）。');
  // Hundreds of right Steam days do not hide the Nintendo rules.
  assert.equal(day({ measured: 10, right: 8 }, { measured: 283, right: 283 }).status, 'watch');
  assert.equal(day({ measured: 9, right: 0 }, { measured: 283, right: 283 }).status, 'ok');
  assert.equal(day({ measured: 9, right: 0 }, { measured: 9, right: 0 }).status, 'few');
  assert.equal(byId(reviewChecks({ ...healthy, releaseDay: undefined })).release_day.status, 'few');
});

test('a version is right when a store opened it on the Taiwan day its page shows', () => {
  const official = (date, japan_date) => ({ platform: 'NS', date, japan_date, timezone_status: 'taiwan_official_date' });
  const japan = { platform: 'NS2', date: '2026-12-18', timezone_status: 'japan_official_date' };
  const game = (row, time_utc, key = 'releases') => ({ [key]: [row], platform_on_sale: { [row.platform]: { time_utc } } });
  const consoles = { games: [
    game(official('2026-12-10', '2026-12-10'), '2026-12-09T16:00:00Z'),
    game(official('2026-12-10', '2026-12-11'), '2026-12-10T15:00:00Z', 'earlier_releases'),
    // Only in Japan: the page shows the day before, from 23:00.
    game(japan, '2026-12-17T15:00:00Z'), game(japan, '2026-12-17T16:00:00Z'),
    { releases: [official('2026-12-10')] }, { releases: [], platform_on_sale: { NS: { time_utc: '2026-12-09T16:00:00Z' } } },
  ] };
  const catalog = { games: [{ appid: 1, release_time_utc: '2026-12-01T16:00:00Z' }, { appid: 2, release_time_utc: '2026-12-01T16:00:00Z' },
    { appid: 3, release_time_utc: '2027-01-01T16:00:00Z' }, { appid: 4 }, { appid: 5, release_time_utc: '2026-12-01T16:00:00Z' }] };
  const facts = { games: { 1: { release: { at: '2026-12-01T17:00:00Z' } }, 2: { release: { at: '2026-12-01T15:59:00Z' } },
    3: { release: { at: '2027-01-01T16:00:00Z' } }, 4: { release: { at: '2026-12-01T16:00:00Z' } } } };
  assert.deepEqual(releaseDayOutcome({ catalog, facts, consoles }, Date.parse('2026-12-22T00:00:00Z')),
    { nintendo: { measured: 4, right: 3 }, steam: { measured: 2, right: 1 } });
  assert.deepEqual(releaseDayOutcome({}, 0), { nintendo: { measured: 0, right: 0 }, steam: { measured: 0, right: 0 } });
});

// 2026-12-23, the owner: 「對」 — the review also asks how often 值得開 for 我的台 was right, and how many 黑馬候選 were dark horses.
test('黑馬候選 needs another look when half of the labels or more were wrong', () => {
  const right = labels => byId(reviewChecks({ ...healthy, dark: { ...healthy.dark, labels } })).dark_horse_right.status;
  assert.equal(right({ said: 14, right: 8 }), 'ok');
  assert.equal(right({ said: 14, right: 7 }), 'watch');
  assert.equal(right({ said: 9, right: 0 }), 'few');
});

test('a 黑馬候選 is right or wrong only once its two weeks are over', () => {
  const launch = (first, days, dark) => ({ value: k => [first, 500, 500, 700][k] ?? 700, days: Array.from({ length: days }, () => null), dark, lasting: false });
  // One of each: labelled from a first day at the bar, from one under it, and one that doubled within a week.
  assert.deepEqual(darkHorseOutcome([launch(400, 14, false), launch(150, 20, true), launch(320, 6, true)]).labels, { said: 2, right: 1 });
});

test('值得開 for 我的台 needs another look when both slots together are right too seldom, with enough games behind them', () => {
  const fit = (noon, evening, games = 22) => byId(reviewChecks({ ...healthy, channelFit: { ...healthy.channelFit, noon, evening, games } })).channel_fit.status;
  assert.equal(fit({ said: 60, right: 54 }, { said: 40, right: 31 }), 'ok', 'the evening alone is too few games to judge');
  assert.equal(fit({ said: 60, right: 54 }, { said: 40, right: 30 }), 'watch');
  assert.equal(fit({ said: 60, right: 0 }, { said: 40, right: 0 }, 9), 'few');
  assert.equal(fit({ said: 20, right: 0 }, { said: 9, right: 0 }), 'few');
});

test("the 值得開 replay asks each morning with the deploy's own code and scores that same day's slot", async () => {
  const { channelFitOutcome } = await import('../scripts/rule_checks.mjs');
  const HOUR = 3600000, DAY = 24 * HOUR, start = Date.parse('2026-11-01T00:00:00+08:00');
  const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');
  // From 11-01, busy at every hour; `change` gives a day's (11-01 is 1) and hour's differences.
  const game = (id, hours, change = () => null) => ({ id, game: { release_reference: { date: '2026-10-01', precision: 'day' } }, now: start + hours * HOUR,
    rows: Array.from({ length: hours }, (_, i) => ({ hour: iso(start + i * HOUR), generated_at: iso(start + i * HOUR + 600000), status: 'observed', viewer_count: 4000,
      streamer_count: 120, largest_worldwide: 600, streamer_counts_above_viewers: [14, 9, 7, 3], ...change(Math.floor(i / 24) + 1, i % 24) })) });
  const games = [
    // 11-09's evening has one hour on record: left out. 11-10's noon has hardly anyone beside the largest channel, 11-12's evening too many channels
    // ahead. 11-13 is not over at 16:00.
    game('a', 12 * 24 + 16, (day, hour) => day === 9 && hour > 19 ? { status: 'missing', viewer_count: null } : day === 10 && hour < 15 ? { viewer_count: 700 }
      : day === 12 && hour >= 19 ? { streamer_counts_above_viewers: [60, 40, 20, 9] } : null),
    // Followed until 11-09 12:00, so only 11-08 can be scored; and one that is never watched enough.
    game('b', 8 * 24 + 12), game('c', 12 * 24, () => ({ viewer_count: 100, largest_worldwide: 50 })),
  ];
  assert.deepEqual(channelFitOutcome(games, { days: 5 }), { days: 5, from: '2026-11-08', to: '2026-11-12', games: 2,
    noon: { said: 6, right: 5 }, evening: { said: 5, right: 4 } });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { normalizeRun } from '../src/features/scheduler/data.js';
import { SITE, SOURCES, duration, judgeAll } from '../src/features/scheduler/freshness.js';
import { claudeReport, overallStatus, parseAlert } from '../src/features/scheduler/status.js';
import { findGame, followerLimits, followersSummary, queueTimes, siteGames } from '../src/features/scheduler/followers.js';
import { knownFollowers, newsEvents, newsLine, newsView } from '../src/features/scheduler/news.js';
import { RadarInsights } from '../src/features/insights/metrics.js';
import { validateReview } from '../src/features/scheduler/review.js';

// 2026-12-22, the owner's pick A: the page judges the data on the site, never GitHub's green lights.
const W = createRequire(import.meta.url)('../scripts/radar-watchdog.cjs');
const tw = text => Date.parse(text.replace(' ', 'T') + ':00+08:00');
const iso = text => new Date(tw(text)).toISOString();
const now = tw('2026-12-22 10:12');
/** Everything on time at 10:12; `changes` replaces receipts. */
const receipts = (changes = {}) => ({ site: { built_at: iso('2026-12-22 09:59') }, twitch: { completed_at: iso('2026-12-22 09:14') },
  queue: queue(), igdb: { committed_at: iso('2026-12-22 08:36'), state_persisted: true, collection_status: 'partial' },
  descriptions: { generated_at: iso('2026-12-22 07:31') }, growth: { collection: { at: iso('2026-12-22 07:30'), collection_complete: true } }, ...changes });
function queue(changes = {}) {
  const { summary, source, ...rest } = changes;
  return { schema_version: 1, generated_at: iso('2026-12-22 09:06'), today_taipei: '2026-12-22',
    source: { last_official_success_at: iso('2026-12-22 09:05'), eligible_screened_at: iso('2026-12-22 01:13'), wishlist_rank_status: 'ok', wishlist_rank_fetched_at: iso('2026-12-22 00:00'), ...source },
    source_status: { status: 'current_day_prefilter_complete' },
    summary: { ready_pending: 30, parked: 0, total_pending: 30, priority_pending: 14, cold_pending: 16, today_attempts: 49, today_429: 0, ...summary },
    batch: { last_updated_at: iso('2026-12-22 09:05'), request_limit: 7 }, cooldown: {}, parked: [], events: [],
    queue: Array.from({ length: 30 }, (_, i) => ({ position: i + 1, appid: 100 + i, name: `Game ${i + 1}`, cold: i >= 14, group_id64: '103582791400000001' })), ...rest };
}
const status = (value, at = now, more = {}) => overallStatus({ judged: judgeAll(value, at), queue: value.queue, now: at, ...more });
const stateOf = (value, at, id) => judgeAll(value, at).sources.find(row => row.id === id).state;

test('new receipts read 一切正常, whatever GitHub says', () => {
  const result = status(receipts());
  assert.deepEqual([result.state, result.headline, result.line], ['ok', '一切正常', '6 種資料都在該更新的時間內，沒有要你處理的事。']);
});

test('Twitch without new data for four hours is red and says since when, with what to do', () => {
  const value = receipts({ twitch: { completed_at: iso('2026-12-22 06:14'), run_id: '123' } });
  const result = status(value);
  assert.deepEqual([result.state, result.headline], ['stopped', '有 1 件事要處理']);
  assert.equal(result.stopped[0].title, 'Twitch 觀看人數停在 06:14，快 4 小時沒換新');
  const report = claudeReport(result.stopped[0], { ...value, runs: [] }, now);
  assert.match(report, /超過 3 小時/);
  assert.match(report, /game-trend-radar-twitch-backend 的 \.github\/workflows\/collect\.yml/);
  assert.match(report, /actions\/runs\/123/);
  assert.match(report, /請幫我查原因，要改東西前先跟我說。$/);
});

test('the console list is orange a day later, not red', () => {
  const result = status(receipts({ igdb: { committed_at: iso('2026-12-21 08:36'), state_persisted: true } }));
  assert.equal(result.state, 'late');
  assert.deepEqual([result.late[0].title, result.late[0].note], ['主機新作慢了一輪', '網站先用昨天 08:36 的，明天 09:33 左右會自己補上，不用處理。']);
});

test('a growth run that failed at 01:15 and worked at 07:15 is orange in between, never red', () => {
  const old = { collection: { at: iso('2026-12-21 01:28'), collection_complete: true } };
  const at = (time, growth) => stateOf(receipts({ growth }), tw('2026-12-22 ' + time), 'growth');
  assert.equal(at('02:30', old), 'ok');
  for (const time of ['02:35', '05:00', '08:32']) assert.equal(at(time, old), 'late', time);
  assert.equal(at('08:33', { collection: { at: iso('2026-12-22 07:30'), collection_complete: true } }), 'ok');
});

test('a day only half collected is orange until its last retry is due', () => {
  const half = { collection: { at: iso('2026-12-22 07:30'), collection_complete: false } };
  assert.equal(stateOf(receipts({ growth: half }), now, 'growth'), 'late');
  assert.equal(stateOf(receipts({ growth: half }), tw('2026-12-22 20:36'), 'growth'), 'stopped');
  const partial = queue({ source_status: { status: 'current_day_prefilter_incomplete' } });
  assert.equal(stateOf(receipts({ queue: partial }), now, 'steam_new'), 'late');
  // Just after midnight the status speaks of a day that has not been collected yet.
  const midnight = queue({ today_taipei: '2026-12-23', source_status: { status: 'no_current_day_prefilter' } });
  assert.equal(stateOf(receipts({ queue: midnight }), tw('2026-12-23 00:40'), 'steam_new'), 'ok');
});

test('a receipt that cannot be read is 讀不到, never fine', () => {
  for (const twitch of [null, {}, { completed_at: 'yesterday' }, { completed_at: iso('2026-12-22 12:00') }]) {
    const result = status(receipts({ twitch }));
    assert.deepEqual([result.state, result.headline], ['unknown', '有 1 種資料讀不到']);
  }
  assert.equal(status(receipts({ site: null })).state, 'unknown');
  assert.equal(status(receipts({ queue: null })).headline, '有 2 種資料讀不到');
  // Nothing readable is the connection: one line, not seven.
  const offline = status({ queue: null });
  assert.deepEqual([offline.headline, offline.unreadable.length], ['有 7 種資料讀不到', 1]);
  assert.match(offline.unreadable[0].note, /^讀不到：網站、Twitch 觀看人數、.*關注成長榜。等一下再按更新。$/);
});

test('Followers done at 23:05 is still fine at 03:20, and an empty queue always is', () => {
  const night = queue({ source: { last_official_success_at: iso('2026-12-21 23:05') } });
  assert.equal(stateOf(receipts({ queue: night }), tw('2026-12-22 03:20'), 'followers'), 'ok');
  const empty = queue({ source: { last_official_success_at: iso('2026-12-19 23:05') }, summary: { ready_pending: 0, total_pending: 0 }, queue: [] });
  assert.equal(stateOf(receipts({ queue: empty }), now, 'followers'), 'ok');
});

test('下次換新 is always ahead, whatever the hour and the age of the data', () => {
  for (let minute = 0; minute < 3 * 1440; minute += 7) for (const age of [5, 50, 400, 1500, 9000]) {
    const at = tw('2026-12-22 00:00') + minute * 60000, value = new Date(at - age * 60000).toISOString();
    const judged = judgeAll({ site: { built_at: value }, twitch: { completed_at: value }, igdb: { committed_at: value, state_persisted: true },
      descriptions: { generated_at: value }, growth: { collection: { at: value, collection_complete: age % 2 === 0 } },
      queue: queue({ source: { last_official_success_at: value, eligible_screened_at: value } }) }, at);
    for (const row of [judged.site, ...judged.sources]) assert.ok(row.next && row.next.shown > at, `${row.id} ${new Date(at).toISOString()}`);
  }
  const next = Object.fromEntries(judgeAll(receipts(), now).sources.map(row => [row.id, new Date(row.next.shown + 8 * 3600000).toISOString().slice(5, 16)]));
  assert.deepEqual(next, { twitch: '12-22T10:33', followers: '12-22T10:33', steam_new: '12-23T01:33', console: '12-23T09:33', descriptions: '12-22T14:33', growth: '12-23T02:33' });
});

test('a site that stopped is one thing, not seven', () => {
  const old = iso('2026-12-20 01:00');
  const result = status(receipts({ site: { built_at: old }, twitch: { completed_at: old }, igdb: null }));
  assert.deepEqual([result.stopped.map(item => item.id), result.late.length, result.unreadable.length], [['site'], 0, 0]);
});

const issue = (...lines) => [{ html_url: 'https://github.com/danielet087/game-trend-radar/issues/9', created_at: iso('2026-12-22 09:17'),
  body: W.issueBody(lines.map((text, index) => ({ key: 'k' + index, text })), now) }];
test('the watchdog\'s alert joins the source it is about, and stands alone otherwise', () => {
  const twitch = 'Twitch 每小時收集：超過 3 小時沒有更新', other = '資料庫每日清理：超過 2 天沒有成功 <b>x</b>';
  const stopped = status(receipts({ twitch: { completed_at: iso('2026-12-22 06:14') } }), now, { alert: parseAlert(issue(twitch)) });
  assert.equal(stopped.stopped.length, 1);
  assert.match(stopped.stopped[0].note, /健康檢查 09:17 已經開了警示/);
  assert.match(stopped.stopped[0].alertUrl, /issues\/9$/);
  // Data that came back since: known, nothing to do.
  const back = status(receipts(), now, { alert: parseAlert(issue(twitch)) });
  assert.deepEqual([back.state, back.late[0].note], ['late', '資料已恢復，下次健康檢查會自己關。']);
  const alone = status(receipts(), now, { alert: parseAlert(issue(twitch, other)) });
  assert.deepEqual([alone.state, alone.stopped[0].title], ['stopped', other]);
  assert.equal(parseAlert([]), null);
  assert.equal(parseAlert([{ body: 'someone else' }]), null);
});

test('the page and the watchdog name and limit each kind of data alike', () => {
  for (const source of SOURCES.filter(item => item.alert)) {
    const receipt = W.RECEIPTS.find(item => item.label === source.alert);
    assert.ok(receipt, source.id);
    assert.equal(receipt.maxHours, source.maxHours);
  }
  assert.equal(SITE.maxHours, 3);
});

test('paused games and a monthly rule to watch are orange, with their link', () => {
  const review = validateReview({ schema_version: 1, generated_at: iso('2026-12-01 00:17'), checks: [{ id: 'a', title: '黑馬候選', status: 'watch', summary: '這次' }] });
  const result = status(receipts({ queue: queue({ summary: { parked: 2 } }) }), now, { review });
  assert.equal(result.headline, '大致正常，有 2 件先知道就好');
  assert.deepEqual(result.late.map(item => [item.target, item.filter]), [['queue', 'paused'], ['review', undefined]]);
});

test('durations read naturally', () => {
  assert.deepEqual([25, 50, 185, 200, 238, 3000, 4000].map(minutes => duration(minutes * 60000)),
    ['25 分鐘', '快 1 小時', '3 小時', '3 個多小時', '快 4 小時', '2 天', '2 天多']);
});

test('the Followers card counts the runs still to come', () => {
  const card = followersSummary(queue(), now);
  assert.equal(card.headline, '重要的還剩 14 款，11:00 查完');
  assert.deepEqual([card.today, card.attempts, card.daily, card.blocked], ['今天查了', 49, 147, 0]);
  assert.equal(card.note, '冷門 16 款排在後面，有空檔才查，不急。');
  assert.equal(followersSummary(queue({ summary: { priority_pending: 0, cold_pending: 30 } }), now).headline, '重要的都查完了');
  // The day's cap is reached: the rest waits for tomorrow's first runs.
  assert.equal(followersSummary(queue({ summary: { today_attempts: 147 } }), now).headline, '重要的還剩 14 款，明天 04:00 查完');
  assert.equal(followersSummary(queue({ cooldown: { until: iso('2026-12-22 13:20') } }), now).headline, '重要的還剩 14 款，被 Steam 擋下，13:20 後再查');
  assert.equal(followersSummary(queue(), tw('2026-12-23 00:10')).today, '昨天查了');
  assert.equal(followersSummary(null, now).attempts, null);
  assert.equal(followerLimits(queue({ summary: { daily_request_limit: 150 } })).daily, 150);
});

test('each game has about when it is checked, and one game can be looked up', () => {
  // The queue's files carry Steam's English names; people type the site's.
  const events = [{ at: iso('2026-12-22 09:03'), appid: 900, name: 'Needle In A Haystack Simulator', status: 'ok', http: 200, official_followers: 6903 }];
  const value = queue({ events }), times = queueTimes(value, now);
  assert.deepEqual([times[0], times[7], times[14]], ['今天 10:00，10:33 看得到', '今天 11:00', '今天 12:00 以後']);
  const answer = query => findGame(value, query, now).map(item => item.text);
  assert.deepEqual(answer('game 8'), ['排第 8，今天 11:00 左右查']);
  assert.deepEqual(answer('120'), ['冷門，有空檔才查（排第 21）']);
  assert.deepEqual(answer('needle'), ['今天 09:03 查過，6,903 人']);
  assert.deepEqual(answer('撈針'), []);
  assert.deepEqual(answer('nothing'), []);
  const games = siteGames([{ appid: 900, name: '大海撈針模擬器', nameEn: 'Needle In A Haystack Simulator', nameOriginalCn: '大海捞针模拟器', followers: 6000, followersCheckedAt: iso('2026-12-01 08:00') },
    { appid: 2638890, name: '鬼武者 Way of the Sword', nameEn: 'Onimusha: Way of the Sword', followers: 82455, followersCheckedAt: '2026-10-03T21:02:07.414834+08:00' },
    { appid: 7, name: '還沒查的遊戲', followers: null }, { appid: null, name: '只有主機版的遊戲' }]);
  const site = query => findGame(value, query, now, games).map(item => [item.name, item.text]);
  for (const query of ['撈針', '捞针', 'needle', '900']) assert.deepEqual(site(query), [['大海撈針模擬器', '今天 09:03 查過，6,903 人']], query);
  assert.deepEqual(site('ＯＮＩＭＵＳＨＡ'), [['鬼武者 Way of the Sword', '10/03 21:02 查過，82,455 人']]);
  assert.deepEqual(site('還沒查'), [['還沒查的遊戲', '還沒有關注人數']]);
  assert.deepEqual([site('主機版'), site('game 8').length], [[], 1]);
});

const news = (id, time, extra = {}) => ({ id, type: 'added', appid: 5, name: 'N' + id, date: '2026-12-17', at: iso(time), ...extra });
test('news is told as unseen by id, not by time', () => {
  const items = newsEvents([news('a', '2026-12-22 07:16'), news('b', '2026-12-22 08:04', { appid: 900, date: '2027-03-18' }), news('c', '2026-12-21 20:00')], RadarInsights);
  assert.deepEqual(items.map(item => item.id), ['b', 'a', 'c']);
  // First visit: nothing is marked.
  assert.deepEqual([newsView(items, null, now).unseen, newsView(items, null, now).divider], [0, null]);
  // Seen at 08:10, before the 08:04 event reached the site at 08:33.
  const view = newsView(items, { ids: new Set(['a', 'c']), at: tw('2026-12-22 08:10') }, now);
  assert.deepEqual([view.unseen, view.divider, view.seenAt, view.yesterday, [...view.isNew]], [1, 1, '今天 08:10', 1, ['b']]);
  // An unseen event older than a seen one is marked, without a line that would be untrue.
  assert.equal(newsView(items, { ids: new Set(['b', 'c']), at: now }, now).divider, null);
  const followers = knownFollowers({ events: [{ appid: 900, status: 'ok', official_followers: 6903 }] }, null);
  const line = newsLine(items[0], RadarInsights, followers, now);
  assert.deepEqual([line.time, line.day, line.notes], ['08:04', '3/18 上市', ['6,903 人關注']]);
  assert.deepEqual([newsLine(items[2], RadarInsights, followers, now).time, newsLine(items[2], RadarInsights, followers, now).day], ['12/21', '12/17 已上市']);
});

test('a run from a fork, or from a deleted one, is not this repository\'s run', () => {
  const run = head_repository => normalizeRun({ head_repository, id: '40000000003', path: '.github/workflows/collect.yml', display_title: 'x',
    created_at: iso('2026-12-22 03:00'), status: 'completed', conclusion: 'success' }, 'game-trend-radar-twitch-backend');
  assert.ok(run({ full_name: 'danielet087/game-trend-radar-twitch-backend' }));
  for (const head of [{ full_name: 'outsider/game-trend-radar-twitch-backend' }, null, undefined]) assert.equal(run(head), null);
});

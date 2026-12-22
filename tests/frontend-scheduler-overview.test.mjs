import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRun, buildSlots } from '../src/features/scheduler/data.js';
import { attentionState, jobChips, nextFollowersRun, dailyFollowerLimit } from '../src/features/scheduler/overview.js';
import { validateReview } from '../src/features/scheduler/review.js';

// 2026-12-21, the owner: the page opens on what matters; details fold away.
const now = Date.parse('2026-10-03T07:30:00Z'); // 15:30 Taipei
const queue = (extra = {}) => ({ schema_version: 1, generated_at: '2026-10-03T07:20:00Z', today_taipei: '2026-10-03',
  summary: { normal_pending: 2, twitch_priority_pending: 0, ready_pending: 2, parked: 0, total_pending: 2, today_attempts: 30 },
  queue: [{ appid: 1 }, { appid: 2 }], parked: [], events: [], ...extra });
const catchup = (hour, overrides = {}) => {
  const at = Date.parse('2026-10-03T00:00:00+08:00') + hour * 3600000;
  return normalizeRun({ head_repository: { full_name: 'danielet087/' + 'game-trend-radar-backend' }, id: String(40000000000 + hour), path: '.github/workflows/steam-official-daily-catchup-250.yml',
    display_title: 'Observed | slot=' + new Date(at).toISOString().replace('.000Z', 'Z') + ' | source=cloudflare',
    created_at: new Date(at + 20000).toISOString(), run_started_at: new Date(at + 60000).toISOString(),
    updated_at: new Date(at + 600000).toISOString(), status: 'completed', conclusion: 'success', ...overrides }, 'game-trend-radar-backend');
};
const rows = (runs, q = queue()) => buildSlots('2026-10-03', runs, q, null, now);
const review = statuses => validateReview({ schema_version: 1, generated_at: '2026-10-01T00:17:00Z',
  checks: statuses.map((status, i) => ({ id: 'r' + i, title: '規則' + i, status, summary: '這次' })) });

test('everything on schedule reads 一切正常 with the number of jobs', () => {
  const state = attentionState({ rows: rows([catchup(14), catchup(15)]), queue: queue(), review: review(['ok']), now });
  assert.equal(state.state, 'ok');
  assert.equal(state.headline, '一切正常');
  assert.equal(state.line, '今天 14 項工作都照排程跑，沒有要處理的事。');
  assert.deepEqual(state.issues, []);
});

test('an interrupted latest run, paused games and a rule to watch each list one line', () => {
  const interrupted = catchup(15, { conclusion: 'cancelled' });
  const state = attentionState({ rows: rows([catchup(14), interrupted], queue({ summary: { ...queue().summary, parked: 2 } })),
    queue: queue({ summary: { ...queue().summary, parked: 2 } }), review: review(['watch', 'ok']), now });
  assert.equal(state.state, 'watch');
  assert.equal(state.headline, '有 3 件事要看');
  assert.deepEqual(state.issues.map(issue => [issue.label, issue.target]), [['中斷', 'timeline'], ['暫停', 'queue'], ['要注意', 'review']]);
  assert.match(state.issues[0].text, /^官方 Followers：15:00 那輪執行取消/);
  assert.equal(state.issues[1].filter, 'paused');
  // A later success clears an earlier interruption; it stays in the events only.
  assert.equal(attentionState({ rows: rows([catchup(14, { conclusion: 'cancelled' }), catchup(15)]), queue: queue(), now }).state, 'ok');
});

test('a failed run turns the bar red', () => {
  const state = attentionState({ rows: rows([catchup(15, { conclusion: 'failure' })]), queue: queue(), now });
  assert.equal(state.state, 'failed');
  assert.deepEqual(state.issues.map(issue => issue.label), ['失敗']);
});

test('records still to confirm do not count, and no snapshot is unknown rather than fine', () => {
  // No runs at all: past slots are 紀錄待確認, not trouble.
  assert.equal(attentionState({ rows: rows([]), queue: queue(), now }).state, 'ok');
  assert.equal(attentionState({ rows: rows([]), queue: null, now }).state, 'unknown');
});

test('job chips say more than a colour when a job is not done', () => {
  const running = catchup(15, { status: 'in_progress', conclusion: null });
  const chips = jobChips(rows([catchup(14), running]), now);
  const followers = chips.find(chip => chip.id === 'steam_catchup');
  assert.equal(followers.kind, 'running');
  assert.match(followers.label, /^15:01 進行中$/);
  assert.equal(followers.runs, 2);
  assert.equal(followers.actions, 'https://github.com/danielet087/game-trend-radar-backend/actions/workflows/steam-official-daily-catchup-250.yml');
  const done = jobChips(rows([catchup(15)]), now).find(chip => chip.id === 'steam_catchup');
  assert.deepEqual([done.kind, done.label], ['success', '15:01']);
  assert.equal(chips.length, 14);
  assert.deepEqual(chips.filter(chip => chip.maintenance).map(chip => chip.name), ['整體健康檢查', '網站部署', 'Twitch 歷史封存', '資料庫清理', '憑證到期檢查']);
  assert.ok(chips.some(chip => chip.name === '回查盤點') && chips.some(chip => chip.name === '動態與成長榜'));
  // The shared credentials lane has no single Actions page.
  assert.equal(chips.find(chip => chip.id === 'credentials').actions, null);
});

test('the queue card reads its next run and daily limit from the snapshot when it can', () => {
  assert.equal(nextFollowersRun(queue({ cooldown: { next_eligible_slot: '2026-10-03T09:00:00Z' } }), now), Date.parse('2026-10-03T09:00:00Z'));
  assert.equal(nextFollowersRun(queue(), now), Date.parse('2026-10-03T08:00:00Z'));
  assert.equal(dailyFollowerLimit(queue()), 120);
  assert.equal(dailyFollowerLimit(queue({ summary: { ...queue().summary, daily_request_limit: 150 } })), 150);
});

test('a run from a fork, or from a deleted one, is not this repository\'s run', () => {
  assert.ok(catchup(3));
  for (const head_repository of [{ full_name: 'outsider/game-trend-radar-backend' }, null, undefined])
    assert.equal(catchup(3, { head_repository }), null);
});

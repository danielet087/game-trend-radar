import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateReview, reviewVerdict, reviewPanel } from '../src/features/scheduler/review.js';
import { dateLabel } from '../src/features/scheduler/primitives.js';

// The page's own date label (its space between date and time differs between ICU builds).
const at = iso => dateLabel(Date.parse(iso));

const check = (id, status, extra = {}) => ({ id, title: id === 'trial' ? '小遊戲試播標準' : id, status, ...extra });
const review = (checks, extra = {}) => ({ schema_version: 1, generated_at: '2026-12-01T00:17:00Z', data_through: '2026-11-30T15:00:00Z',
  launches: 120, attention: checks.filter(c => c.status === 'watch').length, checks, ...extra });

test('a malformed review is not shown, and malformed checks are dropped', () => {
  assert.equal(validateReview(null), null);
  assert.equal(validateReview(review([check('trial', 'ok')], { schema_version: 2 })), null);
  assert.equal(validateReview(review([check('trial', 'ok')], { generated_at: '2026-12-01 00:17' })), null);
  assert.equal(validateReview(review([check('trial', 'maybe')])), null);
  const kept = validateReview(review([check('trial', 'ok'), { id: 'x', status: 'ok' }, check('forecast', 'few', { rule: '3,000 人' })]));
  assert.deepEqual(kept.checks.map(c => c.id), ['trial', 'forecast']);
  assert.deepEqual(kept.checks[1], { id: 'forecast', title: 'forecast', status: 'few' });
  assert.equal(kept.launches, 120);
  assert.equal(kept.stamp, '2026-12-01T00:17:00Z');
});

test('the verdict names the rules to look at again', () => {
  assert.equal(reviewVerdict(validateReview(review([check('trial', 'ok'), check('forecast', 'ok')]))), '2 項都還在標準內，不用改。');
  assert.equal(reviewVerdict(validateReview(review([check('trial', 'watch'), check('forecast', 'ok'), check('curve', 'few')]))),
    '1 項要注意（小遊戲試播標準），要用回測重看；1 項正常；1 項案例還不夠，先不判斷。');
  assert.equal(reviewVerdict(validateReview(review([check('trial', 'few')]))), '1 項案例還不夠，先不判斷。');
});

test('the panel lists the checks that need a look first and escapes their text', () => {
  const panel = reviewPanel(validateReview(review([check('trial', 'ok'), check('curve', 'few'), check('forecast', 'watch', { title: '<b>預估</b>' })])));
  assert.equal(panel.date, '12/01 重算');
  assert.equal(panel.note, `${at('2026-12-01T00:17:00Z')} 重算 · 資料到 ${at('2026-11-30T15:00:00Z')} · 有首日紀錄的新作 120 款。1 項要注意（<b>預估</b>），要用回測重看；1 項正常；1 項案例還不夠，先不判斷。`);
  assert.deepEqual([...panel.items.matchAll(/class="review-check is-(\w+)"/g)].map(m => m[1]), ['watch', 'few', 'ok']);
  assert.match(panel.items, /<h3>&lt;b&gt;預估&lt;\/b&gt;<\/h3>/);
  assert.match(panel.items, /<span class="event-state state-interrupted">要注意<\/span>/);
  // Only its name and state: the rule and its numbers are not on the site.
  assert.doesNotMatch(panel.items, /<details|<dl/);
  assert.equal(panel.summary, '12/01 · 1 項要注意');
  assert.equal(reviewPanel(validateReview(review([check('trial', 'ok'), check('curve', 'ok')]))).summary, '12/01 · 2 項規則都正常');
  // A file that cannot be read says so; it is not 尚未重算.
  const empty = reviewPanel(null);
  assert.deepEqual([empty.date, empty.summary, empty.short, empty.items], ['讀不到', '讀不到', '讀不到', '']);
  assert.match(empty.note, /讀不到，沒有把它當成正常/);
});

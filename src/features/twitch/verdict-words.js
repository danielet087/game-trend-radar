import { dateStart } from './series.js';
import { HOUR } from './metrics.js';
import { gameLaunches } from './launches.js';

// The words around a verdict that both pages show: the chip's advice, the
// launch line under a name and a tile's small chart. What a verdict is, and
// the numbers it goes by, stay in trend-verdict.js, which the deploy runs.

const DAY = 24 * HOUR;
export const VERDICT_GROUPS = Object.freeze({
  hot: '值得開', trial: '值得試播', horse: '黑馬候選', cooled: '已退燒', skip: '先不用排',
});

/**
 * The word a verdict's chip shows on both pages (the owner, 2026-12-01 22:05:
 * 「這個標籤很抽象 到底是推薦要播 還是不推薦」; 22:28 「標籤還是要統一」): its
 * group's advice, the list's own group names, or 先觀察 for a launch day the
 * hours have not called yet (launchPulse). A verdict with a word of its own
 * (`advice`, trend-verdict.js prereleaseVerdict) keeps it.
 */
export function adviceOf(verdict) {
  if (verdict?.advice) return verdict.advice;
  if (verdict?.pulse) return '先觀察';
  return VERDICT_GROUPS[verdict?.group] ?? (verdict?.group === 'unknown' ? '還不能判斷' : '');
}

/** What stands behind the chip: the verdict's label, or its headline when the label is the chip's word. */
export function verdictState(verdict) {
  const word = adviceOf(verdict);
  return [verdict?.label, verdict?.headline].find(text => text && text !== word) ?? '';
}
export const shortDate = date => typeof date === 'string' ? date.slice(5).replace('-', '/') : '';

/** Days 1-based from the launch's Taiwan date, counted on Taiwan calendar days. */
export function launchDay(date, launchDate) {
  const at = dateStart(date), from = dateStart(launchDate);
  return Number.isFinite(at) && Number.isFinite(from) ? Math.round((at - from) / DAY) + 1 : null;
}

function dateText(date, today) {
  return date.slice(0, 4) === today.slice(0, 4) ? shortDate(date) : date.replaceAll('-', '/');
}

// While early play is open before the launch (launch-model.js launchAnchor,
// kind 'early_play'), the launch it stands in for: 「12/04 正式上市」.
function openedEarly(record, date, anchor) {
  if (anchor?.kind !== 'early_play') return null;
  const launches = gameLaunches(record), official = launches ? launches.earlyAccess : record?.release_reference;
  return Number.isFinite(dateStart(official?.date)) ? `${dateText(official.date, date)} ${launches ? '開始搶先體驗' : '正式上市'}` : null;
}

/**
 * "上市第 7 天・11/19 上市", "搶先體驗中・11/05 開始", "還沒上市・01/20 上市" or, in early play, "提前玩中・12/04 正式上市".
 * Without `dated`, a launch that is past keeps only its first half.
 */
export function launchMeta(record, date, anchor = null, { dated = true } = {}) {
  const past = (text, on) => dated ? `${text}・${on}` : text;
  const launches = gameLaunches(record), at = dateStart(date), early = openedEarly(record, date, anchor);
  if (early) return `提前玩中・${early}`;
  if (launches) {
    const { earlyAccess, fullRelease } = launches;
    if (fullRelease && at >= dateStart(fullRelease.date))
      return past(`正式上市第 ${launchDay(date, fullRelease.date)} 天`, `${dateText(fullRelease.date, date)} 上市`);
    if (at >= dateStart(earlyAccess.date)) return past('搶先體驗中', `${dateText(earlyAccess.date, date)} 開始`);
    return `還沒上市・${dateText(earlyAccess.date, date)} 開始搶先體驗`;
  }
  const reference = record?.release_reference;
  if (reference?.precision !== 'day' || !Number.isFinite(dateStart(reference.date)) || !Number.isFinite(at)) return '';
  if (at < dateStart(reference.date)) return `還沒上市・${dateText(reference.date, date)} 上市`;
  return past(`上市第 ${launchDay(date, reference.date)} 天`, `${dateText(reference.date, date)} 上市`);
}

/** The game page's line under the title: "Steam 11/16 上市・今天第 10 天", in early play "Steam 12/04 正式上市・提前玩中".
 * `official`: beside a demo or an edition that plays early, a launch still ahead reads "12/04 正式上市". */
export function gameMeta(record, date, anchor = null, { official = false } = {}) {
  const store = (record?.release_reference?.source ?? '').split(/\s+/)[0], prefix = store ? `${store} ` : '';
  const launches = gameLaunches(record), at = dateStart(date), early = openedEarly(record, date, anchor);
  if (early) return `${prefix}${early}・提前玩中`;
  if (launches) {
    const { earlyAccess, fullRelease } = launches;
    if (fullRelease && at >= dateStart(fullRelease.date))
      return `${prefix}${dateText(fullRelease.date, date)} 正式上市・今天第 ${launchDay(date, fullRelease.date)} 天`;
    if (at >= dateStart(earlyAccess.date)) return `${prefix}${dateText(earlyAccess.date, date)} 開始搶先體驗・今天第 ${launchDay(date, earlyAccess.date)} 天`;
    return `${prefix}${dateText(earlyAccess.date, date)} 開始搶先體驗`;
  }
  const reference = record?.release_reference;
  if (reference?.precision !== 'day' || !Number.isFinite(dateStart(reference.date)) || !Number.isFinite(at)) return '';
  if (at < dateStart(reference.date)) return `${official ? '' : prefix}${dateText(reference.date, date)} ${official ? '正式上市' : '上市'}`;
  return `${prefix}${dateText(reference.date, date)} 上市・今天第 ${launchDay(date, reference.date)} 天`;
}

/** What the launch rules count from: 上市, or 提前玩 while early play stands in for the launch (launch-model.js launchAnchor). */
export const launchWord = anchor => anchor?.kind === 'early_play' ? '提前玩' : '上市';

/**
 * The sparkline's points in a 120×32 box, oldest first; null with fewer than
 * two values. The box's height stands for at least `minSpan` viewers, so a
 * few viewers more or less stay a flat line at the bottom.
 */
export function sparkPoints(values, minSpan = 0) {
  const known = values.map((value, i) => [i, value]).filter(([, value]) => Number.isFinite(value));
  if (known.length < 2) return null;
  const low = Math.min(...known.map(([, value]) => value)), high = Math.max(...known.map(([, value]) => value));
  const span = Math.max(high - low, minSpan);
  const x = i => 4 + (values.length > 1 ? i / (values.length - 1) : 0) * 112;
  const y = value => span > 0 ? 28 - (value - low) / span * 24 : 16;
  return known.map(([i, value]) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
}
/** The fewest viewers a small chart's height stands for, so a few more or less stay a flat line. */
export const CHART_SPAN = Object.freeze({ global: 0, zh: 100 });

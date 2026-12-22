import { node } from './presentation.js';
import { formatCount as fmt } from './number-format.js';
import { infoHeading } from './info-notes.js';
import { CHINESE_DAILY_HEAT_HITS, PEAK_COOLDOWN, cooldownThreshold } from './cooldown-model.js';
import { FORECAST_RULES, LAUNCH_RULES, PEER_CURVE_BASIS, heatStart } from './launch-model.js';
import { PEER_RULE_TEXT, forecastRuleText, launchFlagText } from './launch-advice.js';
import { currentLaunch, launchPeakText } from './launches.js';
import { dateStart, dayOf } from './series.js';
import { count, HOUR } from './metrics.js';
import { projectRows } from './region-views.js';
import { hourText, placeText } from './stream-slots.js';
import { slotHours, slotLabel } from './stream-slot-model.js';
import { BUSY_HOUR, adviceOf, busyHour, compactCount, dailyValue, launchHours, launchPath, recentHours, shortDate,
  verdictState } from './trend-verdict.js';
import { CHECK_TITLES, LABELS, checkText, fitHeadline, fitText, slotTrend } from './fit-words.js';
import { STREAM_HEAT_FLOORS, dayStartOf, regionDayOf } from './stream-heat-model.js';

// The Twitch game page's top: 適不適合你開 (both regions' labels for 我的台, as
// on 開台選題's cards, and the four things behind each), 上市後每天有多少人在看 (a daily chart
// with the hot line, the cooldown and a big launch elsewhere) and 接下來會怎樣
// (same-age comparison and the days 7-9 and 13-15 forecasts, all on worldwide
// viewers).

const NS = 'http://www.w3.org/2000/svg';
const DAY = 24 * HOUR;
const REGION_NAMES = { global: '全球', zh: '中文區' };
const hours = CHINESE_DAILY_HEAT_HITS, zhLine = fmt(cooldownThreshold('zh')), globalLine = fmt(cooldownThreshold('global'));
const people = value => { const text = compactCount(value); return `${text}${text.endsWith('萬') ? '' : ' '}人`; };
const percent = value => `${Math.round(value * 100)}%`;
const shareOf = ratio => ratio >= 1 ? `的 ${fmt(Math.round(ratio * 10) / 10)} 倍` : ratio > 0 && ratio < 0.005 ? '的不到 1%' : `的 ${percent(ratio)}`;

function svg(tag, attributes = {}, text) {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  if (text != null) element.textContent = text;
  return element;
}

// A region's closed days through the last one the trend reaches (中文區's are nights from 08:00).
const closedDays = (day, region) => (day?.days ?? []).filter(item => item.isClosed && Date.parse(item.startAt) <= dayStartOf(day.through, region))
  .map(item => ({ date: item.date, value: dailyValue(item, region) }));

function latestDay(day, region) {
  return closedDays(day, region).findLast(item => item.value !== null) ?? null;
}

// "2026-11-26 14:00": an hour named like a day, so shortDate gives "11/26 14:00".
const hourName = at => `${dayOf(at)} ${hourText(at)}`;

/**
 * Every hour from start to end as collected: viewers and channels, 0 when the
 * collection ran without the game, null when nothing was collected (a missing
 * hour, or one still to come).
 */
export function hourValues(rows, region, start, end, now) {
  const byHour = new Map();
  for (const row of region === 'global' ? rows ?? [] : projectRows(rows ?? [], region)) {
    const at = Date.parse(row?.hour);
    if (at >= start && at <= end) byHour.set(at, row);
  }
  const points = [];
  for (let at = start; at <= end; at += HOUR) {
    const row = byHour.get(at), known = row && Date.parse(row.generated_at) <= now;
    const absent = known && row.status === 'absent', value = absent ? 0 : known && row.status === 'observed' ? count(row.viewer_count) : null;
    points.push({ at, value, channels: value === null ? null : absent ? 0 : count(row.streamer_count) });
  }
  return points;
}

/**
 * The last 48 hours, one point per hour from the first hour anyone streamed:
 * a collection without the game is 0, a missing or later one a gap. For the
 * launch days and a game just picked up, before two whole days exist.
 */
export function hourlyPoints(rows, region, now) {
  if (!Number.isFinite(now)) return [];
  const end = now - now % HOUR;
  const points = hourValues(rows, region, end - 47 * HOUR, end, now).map(({ at, value }) => ({ date: hourName(at), value }));
  const first = points.findIndex(item => item.value > 0), last = points.findLastIndex(item => item.value !== null);
  return first < 0 ? [] : points.slice(first, last + 1);
}

// 每小時: the raw hours of one day, a week or 30 days, ending with a chosen Taipei day.
export const SPANS = Object.freeze({ day: { days: 1, label: '1 天', unit: '天' }, week: { days: 7, label: '1 週', unit: '週' },
  month: { days: 30, label: '1 個月', unit: '個月' } });
const WEEKDAYS = '日一二三四五六';
const weekdayOf = date => WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
export const dayLabel = date => `${shortDate(date)}（${weekdayOf(date)}）`;
const hourOf = at => Number(hourText(at).slice(0, 2));
const stamp = at => `${dayLabel(dayOf(at))}${hourText(at)}`;

/** The first and last hour of the whole Taipei days of a span that end with `end`. */
export function spanWindow(end, span) {
  const last = dateStart(end);
  return { start: last - (SPANS[span].days - 1) * DAY, end: last + DAY - HOUR };
}

/** Per Taipei day (in 中文區 per night from 08:00): its quietest and its busiest collected hour. */
export function dayRanges(points, region = 'global') {
  const days = new Map();
  for (const point of points) {
    const date = regionDayOf(point.at, region), day = days.get(date) ?? { date, low: null, high: null, highAt: null };
    days.set(date, day);
    if (point.value === null) continue;
    if (day.low === null || point.value < day.low) day.low = point.value;
    if (day.high === null || point.value > day.high) { day.high = point.value; day.highAt = point.at; }
  }
  return [...days.values()];
}

function peakOf(points) {
  return points.reduce((best, item) => item.value !== null && (!best || item.value > best.value) ? item : best, null);
}

/** A round top for the axis: 1, 2, 2.5 or 5 times a power of ten. */
function niceMax(value) {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map(step => step * power).find(step => step >= value);
}

const axisLabel = value => value >= 10000 ? `${fmt(value / 10000)} 萬` : fmt(value);

const hotLineShown = (values, threshold) => Math.max(0, ...values) >= threshold / 3;

// Every chart in this card has one drawing size; a phone gets a narrower one so its text keeps the page's size.
const frame = compact => compact ? { width: 330, height: 170, left: 40, right: 322, top: 16, bottom: 144 }
  : { width: 560, height: 210, left: 48, right: 548, top: 16, bottom: 184 };

function axis(chart, top10, { left, right }, y) {
  for (const value of [0, top10 / 2, top10]) {
    chart.append(svg('line', { x1: left, y1: y(value), x2: right, y2: y(value), class: value ? 'tw-daily-grid' : 'tw-daily-axis' }),
      svg('text', { x: left - 8, y: y(value) + 4, 'text-anchor': 'end', class: 'tw-daily-tick' }, axisLabel(value)));
  }
}

function hotLine(chart, threshold, region, { left, right }, y) {
  chart.append(svg('line', { x1: left, y1: y(threshold), x2: right, y2: y(threshold), class: 'tw-daily-hot' }),
    svg('text', { x: right, y: y(threshold) - 6, 'text-anchor': 'end', class: 'tw-daily-hot-label' },
      region === 'zh' ? `熱門線：${hours} 小時 ${zhLine} 人` : `熱門線 ${globalLine} 人`));
}

/**
 * A line through the points that have a value. A stretch without values (not
 * followed then, or nothing collected) is a light dotted joiner, drawn under
 * the hot line; the runs go on top.
 */
function lineParts(coords, className) {
  const known = coords.flatMap((at, i) => at ? [{ i, at: `${at[0].toFixed(1)},${at[1].toFixed(1)}` }] : []);
  const gaps = [], runs = [];
  known.forEach((point, n) => {
    if (n > 0 && point.i > known[n - 1].i + 1) gaps.push(svg('polyline', { points: `${known[n - 1].at} ${point.at}`, class: 'tw-daily-gap' }));
    if (n === 0 || point.i > known[n - 1].i + 1) runs.push([]);
    runs.at(-1).push(point.at);
  });
  return { gaps, runs: runs.filter(run => run.length > 1).map(run => svg('polyline', { points: run.join(' '), class: className })) };
}

function peakLabel(chart, at, top, value, text, { right, compact }) {
  const onRight = at < right - (compact ? 80 : 110);
  chart.append(svg('text', { x: onRight ? at + 10 : at - 10, y: Math.max(top + 12, value - 2), 'text-anchor': onRight ? 'start' : 'end', class: 'tw-daily-peak' }, text));
}

/** A label under the axis that stays inside the drawing. */
function tick(chart, at, text, { width, height }) {
  const half = text.length * 4, anchor = at + half > width - 2 ? 'end' : at - half < 2 ? 'start' : 'middle';
  chart.append(svg('text', { x: anchor === 'end' ? width - 2 : anchor === 'start' ? 2 : at, y: height - 6, 'text-anchor': anchor, class: 'tw-daily-tick' }, text));
}

/** The daily chart: values per closed day, the hot line and the cooldown date. */
export function dailyChart(points, { threshold, cooledOn, launchOn = null, region, title, compact = false }) {
  const dims = frame(compact), { width, height, left, right, top, bottom } = dims;
  const values = points.map(item => item.value).filter(value => value !== null);
  // A game far under the hot line is drawn on its own scale, without the line.
  const showLine = hotLineShown(values, threshold);
  const top10 = niceMax(Math.max(showLine ? threshold : 0, ...values));
  const x = i => points.length > 1 ? left + i / (points.length - 1) * (right - left) : (left + right) / 2;
  const y = value => bottom - value / top10 * (bottom - top);
  const peak = peakOf(points), last = points.findLast(item => item.value !== null);
  const description = [peak && `${shortDate(peak.date)} 高峰 ${fmt(Math.round(peak.value))} 人`,
    last && last !== peak && `${shortDate(last.date)} 約 ${people(last.value)}`].filter(Boolean).join('，');
  const chart = svg('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', class: 'tw-daily-chart', 'aria-label': `${title}：${description || '還沒有完整的一天'}` });
  axis(chart, top10, dims, y);
  const { gaps, runs } = lineParts(points.map((item, i) => item.value === null ? null : [x(i), y(item.value)]), 'tw-daily-line');
  chart.append(...gaps);
  if (showLine) hotLine(chart, threshold, region, dims, y);
  // Streams before the launch (betas, previews) stay on the chart; a line marks the launch.
  const launchAt = launchOn && points[0].date < launchOn ? points.findIndex(item => item.date >= launchOn) : -1;
  if (launchAt > 0) {
    const at = x(launchAt);
    chart.append(svg('line', { x1: at, y1: top, x2: at, y2: bottom, class: 'tw-daily-launch' }),
      svg('text', { x: at + 6, y: bottom - 8, 'text-anchor': 'start', class: 'tw-daily-launch-label' }, `${shortDate(launchOn)} 上市`));
  }
  const cooledAt = cooledOn ? points.findIndex(item => item.date >= cooledOn) : -1;
  if (cooledAt >= 0) cooledLine(chart, x(cooledAt), cooledOn, dims);
  chart.append(...runs);
  for (const item of new Set([peak, last].filter(Boolean))) {
    const i = points.indexOf(item);
    chart.append(svg('circle', { cx: x(i).toFixed(1), cy: y(item.value).toFixed(1), r: 5, class: 'tw-daily-dot' }));
  }
  if (peak) peakLabel(chart, x(points.indexOf(peak)), top, y(peak.value), `高峰 ${fmt(Math.round(peak.value))}`, { right, compact });
  const ticks = points.length > 2 ? [0, Math.floor((points.length - 1) / 2), points.length - 1] : points.map((_, i) => i);
  for (const [n, i] of ticks.entries()) {
    chart.append(svg('text', { x: x(i), y: height - 6, 'text-anchor': n === 0 && ticks.length > 1 ? 'start' : n === ticks.length - 1 && ticks.length > 1 ? 'end' : 'middle',
      class: 'tw-daily-tick' }, shortDate(points[i].date)));
  }
  return chart;
}

function cooledLine(chart, at, cooledOn, { left, right, top, bottom }) {
  chart.append(svg('line', { x1: at, y1: top, x2: at, y2: bottom, class: 'tw-daily-cooled' }),
    svg('text', { x: at > (left + right) / 2 ? at - 6 : at + 6, y: top + 14, 'text-anchor': at > (left + right) / 2 ? 'end' : 'start', class: 'tw-daily-cooled-label' },
      `${shortDate(cooledOn)} 熱潮過了`));
}

/**
 * Pointer, tap or arrow keys over a chart: a guide line, a ringed point and
 * that point's numbers in a small box beside it.
 */
function withHover(chart, { width, left, right, top, bottom }, { total, xAt, yAt, lines }) {
  const plot = node('div', 'tw-daily-plot'), tip = node('div', 'tw-daily-tip');
  tip.hidden = true;
  tip.setAttribute('aria-live', 'polite');
  const guide = svg('line', { y1: top, y2: bottom, class: 'tw-daily-guide', visibility: 'hidden' });
  const ring = svg('circle', { r: 5, class: 'tw-daily-ring', visibility: 'hidden' });
  const zone = svg('rect', { x: left - 4, y: top, width: right - left + 8, height: bottom - top, class: 'tw-daily-zone', tabindex: 0,
    'aria-label': '用左右鍵逐一看每個點的數字' });
  chart.append(guide, ring, zone);
  const spacing = total > 1 ? (xAt(total - 1) - xAt(0)) / (total - 1) : 1;
  let index = null;
  function show(i) {
    index = Math.max(0, Math.min(total - 1, i));
    const cx = xAt(index), cy = yAt(index);
    guide.setAttribute('x1', cx.toFixed(1)); guide.setAttribute('x2', cx.toFixed(1)); guide.setAttribute('visibility', 'visible');
    if (cy === null) ring.setAttribute('visibility', 'hidden');
    else { ring.setAttribute('cx', cx.toFixed(1)); ring.setAttribute('cy', cy.toFixed(1)); ring.setAttribute('visibility', 'visible'); }
    tip.replaceChildren(...lines(index).map((text, n) => node(n ? 'span' : 'strong', '', text)));
    tip.hidden = false;
    const box = chart.getBoundingClientRect(), scale = box.width / width || 1;
    const px = cx * scale, py = (cy ?? (top + bottom) / 2) * scale, w = tip.offsetWidth, h = tip.offsetHeight;
    // Beside the point and above it, clear of the line and the dates; below it when there is no room.
    tip.style.left = `${px + 14 + w <= box.width ? px + 14 : Math.max(0, px - 14 - w)}px`;
    tip.style.top = `${py - h - 10 >= 0 ? py - h - 10 : Math.min(box.height - h, py + 10)}px`;
  }
  function hide() {
    index = null; tip.hidden = true;
    guide.setAttribute('visibility', 'hidden'); ring.setAttribute('visibility', 'hidden');
  }
  const pick = event => {
    const box = chart.getBoundingClientRect();
    show(Math.round(((event.clientX - box.left) / box.width * width - xAt(0)) / spacing));
  };
  zone.addEventListener('pointermove', pick);
  zone.addEventListener('pointerdown', pick);
  zone.addEventListener('pointerleave', event => { if (event.pointerType === 'mouse') hide(); });
  zone.addEventListener('blur', hide);
  zone.addEventListener('keydown', event => {
    const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (move) show(index === null ? (move > 0 ? 0 : total - 1) : index + move);
    else if (event.key === 'Home' || event.key === 'End') show(event.key === 'Home' ? 0 : total - 1);
    else if (event.key === 'Escape') hide();
    else return;
    event.preventDefault();
  });
  plot.append(chart, tip);
  return plot;
}

function hourLines(point, now) {
  return [stamp(point.at), point.at > now ? '這一小時還沒到' : point.value === null ? '這一小時沒收到資料'
    : `${fmt(point.value)} 人在看・${fmt(point.channels ?? 0)} 台在播`];
}

/** 每小時 for a day or a week: every raw hour, the owner's stream hours shaded. */
export function hourlyChart(points, { span, threshold, region, slot = null, launchAt = null, now, title, compact = false }) {
  const dims = frame(compact), { left, right, top, bottom } = dims;
  const values = points.map(item => item.value).filter(value => value !== null);
  // Worldwide, the hot line is a day's median, so only the Chinese line (an hour's count) belongs on raw hours.
  const showLine = region === 'zh' && hotLineShown(values, threshold);
  const top10 = niceMax(Math.max(showLine ? threshold : 0, ...values));
  const step = (right - left) / Math.max(1, points.length - 1);
  const x = i => left + i * step, y = value => bottom - value / top10 * (bottom - top);
  const peak = points.reduce((best, item) => item.value !== null && (!best || item.value > best.value) ? item : best, null);
  const chart = svg('svg', { viewBox: `0 0 ${dims.width} ${dims.height}`, role: 'img', class: 'tw-daily-chart tw-hourly-chart', 'data-span': span,
    'aria-label': `${title}：${peak ? `最多是 ${stamp(peak.at)} ${fmt(peak.value)} 人` : '這段時間沒有收到資料'}` });
  // 我的台's stream hours, each hour as wide as its point.
  if (slot) {
    const own = new Set(slotHours(slot));
    let from = null;
    points.forEach((point, i) => {
      const inside = own.has(hourOf(point.at));
      if (inside && from === null) from = i;
      if (from === null || (inside && i < points.length - 1)) return;
      const a = Math.max(left, x(from) - step / 2), b = Math.min(right, x(inside ? i : i - 1) + step / 2);
      chart.append(svg('rect', { x: a.toFixed(1), y: top, width: (b - a).toFixed(1), height: bottom - top, class: 'tw-daily-slot' }));
      from = null;
    });
  }
  axis(chart, top10, dims, y);
  if (span !== 'day') points.forEach((point, i) => {
    if (i && hourOf(point.at) === 0) chart.append(svg('line', { x1: x(i), y1: top, x2: x(i), y2: bottom, class: 'tw-daily-grid' }));
  });
  const { gaps, runs } = lineParts(points.map((item, i) => item.value === null ? null : [x(i), y(item.value)]), 'tw-hourly-line');
  chart.append(...gaps);
  if (showLine) hotLine(chart, threshold, region, dims, y);
  if (Number.isFinite(launchAt) && launchAt >= points[0].at && launchAt < points.at(-1).at + HOUR) {
    const at = x((launchAt - points[0].at) / HOUR);
    chart.append(svg('line', { x1: at, y1: top, x2: at, y2: bottom, class: 'tw-daily-launch' }),
      svg('text', { x: at + 6, y: bottom - 8, 'text-anchor': 'start', class: 'tw-daily-launch-label' },
        `${span === 'day' ? hourText(launchAt) : shortDate(dayOf(launchAt))} 上市`));
  }
  chart.append(...runs);
  if (span === 'day') points.forEach((item, i) => {
    if (item.value !== null) chart.append(svg('circle', { cx: x(i).toFixed(1), cy: y(item.value).toFixed(1), r: 4, class: 'tw-hourly-dot' }));
  });
  if (peak) {
    const i = points.indexOf(peak);
    chart.append(svg('circle', { cx: x(i).toFixed(1), cy: y(peak.value).toFixed(1), r: 5, class: 'tw-daily-dot' }));
    peakLabel(chart, x(i), top, y(peak.value), `最多 ${fmt(peak.value)}`, { right, compact });
  }
  points.forEach((point, i) => {
    const hour = hourOf(point.at), date = dayOf(point.at);
    if (span === 'day' ? hour % (compact ? 6 : 3) === 0 : hour === 12) {
      tick(chart, x(i), span === 'day' ? hourText(point.at) : compact ? weekdayOf(date) : `${shortDate(date)} ${weekdayOf(date)}`, dims);
    }
  });
  return withHover(chart, dims, { total: points.length, xAt: x, yAt: i => points[i].value === null ? null : y(points[i].value),
    lines: i => hourLines(points[i], now) });
}

/**
 * 每小時 for 30 days, too many hours for a line: a bar per day from its
 * quietest to its busiest hour, under the same daily line as 每天.
 */
export function bandChart(ranges, daily, { threshold, region, launchOn = null, cooledOn = null, title, compact = false }) {
  const dims = frame(compact), { left, right, top, bottom } = dims;
  const line = ranges.map(day => daily.get(day.date) ?? null);
  const highs = ranges.flatMap(day => day.high === null ? [] : [day.high]);
  const showLine = hotLineShown(line.filter(value => value !== null), threshold);
  const top10 = niceMax(Math.max(showLine ? threshold : 0, ...highs, ...line.filter(value => value !== null)));
  const slot = (right - left) / ranges.length;
  const x = i => left + (i + 0.5) * slot, y = value => bottom - value / top10 * (bottom - top);
  const busiest = ranges.reduce((best, day) => day.high !== null && (!best || day.high > best.high) ? day : best, null);
  const chart = svg('svg', { viewBox: `0 0 ${dims.width} ${dims.height}`, role: 'img', class: 'tw-daily-chart tw-hourly-chart', 'data-span': 'month',
    'aria-label': `${title}：${busiest ? `最熱的一小時是 ${stamp(busiest.highAt)} ${fmt(busiest.high)} 人` : '這段時間沒有收到資料'}` });
  axis(chart, top10, dims, y);
  ranges.forEach((day, i) => {
    if (day.high === null) return;
    const high = y(day.high), low = y(day.low);
    chart.append(svg('rect', { x: (x(i) - slot * 0.3).toFixed(1), y: high.toFixed(1), width: (slot * 0.6).toFixed(1),
      height: Math.max(low - high, 3).toFixed(1), rx: Math.min(4, slot * 0.3).toFixed(1), class: 'tw-daily-band' }));
  });
  const { gaps, runs } = lineParts(line.map((value, i) => value === null ? null : [x(i), y(value)]), 'tw-daily-line');
  chart.append(...gaps);
  if (showLine) hotLine(chart, threshold, region, dims, y);
  const launchAt = launchOn ? ranges.findIndex(day => day.date >= launchOn) : -1;
  if (launchAt > 0 && ranges[launchAt].date === launchOn) {
    const at = x(launchAt) - slot / 2;
    chart.append(svg('line', { x1: at, y1: top, x2: at, y2: bottom, class: 'tw-daily-launch' }),
      svg('text', { x: at + 6, y: bottom - 8, 'text-anchor': 'start', class: 'tw-daily-launch-label' }, `${shortDate(launchOn)} 上市`));
  }
  const cooledAt = cooledOn ? ranges.findIndex(day => day.date === cooledOn) : -1;
  if (cooledAt >= 0) cooledLine(chart, x(cooledAt) - slot / 2, cooledOn, dims);
  chart.append(...runs);
  const peak = line.reduce((best, value, i) => value !== null && (best < 0 || value > line[best]) ? i : best, -1);
  if (peak >= 0) {
    chart.append(svg('circle', { cx: x(peak).toFixed(1), cy: y(line[peak]).toFixed(1), r: 5, class: 'tw-daily-dot' }));
    peakLabel(chart, x(peak), top, y(line[peak]), `高峰 ${fmt(Math.round(line[peak]))}`, { right, compact });
  }
  ranges.forEach((day, i) => {
    if (new Date(`${day.date}T00:00:00Z`).getUTCDay() === 1) tick(chart, x(i), compact ? shortDate(day.date) : dayLabel(day.date), dims);
  });
  const named = region === 'zh' ? `第 ${hours} 多的小時` : '中間值';
  return withHover(chart, dims, { total: ranges.length, xAt: x, yAt: i => line[i] !== null ? y(line[i]) : ranges[i].high === null ? null : y(ranges[i].high),
    lines: i => [dayLabel(ranges[i].date), ranges[i].high === null ? '這天沒收到資料' : `每小時 ${fmt(ranges[i].low)}～${fmt(ranges[i].high)} 人`,
      line[i] === null ? null : `${named} ${fmt(Math.round(line[i]))} 人`].filter(Boolean) });
}

/**
 * A region's label for 我的台, one conclusion and the four things behind it
 * (all four pass exactly for 值得開), or why in one line while there is nothing
 * to check. A game streamed before its launch keeps its 快上市 card's verdict.
 */
const preGroup = verdict => verdict.pulse ? 'watch' : verdict.group;
function regionBox(region, verdict, judged) {
  const box = node('div', 'tw-verdict-region'), head = node('div', 'tw-verdict-region-head');
  box.dataset.region = region;
  const [label, , more] = judged.fit[region], pre = label === 'pre', group = pre ? preGroup(verdict) : label;
  const chip = node('span', 'tw-verdict-chip', pre ? adviceOf(verdict) : LABELS[label]);
  box.dataset.group = chip.dataset.group = group;
  head.append(node('span', 'tw-verdict-region-name', REGION_NAMES[region]), chip);
  box.append(head);
  if (pre) {
    const state = verdictState(verdict);
    if (state) box.append(node('strong', '', state));
    box.append(node('p', '', verdict.reason));
    return box;
  }
  box.append(node('strong', '', fitHeadline(label, region)));
  const checks = judged.checks[region], slot = judged.slot[region];
  const why = region === 'zh' && judged.silent ? fitText(['skip', 'zh_none']) : fitText(judged.fit[region], { ahead: slot?.ahead, early: judged.early });
  // The checks leave out which slot is better, a dark horse's launch and, with only the first one, the days around it.
  if (!checks || ['shift', 'horse'].includes(label) || (checks.length === 1 && !['quiet', 'one_stream'].includes(judged.fit[region][1]))) box.append(node('p', '', why));
  if (checks) {
    const list = node('ul', 'tw-fit-checks'), trend = slotTrend(slot);
    list.append(...checks.map(check => {
      const item = node('li'), sign = node('i', '', check.ok ? '✓' : '✕');
      item.dataset.ok = String(check.ok);
      sign.setAttribute('role', 'img'); sign.setAttribute('aria-label', check.ok ? '符合' : '不符合');
      item.append(sign, node('b', '', CHECK_TITLES[check.key]), node('span', '', checkText(check, trend)));
      return item;
    }));
    box.append(list);
  }
  return box;
}

function tileItem(label, value, sub, href) {
  const item = node('div', 'tw-verdict-tile');
  const dd = node('dd');
  const strong = node('strong', '', value);
  if (href) { const link = node('a'); link.href = href; link.append(strong); dd.append(link); } else dd.append(strong);
  dd.append(node('span', '', sub));
  item.append(node('dt', '', label), dd);
  return item;
}

// A forecast window seen from today (Taipei dates): when it starts and the three
// days it mostly covers (it starts at the launch's hour). One already under way
// is 今天起 while its first day is today, then 這幾天.
function windowDays(at, now) {
  const first = dateStart(dayOf(at + 12 * HOUR)), days = Math.round((first - dateStart(dayOf(now))) / DAY);
  const when = at <= now ? (days >= 0 ? '今天起' : '這幾天')
    : days <= 0 ? '今天起' : days === 1 ? '明天起' : days === 2 ? '後天起' : `${days} 天後`;
  return { when, dates: `${shortDate(dayOf(first))}～${shortDate(dayOf(first + 2 * DAY))}` };
}

/**
 * A region's baseline, as on its tile: the median of the last three whole days
 * (with the three before, for the Chinese trend) once six exist, otherwise the
 * latest whole day.
 */
export function forecastBase(day, region) {
  const comparison = day?.outlook?.comparison, unit = region === 'zh' ? '晚' : '天';
  if (Number.isFinite(comparison?.recent) && day?.through) {
    return { value: comparison.recent, previous: comparison.previous, label: `最近 3 ${unit}`,
      dates: `${shortDate(regionDayOf(dayStartOf(day.through, region) - 2 * DAY, region))}～${shortDate(day.through)}` };
  }
  const latest = day?.outlook?.latest, value = dailyValue(latest, region);
  return Number.isFinite(value) ? { value, previous: null, label: `最近一${unit}`, dates: shortDate(latest.date) }
    : { value: null, previous: null, label: '最近', dates: '' };
}

const amount = value => !Number.isFinite(value) ? '還沒有資料' : value < 1 ? '幾乎沒人在看' : `約 ${people(value)}`;

function changeSpan(text, direction) {
  const span = node('span', 'tw-forecast-change', text);
  span.dataset.direction = direction;
  return span;
}

/** 「比最近 3 天少 17%，約剩 1,200 人」: a window's median against the baseline. */
function forecastWords(median, base) {
  const change = Number.isFinite(base?.value) && base.value > 0 ? median / base.value - 1 : null;
  if (change === null) return node('strong', '', `約 ${people(median)}`);
  const direction = Math.abs(change) < 0.05 ? 'flat' : change < 0 ? 'down' : 'up';
  const strong = node('strong');
  if (direction === 'flat') strong.append(`跟${base.label}`, changeSpan('差不多', direction), `，約 ${people(median)}`);
  else strong.append(`比${base.label}`, changeSpan(`${direction === 'down' ? '少' : '多'} ${Math.round(Math.abs(change) * 100)}%`, direction),
    `，約${direction === 'down' ? '剩' : ''} ${people(median)}`);
  return strong;
}

/** 中文區 is not forecast: whether it has been rising or falling, against the three days before. */
function chineseWords(base) {
  if (!Number.isFinite(base.value) || base.value < 1) return { value: amount(base.value) };
  if (!Number.isFinite(base.previous)) return { value: amount(base.value), more: '還沒有前後各 3 晚可以比' };
  const more = `前 3 晚約 ${people(base.previous)}`;
  // Under the region's floor a few viewers more or less say nothing.
  if (Math.max(base.value, base.previous) < STREAM_HEAT_FLOORS.zh) return { value: amount(base.value), more };
  const change = base.previous > 0 ? base.value / base.previous - 1 : Infinity;
  const direction = Math.abs(change) < 0.05 ? 'flat' : change < 0 ? 'down' : 'up';
  const strong = node('strong');
  strong.append(changeSpan({ up: '在漲', down: '在掉', flat: '差不多' }[direction], direction), `，約 ${people(base.value)}`);
  return { value: strong, more };
}

/**
 * The forecast box (the owner, 2026-12-01 16:46 and 17:40). 全球 gives its
 * baseline, then every window still ahead counted from today (明天起, 7 天後)
 * against it, the box's only percentage, with its 80% range. 中文區 is not
 * forecast and says whether it has been rising or falling instead: one or two
 * channels carry it, and too few launches have had a Chinese audience to learn
 * from (from late October, when its launch days were first recorded, to
 * 12-01, 3 of 61 launches reached its heat line in their first two days).
 */
export function forecastList(items, { startAt, now, global = null, zh = forecastBase(null, 'zh') }) {
  const box = node('div', 'tw-forecast');
  const row = (term, when, value, more) => {
    const item = node('div', 'tw-forecast-row'), dt = node('dt', '', term), dd = node('dd');
    for (const line of [when].flat().filter(Boolean)) dt.append(node('span', '', line));
    dd.append(typeof value === 'string' ? node('strong', '', value) : value);
    if (more) dd.append(more);
    item.append(dt, dd);
    return item;
  };
  const group = (region, rows) => {
    const wrap = node('div', 'tw-forecast-group'), list = node('dl', 'tw-forecast-rows');
    wrap.dataset.region = region;
    list.append(...rows);
    wrap.append(node('p', 'tw-forecast-region', REGION_NAMES[region]), list);
    return wrap;
  };
  // 全球 counts each day's middle hour (平常時段), 中文區 its fourth busiest (人多時段), which can be the larger.
  const scope = (base, hours) => [base.dates, hours];
  const world = Number.isFinite(global?.value) ? [row(global.label, scope(global, '平常時段'), amount(global.value))] : [];
  for (const item of items) {
    const { when, dates } = windowDays(startAt + item.from * HOUR, now);
    world.push(row(when, dates, forecastWords(item.median, global),
      node('span', 'tw-forecast-range', `八成在 ${compactCount(item.low)}～${people(item.high)}`)));
  }
  const words = chineseWords(zh);
  box.append(group('global', world),
    group('zh', [row(zh.label, scope(zh, '人多時段'), words.value, words.more && node('span', 'tw-forecast-before', words.more))]));
  return box;
}

// 跟同期比 in words only: its share of the first day beside the forecast's change
// against the last days read as two kinds of percentage (the owner, 2026-12-01
// 17:40). The shares are in the panel's ⓘ.
function peerSentence(peer) {
  if (!peer) return null;
  const day = `上市第 ${peer.day + 1} 天，觀眾留下來的比例`;
  if (peer.verdict === 'outlasting') return ['比同期撐得久', `${day}比大部分同期遊戲高。`];
  if (peer.verdict === 'fading') return ['掉得比同期快', `${day}比大部分同期遊戲低。`];
  return ['跟同期差不多', `${day}跟一般同期遊戲差不多。`];
}

export function createGameVerdict({ $, onOpenRecord, signal }) {
  const verdictPanel = $('verdictPanel'), dailyPanel = $('dailyPanel'), nextPanel = $('nextPanel');
  const narrow = matchMedia('(max-width:560px)');
  let state = null, region = 'global', rank = null, channel = null;
  narrow.addEventListener('change', () => { if (state) renderDaily(); }, { signal });

  function renderVerdict() {
    const { days, verdicts } = state, judged = state.judge(channel);
    const record = node('button', 'tw-text-link', '看每天的紀錄 →');
    record.type = 'button';
    record.addEventListener('click', onOpenRecord);
    const line = node('p', '', '整款遊戲每天多少人看、熱潮過了沒：');
    line.append(record);
    const { wrap } = infoHeading('h2', '適不適合你開', { id: 'verdictInfo', label: '怎麼判斷適不適合你開', className: 'tw-game-card-head', lines: [
      '照「我的台」的平常觀眾和開台時段，看那段時間最近 3 天，取中間那天。有人看、排得到前面、不靠一兩台撐、也不是剛上市，四件都過才標「值得開」。',
      '全球看所有台，中文區只看中文台。開台選題的清單用同一套判斷。',
      '上市（或 Steam 高級版的提前玩開放）後，你的時段還沒完整過一次之前，先看上市以來的走勢，下面放最近一小時的人數和在播台數。', line] });
    const regions = node('div', 'tw-verdict-regions');
    regions.append(regionBox('global', verdicts.global, judged), regionBox('zh', verdicts.zh, judged));
    const setting = node('p', 'tw-fit-setting', `照「我的台」算：平常 ${fmt(channel.viewers)} 人・${slotLabel(channel)}・最近 3 天`);
    verdictPanel.dataset.group = judged.fit[region][0] === 'pre' ? preGroup(verdicts[region]) : judged.fit[region][0];
    verdictPanel.replaceChildren(wrap, regions, ...(Number.isFinite(judged.slot[region]?.viewers) ? [] : [hourTiles(days)]), setting);
    verdictPanel.hidden = false;
  }

  // Until 我的台's slot has closed once since the launch: the hours so far, and the place in the latest one.
  function hourTiles(days) {
    const tiles = node('dl', 'tw-verdict-tiles');
    const latest = latestDay(days[region], region), peak = peakOf(closedDays(days[region], region));
    // 中文區's days are nights from 08:00: 昨晚 is the one before tonight.
    const yesterday = regionDayOf(state.now - DAY, region), night = region === 'zh';
    const when = latest ? (latest.date === yesterday ? `${night ? '昨晚' : '昨天'}（${shortDate(latest.date)}）` : `${shortDate(latest.date)}${night ? ' 晚上' : ''}`)
      : night ? '最近一晚' : '最近一天';
    const ratio = latest && peak?.value > 0 ? latest.value / peak.value : null;
    // From the launch until its first whole day: the latest hour and channels, not the days before it
    // (the owner, 2026-12-01 21:39 and 2026-12-02 21:26).
    const launchDay = launchPath(state.launch, region), hour = launchDay?.path?.at(-1);
    const rows = region === 'global' ? state.rows ?? [] : projectRows(state.rows ?? [], region);
    // Before the launch, an hour worth streaming while the days had nobody: the latest hour.
    const busy = !hour && state.launch?.stage === 'prelaunch' && !(latest?.value >= BUSY_HOUR[region]) ? busyHour(rows, state.now, region) : null;
    // Before the first whole day otherwise, the hours of the last day: their middle hour and channels.
    const sofar = latest || hour || busy ? null : recentHours(rows, state.now, state.now - DAY);
    tiles.append(hour ? tileItem(`${REGION_NAMES[region]}・${launchDay.word} ${launchHours(launchDay)} 小時`, `${fmt(hour.viewers)} 人`, `${fmt(hour.channels)} 台在播`)
      : busy ? tileItem(`${REGION_NAMES[region]}・最近一小時`, `${fmt(busy.viewers)} 人`, `${fmt(busy.channels)} 台在播`)
      : sofar ? tileItem(`${REGION_NAMES[region]}・每小時`, `約 ${people(sofar.viewers)}`, `${fmt(Math.round(sofar.channels))} 台在播`)
        : tileItem(`${when}${REGION_NAMES[region]}`, latest ? `約 ${people(latest.value)}` : '—',
          ratio === null ? '還沒有完整的一天' : latest.date === peak.date ? '就是目前的高峰' : `高峰的 ${percent(ratio)}`));
    // Without three days of slot records, the latest hour: 現在開的話.
    const hourly = rank && !rank.rank && rank.latest?.[region] ? rank.latest : null;
    const place = !rank ? '還在算' : rank.rank?.ahead !== undefined ? `常見第 ${fmt(rank.rank.ahead + 1)} 名`
      : rank.rank ? `常見第 ${fmt(rank.rank.low + 1)}～${fmt(rank.rank.high + 1)} 名`
        : hourly ? hourly.viewers[region] === 0 ? '沒人在看' : placeText(hourly[region]) : '還不能算';
    const sub = !rank ? '' : hourly ? `${hourText(hourly.at)} 那小時・平常 ${fmt(rank.viewers)} 人` : `平常 ${fmt(rank.viewers)} 人・${rank.label} 開`;
    tiles.append(tileItem(hourly ? '現在開的話' : '你的位置', place, sub, '#slotPanel'));
    return tiles;
  }

  // The daily card's own choice: 每天, or 每小時 for a span of whole days ending with view.end.
  const view = { unit: 'daily', span: 'week', end: null };
  let refocus = null;

  function toggle(label, options, selected, pick) {
    const group = node('div', 'tw-region-toggle tw-daily-toggle');
    group.setAttribute('role', 'group'); group.setAttribute('aria-label', label);
    for (const [value, text] of options) {
      const button = node('button', '', text);
      button.type = 'button'; button.dataset.dailyControl = value;
      button.setAttribute('aria-pressed', String(value === selected));
      button.addEventListener('click', () => { if (value === selected) return; pick(value); refocus = value; renderDaily(); });
      group.append(button);
    }
    return group;
  }

  /** The newest day with a collected hour, and the first day the game was seen. */
  function dayBounds() {
    let first = Infinity, last = -Infinity;
    for (const row of state.rows ?? []) {
      const at = Date.parse(row?.hour);
      if (!Number.isFinite(at) || !(Date.parse(row.generated_at) <= state.now)) continue;
      if (row.status === 'observed' && at < first) first = at;
      if (at > last) last = at;
    }
    const latest = dayOf(Number.isFinite(last) ? last : state.now);
    return { latest, earliest: Number.isFinite(first) ? dayOf(first) : latest };
  }

  function controls({ latest, earliest }) {
    const row = node('div', 'tw-daily-controls');
    row.append(toggle('看每天還是每小時', [['daily', '每天'], ['hourly', '每小時']], view.unit, value => { view.unit = value; }));
    if (view.unit !== 'hourly') return row;
    row.append(toggle('範圍', Object.entries(SPANS).map(([key, span]) => [key, span.label]), view.span, value => { view.span = value; }));
    const { days: length, unit } = SPANS[view.span], from = dayOf(dateStart(view.end) - (length - 1) * DAY);
    const label = view.span === 'day' ? dayLabel(view.end) : view.span === 'week' ? `${dayLabel(from)}～${dayLabel(view.end)}`
      : `${shortDate(from)}～${shortDate(view.end)}`;
    const nav = node('div', 'tw-daily-nav');
    const move = (key, text, days, disabled) => {
      const button = node('button', 'tw-daily-step', text);
      button.type = 'button'; button.dataset.dailyControl = key; button.disabled = disabled;
      button.setAttribute('aria-label', `${key === 'previous' ? '前' : '下'}一${unit}`);
      button.addEventListener('click', () => {
        const next = dayOf(dateStart(view.end) + days * DAY);
        view.end = next > latest ? latest : next < earliest ? earliest : next;
        refocus = key; renderDaily();
      });
      return button;
    };
    nav.append(move('previous', '‹', -length, from <= earliest), node('span', 'tw-daily-range', label), move('next', '›', length, view.end >= latest));
    row.append(nav);
    return row;
  }

  function restoreFocus() {
    if (!refocus) return;
    const key = refocus, other = { previous: 'next', next: 'previous' }[key];
    refocus = null;
    let target = dailyPanel.querySelector(`[data-daily-control="${key}"]`);
    if (target?.disabled && other) target = dailyPanel.querySelector(`[data-daily-control="${other}"]`);
    target?.focus({ preventScroll: true });
  }

  function renderDaily() {
    const { days, record } = state, day = days[region];
    const current = currentLaunch(record, state.now), launch = current?.date ?? null;
    // Days nobody watched before the launch are not drawn (a game followed before its release had a row
    // of 0: Hela：鼠鼠奇旅, 2026-12-02), and once launched only the days since count as whole days.
    const startAt = heatStart(state.launch?.anchor), from = Number.isFinite(startAt) ? regionDayOf(startAt, region) : launch;
    const points = closedDays(day, region);
    const first = points.findIndex(item => item.value !== null && !(from && item.date < from && item.value === 0));
    const closed = first < 0 ? [] : points.slice(first);
    const whole = Number.isFinite(startAt) && startAt <= state.now ? closed.filter(item => item.date >= from).length : closed.length;
    // Until two whole days exist (the launch days, a game just picked up), every hour of the last two days.
    const hourly = whole < 2 ? hourlyPoints(state.rows, region, state.now) : null;
    // 每小時 works whatever the days hold, so a region with fewer whole days keeps the chosen view.
    if (view.unit === 'hourly') { renderHours(day, closed, launch); restoreFocus(); return; }
    const shown = hourly ?? closed;
    const title = `${launch && shown[0]?.date >= launch ? '上市後' : ''}每${hourly ? '小時' : region === 'zh' ? '晚' : '天'}有多少人在看`;
    const known = shown.flatMap((item, i) => item.value === null ? [] : [i]);
    const gap = known.some((i, n) => n > 0 && i > known[n - 1] + 1)
      ? `中間沒有資料的${hourly ? '小時' : '日子'}（那段時間沒在追蹤，或沒收到資料）用淡色點線接起來。` : null;
    const { wrap } = infoHeading('h2', title, { id: 'dailyInfo', label: '人數怎麼算', className: 'tw-game-card-head', lines: hourly ? [
      '還沒有兩個完整的一天（上市後的才算），先畫最近 48 小時每小時的同時觀看人數；有兩個完整的一天後改畫每天。上市前沒人看的日子不畫。',
      `虛線是熱門線：全球每天 ${globalLine} 人；中文區一晚要有 ${hours} 個小時過 ${zhLine} 人。`, gap] : [
      '每天約多少人在看：一天裡每小時同時觀看人數的中間值。', `虛線是熱門線：全球每天 ${globalLine} 人。`,
      `切到中文區時只算中文直播，一晚是早上 8 點到隔天早上 8 點，取一晚裡第 ${hours} 多人的那一小時；虛線是 ${zhLine} 人。`, gap,
      '按「每小時」看原始紀錄，可以選 1 天、1 週或 1 個月。'] });
    dailyPanel.replaceChildren(wrap);
    if (!hourly) dailyPanel.append(controls(dayBounds()));
    dailyPanel.hidden = false;
    restoreFocus();
    if (shown.length < 2) { dailyPanel.append(node('p', 'tw-game-empty', '還沒有兩個完整的一天，畫不出走勢。')); return; }
    const threshold = cooldownThreshold(region), cooledOn = !hourly && day.outlook?.signal === 'cooled' ? day.outlook.confirmedOn : null;
    // On the hourly chart the launch is marked at its hour when Steam gives one.
    const launchAt = state.launch?.anchor?.launchAt;
    const launchOn = hourly && Number.isFinite(launchAt) && launchAt !== dateStart(dayOf(launchAt)) ? hourName(launchAt) : launch;
    // No sentence under the chart (the owner, 2026-12-01 16:08): the latest day is in the tiles beside it.
    dailyPanel.append(dailyChart(shown, { threshold, cooledOn, launchOn, region, title, compact: narrow.matches }));
  }

  /** 每小時: the raw hours of the chosen span; 30 days become a bar per day. */
  function renderHours(day, closed, launch) {
    const bounds = dayBounds();
    if (!view.end || view.end > bounds.latest) view.end = bounds.latest;
    if (view.end < bounds.earliest) view.end = bounds.earliest;
    const title = '每小時有多少人在看', month = view.span === 'month', slot = rank?.slot ?? null;
    const { wrap } = infoHeading('h2', title, { id: 'dailyInfo', label: '人數怎麼算', className: 'tw-game-card-head', lines: [
      '每小時的數字是原始紀錄：那一小時同時在看這款的人數，和在播的台數。',
      month ? (region === 'zh' ? `1 個月畫成一晚一條（早上 8 點到隔天早上 8 點）：淺紫色從那晚人最少的小時到最多的小時；線是每晚的人數，跟「每天」那張一樣（取一晚裡第 ${hours} 多人的那一小時）。`
        : '1 個月畫成一天一條：淺紫色從那天人最少的小時到最多的小時；線是每天的人數，跟「每天」那張一樣（一天裡每小時的中間值）。') : null,
      !month && slot ? `淡紫色是你開台的時段（我的台：${slotLabel(slot)}）。` : null,
      region === 'zh' ? `虛線是熱門線：中文區一晚要有 ${hours} 個小時過 ${zhLine} 人，人數接近時才畫。`
        : month ? `虛線是熱門線：全球每天 ${globalLine} 人，人數接近時才畫。` : `全球的熱門線看每天的中間值，畫在「每天」和「1 個月」的圖上。`,
      '沒收到資料的小時用淡色點線接起來，還沒到的小時先空著。滑到圖上（手機點一下）看那一小時的數字。'] });
    dailyPanel.replaceChildren(wrap, controls(bounds));
    dailyPanel.hidden = false;
    const range = spanWindow(view.end, view.span);
    const points = hourValues(state.rows, region, range.start, range.end, state.now);
    const threshold = cooldownThreshold(region), compact = narrow.matches;
    if (month) {
      const ranges = dayRanges(points, region), cooledOn = day.outlook?.signal === 'cooled' ? day.outlook.confirmedOn : null;
      dailyPanel.append(bandChart(ranges, new Map(closed.map(item => [item.date, item.value])),
        { threshold, region, launchOn: launch, cooledOn, title, compact }));
      return;
    }
    // No sentence under the raw hours either (the owner, 2026-12-01 15:52); hovering gives each hour.
    dailyPanel.append(hourlyChart(points, { span: view.span, threshold, region, slot, launchAt: state.launch?.anchor?.launchAt,
      now: state.now, title, compact }));
  }

  function renderNext() {
    const { launch, days } = state;
    const peerData = launch?.peer, basis = PEER_CURVE_BASIS;
    const lines = [
      `跟同期比：同期是 ${basis.period}上市、首日至少 ${fmt(basis.firstDay)} 人的 ${fmt(basis.launches)} 款新遊戲，看上市同一天還剩首日的幾成；比四分之三的同期遊戲多算撐得久，少算掉得快。`
        + (peerData ? `這款上市第 ${peerData.day + 1} 天是首日${shareOf(peerData.ratio)}，同期一般剩 ${percent(peerData.typical)}。` : ''),
      `全球預估：拿首 48 小時人數跟這款最接近的一半新作（至少 ${fmt(FORECAST_RULES.neighbours)} 款）來比，看它們上市第 7～9 天、第 13～15 天每天剩多少人；「明天起」「7 天後」和旁邊的日期是那三天落在哪幾天。寫的是中間值，八成範圍是十款裡有八款落在這個區間。`,
      '多或少幾 %：跟最近 3 天每天的人數比；還沒有前後各 3 天紀錄的遊戲，跟最近一天比。全球的人數是一天裡每小時的中間值（平常時段）。',
      `中文區不預估，只看最近 3 晚比前 3 晚在漲還是在掉（差不到 5% 算差不多，不到 ${fmt(STREAM_HEAT_FLOORS.zh)} 人不看）。一晚是早上 8 點到隔天早上 8 點，人數是一晚裡第 ${hours} 多人的那一小時（人多時段），所以可能比全球的數字大。中文區常常一兩台就撐起整區、忽高忽低，有中文觀眾的新遊戲也還太少，沒辦法拿來預估。`,
    ];
    const rules = node('details', 'tw-info-more');
    rules.append(node('summary', '', '完整判斷方式'), node('div', '', `${PEER_RULE_TEXT}${forecastRuleText(launch?.forecast)}`));
    const { wrap } = infoHeading('h2', '接下來會怎樣', { id: 'nextInfo', label: '比較與預估怎麼算', className: 'tw-game-card-head', lines: [...lines, rules] });
    nextPanel.replaceChildren(wrap);
    nextPanel.hidden = false;
    const peer = peerSentence(launch?.peer);
    if (peer) {
      const sentence = node('p', 'tw-next-peer');
      sentence.append(node('strong', '', peer[0]), `：${peer[1]}`);
      nextPanel.append(sentence);
    }
    for (const text of [launchFlagText(launch?.darkHorse), launchPeakText(launch?.peaks)?.text]) if (text) nextPanel.append(node('p', 'tw-next-line', text));
    const startAt = launch?.anchor?.startAt, ahead = [launch?.forecast, launch?.laterForecast].filter(Boolean);
    if (ahead.length && Number.isFinite(startAt)) nextPanel.append(forecastList(ahead, { startAt, now: state.now,
      global: forecastBase(days.global, 'global'), zh: forecastBase(days.zh, 'zh') }));
    if (nextPanel.children.length === 1) {
      const age = launch?.latest?.index ?? null;
      nextPanel.append(node('p', 'tw-game-empty', age !== null && age > 20 ? '上市超過 3 週，不再跟同期遊戲比，也不再預估。'
        : launch?.basis === 'no_first_day' ? '首日沒有完整資料，沒辦法跟同期遊戲比，也不做預估。'
          : ['first', 'prelaunch'].includes(launch?.stage) ? `${launch.anchor?.kind === 'early_play' ? '提前玩開放' : '上市'}滿 24 小時後才預估第 7～9 天和兩週後，第 3 天起跟同期遊戲比。`
            : launch?.first !== undefined && launch.first < LAUNCH_RULES.firstDay ? `首日不到 ${fmt(LAUNCH_RULES.firstDay)} 人，不跟同期遊戲比。`
              : '上市第 3～21 天才跟同期遊戲比，上市滿 24 小時才預估第 7～9 天和兩週後；這款現在還不適用。'));
    }
  }

  function render() {
    if (!state) return;
    renderVerdict(); renderDaily(); renderNext();
  }

  return {
    update(next) {
      state = next;
      channel = next.channel;
      render();
    },
    setRegion(value) { region = value; render(); },
    setRank(value) {
      const slotKey = item => item?.slot ? `${item.slot.start}-${item.slot.end}` : '';
      const moved = slotKey(value) !== slotKey(rank);
      rank = value;
      if (value) channel = { viewers: value.viewers, start: value.slot.start, end: value.slot.end };
      if (!state) return;
      renderVerdict();
      // The hourly chart shades 我的台's stream hours.
      if (moved && view.unit === 'hourly') renderDaily();
    },
    loading(text) {
      for (const panel of [verdictPanel, dailyPanel, nextPanel]) { panel.hidden = true; panel.replaceChildren(); }
      state = null; rank = null;
      return text;
    },
  };
}

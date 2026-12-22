// The radar's own records for one game: dated news and Followers history.
// Nothing here invents a measurement: missing history stays missing.
import { RadarInsights as I } from '../insights/metrics.js';
import { dailyFollowerPoints, followerDay } from '../../domain/followers.mjs';
import { releaseWindowText } from '../../domain/dates.mjs';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const CHART_DAYS = 120;
const CHART_GAP_DAYS = 8;
const DAY = 86400000;
const dayTime = day => Date.parse(`${day}T12:00:00Z`);
export const weekday = day => WEEKDAYS[new Date(dayTime(day)).getUTCDay()];
const signed = (number, value) => `${value > 0 ? '+' : value < 0 ? '−' : '±'}${number.format(Math.abs(value))}`;

export function followerChanges(history, today) {
  return [7, 30].map(span => ({ span, metric: I.metric(history, span, today) }))
    .filter(entry => entry.metric.status === 'ready');
}

/** What changed for the player: another release day, a delay, a new platform, a free demo (2026-12-22, the owner: the radar's own bookkeeping is not news). */
export function newsItems({ game, activity, today }) {
  const labels = { release_date: '發售日', platform_added: '平台', delayed: '延期', demo: 'Demo' };
  // A game with Steam and console versions keeps the console versions' news too.
  const igdbIds = game.igdbIds || (game.igdbId ? [game.igdbId] : []);
  const events = I.activityEvents(Array.isArray(activity?.events) ? activity.events : []).filter(event => Object.hasOwn(labels, event.type) &&
    (event.source === 'nintendo' ? igdbIds.includes(event.igdb_id)
      : game.source !== 'nintendo' && event.source === 'steam' && event.appid === game.appid));
  return events.flatMap(event => {
    const date = followerDay(event.at);
    if (!date || date > today) return [];
    const text = event.type === 'release_date' ? `發售日從 ${event.previous_date.replaceAll('-', '/')} 改成 ${event.date.replaceAll('-', '/')}`
      : event.type === 'delayed' ? `延期：原定 ${event.previous_date.replaceAll('-', '/')}，Steam 改成 ${releaseWindowText(event.date, event.precision)}`
      : event.type === 'demo' ? 'Steam 推出免費 Demo，現在就能試玩'
      : `新增平台：${(event.platforms || []).join('／')}`;
    return [{ date, label: labels[event.type], text, target: event.type === 'demo' ? null : 'gameVersions' }];
  }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
}

// Daily measurements become a line; a gap longer than the weekly schedule breaks it.
export function chartModel(history, today) {
  const all = dailyFollowerPoints(history, today);
  const latest = all.at(-1);
  if (!latest) return null;
  const start = new Date(dayTime(latest.day) - (CHART_DAYS - 1) * DAY).toISOString().slice(0, 10);
  const points = all.filter(point => point.day >= start);
  if (points.length < 2) return null;
  const first = dayTime(points[0].day), span = Math.max(1, (dayTime(latest.day) - first) / DAY);
  const values = points.map(point => point.followers);
  let low = Math.min(...values), high = Math.max(...values);
  const pad = Math.max(1, Math.round((high - low) * 0.08));
  low = Math.max(0, low - pad); high += pad;
  const x = point => (dayTime(point.day) - first) / DAY / span * 100;
  const y = point => high === low ? 50 : (1 - (point.followers - low) / (high - low)) * 100;
  const segments = [];
  points.forEach((point, index) => {
    const gap = index ? (dayTime(point.day) - dayTime(points[index - 1].day)) / DAY : 0;
    if (!index || gap > CHART_GAP_DAYS) segments.push([]);
    segments.at(-1).push({ ...point, x: x(point), y: y(point) });
  });
  return { points, segments, low, high, latest: segments.at(-1).at(-1), first: points[0], gaps: segments.length - 1 };
}

const SVG = 'http://www.w3.org/2000/svg';
function svgNode(document, tag, attributes) {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  return element;
}

export function createDetailRadar(ctx) {
  const { $, node, document, number, isNativeConsole } = ctx;
  function renderNews(game, extras) {
    const items = newsItems({ game, activity: extras.activity, today: ctx.today });
    $('gameNews').hidden = !items.length;
    $('gameNewsList').replaceChildren(...items.map(item => {
      const row = node('li', 'game-news-item');
      const top = node('div', 'game-news-top');
      const when = node('p', 'game-news-date');
      const time = node('time', '', `${item.date.slice(5, 7)}.${item.date.slice(8)}`);
      time.dateTime = item.date;
      when.append(time, node('span', '', `週${weekday(item.date)}`));
      top.append(when, node('span', 'game-news-label', item.label));
      row.append(top, node('p', 'game-news-text', item.text));
      if (item.target) {
        const link = node('a', 'game-news-link', '看平台版本 ↓');
        link.href = `#${item.target}`;
        row.append(link);
      }
      return row;
    }));
  }

  function renderChart(game, history) {
    const model = !isNativeConsole(game) ? chartModel(history, ctx.today) : null;
    $('gameHeatChart').hidden = !model;
    if (!model) { $('gameHeatPlot').replaceChildren(); return; }
    const plot = $('gameHeatPlot');
    const svg = svgNode(document, 'svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', class: 'game-heat-svg', 'aria-hidden': 'true' });
    for (const level of [0, 50, 100]) svg.append(svgNode(document, 'line', { x1: 0, x2: 100, y1: level, y2: level, class: 'game-heat-grid' }));
    // A long gap in measurement is bridged by a dashed line; the missing days keep no value.
    model.segments.slice(1).forEach((segment, index) => {
      const from = model.segments[index].at(-1), to = segment[0];
      svg.append(svgNode(document, 'polyline', { class: 'game-heat-bridge', points: `${from.x.toFixed(2)},${from.y.toFixed(2)} ${to.x.toFixed(2)},${to.y.toFixed(2)}` }));
    });
    for (const segment of model.segments) {
      if (segment.length > 1) {
        const line = segment.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join(' ');
        svg.append(svgNode(document, 'polygon', { class: 'game-heat-area', points: `${line} ${segment.at(-1).x.toFixed(2)},100 ${segment[0].x.toFixed(2)},100` }));
        svg.append(svgNode(document, 'polyline', { class: 'game-heat-line', points: line }));
      }
    }
    const dots = model.segments.filter(segment => segment.length === 1).map(([point]) => {
      const dot = node('span', 'game-heat-dot');
      dot.style.left = `${point.x}%`;
      dot.style.top = `${point.y}%`;
      dot.setAttribute('aria-hidden', 'true');
      return dot;
    });
    const end = node('span', 'game-heat-end');
    end.style.left = `${model.latest.x}%`;
    end.style.top = `${model.latest.y}%`;
    end.setAttribute('aria-hidden', 'true');
    const value = (className, point) => {
      const label = node('span', className, number.format(point.followers));
      label.style.top = `${point.y}%`;
      label.setAttribute('aria-hidden', 'true');
      return label;
    };
    const axis = node('div', 'game-heat-axis');
    axis.setAttribute('aria-hidden', 'true');
    axis.append(node('span', '', model.first.day.slice(5).replace('-', '/')), node('span', '', model.latest.day.slice(5).replace('-', '/')));
    const frame = node('div', 'game-heat-frame');
    frame.append(svg, ...dots, end, value('game-heat-label is-start', model.segments[0][0]), value('game-heat-label is-end', model.latest));
    plot.replaceChildren(frame, axis);
    plot.setAttribute('role', 'img');
    plot.setAttribute('aria-label', `關注數折線圖：${model.first.day.replaceAll('-', '/')} ${number.format(model.first.followers)} 人，` +
      `到 ${model.latest.day.replaceAll('-', '/')} ${number.format(model.latest.followers)} 人；共 ${model.points.length} 次量測` +
      (model.gaps ? `，其中 ${model.gaps} 段超過 ${CHART_GAP_DAYS} 天沒有量測` : ''));
  }

  function renderChanges(game, history) {
    const changes = !isNativeConsole(game) ? followerChanges(history, ctx.today) : [];
    $('gameHeatChanges').hidden = !changes.length;
    $('gameHeatChanges').replaceChildren(...changes.map(({ metric }) => {
      const item = node('li', `game-heat-change${metric.delta < 0 ? ' is-down' : ''}`);
      item.append(node('span', '', `${metric.days} 天`), node('strong', '', signed(number, metric.delta)));
      return item;
    }));
  }

  return {
    render(game, extras = {}) {
      renderNews(game, extras);
      renderChanges(game, extras.history);
      renderChart(game, extras.history);
      $('gameGrowthLink').hidden = isNativeConsole(game);
    },
  };
}

import { HOUR, count, filteredAudience, timestamp } from './metrics.js';
import { forRegion, regionNames } from './audience-region.js';

export const metrics = { viewers: '總觀眾', streamers: '開台數', median: '單台觀眾中位數' };
export const dayOf = value => new Date(Number(value) + 8 * HOUR).toISOString().slice(0, 10);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
export function validIndex(value) {
  return object(value) && value.schema_version === 1 && value.timezone === 'Asia/Taipei' &&
    Boolean(timestamp(value.generated_at)) && object(value.months) && object(value.games) &&
    Object.entries(value.months).every(([month, hours]) => /^\d{4}-\d{2}$/.test(month) && object(hours) &&
      Object.entries(hours).every(([hour, generated]) => timestamp(hour) && Date.parse(hour) % HOUR === 0 &&
        dayOf(Date.parse(hour)).startsWith(month) && timestamp(generated)));
}
export function validChunk(value, id, month) {
  return object(value) && value.schema_version === 1 && value.timezone === 'Asia/Taipei' &&
    value.game_id === id && value.month === month && object(value.hours);
}
// The Twitch backend writes a heat file beside each month with only the hour
// fields that seriesRows needs for analyzeStreamHeat (generated_at, both
// totals and the Chinese counts, largest stream and measurement source).
// Version 2 adds the channels above each viewer tier for both regions and
// the largest stream worldwide. The backend rewrites every heat file each
// hour, so version 1 files only remain until its first run on version 2.
// Change the projection name with the backend whenever that list changes.
export const HEAT_PROJECTION = 'stream_heat_v2';
const HEAT_PROJECTIONS = new Set(['stream_heat_v1', HEAT_PROJECTION]);
export const heatPath = (id, month) => `./data/twitch_series/${id}/${month}-heat.json`;
export function validHeatChunk(value, id, month) {
  return validChunk(value, id, month) && HEAT_PROJECTIONS.has(value.projection);
}
export function dateStart(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return NaN;
  const at = Date.parse(`${value}T00:00:00+08:00`);
  return Number.isFinite(at) && dayOf(at) === value ? at : NaN;
}
export function windowFor(params, index, game = null) {
  const times = Object.values(index.months).flatMap(hours => Object.keys(hours).map(Date.parse));
  if (!times.length) throw new Error('目前尚無歷史紀錄。');
  const latest = Math.max(...times);
  const range = ['24h', '7d', '30d', 'custom'].includes(params.get('range')) ? params.get('range') : '7d';
  if (range === 'custom') {
    const start = dateStart(params.get('start')), end = dateStart(params.get('end')) + 23 * HOUR;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start > latest || end - start >= 31 * 24 * HOUR)
      throw new Error('請選擇有效日期：結束不早於開始，範圍最多 31 天，且開始不得晚於最新紀錄。');
    return { range, start, end: Math.min(end, latest), latest };
  }
  const lastObserved = timestamp(game?.last_hour) ? Date.parse(game.last_hour) : latest;
  const end = Math.min(latest, lastObserved);
  return { range, start: end - ({ '24h': 24, '7d': 168, '30d': 720 }[range] - 1) * HOUR, end, latest };
}
export function monthsFor(start, end) {
  const months = new Set();
  for (let at = start; at <= end; at += HOUR) months.add(dayOf(at).slice(0, 7));
  return [...months];
}
function largestOf(raw) {
  const viewers = count(raw.viewer_count), largest = count(raw.largest_stream_viewer_count);
  return viewers !== null && largest !== null && largest <= viewers ? largest : null;
}
export function seriesRows(index, chunks, game, start, end, region = 'global') {
  const rows = [];
  for (let at = start; at <= end; at += HOUR) {
    const hour = new Date(at).toISOString().replace('.000Z', 'Z');
    const month = dayOf(at).slice(0, 7), generated = index.months[month]?.[hour];
    const raw = chunks[month]?.hours[hour];
    if (raw && raw.generated_at !== generated) throw new Error('歷史資料正在更新，請按「重新載入」取得同一版紀錄。');
    rows.push(forRegion({ hour, generated_at: generated || null, status: !generated ? 'missing' : raw ? 'observed' : 'absent',
      viewer_count: raw ? count(raw.viewer_count) : null, streamer_count: raw ? count(raw.streamer_count) : null,
      // The largest stream worldwide, under its own name so the regions' views
      // (largest_stream_viewer_count) stay as they are; launch-model.js reads it.
      largest_worldwide: raw ? largestOf(raw) : null,
      streamer_counts_above_viewers: raw?.streamer_counts_above_viewers,
      filtered_audience: filteredAudience(raw?.filtered_audience), audience_regions: raw?.audience_regions }, region));
  }
  return rows;
}
export function fullSeriesRows(index, chunks, id) {
  const game = index.games[id];
  const start = Date.parse(game?.first_hour), end = Date.parse(game?.last_hour);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new Error('這款遊戲的完整觀測期間尚無法確認。');
  return seriesRows(index, chunks, id, start, end);
}
export const PLANNING_SORTS = Object.freeze(['advice', 'mine', 'viewers', 'change', 'now', 'streamers', 'median']);
export function overviewQuery(search) {
  const input = new URLSearchParams(search), output = new URLSearchParams();
  const q = input.get('q')?.slice(0, 160);
  if (q) output.set('q', q);
  // The planning list sorts by advice, the channel's place (mine), daily
  // viewers, the recent change or the current hour (now, streamers, median);
  // the old observation list by
  // the current hour's median, viewers or channels.
  const sorts = input.get('view') === 'streamer' ? PLANNING_SORTS : ['median', 'viewers', 'streamers'];
  if (sorts.includes(input.get('sort'))) output.set('sort', input.get('sort'));
  if (['global', 'zh', 'compare', 'both'].includes(input.get('region'))) output.set('region', input.get('region'));
  if (['global', 'zh', 'compare'].includes(input.get('archive_region'))) output.set('archive_region', input.get('archive_region'));
  const view = input.get('view');
  if (['archive', 'streamer'].includes(view)) output.set('view', view);
  if (view === 'streamer') {
    const query = input.get('stream_q')?.slice(0, 160), date = input.get('stream_date'), group = input.get('group');
    if (Number.isFinite(dateStart(date))) output.set('stream_date', date);
    if (['hot', 'trial', 'horse', 'watch', 'pre', 'shift', 'crowded', 'cooled', 'skip'].includes(group)) output.set('group', group);
    // The groups opened on the list.
    const open = (input.get('open') ?? '').split(',').filter(key => ['crowded', 'cooled', 'skip', 'unknown', 'none'].includes(key));
    if (open.length) output.set('open', open.join());
    if (input.get('saved') === '1') output.set('saved', '1');
    if (!output.has('region') && ['global', 'zh'].includes(input.get('stream_region'))) output.set('region', input.get('stream_region'));
    if (query && !output.has('q')) output.set('q', query);
  }
  if (['active', 'ended'].includes(input.get('archive_state'))) output.set('archive_state', input.get('archive_state'));
  if (['peak', 'records', 'name'].includes(input.get('archive_sort'))) output.set('archive_sort', input.get('archive_sort'));
  const page = Number(input.get('archive_page'));
  if (Number.isSafeInteger(page) && page > 1 && page <= 100000) output.set('archive_page', String(page));
  return output.toString();
}
export function streamPlanningHref(search = '') {
  const input = new URLSearchParams(search);
  input.set('view', 'streamer');
  const output = new URLSearchParams(overviewQuery(input));
  output.delete('view');
  return './stream-planning.html' + (output.size ? '?' + output : '');
}
/**
 * Where an address of the old Twitch 新作觀測 page (merged into 開台選題 on
 * 2026-11-29) or a game page's way back lands: the planning list with its
 * search, source, sort and region, or its history archive tab.
 */
export function planningRedirectHref(search = '') {
  const input = new URLSearchParams(search);
  if (input.get('view') !== 'archive') {
    // The old list's sorts were the current hour's numbers.
    const sort = { viewers: 'now', streamers: 'streamers', median: 'median' }[input.get('sort')];
    if (input.get('view') !== 'streamer' && sort) input.set('sort', sort);
    if (input.get('region') === 'compare') input.delete('region');
    return streamPlanningHref(input);
  }
  const output = new URLSearchParams(overviewQuery(input));
  return './stream-planning.html' + (output.size ? '?' + output : '');
}
export function detailHref(id, search = '') {
  const params = new URLSearchParams({ game: id }), back = overviewQuery(search);
  const source = new URLSearchParams(search);
  const view = source.get('view');
  const region = view === 'archive' ? source.get('archive_region') ?? source.get('region')
    : source.get('region') ?? (view === 'streamer' ? source.get('stream_region') : null);
  if (['global', 'zh', 'compare'].includes(region)) params.set('region', region);
  if (back) params.set('back', back);
  return `./twitch-game.html?${params}`;
}
export function csvRows(rows) {
  const labels = { observed: '已觀測', missing: '無收集紀錄', absent: '未列入本次觀測' };
  const quote = value => `"${String(value ?? '').replaceAll('"', '""')}"`;
  const scoped = rows.some(row => row.audience_region);
  const header = ['時段（台灣）', '快照產生時間（UTC）', '狀態', '總觀眾', '開台數', '篩選中位數', '中位數狀態', ...(scoped ? ['語言區域'] : [])];
  return '\uFEFF' + [header, ...rows.map(row => [
    new Date(Date.parse(row.hour) + 8 * HOUR).toISOString().slice(0, 16).replace('T', ' '), row.generated_at,
    row.audience_region_status === 'unavailable' && row.status === 'observed' ? '未收集中文區' : labels[row.status], row.viewer_count, row.streamer_count, row.filtered_audience.median_viewer_count,
    row.filtered_audience.status,
    ...(scoped ? [regionNames[row.audience_region] || '全球'] : []),
  ])].map(row => row.map(quote).join(',')).join('\r\n');
}


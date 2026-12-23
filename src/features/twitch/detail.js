import { RadarStorage } from '../../data/storage.ts';
import { canonicalID } from './metrics.js';
import { valueOf, statusOf } from './hour-values.js';
import { node, fmt, time } from './presentation.js';
import { validIndex, validChunk, windowFor, monthsFor, seriesRows, fullSeriesRows, overviewQuery, planningRedirectHref, dayOf, metrics, csvRows } from './series.js';
import { regionNames, regionOf } from './audience-region.js';
import { projectRows } from './region-views.js';
import { remainingAudienceTrend } from './remaining-model.js';
import { createLaunchCurves } from './launch-curves.js';
import { currentLaunch, waitingText } from './launches.js';
import { bindInfoNotes } from './info-notes.js';
import { createGameVerdict, isEnded } from './game-verdict.js';
import { createStreamSlots } from './stream-slots.js';
import { renderRemainingTrend } from './remaining-trend.js';
import { gameMeta } from './verdict-words.js';
import { doorMark, doorWords } from './prerelease-words.js';
import { cooldownRecord, validVerdict, verdictPath } from './verdict-file.js';
import { setCanonical } from '../../shared/canonical.js';
import { setting } from '../../shared/settings.js';

// Older links named a region per block (summary_region, history_region…) or
// "compare"; the page now has one region for everything.
const LEGACY_SCOPES = ['summary_region', 'history_region', 'cooldown_region', 'statistics_region', 'trial_region', 'rank_region', 'launch_region'];
// The folded section's own chart chose a metric and daily or hourly points;
// it was a copy of the 每天 card's and went on 2026-12-02 (the owner: 拿掉).
// Its range figures and the hourly table's status are about 總觀眾.
const LEGACY_CHART = ['metric', 'resolution'], METRIC = 'viewers';
// The folded sections load their code when first opened.
let statisticsModule, cooldownModule;
const loadStatistics = () => statisticsModule ||= import('./statistics.js');
const loadCooldown = () => cooldownModule ||= import('./cooldown.js');

export function initTwitchDetail() {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search), events = new AbortController();
  const id = canonicalID(params.get('game')), cache = new Map(), back = overviewQuery(params.get('back') || '');
  // Without one in the address, the region this visitor keeps on 開台選題; looking at the other one here does not change that.
  let region = regionOf(params.get('region') ?? LEGACY_SCOPES.map(key => params.get(key)).find(value => value === 'zh') ?? setting('region'));
  const verdict = createGameVerdict({ $, signal: events.signal,
    onOpenRecord() { const more = $('moreCooldown'); more.open = true; more.scrollIntoView({ block: 'start' }); } });
  const slots = createStreamSlots({ $, params, onChange: syncURL, onMove: channel => verdict.setChannel(channel), signal: events.signal });
  let metaLine = '', metaDoor = null, curveGenre = null;
  // Before the launch the line starts with what can be streamed now (prerelease-words.js doorWords).
  const showMeta = () => $('gameMeta').replaceChildren(...(metaDoor ? [doorMark(metaDoor, node), ' '] : []),
    [metaDoor?.stores, metaLine, curveGenre].filter(Boolean).join('・'));
  const launchCurves = createLaunchCurves({ $, params, onChange: syncURL, region: () => region,
    onShow(shown, genre, basis) {
      $('moreCurves').hidden = !shown;
      // A genre with too few launches is compared with every launch: the title says which.
      const every = shown && basis === 'all';
      $('launchCurveTitle').textContent = every ? '新作的上市曲線' : shown && genre ? `同類${genre}新作的上市曲線` : '同類新作的上市曲線';
      $('launchCurveNote').textContent = every ? '首週每天跟全部新作比' : '首週每天跟同類比';
      curveGenre = shown ? genre : null;
      showMeta();
    } });
  // The line under the title; in early play it says so (verdict-words.js gameMeta).
  const metaOf = (anchor = null, official = false) => [gameMeta(game, dayOf(Date.now()), anchor, { official }),
    isEnded(game) ? (waitingText(game) || '已結束追蹤') : null].filter(Boolean).join('・');
  let index, game, window, rows = [], fullHistoryLoader, resultLoader, page = 0, descending = true, request = 0, summaryRequest = 0;
  let statsRegion = '', cooldownRegion = '', stats = null, cooldown = null, disposed = false;
  let full = null;
  bindInfoNotes($('mainContent'), events.signal);
  const backView = new URLSearchParams(back).get('view');
  // Every way back lands on 開台選題: its list, or its history archive tab.
  $('historyBack').href = planningRedirectHref(back);
  $('historyBack').textContent = backView === 'archive' ? '← 歷史資料庫' : '← 開台選題';
  // The game's own page: its address comes with the result, and the simple page of its Twitch data stands in until then.
  $('gamePageLink').href = `./game.html?twitch=${id}`;
  $('gamePageLink').hidden = !id;
  function syncURL() {
    params.set('game', id);
    for (const key of [...LEGACY_SCOPES, ...LEGACY_CHART]) params.delete(key);
    params.set('region', region);
    const next = new URLSearchParams(back).toString();
    if (next) params.set('back', next); else params.delete('back');
    history.replaceState(null, '', location.pathname + '?' + params + location.hash);
  }
  function message(text, error = false) { $('historyStatus').textContent = text; $('historyStatus').dataset.error = String(error); }
  function pageStatus(text, error = false) { $('gameStatus').textContent = text; $('gameStatus').dataset.error = String(error); $('gameStatus').hidden = !text; }
  async function read(path, contract) {
    const result = await RadarStorage.readJSONResult(path, contract, { force: true, allowStale: false });
    if (!result.data) throw new Error('暫時無法取得歷史資料，請稍後重新載入。');
    return result.data;
  }
  function context() {
    return { gameName: (game.display_name || game.name) + ' · ' + regionNames[region], region, scope: regionNames[region],
      trackingStatus: game.tracking_status, lastHour: game.last_hour, latestHour: new Date(window.latest).toISOString(),
      generatedAt: index.generated_at, releaseReference: currentLaunch(game, Date.now()), launchRecord: game };
  }
  function panel(container, kind) {
    container.replaceChildren();
    const box = node('section', 'tw-region-panel'); box.dataset.region = region;
    const body = node('div'); body.id = kind + '-' + region;
    box.append(node('h3', 'tw-region-caption', regionNames[region]), body); container.append(box);
    return body;
  }
  function summaryValues(data) {
    const valid = data.map(row => valueOf(row, METRIC)).filter(value => value !== null);
    return [valid.length ? Math.max(...valid) : null,
      valid.length ? Math.round(valid.reduce((a, b) => a + b, 0) / valid.length * 10) / 10 : null,
      valid.at(-1), valid.length + ' / ' + data.length];
  }
  function renderSummary() {
    const labels = ['區間最高', '有紀錄時的平均', '區間最後一筆', '有紀錄的小時'];
    const values = summaryValues(projectRows(rows, region));
    $('historySummary').replaceChildren(...labels.map((label, i) => {
      const card = node('div', 'tw-history-stat');
      card.append(node('span', '', label), node('strong', '', typeof values[i] === 'string' ? values[i] : fmt(values[i])),
        node('small', '', i === 3 ? '缺資料不當成 0' : metrics[METRIC] + ' · 人'));
      return card;
    }));
  }
  function table() {
    const data = projectRows(rows, region);
    const headers = ['時段（台灣）', ...['viewers', 'streamers', 'median'].map(key => metrics[key]), '紀錄狀態'];
    const head = $('historyTableBody').closest('table').querySelector('thead tr');
    head.replaceChildren(...headers.map(label => { const th = node('th', '', label); th.scope = 'col'; return th; }));
    const ordered = rows.map((row, i) => ({ row, i })); if (descending) ordered.reverse();
    const pages = Math.max(1, Math.ceil(ordered.length / 24)); page = Math.min(page, pages - 1);
    $('historyTableBody').replaceChildren(...ordered.slice(page * 24, (page + 1) * 24).map(({ row, i }) => {
      const tr = node('tr');
      tr.append(node('td', '', time(row.hour)));
      for (const key of ['viewers', 'streamers', 'median']) {
        const td = node('td', key === METRIC ? 'tw-selected-column' : '', fmt(valueOf(data[i], key)));
        td.title = statusOf(data[i], key); tr.append(td);
      }
      const scoped = data[i];
      const label = scoped.audience_region_status === 'unavailable' ? '未收集中文區' : scoped.status === 'missing' ? '無收集紀錄'
        : scoped.status === 'absent' ? '未列入觀測' : valueOf(scoped, METRIC) === null ? '總觀眾待補' : '已觀測';
      const status = node('td', '', label);
      status.title = statusOf(scoped, METRIC); tr.append(status); return tr;
    }));
    $('historyPagination').textContent = '第 ' + (page + 1) + ' / ' + pages + ' 頁 · 共 ' + rows.length + ' 個時段';
    $('historyPrevious').disabled = page === 0; $('historyNext').disabled = page === pages - 1;
  }
  function renderRemaining() {
    const box = $('remainingTrend');
    if (region !== 'zh' || !full) { box.replaceChildren(); return; }
    const through = dayOf(window.end);
    box.replaceChildren(renderRemainingTrend({ through, rows: remainingAudienceTrend(projectRows(full, 'zh'), { date: through }) }));
  }
  function renderHistory() {
    renderSummary(); table(); renderRemaining();
    const count = projectRows(rows, region).filter(row => row.status === 'observed' && row.audience_region_status !== 'unavailable').length;
    message(regionNames[region] + ' · ' + rows.length + ' 個小時，' + count + ' 個小時有紀錄。');
  }
  // What the page says about the game is worked out in the deploy (game-result.js); here it is only shown.
  async function renderVerdict() {
    const token = ++summaryRequest, version = request;
    const stale = () => disposed || token !== summaryRequest || version !== request;
    const [history, result] = await Promise.all([fullHistoryLoader().catch(() => null), resultLoader().catch(() => null)]);
    if (stale()) return;
    full = history;
    renderRemaining();
    slots.update(result);
    if (!history || !result) {
      verdict.clear();
      pageStatus(`${history ? '判斷結果' : '全期資料'}暫時無法讀取，請按重新載入。`, true);
      return;
    }
    // 「查不到公開試玩」 is for a game of 提前試玩 only.
    metaDoor = result.door && (result.door.demos.length || result.pre) ? doorWords(result.door, dayOf(Date.now())) : null;
    metaLine = metaOf(result.anchor, Boolean(metaDoor || result.door?.early));
    showMeta();
    verdict.update({ result, record: game, rows: history, channel: slots.channel() });
    // A deploy that could not work it out again leaves the result before.
    pageStatus(result.index_generated_at === index.generated_at ? ''
      : `判斷是用 ${time(result.index_generated_at).slice(5)} 的資料算的，之後的人數還沒算進去。`);
  }
  async function renderStatistics() {
    if (!$('moreStatistics').open || !game || $('historyContent').hidden) return;
    const version = request, { createStatistics } = await loadStatistics();
    if (disposed || version !== request) return;
    $('historyStatistics').hidden = false;
    if (statsRegion !== region) {
      const view = stats?.view(); stats?.destroy();
      const root = panel($('statisticsPanels'), 'statisticsPanel'); statsRegion = region;
      root.className = 'tw-workspace tw-statistics';
      stats = createStatistics(root, { onViewChange(next) { $('historyStatistics').dataset.statisticsMode = next.mode; } });
      if (view) stats.setView(view);
    }
    stats.update(projectRows(rows, region), { gameName: (game.display_name || game.name) + ' · ' + regionNames[region], rangeLabel: $('historyRangeLabel').textContent });
    $('historyStatistics').dataset.statisticsMode = stats.view().mode;
  }
  async function renderCooldown() {
    if (!$('moreCooldown').open || !game || $('historyContent').hidden) return;
    const version = request, { createCooldown } = await loadCooldown();
    if (disposed || version !== request) return;
    $('historyCooldown').hidden = false;
    if (cooldownRegion !== region) {
      cooldown?.destroy();
      const root = panel($('cooldownPanels'), 'cooldownPanel'); cooldownRegion = region;
      root.className = 'tw-workspace tw-cooldown';
      cooldown = createCooldown(root, { onSummary(result) {
        $('historyCooldown').dataset.cooldownStatus = result.status;
        $('historyCooldown').dataset.cooldownModelStatus = result.data?.status || 'unavailable';
      } });
    }
    const next = context();
    next.loadRecord = async () => cooldownRecord(await resultLoader(), region, projectRows(await fullHistoryLoader(), region));
    cooldown.update(next);
  }
  function setRegion(value) {
    region = regionOf(value); syncURL();
    document.querySelectorAll('#pageRegion [data-region]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.region === region)));
    verdict.setRegion(region); slots.setRegion(region); launchCurves.render();
    if (!game || !window || $('historyContent').hidden) return;
    renderHistory(); renderStatistics(); renderCooldown();
  }
  async function load(refresh = false) {
    const token = ++request; summaryRequest++;
    if (refresh) { slots.reset(); launchCurves.reset(); }
    for (const key of ['historyCooldown', 'historyStatistics', 'historyContent']) $(key).hidden = true;
    stats?.hide(); cooldown?.hide();
    $('historyPanel').setAttribute('aria-busy', 'true'); $('historyExport').disabled = true; message('正在讀取逐時歷史…');
    pageStatus('正在讀取…');
    try {
      if (!id) throw new Error('缺少有效的遊戲 ID，請返回 Twitch 新作觀測選擇遊戲。');
      if (!index || refresh) { fullHistoryLoader = null; resultLoader = null; full = null; cache.clear(); const next = await read('./data/twitch_series/index.json', validIndex); if (token !== request || disposed) return; index = next; }
      game = index.games[id];
      if (!game || game.archive_eligible !== true) throw new Error('這款遊戲未列入正式收錄的歷史資料庫，請返回清單選擇遊戲。');
      if (!Array.isArray(game.months)) throw new Error('這款遊戲尚無已發布的歷史紀錄，請返回清單或稍後重新載入。');
      async function chunksFor(months) {
        const chunks = {};
        await Promise.all(months.map(async month => {
          if (!cache.has(month)) cache.set(month, read('./data/twitch_series/' + id + '/' + month + '.json', value => validChunk(value, id, month)));
          const pending = cache.get(month);
          try { chunks[month] = await pending; } catch (error) { if (cache.get(month) === pending) cache.delete(month); throw error; }
        }));
        return chunks;
      }
      if (!fullHistoryLoader) {
        const sourceIndex = index, sourceGame = game; let pending;
        fullHistoryLoader = () => pending ||= (async () => {
          const chunks = await chunksFor(sourceGame.months);
          return fullSeriesRows(sourceIndex, chunks, id);
        })().catch(error => { pending = null; throw error; });
      }
      if (!resultLoader) {
        let pending;
        resultLoader = () => pending ||= read(verdictPath(id), value => validVerdict(value, id))
          .then(result => { if (result.page) $('gamePageLink').href = result.page; return result; })
          .catch(error => { pending = null; throw error; });
      }
      window = windowFor(params, index, game);
      const name = game.display_name || game.name;
      document.title = name + '｜Twitch 遊戲頁｜新作發售雷達'; $('pageTitle').textContent = name;
      setCanonical(`./twitch-game.html?game=${id}`);
      // By the category's own name, which is what Twitch's address takes.
      $('gameTwitchLink').href = `https://www.twitch.tv/directory/game/${encodeURIComponent(game.name)}`;
      $('gameTwitchLink').hidden = false;
      metaLine = metaOf(); metaDoor = null;
      showMeta();
      $('historyUpdated').textContent = time(index.generated_at).slice(5) + ' 更新';
      const verdictLoad = renderVerdict();
      if (!isEnded(game)) slots.show();
      launchCurves.update(id, game, window.end, refresh);
      const chunks = await chunksFor(monthsFor(window.start, window.end).filter(month => game.months.includes(month)));
      if (token !== request || disposed) return;
      rows = seriesRows(index, chunks, id, window.start, window.end, 'global'); page = 0;
      $('historyStart').value = dayOf(window.start); $('historyEnd').value = dayOf(window.end);
      $('historyStart').max = $('historyEnd').max = dayOf(window.latest);
      document.querySelectorAll('[data-history-range]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.historyRange === window.range)));
      $('historyRangeLabel').textContent = time(new Date(window.start).toISOString()) + ' — ' + time(new Date(window.end).toISOString()) + ' · 台灣時間' + (window.range !== 'custom' ? ' · 以這款最後一筆紀錄為準' : '');
      $('historyContent').hidden = false;
      renderHistory(); renderStatistics(); renderCooldown();
      await verdictLoad;
      if (token !== request || disposed) return;
      syncURL();
      $('historyExport').disabled = false;
    } catch (error) {
      if (token === request && !disposed) { message(error.message || '歷史資料暫時無法載入。', true); pageStatus(error.message || '歷史資料暫時無法載入。', true); }
    } finally { if (token === request) $('historyPanel').setAttribute('aria-busy', 'false'); }
  }
  document.querySelectorAll('#pageRegion [data-region]').forEach(button => button.addEventListener('click', () => setRegion(button.dataset.region)));
  document.querySelectorAll('[data-history-range]').forEach(button => button.addEventListener('click', () => { params.set('range', button.dataset.historyRange); params.delete('start'); params.delete('end'); load(); }));
  $('historyDates').addEventListener('submit', event => { event.preventDefault(); params.set('range', 'custom'); params.set('start', $('historyStart').value); params.set('end', $('historyEnd').value); load(); });
  $('historyRefresh').addEventListener('click', () => load(true));
  $('historyPrevious').addEventListener('click', () => { page--; table(); }); $('historyNext').addEventListener('click', () => { page++; table(); });
  $('historyOrder').addEventListener('change', () => { descending = $('historyOrder').value === 'desc'; page = 0; table(); });
  $('historyExport').addEventListener('click', () => {
    if (!rows.length) return;
    const url = URL.createObjectURL(new Blob([csvRows(projectRows(rows, region))], { type: 'text/csv;charset=utf-8' }));
    const link = node('a'); link.href = url;
    link.download = 'twitch-' + id + (region === 'global' ? '' : '-' + region) + '-' + dayOf(window.start) + '-' + dayOf(window.end) + '.csv';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('moreCooldown').addEventListener('toggle', renderCooldown);
  $('moreStatistics').addEventListener('toggle', renderStatistics);
  if (location.hash === '#historyCooldown') $('moreCooldown').open = true;
  if (location.hash === '#historyStatistics') $('moreStatistics').open = true;
  setRegion(region);
  load();
  return () => { disposed = true; request++; summaryRequest++; events.abort(); slots.reset(); launchCurves.reset(); stats?.destroy(); cooldown?.destroy(); };
}

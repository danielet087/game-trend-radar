import { RadarStorage } from '../../data/storage.ts';
import { node, fmt, time } from './presentation.js';
import { validIndex, detailHref } from './series.js';
import { archiveStates, archiveGames, archiveURLState, selectArchive, PAGE_SIZE } from './archive-model.js';
import { regionNames, viewOf } from './audience-region.js';

// The history archive: the second tab of 開台選題. onIndex hears how many
// games it holds once the index is read.
export function createTwitchArchive({ $, signal, onIndex = null }) {
  let state = archiveURLState(location.search), index, games = [], pending, timer, composing = false, hintQuery = '', failed = false;
  let region = 'global';
  const active = () => !$('historyArchive').hidden;
  const on = (target, event, handler) => target.addEventListener(event, handler, { signal });
  function syncURL() {
    const url = new URL(location.href);
    if (active()) url.searchParams.set('archive_region', region);
    for (const [key, value, defaultValue] of [['q', state.query, ''], ['archive_state', state.filter, 'all'],
      ['archive_sort', state.sort, 'recent'], ['archive_page', String(state.page), '1']]) {
      if (value === defaultValue) url.searchParams.delete(key); else url.searchParams.set(key, value);
    }
    history.replaceState(null, '', url);
  }
  function readURL() {
    clearTimeout(timer); state = archiveURLState(location.search);
    const p = new URLSearchParams(location.search);
    region = viewOf(p.get('archive_region') ?? (p.get('view') === 'archive' ? p.get('region') : 'global'));
    $('archiveRegion').value = region;
    $('archiveSearch').value = state.query; $('archiveState').value = state.filter; $('archiveSort').value = state.sort;
  }
  // A card: the cover, the names with the tracking state and 查看歷史, then
  // three tiles (the saved period, the records and the busiest hour).
  function card(game) {
    const link = node('a', 'tw-archive-card'); link.href = detailHref(game.id, location.search);
    const cover = node('span', 'tw-cover tw-archive-cover', game.displayName.charAt(0).toUpperCase());
    cover.setAttribute('aria-hidden', 'true');
    if (game.cover) {
      const image = node('img'); image.alt = ''; image.width = 144; image.height = 192;
      image.loading = 'lazy'; image.decoding = 'async';
      image.addEventListener('error', () => image.remove(), { once: true, signal });
      image.src = game.cover; cover.append(image);
    }
    const info = node('div', 'tw-archive-info');
    const title = node('h3', '', game.displayName); title.title = game.displayName;
    const badge = node('span', 'tw-state', archiveStates[game.status]);
    badge.dataset.tone = game.status === 'active' ? 'yes' : 'official';
    const actions = node('div', 'tw-archive-actions');
    actions.append(badge, node('span', 'tw-archive-open', '查看歷史 →'));
    info.append(title, node('p', '', game.name === game.displayName ? `TWITCH CATEGORY ${game.id}` : game.name), actions);
    if (!game.regionAvailable) info.append(node('p', 'tw-archive-missing', '未收集中文區'));
    const period = node('div', 'tw-archive-period');
    period.append(node('span', '', '已保存觀測期間'), node('time', '', time(game.first)), node('time', '', `至 ${time(game.last)}`));
    const stats = node('dl', 'tw-archive-stats');
    for (const [label, value, unit, chinese] of [['紀錄筆數', game.samples, '筆', game.chineseSamples], ['最高觀眾', game.peak, '人', game.chinesePeak]]) {
      const stat = node('div'); stat.append(node('dt', '', label), node('dd', '', fmt(value)), node('small', '', unit)); stats.append(stat);
      if (region === 'compare') {
        stat.classList.add('tw-archive-comparison');
        stat.replaceChildren(node('dt', '', label), node('small', '', '全球'), node('dd', '', fmt(value)),
          node('small', '', '中文區'), node('dd', '', fmt(chinese)));
      }
    }
    link.append(cover, info, period, stats);
    return link;
  }
  function render() {
    if (!active() || signal.aborted || !index) return;
    games = archiveGames(index, region);
    const selected = selectArchive(games, state), pages = Math.max(1, Math.ceil(selected.length / PAGE_SIZE));
    state.page = Math.min(state.page, pages); syncURL();
    $('archiveUpdated').textContent = `更新 ${time(index.generated_at)}（台灣）`;
    $('archiveStatus').textContent = `${regionNames[region]} · ${failed ? '更新失敗，保留上次讀取的資料 · ' : ''}共保存 ${fmt(games.length)} 款遊戲${selected.length !== games.length ? ` · 符合 ${fmt(selected.length)} 款` : ''}` + (region === 'compare' ? ' · 依全球數據排序；各區高峰可能發生在不同時間' : '');
    $('archiveReset').hidden = !state.query && state.filter === 'all' && state.sort === 'recent';
    const cards = selected.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE).map(card);
    if (!cards.length) {
      const empty = node('div', 'tw-archive-empty');
      empty.append(node('h3', '', games.length ? '沒有符合的歷史紀錄' : '尚無已發布的歷史紀錄'),
        node('p', '', games.length ? '試試中文、英文名稱或遊戲 ID，或清除狀態篩選。' : '收集完成並發布後，遊戲會出現在這裡。'));
      cards.push(empty);
    }
    $('archiveResults').replaceChildren(...cards);
    $('archivePagination').hidden = selected.length <= PAGE_SIZE;
    $('archivePage').textContent = `第 ${state.page} / ${pages} 頁`;
    $('archivePrevious').disabled = state.page === 1; $('archiveNext').disabled = state.page === pages;
  }
  function paintHint() {
    const hint = $('archiveSearchHint');
    if (signal.aborted || !hint) return;
    const found = hintQuery.trim() && index ? selectArchive(games, { query: hintQuery, filter: 'all', sort: 'recent' }).length : 0;
    hint.hidden = !found;
    if (found) {
      const params = new URLSearchParams(location.search);
      params.set('view', 'archive'); params.set('q', hintQuery);
      for (const key of ['archive_page', 'archive_state']) params.delete(key);
      hint.textContent = `歷史資料庫找到 ${fmt(found)} 款相關遊戲（含已結束追蹤）· 前往查看 →`;
      hint.href = `./stream-planning.html?${params}`;
    }
  }
  async function load(refresh = false) {
    if (pending) return pending;
    if (index && !refresh) { render(); paintHint(); return; }
    $('archiveResults').setAttribute('aria-busy', 'true'); $('archiveRefresh').disabled = true;
    if (active()) $('archiveStatus').textContent = '正在讀取歷史資料庫…';
    pending = (async () => {
      try {
        const result = await RadarStorage.readJSONResult('./data/twitch_series/index.json', validIndex, { force: true, allowStale: false });
        if (signal.aborted) return;
        if (!result.data) throw new Error('Unavailable');
        index = result.data; games = archiveGames(index); failed = false; onIndex?.(games.length); render(); paintHint();
      } catch {
        if (signal.aborted) return;
        failed = true;
        if (index) render();
        else {
          $('archiveStatus').textContent = '歷史資料暫時無法讀取，請按「重新載入」再試。';
          $('archiveResults').replaceChildren(node('p', 'tw-archive-empty', '目前無法取得已保存紀錄，請稍後重試。'));
        }
      } finally {
        pending = null;
        if (!signal.aborted) { $('archiveResults').setAttribute('aria-busy', 'false'); $('archiveRefresh').disabled = false; }
      }
    })();
    return pending;
  }
  function flushSearch(resetPage = true) {
    clearTimeout(timer);
    const query = $('archiveSearch').value.slice(0, 160);
    if (resetPage || state.query !== query) state.page = 1;
    state.query = query; syncURL(); render();
  }
  function search() { clearTimeout(timer); if (!composing) timer = setTimeout(flushSearch, 140); }
  on($('archiveSearch'), 'compositionstart', () => { composing = true; clearTimeout(timer); });
  on($('archiveSearch'), 'compositionend', () => { composing = false; search(); });
  on($('archiveSearch'), 'input', search);
  on($('archiveSearch'), 'keydown', event => { if (!event.isComposing && event.key === 'Escape') { $('archiveSearch').value = ''; flushSearch(); } });
  for (const [id, key] of [['archiveState', 'filter'], ['archiveSort', 'sort']]) on($(id), 'change', () => {
    state[key] = $(id).value; flushSearch();
  });
  on($('archiveReset'), 'click', () => {
    state = { query: '', filter: 'all', sort: 'recent', page: 1 }; syncURL(); readURL(); render(); $('archiveSearch').focus();
  });
  on($('archiveRefresh'), 'click', () => load(true));
  on($('archiveRegion'), 'change', () => { region = viewOf($('archiveRegion').value); state.page = 1; flushSearch(); });
  for (const [id, change] of [['archivePrevious', -1], ['archiveNext', 1]]) on($(id), 'click', () => {
    state.page += change; syncURL(); render(); $('archiveTitle').focus({ preventScroll: true });
    $('historyArchive').scrollIntoView({ block: 'start' });
  });
  return { readURL, render, load, flushSearch,
    updateHint(query) { hintQuery = query; paintHint(); if (query.trim() && !index) load(); },
    destroy() { clearTimeout(timer); } };
}


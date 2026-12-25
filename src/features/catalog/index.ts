import { shallowReactive, shallowRef } from 'vue';
import { RadarData } from '../../domain/index.mjs';
import { RadarStorage } from '../../data/storage.ts';
import { RadarDiscovery } from '../discovery/index.js';
import { RadarArtwork } from '../../shared/artwork.js';
import * as sharedFavorites from '../../shared/state/favorites';
import { createCalendarFeature } from '../calendar/calendar';
import { createDateNavigation } from '../calendar/date-navigation';
import { createTagExplorer } from '../tags/tag-explorer';
import { createCatalogFavorites } from '../favorites/catalog-favorites';
import { createCardFactory } from './GameCard';
import { REMINDER_MEMORY, REMINDER_TITLES, createEarlyPlayReminder, earlyEvents, gameEarlyPlay } from './early-play';
import { demoEvents, isDemoEvent, playableDemos } from './demo';
import { FilterState, MONTH_PATTERN, PAGE_SIZE } from './filter-state';
import { cardsByDay, fillDays, otherMonths, selectCatalog } from './selectors';
import { element as $, node, emptyState, createNotifier } from './dom';
import { createCatalogMotion } from './motion';
import { createCatalogStatus } from './status';
import { createFilterSheet } from './filter-sheet';
import { mountPhoneSlots } from '../../shared/phone-slots';
import { picturesReady, prepared, settle, showOwn } from '../../shared/first-screen.js';
import { onOtherSettings } from '../../shared/settings.js';
import { PLATFORMS } from '../../shared/terms.js';
import { createHomeFeatures } from '../home/index';
import { addDays, dotDate, longDate } from '../home/dates';
import { normalizeCatalog } from './boundary';
import type { TodayLabel } from '../favorites/saved-games';
import type { CatalogAPI, CatalogGame, CatalogMode, CatalogState } from './types';
import type { BoundaryInput } from '../../domain/contracts';

export interface CatalogContext {
  data?: CatalogAPI;
  discovery?: CatalogAPI;
  storage?: Pick<typeof RadarStorage, 'loadSources' | 'loadNintendo'> & Partial<Pick<typeof RadarStorage, 'loadNintendoResult' | 'loadMedia' | 'loadStoreFacts' | 'readJSON'>>;
  favorites?: typeof sharedFavorites;
  artwork?: { load: (image: HTMLImageElement, game: CatalogGame, options: any) => void };
}

/** Page orchestration only: state, cards, calendar, tags and collection are separate features. */
export function initCatalogPage(context: CatalogContext = {}) {
  const D = context.data || RadarData, R = context.discovery || RadarDiscovery;
  const storage = context.storage || RadarStorage, collection = context.favorites || sharedFavorites;
  const mode = document.body.dataset.page as CatalogMode, today = D.todayInTaipei();
  const query = new URLSearchParams(location.search);
  const filters = new FilterState(mode, today, D, R, query, matchMedia('(max-width: 520px)').matches);
  const fieldIds = { term: 'searchInput', minimum: 'followersFilter', sort: 'sortSelect', period: 'releaseFilter', language: 'languageFilter' };
  const choices: Record<string, string[]> = {};
  for (const key of ['minimum', 'sort', 'period'] as const) {
    const control = $<HTMLSelectElement>(fieldIds[key]);
    if (control) choices[key] = [...control.options].map(option => option.value);
  }
  const platformButtons = [...document.querySelectorAll<HTMLButtonElement>('#platformFilter button')];
  // TAG 探索's switch: still to come, out, or all of them, each with its number of games.
  const periodButtons = [...document.querySelectorAll<HTMLButtonElement>('#periodSwitch button')];
  if (periodButtons.length) choices.period = periodButtons.map(button => button.dataset.period!);
  filters.configure(choices); filters.restore(query);
  const state = shallowReactive<CatalogState>({ model: null, viewModel: null, loading: true,
    limit: Math.max(PAGE_SIZE, window.RadarJourney?.restore?.limit || PAGE_SIZE) });
  const notify = createNotifier(), motion = createCatalogMotion(), signal = new AbortController();
  let searchTimer: ReturnType<typeof setTimeout> | undefined, running = false, disposed = false;
  const cancelSearch = () => clearTimeout(searchTimer);
  // Steam Advance Access (store_facts.json): a chip on the cards, and the
  // reminder at the top of the home page and 我的收藏. 近期上市 has no
  // launch ahead to play early.
  const storeDocument = shallowRef<unknown>(null);
  const reminderRoot = REMINDER_TITLES[mode] ? document.getElementById('earlyPlay') : null;
  const reminder = reminderRoot ? createEarlyPlayReminder(reminderRoot, { D, title: REMINDER_TITLES[mode]!, memory: mode === 'home' ? REMINDER_MEMORY : '' }) : null;
  const todayLabel = shallowRef<((game: CatalogGame) => TodayLabel | null) | null>(null);
  const cards = createCardFactory({ domain: D, discovery: R, mode, today, model: () => state.model, tags: () => filters.state.tags,
    isSaved: (game, entity) => collection.isSaved({ appid: game.appid, savedAliases: entity?.identity.savedAliases || game.savedAliases }),
    subscribeSaved: listener => collection.subscribeSaved(listener),
    artwork: context.artwork || RadarArtwork,
    earlyPlay: game => gameEarlyPlay(storeDocument.value, game, D, Date.now()),
    playableDemos: mode === 'home' || mode === 'date' ? game => playableDemos(storeDocument.value, game, Date.now()) : undefined,
    todayLabel: game => todayLabel.value?.(game) ?? null });
  const calendar = createCalendarFeature(D, filters, state, motion);
  const tags = mode === 'explore' ? createTagExplorer(R, filters, changeFilters, notify) : null;
  const dateNavigation = mode === 'date' ? createDateNavigation(D, filters, state, writeURL, render, cancelSearch) : null;
  const status = createCatalogStatus(D, state, mode, today);
  const empty = (title: string, text: string, action: {label: string; run: () => void} | null = null) => emptyState(mode, title, text, action);
  const home = mode === 'home' ? createHomeFeatures({ D, storage, artwork: context.artwork || RadarArtwork,
    favorites: collection, signal: signal.signal }) : null;
  // Phones show the month as a dated list only: seven columns of ~51px cannot hold game names.
  const phoneList = mode === 'home' && typeof matchMedia === 'function' ? matchMedia('(max-width: 620px)') : null;
  const homeView = () => (phoneList?.matches ? 'list' : filters.state.view);
  // Near a month's end a phone's list goes on into the next month until it has this many games.
  const PHONE_LEAST = 5;
  let showEarlier = false, earlierMonth = '', held: HTMLElement[] = [], tagsOf = '';

  function syncControls() {
    for (const key of Object.keys(fieldIds) as (keyof typeof fieldIds)[]) {
      const control = $<HTMLInputElement | HTMLSelectElement>(fieldIds[key]);
      if (control) control.value = filters.state[key];
    }
    if (tags) $<HTMLSelectElement>('tagMatch').value = filters.state.tags.match;
  }
  function writeURL() {
    history.replaceState(history.state, '', filters.url(location.href)); dateNavigation?.refreshLinks();
  }
  function cardsFor(area: HTMLElement, games: CatalogGame[], event = false) {
    const retained = new Map([...area.querySelectorAll<HTMLElement>('.game-card[data-appid]')]
      .map(card => [card.dataset.gameKey || card.dataset.appid, card]));
    const waiting = new Map(held.map(card => [cards.gameFor(card), card]));
    const next = games.map(game => {
      const ready = waiting.get(game);
      if (ready) return ready;
      const old = retained.get(String(D.gameKey(game)));
      return old && cards.shows(old, game, event) ? old : cards.create(game, { event, eager: false, priority: false });
    });
    for (const old of retained.values()) if (!next.includes(old)) cards.dispose(old);
    return next;
  }
  function replaceCards(area: HTMLElement, games: CatalogGame[], event = false) {
    area.replaceChildren(...cardsFor(area, games, event));
  }
  /** A list's cards; the Steam games listed for a free demo without a day close it
      under a heading of their own (selectCatalog, 2026-12-07: the owner's approach A),
      on 我的收藏 with any other saved game without one. */
  function renderList(area: HTMLElement, games: CatalogGame[]) {
    const nodes: HTMLElement[] = cardsFor(area, games, cardsByDay(filters));
    const first = games.findIndex(game => !game.date);
    if (first >= 0) {
      const demos = games.slice(first).every(game => game.demoListing);
      const heading = node('h3', 'list-group-heading', demos ? '日期未定・有 Demo' : '日期未定');
      heading.append(node('small', '', `${demos ? 'Steam 只公布預計時間，已經可以玩免費 Demo；' : ''}公布確定日期後就排進上面的日期`));
      nodes.splice(first, 0, heading);
    }
    area.replaceChildren(...nodes);
  }
  const monthAfter = (month: string) => {
    const [year, number] = month.split('-').map(Number);
    return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
  };
  /** The month as a dated list, like Nintendo's release schedule. In the current
      month it starts at today; the earlier releases fold into one button. On a
      phone, which has no 近期新作, few games left go on into the next month. */
  function renderSchedule(area: HTMLElement, items: CatalogGame[]) {
    const f = filters.state, dated = f.sort === 'date';
    if (earlierMonth !== f.month) { showEarlier = false; earlierMonth = f.month; }
    const fold = dated && !filters.searching && f.month === today.slice(0, 7);
    const earlier = fold ? items.filter(game => game.date < today) : [];
    const listed = earlier.length && !showEarlier ? items.filter(game => game.date >= today) : items;
    const shown = listed.slice(0, state.limit);
    const nodes: HTMLElement[] = [];
    if (earlier.length) {
      // Demos that went up (demo.ts) are counted apart from the releases.
      const demos = earlier.filter(isDemoEvent).length, count = `${earlier.length - demos} 款${demos ? `・${demos} 個 Demo` : ''}`;
      const toggle = node('button', 'schedule-earlier', showEarlier
        ? `收起本月較早已發售的 ${count}`
        : `${Number(f.month.slice(5))}/1～${Number(f.month.slice(5))}/${Number(addDays(today, -1).slice(8))} 已發售 ${count}`) as HTMLButtonElement;
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', String(showEarlier));
      toggle.addEventListener('click', () => { showEarlier = !showEarlier; render(); $('gamesGrid').querySelector<HTMLElement>('.schedule-earlier')?.focus(); });
      nodes.push(toggle);
    }
    const next = fold && phoneList?.matches ? monthAfter(f.month) : '';
    const ahead = next ? selectCatalog(state.viewModel, filters, D, R, collection.readSaved(), withDemos(), next).items : [];
    const more = fillDays(ahead, items.filter(game => game.date >= today).length, PHONE_LEAST);
    let last = '';
    const rows = [...shown, ...more], built = cardsFor(area, rows, true);
    rows.forEach((game, index) => {
      if (dated && game.date !== last) {
        last = game.date;
        const heading = node('h3', 'schedule-date' + (game.date === today ? ' is-today' : game.date < today ? ' is-past' : ''));
        heading.dataset.date = game.date;
        heading.setAttribute('aria-label', `${longDate(game.date)}${game.date === today ? '，今天' : ''}`);
        heading.append(node('span', 'schedule-day', index < shown.length ? Number(game.date.slice(8)) : `${Number(game.date.slice(5, 7))}/${Number(game.date.slice(8))}`), node('span', 'schedule-weekday', dotDate(game.date).slice(5)));
        if (game.date === today) heading.append(node('span', 'schedule-today', '今天'));
        nodes.push(heading);
      }
      nodes.push(built[index]);
    });
    if (more.length) {
      const whole = node('button', 'schedule-earlier schedule-next', `看 ${Number(next.slice(5))} 月全部 ${ahead.filter(game => !isDemoEvent(game)).length} 款`) as HTMLButtonElement;
      whole.type = 'button';
      whole.addEventListener('click', () => openMonth(next));
      nodes.push(whole);
    }
    area.replaceChildren(...nodes);
    return listed.length;
  }
  /** From a button of the calendar to another month: its tab has the focus next, or the arrow back when it has none. */
  function openMonth(month: string) {
    filters.state.month = month; changeFilters();
    (document.querySelector<HTMLElement>(`.month-tab[data-month="${month}"]`) || $('prevMonth')).focus({ preventScroll: true });
    $('releaseCalendar').scrollIntoView({ block: 'start' });
  }
  /** Under the calendar's count: how many games the other months have of what is looked for. When this month (`items`)
      has none, its first three lead to their months; the rest are in 全部遊戲 with the same words and filters. */
  function renderOtherMonths(items: CatalogGame[]) {
    const f = filters.state, area = $('otherMonths');
    const found = f.term.trim() || (filters.active && !items.length) ? otherMonths(
      selectCatalog(state.viewModel, filters, D, R, collection.readSaved(), shift(), '').items,
      items.filter(game => !isDemoEvent(game)), today) : [];
    const first = items.length ? [] : found.slice(0, 3);
    area.hidden = !found.length; area.replaceChildren();
    if (!found.length) return 0;
    area.append(node('span', '', items.length ? `其他月份還有 ${found.length} 款`
      : `${Number(f.month.slice(5))} 月沒有。其他月份有 ${found.length} 款：`), ...first.map(game => {
      const button = node('button'), name = (D.releaseCardNames?.(game, game.releasePlatforms) || game).name;
      button.type = 'button'; button.title = `跳到 ${Number(game.date.slice(0, 4))} 年 ${Number(game.date.slice(5, 7))} 月`;
      button.append(node('span', '', name), node('time', '', D.shortReleaseDay(game.date, today)));
      button.addEventListener('click', () => openMonth(game.date.slice(0, 7)));
      return button;
    }));
    if (found.length > first.length) {
      const all = node('a', '', '在全部遊戲看 →'), url = filters.url(new URL('./games.html', location.href).href);
      for (const key of ['month', 'view']) url.searchParams.delete(key);
      all.href = url.href; area.append(all);
    }
    return found.length;
  }
  /** Eight month tabs from this month on, like Nintendo's release schedule. */
  function renderMonthTabs() {
    const tabs = document.getElementById('monthTabs');
    if (!tabs) return;
    const start = today.slice(0, 7);
    if (tabs.dataset.start !== start) {
      tabs.dataset.start = start;
      const [year, month] = start.split('-').map(Number);
      tabs.replaceChildren(...Array.from({ length: 8 }, (_, offset) => {
        const date = new Date(Date.UTC(year, month - 1 + offset, 1));
        const value = date.toISOString().slice(0, 7), y = date.getUTCFullYear(), m = date.getUTCMonth() + 1;
        const tab = node('button', 'month-tab', `${m}月`) as HTMLButtonElement;
        tab.type = 'button';
        tab.dataset.month = value;
        tab.setAttribute('aria-label', `${y} 年 ${m} 月${offset === 0 ? '（本月）' : ''}`);
        return tab;
      }));
    }
    for (const tab of tabs.querySelectorAll<HTMLButtonElement>('.month-tab')) {
      if (tab.dataset.month === filters.state.month) tab.setAttribute('aria-current', 'true');
      else tab.removeAttribute('aria-current');
    }
  }
  // 月曆, its list, 每日發售 and 近期新作 put a Steam version whose edition
  // plays early on the day it opens (early-play.ts); 月曆, its list and 每日發售
  // add the day a Steam demo went up (demo.ts). Both until the version's launch
  // day (2026-12-06 20:30, the owner: 「讓月曆乾淨一點」).
  const shift = () => storeDocument.value ? (games: CatalogGame[]) => earlyEvents(games, storeDocument.value, D, today) : null;
  const withDemos = () => storeDocument.value
    ? (games: CatalogGame[]) => [...earlyEvents(games, storeDocument.value, D, today),
      ...demoEvents(games, storeDocument.value, D, today)] : null;
  function renderHome() {
    if (mode !== 'home' || !state.viewModel) return;
    home?.render(state.viewModel, today, shift()?.(state.viewModel.games));
  }
  function renderReminder() {
    if (!reminder || !state.viewModel || !storeDocument.value) return;
    const games = mode === 'saved' ? state.viewModel.games.filter(game => collection.isSaved({ appid: game.appid, savedAliases: game.savedAliases }))
      : state.viewModel.games;
    reminder.render(games, storeDocument.value);
  }
  function loadStoreFacts() {
    if (mode === 'released' || !storage.loadStoreFacts) return null;
    return Promise.resolve(storage.loadStoreFacts()).then(value => {
      if (disposed) return;
      if (!value) { reminder?.unavailable(); return; }
      storeDocument.value = value; renderReminder();
    }).catch(() => { reminder?.unavailable(); /* The chips, the reminder and the early days are optional. */ });
  }
  /** 我的收藏 with something saved: what only it needs. Its cards wait for it, so 已上市 does not turn into a label. */
  async function readSavedGames() {
    if (mode !== 'saved' || !storage.readJSON || !collection.readSaved().size) return null;
    const module = await import('../favorites/saved-games');
    todayLabel.value = await module.readTodayLabels(storage.readJSON);
    return module;
  }
  /** `periods`: on TAG 探索, how many games each side of its switch has. `others`: on 月曆, how many the other months have. */
  function renderEmpty(filtered: boolean, periods?: Record<string, number>, others = 0) {
    let title = '這裡還有位置，留給下一款好遊戲', text = '目前沒有符合日期與關注人數條件的遊戲，資料會持續更新。';
    let action: {label: string; run: () => void} | null = null;
    if (!state.viewModel) {
      title = '遊戲資料暫時無法讀取'; text = '請稍後再試，你的收藏仍保留在這個瀏覽器。'; action = { label: '重新讀取', run: load };
    } else if (mode === 'date' && !filters.state.date) {
      title = '找不到指定日期'; text = '請使用上方的日期欄選擇有效日期，或返回發售月曆。';
    } else if (periods?.all) {
      // What fits is all on the switch's other side.
      const past = filters.state.period === 'future', side = past ? 'past' : 'future', name = past ? '已上市' : '還沒上市';
      title = past ? '符合的都已經上市了' : '符合的都還沒上市'; text = `切到「${name}」就看得到。`;
      action = { label: `看${name}的 ${periods[side]} 款`, run: () => {
        filters.state.period = side; changeFilters(); periodButtons.find(button => button.dataset.period === side)?.focus();
      } };
    } else if (filtered) {
      title = '雷達暫時沒有收到訊號'; text = '試試其他關鍵字，或清除篩選看看所有遊戲。';
      if (mode === 'home') { title = others ? '這個月沒有符合的遊戲' : '每個月都沒有符合的遊戲'; text = '換個條件，或清除篩選看這個月的全部遊戲。'; }
      action = { label: '清除篩選', run: resetFilters };
    } else if (mode === 'saved') {
      title = collection.readSaved().size ? '收藏的遊戲暫不在目前資料中' : '把第一款心動，放進收藏';
      text = collection.readSaved().size ? '收藏記錄仍然保留；遊戲重新出現在公開資料時，就會再次顯示。' : '在遊戲卡片點一下愛心，就能在這裡找到它。';
    } else if (mode === 'released' && !state.viewModel.recentAvailable) {
      title = '近期上市資料暫時無法讀取'; text = '請稍後再試。'; action = { label: '重新讀取', run: load };
    }
    if (mode === 'date' && filters.state.date && state.viewModel && !filtered) {
      title = '這一天，還沒有收錄的新作'; text = '使用上方的前一天／後一天，或跳轉日期，繼續看看其他新作。';
    }
    $('gamesGrid').append(empty(title, text, action));
  }
  function render() {
    const f = filters.state;
    tags?.renderSelection();
    const view = homeView();
    if (mode === 'home') {
      $('calendarArea').hidden = view !== 'calendar'; $('gamesGrid').hidden = view === 'calendar';
      $('gamesGrid').classList.toggle('schedule-list', view === 'list');
      $('calendarView').setAttribute('aria-pressed', String(view === 'calendar')); $('listView').setAttribute('aria-pressed', String(view === 'list'));
      $('sortWrap').hidden = view === 'calendar'; $<HTMLInputElement>('monthPicker').value = f.month;
      $('monthLabel').textContent = `${f.month.slice(0, 4)}.${f.month.slice(5)}`;
      $('monthLabel').setAttribute('aria-label', `${f.month.slice(0, 4)} 年 ${Number(f.month.slice(5))} 月`);
      renderMonthTabs();
    }
    const { source, items, events, periods } = selectCatalog(state.viewModel, filters, D, R, collection.readSaved(), withDemos());
    $('savedFilter').setAttribute('aria-pressed', String(f.savedOnly)); $('resetFilters').hidden = !filters.active;
    for (const button of periodButtons) button.setAttribute('aria-pressed', String(button.dataset.period === f.period));
    for (const button of platformButtons) button.setAttribute('aria-pressed', String(f.platforms.includes(button.dataset.platform!)));
    if (state.loading) { if (mode === 'home' && !prepared()) calendar.render([]); return; }
    for (const button of periodButtons) button.querySelector('b')!.textContent = periods ? String(periods[button.dataset.period!]) : '';
    // Each TAG's number is of the games the switch lists.
    if (tags && state.viewModel && tagsOf !== f.period) { tagsOf = f.period; tags.setCatalog(R.catalog(source)); }
    // Demos going up are counted apart from the releases.
    const demos = items.filter(isDemoEvent).length, releases = items.length - demos;
    const every = filters.active ? source.filter((game: CatalogGame) => !isDemoEvent(game)).length : 0;
    const others = mode === 'home' ? renderOtherMonths(items) : 0;
    // Beside the title: the range the page covers, then how many games.
    const range = mode === 'upcoming' ? '未來 45 天・' : mode === 'released' ? '最近 30 天・' : '';
    $('resultCount').textContent = !state.viewModel ? '資料暫時無法讀取'
      : mode === 'home' ? `本月 ${releases} 筆發售${filters.active ? ` / ${every} 筆發售` : ''}${demos ? `・${demos} 個 Demo 上架` : ''}${items.length || others ? '' : filters.active ? ' · 其他月份也沒有' : ' · 尚無符合條件的遊戲'}`
      : `${range}${releases}${filters.active ? ` / ${every}` : ''} 款${demos ? `・${demos} 個 Demo` : ''}`;
    // Said once, on a day that has a console version with another region's day only.
    if (mode === 'date') $('dateLegend').hidden = !items.some((game: CatalogGame) => D.dayEvidence?.((game.releases || [])
      .filter((row: any) => row?.date === game.date && game.releasePlatforms?.includes(row.platform))));
    if (mode === 'home') calendar.render(events);
    const grid = $('gamesGrid'); grid.setAttribute('aria-busy', 'false');
    if (mode === 'home' && view === 'calendar') {
      replaceCards(grid, []); $('loadMoreWrap').hidden = true;
    } else {
      const listed = mode === 'home' ? renderSchedule(grid, items) : (renderList(grid, items.slice(0, state.limit)), items.length);
      $('loadMoreWrap').hidden = listed <= state.limit;
      if (!items.length && !grid.querySelector('.game-card')) renderEmpty(filters.active, periods, others);
    }
    document.dispatchEvent(new CustomEvent('radar:content-ready', { detail: { limit: state.limit } }));
  }
  function changeFilters() { cancelSearch(); state.limit = PAGE_SIZE; writeURL(); render(); }
  function resetFilters() {
    filters.reset(); syncControls(); tags?.reset(); state.limit = PAGE_SIZE; writeURL(); render(); $('searchInput').focus();
  }
  function bindFilters() {
    syncControls();
    const search = $<HTMLInputElement>('searchInput');
    const scheduleSearch = () => { cancelSearch(); searchTimer = setTimeout(changeFilters, 120); };
    search.addEventListener('input', event => { filters.state.term = search.value; cancelSearch(); if (!(event as InputEvent).isComposing) scheduleSearch(); }, { signal: signal.signal });
    search.addEventListener('compositionend', () => { filters.state.term = search.value; scheduleSearch(); }, { signal: signal.signal });
    for (const key of ['minimum', 'sort', 'period', 'language'] as const) {
      const control = $<HTMLSelectElement>(fieldIds[key]);
      if (control) control.addEventListener('change', () => {
        if (key === 'language') filters.ask({ language: control.value }); else filters.state[key] = control.value;
        changeFilters();
      }, { signal: signal.signal });
    }
    for (const button of platformButtons) button.addEventListener('click', () => {
      const pressed = filters.state.platforms, own = button.dataset.platform!;
      filters.ask({ platforms: PLATFORMS.filter(code => (code === own) !== pressed.includes(code)) }); changeFilters();
    }, { signal: signal.signal });
    onOtherSettings(() => {
      if (!filters.restoreTerms(new URLSearchParams(location.search))) return;
      syncControls(); state.limit = PAGE_SIZE; render();
    }, signal.signal);
    for (const button of periodButtons) button.addEventListener('click', () => { filters.state.period = button.dataset.period!; changeFilters(); }, { signal: signal.signal });
    $('followersFilter').title = '數字門檻只篩選 Steam Followers；查看 IGDB 主機遊戲請選全部關注度';
    $('savedFilter').addEventListener('click', () => { filters.state.savedOnly = !filters.state.savedOnly; changeFilters(); }, { signal: signal.signal });
    $('resetFilters').addEventListener('click', resetFilters, { signal: signal.signal });
    $('loadMore').addEventListener('click', () => {
      const previous = state.limit; state.limit += PAGE_SIZE; render(); $('gamesGrid').querySelectorAll<HTMLElement>('.card-detail-link')[previous]?.focus();
    }, { signal: signal.signal });
    document.addEventListener('keydown', event => {
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !(event.target as Element).matches('input,textarea,select,[contenteditable="true"]')) { event.preventDefault(); search.focus(); }
      if (event.key === 'Escape' && event.target === search) { filters.state.term = ''; search.value = ''; changeFilters(); }
    }, { signal: signal.signal });
    window.addEventListener('popstate', () => {
      cancelSearch(); filters.restore(new URLSearchParams(location.search)); syncControls(); state.limit = PAGE_SIZE;
      tags?.render(); dateNavigation?.renderHeading(); render();
    }, { signal: signal.signal });
  }
  function bindPage() {
    if (mode === 'home') {
      const step = (direction: number) => {
        const [year, month] = filters.state.month.split('-').map(Number);
        const next = new Date(Date.UTC(year, month - 1 + direction, 1));
        if (next.getUTCFullYear() < 1900 || next.getUTCFullYear() > 2199) return;
        filters.state.month = next.toISOString().slice(0, 7); changeFilters();
      };
      $('prevMonth').addEventListener('click', () => step(-1), { signal: signal.signal });
      $('nextMonth').addEventListener('click', () => step(1), { signal: signal.signal });
      $('monthPicker').addEventListener('change', event => {
        const input = event.target as HTMLInputElement;
        if (!MONTH_PATTERN.test(input.value)) { input.value = filters.state.month; return; }
        filters.state.month = input.value; changeFilters();
      }, { signal: signal.signal });
      $('todayButton').addEventListener('click', () => { filters.state.month = today.slice(0, 7); changeFilters(); }, { signal: signal.signal });
      for (const view of ['calendar', 'list'] as const) $(view + 'View').addEventListener('click', () => { filters.state.view = view; changeFilters(); }, { signal: signal.signal });
      document.getElementById('monthTabs')?.addEventListener('click', event => {
        const tab = (event.target as Element).closest<HTMLButtonElement>('.month-tab');
        if (!tab?.dataset.month || tab.dataset.month === filters.state.month) return;
        filters.state.month = tab.dataset.month; changeFilters();
      }, { signal: signal.signal });
      phoneList?.addEventListener('change', () => render(), { signal: signal.signal });
    } else {
      if (mode === 'saved') { $('savedFilter').hidden = true; filters.state.savedOnly = false; }
      dateNavigation?.bind(); tags?.bind();
    }
  }
  async function load() {
    if (running || disposed) return;
    running = true; state.loading = true; $('notice').hidden = true;
    const facts = storeDocument.value ? null : loadStoreFacts();
    if (!prepared()) $('updateText').textContent = $('resultCount').textContent = '正在讀取遊戲資料…';
    $('gamesGrid').setAttribute('aria-busy', 'true');
    try {
      // The calendar and the day page wait for the small store file, so a
      // Steam version does not jump to its early day after the first paint.
      const [sources, nativeResult, savedGames] = await Promise.all([storage.loadSources(), storage.loadNintendoResult
        ? storage.loadNintendoResult() : storage.loadNintendo().then(data => ({ data, status: data ? 'fresh' : 'unavailable' })),
        readSavedGames().catch(() => null), mode === 'home' || mode === 'date' ? facts : null]);
      if (disposed) return;
      const { catalog: official, preview } = sources, nintendo = nativeResult.data;
      const references = (sources as { references?: typeof official }).references ?? null;
      const followers = (sources as { followers?: BoundaryInput['followers'] }).followers ?? null;
      const normalized = normalizeCatalog({ official, preview, native: nintendo, references, followers }, mode, R);
      const viewModel = normalized.viewModel && savedGames
        ? await savedGames.withUnlisted(normalized.viewModel, collection.readSaved(), storage.readJSON!) : normalized.viewModel;
      if (disposed) return;
      state.model = normalized.model; state.viewModel = viewModel; tagsOf = '';
      if (!state.viewModel) {
        $('updateText').textContent = '資料暫時無法讀取'; $('notice').replaceChildren(node('span', '', '暫時連不上遊戲資料，請稍後再試。'));
        const retry = node('button', '', '重新讀取'); retry.addEventListener('click', load); $('notice').append(retry); $('notice').hidden = false;
        if (mode === 'home') {
          home?.unavailable();
        }
        reminder?.unavailable();
      } else {
        collection.registerSavedGames([...state.viewModel.games, ...state.viewModel.recent, ...(state.viewModel.demoListed || [])]);
        status.render(); renderHome(); renderReminder();
        const stale = [];
        if (sources.catalogResult?.status === 'stale' || sources.previewResult?.status === 'stale') stale.push('Steam');
        if (nativeResult.status === 'stale') stale.push('IGDB 主機');
        if (stale.length) {
          $('notice').textContent = `${stale.join('、')} 最新資料暫時無法讀取，目前顯示上次成功載入的資料；各來源更新時間請見下方說明。`;
          $('notice').hidden = false;
        }
      }
    } catch (error) {
      if (disposed) return;
      console.error('Unable to render game data', error); state.model = null; state.viewModel = null;
      home?.unavailable(); reminder?.unavailable();
      $('updateText').textContent = '資料格式暫時無法讀取'; $('notice').textContent = '遊戲資料格式暫時無法讀取，請稍後再試。'; $('notice').hidden = false;
    } finally {
      state.loading = false; running = false;
      if (!disposed) {
        // The prepared cards stay until the live ones can take their place at once.
        if (prepared() && $('gamesGrid').querySelector('.game-card')) {
          held = selectCatalog(state.viewModel, filters, D, R, collection.readSaved(), withDemos()).items.slice(0, state.limit)
            .map(game => cards.create(game, { event: cardsByDay(filters), eager: false, priority: false }));
          await picturesReady(held.slice(0, 12));
        }
        render(); held = []; settle();
      }
    }
  }
  const favorites = createCatalogFavorites(filters, render, cards.gameFor, notify, motion.celebrate, collection);
  // Back from a page where 我的台 or the region was changed, with this one out of the browser's memory.
  window.addEventListener('pageshow', event => { if (event.persisted) readSavedGames().catch(() => {}); }, { signal: signal.signal });
  const unsubscribeReminder = mode === 'saved' ? collection.subscribeSaved(renderReminder) : () => {};
  bindFilters(); bindPage(); render(); showOwn();
  const panel = document.querySelector<HTMLElement>('.explorer-panel');
  const sheet = panel ? createFilterSheet(panel, { signal: signal.signal, also: document.querySelector<HTMLElement>('.tag-browser') }) : null;
  const slots = mountPhoneSlots(document, { signal: signal.signal });
  const ready = load();
  return { filters, state, ready, reload: load, render, sheet,
    dispose() { disposed = true; cancelSearch(); unsubscribeReminder(); reminder?.dispose(); sheet?.dispose(); slots.dispose(); home?.dispose(); signal.abort(); dateNavigation?.dispose(); tags?.dispose(); favorites.dispose(); cards.disposeAll(); motion.dispose(); } };
}

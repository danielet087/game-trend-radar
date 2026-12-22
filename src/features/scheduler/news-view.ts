// 最近更新 and 提前玩 on 排程觀測 (2026-12-22, the owner's pick A: still lists
// here in place of the home page's two tickers, which show one line at a time).
// The news is activity.json with this browser's unseen marks (news.js); 提前玩
// is the same offers as the home page's ticker, read after the page is drawn
// because its files are large. A file that fails leaves the rest alone.
import { activityLink } from '../../shared/interactions/activity.js';
import { arrive } from '../../shared/arrive.js';
import { readRemembered, remember } from '../../shared/remembered.js';
import { REMINDER_LEAD, REMINDER_MEMORY, REMINDER_NOTE, earlyOffers, rememberedEntries } from '../catalog/early-play';
import type { DemoEntry, EarlyEntry } from '../catalog/early-play';
import { normalizeCatalog } from '../catalog/boundary';
import { earlyList } from '../detail/early-ticker.js';
import { buyText, taipeiHour, taipeiWeekday } from '../detail/store.js';
import type { BoundaryInput } from '../../domain/contracts';
import { shortDay } from './freshness.js';
import { siteGames } from './followers.js';
import { knownFollowers, newsEvents, newsLine, newsView, readSeen, writeSeen } from './news.js';

interface NewsContext {
  /** The page's controller: its first drawing, its data and each later drawing. */
  scheduler: { firstDraw: Promise<unknown>; onDraw(listener: () => void): () => void; knowGames(games: ReturnType<typeof siteGames> | false): void; state: any };
  data: any; discovery: any; insights: any;
  storage: { readJSON: Function; loadSources: Function; loadNintendo: Function; loadNintendoResult?: Function; loadStoreFacts?: Function };
}
/** Shown in the foreground this long, the news counts as seen. */
const SEEN_AFTER = 5000;

const make = (tag: string, className = '', text: string | null = null) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== null) element.textContent = text;
  return element;
};
const link = (href: string, text: string) => { const a = make('a', '', text) as HTMLAnchorElement; a.href = href; return a; };
const byId = (id: string) => document.getElementById(id)!;

function bindDialog(dialog: HTMLDialogElement, open: HTMLElement, close: HTMLElement) {
  open.addEventListener('click', () => dialog.showModal());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => open.focus({ preventScroll: true }));
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
}
const dot = (isNew: boolean) => {
  const mark = make('span', 'news-dot');
  if (isNew) { mark.setAttribute('role', 'img'); mark.setAttribute('aria-label', '還沒看過'); } else mark.setAttribute('aria-hidden', 'true');
  return mark;
};

function mountNews({ scheduler, storage, insights }: NewsContext) {
  const list = byId('newsList'), all = byId('newsAll') as HTMLButtonElement, unseen = byId('newsUnseen');
  bindDialog(byId('activityDialog') as HTMLDialogElement, all, byId('activityClose'));
  // The marks of this view come from the last visit and stay until the next one.
  let seen: ReturnType<typeof readSeen> = readSeen();
  let items: ReturnType<typeof newsEvents> = [], drawnKey = '', timer: ReturnType<typeof setTimeout> | undefined;
  function row(item: (typeof items)[number], isNew: boolean, followers: Map<number, number>, now: number) {
    const line = newsLine(item, insights, followers, now), platforms: string = insights.activityPlatform(item.event);
    const element = make('li', `news-row${isNew ? ' is-new' : ''}`), name = make('span', 'news-name');
    name.append(link(insights.activityURL(item.event), item.event.name), ...line.notes.map((note: string) => make('span', 'news-note', note)));
    element.append(dot(isNew), make('time', 'news-time', line.time), name,
      make('span', 'news-platform', platforms.replaceAll('／', '・')), make('span', 'news-day', line.day),
      make('small', 'news-sub', [line.time, platforms.replaceAll('／', '/'), ...line.notes].join('・')));
    return element;
  }
  function draw() {
    if (!items.length) return;
    const now = Date.now(), followers = knownFollowers(scheduler.state.queue, scheduler.state.growth), view = newsView(items, seen, now);
    const rows = view.top.map((item: (typeof items)[number]) => row(item, view.isNew.has(item.id), followers, now));
    if (view.divider !== null) rows.splice(view.divider, 0, make('li', 'news-divider', `你上次看到這裡（${view.seenAt}）`));
    const key = rows.map((element: HTMLElement) => element.outerHTML).join('');
    if (key !== drawnKey) { drawnKey = key; list.replaceChildren(...rows); }
    unseen.hidden = !view.unseen;
    unseen.textContent = `${view.unseen} 筆沒看過`;
    all.replaceChildren(make('span', 'wide-only', `${view.yesterday ? `昨天 ${view.yesterday} 筆・` : ''}看 `), '14 天全部 ↗');
    byId('activityList').replaceChildren(...items.map(item => {
      const entry = make('li', view.isNew.has(item.id) ? 'is-new' : '');
      if (view.isNew.has(item.id)) entry.append(dot(true));
      entry.append(activityLink(item.event, { insights, make }));
      return entry;
    }));
  }
  function countSeen() {
    clearTimeout(timer);
    if (document.hidden || !items.length) return;
    timer = setTimeout(() => {
      const now = Date.now();
      writeSeen(items, now);
      // A first visit marks nothing; what arrives while it stays open is new.
      seen ??= { ids: new Set(items.map(item => item.id)), at: now };
    }, SEEN_AFTER);
  }
  document.addEventListener('visibilitychange', countSeen);
  async function load(force = false) {
    const data = await storage.readJSON('./data/activity.json', (value: any) => value?.version === 1 && Array.isArray(value.events), { force });
    const events = newsEvents(data?.events, insights);
    if (events.length) {
      const first = !items.length;
      items = events; all.disabled = false; draw(); countSeen();
      if (first) arrive(list);
    } else if (!items.length) list.replaceChildren(make('li', 'news-empty', data ? '近 14 天沒有新收錄或改日期的遊戲。' : '最近更新暫時讀不到，等一下再按更新。'));
  }
  let read = scheduler.state.filesRead;
  scheduler.onDraw(() => {
    const first = !read;
    if (scheduler.state.filesRead === read) return draw();
    read = scheduler.state.filesRead;
    // The first drawing's data was read together with the news.
    if (first) return draw();
    load(true).catch(() => {});
  });
  return load();
}

/** 「1/19（二）」. */
const dayWeek = (at: number, now: number) => `${shortDay(at, now)}（${taipeiWeekday(at)}）`;
/** The block's two lines: the edition open now or soonest, and the newest demo with every store that has it. */
export function earlyLines({ entries, demos }: { entries: EarlyEntry[]; demos: DemoEntry[] }, now: number) {
  const soonest = entries.find(entry => entry.play.open) ?? entries[0], newest = [...demos].sort((a, b) => b.demo.releasedAt - a.demo.releasedAt)[0];
  const stores = newest ? demos.filter(entry => entry.name === newest.name).map(entry => entry.demo.platform || 'Steam').sort().reverse() : [];
  return {
    soonest: soonest ? { name: soonest.name, href: soonest.href, text: `${soonest.play.open ? '現在可以玩' : `${dayWeek(soonest.play.startsAt, now)}${taipeiHour(soonest.play.startsAt)}`}・${buyText(soonest.play.edition)}` } : null,
    demo: newest ? { name: newest.name, href: newest.href, text: `${shortDay(newest.demo.releasedAt, now)} 上架・${stores.length > 1 ? `${stores.join('、')} 都能玩` : stores[0]}` } : null,
  };
}
async function mountEarlyPlay({ scheduler, storage, data: D, discovery: R }: NewsContext) {
  const root = byId('earlyPlay'), open = byId('earlyMore') as HTMLButtonElement;
  bindDialog(byId('earlyDialog') as HTMLDialogElement, open, byId('earlyClose'));
  const show = (offers: { entries: EarlyEntry[]; demos: DemoEntry[] }) => {
    const now = Date.now(), count = offers.entries.length + offers.demos.length, lines = earlyLines(offers, now);
    root.hidden = !count;
    byId('earlyPlayTitle').textContent = `提前玩 ${count} 款`;
    for (const [id, line] of [['earlySoonest', lines.soonest], ['earlyDemo', lines.demo]] as const)
      byId(id).replaceChildren(...(line ? [link(line.href, line.name), make('span', '', line.text)] : [make('span', '', '目前沒有')]));
    byId('earlyLead').textContent = REMINDER_LEAD(count);
    byId('earlyNote').textContent = REMINDER_NOTE;
    byId('earlyBody').replaceChildren(...earlyList([...offers.entries, ...offers.demos], { now }));
    open.disabled = false;
  };
  const kept = rememberedEntries(readRemembered(REMINDER_MEMORY), Date.now());
  const known = kept.entries.length + kept.demos.length > 0;
  if (known) show(kept);
  try {
    await scheduler.firstDraw;
    const [facts, sources, native] = await Promise.all([storage.loadStoreFacts?.(), storage.loadSources(),
      storage.loadNintendoResult ? storage.loadNintendoResult().then((result: { data: unknown }) => result.data) : storage.loadNintendo()]);
    const { viewModel } = facts && sources ? normalizeCatalog({ official: sources.catalog, preview: sources.preview, native,
      references: sources.references ?? null, followers: (sources.followers ?? null) as BoundaryInput['followers'] }, 'home', R) : { viewModel: null };
    if (!viewModel) throw new Error('catalog');
    scheduler.knowGames(siteGames(viewModel.games));
    const offers = earlyOffers(viewModel.games, facts, D, Date.now());
    remember(REMINDER_MEMORY, [...offers.entries, ...offers.demos]);
    show(offers);
  } catch (error) { if (!known) root.hidden = true; if (!scheduler.state.games) scheduler.knowGames(false); throw error; }
}

export async function mountSchedulerNews(context: NewsContext) {
  const results = await Promise.allSettled([mountNews(context), mountEarlyPlay(context)]);
  for (const result of results) if (result.status === 'rejected') console.warn('Scheduler news unavailable:', result.reason);
}

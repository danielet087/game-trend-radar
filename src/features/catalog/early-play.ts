import { earlyPlay, earlyWindow, steamReleaseAt, storeFacts, taipeiDate } from '../detail/store.js';
import { playstationDemo, playstationEarlyPlay, playstationEarlyWindow, playstationReleaseAt } from '../detail/console-offers.js';
import { demoTickerItem, earlyList, earlyTickerItem } from '../detail/early-ticker.js';
import { createFlipTicker } from '../../shared/flip-ticker.js';
import { readRemembered, remember } from '../../shared/remembered.js';
import { prepared } from '../../shared/first-screen.js';
import type { CatalogAPI, CatalogGame } from './types';

// Steam Advance Access on the catalog pages (2026-11-30, the owner's ask): a
// chip on every card of a game whose Steam edition plays before the launch
// (one date a card, 12-01: how early on the Steam day, 「Steam 可提前玩」 on a
// console day), and at the top of the home page and 我的收藏 every one a
// visitor can still use. Read from data/store_facts.json (about 10 KB
// compressed), the file the game page and 開台選題 already read.

/** `platform`: the store, Steam unless a console's (PS5, 2026-12-05). */
export interface EarlyWindow { startsAt: number; releaseAt: number; lead: string; edition: string; platform?: string }
export interface EarlyPlayInfo extends EarlyWindow { open: boolean }
/**
 * A version moved to the day its edition opens: the window (the earliest store's)
 * and the day it left; `stores`, when several stores open early that day.
 */
export interface EarlyEvent extends EarlyWindow { from: string; stores?: EarlyWindow[] }

/** The Steam game a catalog entry is: its own appid, or a console game's Steam version. */
const steamIdOf = (game: CatalogGame) => Number(game.source === 'nintendo' ? game.steamAppid : game.appid);

function steamAccess(document: unknown, game: CatalogGame, D: CatalogAPI, consoles = false) {
  if (!document || (game.source === 'nintendo' && !consoles)) return null;
  const appid = steamIdOf(game);
  if (!Number.isSafeInteger(appid) || appid <= 0) return null;
  const store = storeFacts(document, appid);
  if (!store?.advanceAccess) return null;
  const display = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name, nameEn: game.nameEn };
  // The catalog's own Steam day and time, as the card shows it; Steam's store
  // time when the catalog has none (a console game's Steam version has none).
  const releaseAt = (game.source === 'nintendo' ? null : steamReleaseAt(game)) ?? store.release?.at ?? NaN;
  return { access: store.advanceAccess, releaseAt, names: [game.name, game.nameEn, display.name, display.nameEn] };
}

/**
 * A card's game's Steam Advance Access while a visitor can still use it, else
 * null: a Steam game's, or a console game's Steam version's, as the reminder.
 * Without one, its PS5 edition that plays early (2026-12-05).
 */
export function gameEarlyPlay(document: unknown, game: CatalogGame, D: CatalogAPI, now: number): EarlyPlayInfo | null {
  const found = steamAccess(document, game, D, true);
  const steam = found ? earlyPlay(found.access, found.releaseAt, found.names, now) : null;
  return steam || ((game.platforms || []).includes('PS5') ? playstationEarlyPlay(game, now) : null);
}

/**
 * 月曆, its list, 每日發售 and 近期新作 (11-30 evening, the owner's ask): the
 * Steam version of a game whose edition plays early sits on the day it opens,
 * marked 提前玩; versions on the other platforms keep their own day, so a day
 * the Steam version shared with consoles splits in two. On its launch day
 * (Taiwan) it is back there as any release (2026-12-06 20:30, the owner: 「正式
 * 出了以後 提前玩 跟 DEMO 幫我從月曆上拿掉」). The link still opens the game page
 * on its listed day. `today`: Taiwan's date.
 */
export function earlyEvents(games: CatalogGame[], document: unknown, D: CatalogAPI,
  today: string = D.todayInTaipei()): CatalogGame[] {
  if (!document) return games;
  return games.flatMap(game => {
    const platforms = game.releasePlatforms || [];
    const found = platforms.includes('Steam') ? steamAccess(document, game, D) : null;
    // Each store's edition that opens before this day: Steam's, and the PS5 one's (2026-12-05).
    const windows: EarlyWindow[] = ([
      ['Steam', found ? earlyWindow(found.access, found.releaseAt, found.names) as EarlyWindow | null : null],
      ['PS5', platforms.includes('PS5') ? playstationEarlyWindow(game) as EarlyWindow | null : null],
    ] as const).flatMap(([code, span]) => span && platforms.includes(code) && D.todayInTaipei(new Date(span.startsAt)) < game.date
      && (!game.date || today < game.date) ? [{ ...span, platform: code }] : []);
    if (!windows.length) return [game];
    // Stores opening the same Taiwan day are one event there (the owner, 12-05: 進擊的巨人３
    // was two cards on 12/07), at the earliest store's hour; the other versions keep their day.
    const rows = (game.dateReleases || []) as any[];
    const days = new Map<string, EarlyWindow[]>();
    for (const span of windows) {
      const day: string = D.todayInTaipei(new Date(span.startsAt));
      days.set(day, [...(days.get(day) || []), span]);
    }
    const moved = [...days].map(([day, spans]) => {
      const codes = spans.map(span => span.platform as string);
      const opening = [...spans].sort((a, b) => a.startsAt - b.startsAt);
      const suffix = codes.length === 1 && codes[0] === 'Steam' ? '' : `-${codes.join('-').toLowerCase()}`;
      return { ...game, key: `${D.gameKey(game)}~early${suffix}`, date: day, linkDate: game.date,
        releasePlatforms: codes, dateReleases: rows.filter(row => codes.includes(row?.platform)),
        early: { ...opening[0], from: game.date, ...(opening.length > 1 ? { stores: opening } : {}) } as EarlyEvent } as CatalogGame;
    });
    const rest = platforms.filter(code => !windows.some(span => span.platform === code));
    return rest.length
      ? [...moved, { ...game, releasePlatforms: rest, dateReleases: rows.filter(row => rest.includes(row?.platform)) }] : moved;
  });
}

/**
 * A free Steam demo out before the launch (2026-12-04, the owner: 「跑馬燈
 * 多資訊通知有demo版可以玩」): { releasedAt, releaseAt } or null. A console
 * game's Steam version counts, by Steam's own day.
 */
export function gameDemo(document: unknown, game: CatalogGame, now: number) {
  const appid = steamIdOf(game);
  if (!document || !Number.isSafeInteger(appid) || appid <= 0) return null;
  const store = storeFacts(document, appid);
  if (!store?.demo) return null;
  const steamDay = store.release && [null, 'day'].includes(store.release.precision) ? store.release.at : NaN;
  const releaseAt: number = (game.source === 'nintendo' ? null : steamReleaseAt(game)) ?? steamDay;
  return store.demo.releasedAt <= now && now < releaseAt ? { releasedAt: store.demo.releasedAt, releaseAt } : null;
}

/** A free PS5 demo out before the PS5 launch (2026-12-05): { releasedAt, releaseAt, platform } or null. */
export function gamePlaystationDemo(game: CatalogGame, now: number) {
  const demo = (game.platforms || []).includes('PS5') ? playstationDemo(game, now) : null;
  const releaseAt: number = playstationReleaseAt(game);
  return demo && now < releaseAt ? { releasedAt: demo.releasedAt, releaseAt, platform: 'PS5' } : null;
}

export interface EarlyEntry { id: string; name: string; href: string; play: EarlyPlayInfo }
export interface DemoEntry { id: string; name: string; href: string; demo: { releasedAt: number; releaseAt: number; platform?: string } }

/** Remembered entries as they are now: launched ones gone, opened ones playable. */
export function rememberedEntries(items: unknown[], now: number): { entries: EarlyEntry[]; demos: DemoEntry[] } {
  const entries: EarlyEntry[] = [], demos: DemoEntry[] = [];
  for (const item of items as any[]) {
    if (typeof item?.id !== 'string' || typeof item.name !== 'string' || !/^\.\/game(?:\.html\?|-(?:igdb-)?\d+\.html(?:\?|$))/.test(item.href)) continue;
    const { id, name, href, play, demo } = item;
    if (Number.isFinite(play?.startsAt) && now < play.releaseAt && typeof play.lead === 'string' && typeof play.edition === 'string')
      entries.push({ id, name, href, play: { ...play, open: now >= play.startsAt } });
    else if (Number.isFinite(demo?.releasedAt) && now < demo.releaseAt) demos.push({ id, name, href, demo });
  }
  return { entries, demos };
}

export const REMINDER_MEMORY = 'early-play';
export const REMINDER_TITLES: Partial<Record<string, string>> = {
  home: '可以提前玩的遊戲', saved: '你收藏的遊戲可以提前玩',
};
export const REMINDER_LEAD = (count: number) => `${count} 款・正式上市前就能先玩：買指定的 Steam 或 PS5 版本，或玩免費 Demo（Steam、PS5）`;
export const REMINDER_NOTE = '時間都是台灣時間。點名稱開遊戲頁。';

/** Every edition and free demo a visitor can still use: the soonest opening first, demos by the soonest launch. */
export function earlyOffers(games: CatalogGame[], document: unknown, D: CatalogAPI, now: number): { entries: EarlyEntry[]; demos: DemoEntry[] } {
  const byGame = new Map<number, CatalogGame>();
  for (const game of games) {
    const id = steamIdOf(game), known = byGame.get(id);
    if (Number.isSafeInteger(id) && id > 0 && (!known || (known.source === 'nintendo' && game.source !== 'nintendo'))) byGame.set(id, game);
  }
  const nameOf = (game: CatalogGame) => (D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name }).name;
  const entries: EarlyEntry[] = [...byGame.values()].flatMap(game => {
    const found = steamAccess(document, game, D, true);
    const play = found ? earlyPlay(found.access, found.releaseAt, found.names, now) as EarlyPlayInfo | null : null;
    if (!play) return [];
    const href = D.detailURL(game.source === 'nintendo' ? game : { ...game, linkDate: undefined, date: taipeiDate(play.releaseAt) });
    return [{ id: String(steamIdOf(game)), name: nameOf(game), play, href }];
  });
  const demos: DemoEntry[] = [...byGame.values()].flatMap(game => {
    const demo = gameDemo(document, game, now);
    if (!demo) return [];
    const href = D.detailURL(game.source === 'nintendo' ? game : { ...game, linkDate: undefined, date: taipeiDate(demo.releaseAt) });
    return [{ id: String(steamIdOf(game)), name: nameOf(game), demo, href }];
  });
  // PS5 editions and demos (2026-12-05): one entry per game and offer, the
  // edition named with its store (「買 PS5 數位豪華版」).
  const consoles = new Map<string, CatalogGame>();
  for (const game of games) {
    const key = String(game.identityKey || game.appid);
    if ((game.platforms || []).includes('PS5') && !consoles.has(key)) consoles.set(key, game);
  }
  for (const [key, game] of consoles) {
    const play = playstationEarlyPlay(game, now) as EarlyPlayInfo | null;
    if (play) entries.push({ id: `ps5:${key}`, name: nameOf(game), href: D.detailURL(game),
      play: { ...play, edition: `PS5 ${play.edition || '豪華版'}` } });
    const demo = gamePlaystationDemo(game, now);
    if (demo) demos.push({ id: `ps5:${key}`, name: nameOf(game), href: D.detailURL(game), demo });
  }
  entries.sort((a, b) => a.play.startsAt - b.play.startsAt || a.play.releaseAt - b.play.releaseAt);
  demos.sort((a, b) => a.demo.releaseAt - b.demo.releaseAt);
  return { entries, demos };
}

/**
 * The ticker at the top of the home page and 我的收藏 (the owner, 11-30 22:43:
 * 「能提前玩的都顯示」): every edition a visitor can still use, soonest first,
 * then every free demo out before its launch, the soonest launch first, one
 * at a time; its list in groups (early-ticker.js). One entry per Steam game
 * and offer: its Steam listing, else the console game whose Steam version it
 * is. The link opens the game page on the Steam launch day.
 */
export function createEarlyPlayReminder(root: HTMLElement, { D, title, memory = '' }: { D: CatalogAPI; title: string; memory?: string }) {
  const ticker = createFlipTicker(root, { label: '提前玩', title, lead: REMINDER_LEAD, note: REMINDER_NOTE });
  function show(entries: EarlyEntry[], demos: DemoEntry[], now: number) {
    ticker.render([...entries.map(entry => earlyTickerItem({ ...entry, now })), ...demos.map(entry => demoTickerItem({ ...entry, now }))],
      JSON.stringify([taipeiDate(now), entries.map(({ id, name, href, play }) => [id, name, href, play]), demos.map(({ id, name, href, demo }) => [id, name, href, demo])]), earlyList([...entries, ...demos], { now }),
      [...entries.map(({ id }) => id), ...demos.map(({ id }) => `${id}:demo`)]);
  }
  // `memory` names this ticker's copy of its last entries (home, 排程觀測): they
  // run at once on the next visit, read again against the time it is then.
  if (memory && !prepared()) {
    const now = Date.now(), kept = rememberedEntries(readRemembered(memory), now);
    if (kept.entries.length || kept.demos.length) show(kept.entries, kept.demos, now);
  }
  return {
    /** Nothing to run: its file or the catalog could not be read. */
    unavailable: () => ticker.render([]),
    render(games: CatalogGame[], document: unknown, now = Date.now()) {
      const { entries, demos } = earlyOffers(games, document, D, now);
      show(entries, demos, now);
      if (memory) remember(memory, [...entries, ...demos]);
    },
    dispose: () => ticker.dispose(),
  };
}

import { earlyPlay, earlyWindow, steamReleaseAt, storeFacts, taipeiDate } from '../detail/store.js';
import { demoTickerItem, earlyList, earlyTickerItem } from '../detail/early-ticker.js';
import { createFlipTicker } from '../../shared/flip-ticker.js';
import type { CatalogAPI, CatalogGame } from './types';

// Steam Advance Access on the catalog pages (2026-11-30, the owner's ask): a
// chip on every card of a game whose Steam edition plays before the launch
// (one date a card, 12-01: how early on the Steam day, 「Steam 可提前玩」 on a
// console day), and at the top of the home page and 我的收藏 every one a
// visitor can still use. Read from data/store_facts.json (about 10 KB
// compressed), the file the game page and 開台選題 already read.

export interface EarlyWindow { startsAt: number; releaseAt: number; lead: string; edition: string }
export interface EarlyPlayInfo extends EarlyWindow { open: boolean }
/** A Steam version moved to the day its edition opens: the window and the day it left. */
export interface EarlyEvent extends EarlyWindow { from: string }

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
 */
export function gameEarlyPlay(document: unknown, game: CatalogGame, D: CatalogAPI, now: number): EarlyPlayInfo | null {
  const found = steamAccess(document, game, D, true);
  return found ? earlyPlay(found.access, found.releaseAt, found.names, now) : null;
}

/**
 * 月曆, its list, 每日發售 and 近期新作 (11-30 evening, the owner's ask): the
 * Steam version of a game whose edition plays early sits on the day it opens,
 * marked 提前玩; versions on the other platforms keep their own day, so a day
 * the Steam version shared with consoles splits in two. It stays there after
 * the launch. The link still opens the game page on its listed day.
 */
export function earlyEvents(games: CatalogGame[], document: unknown, D: CatalogAPI): CatalogGame[] {
  if (!document) return games;
  return games.flatMap(game => {
    const platforms = game.releasePlatforms || [];
    if (!platforms.includes('Steam')) return [game];
    const found = steamAccess(document, game, D);
    const span = found ? earlyWindow(found.access, found.releaseAt, found.names) : null;
    const day: string = span ? D.todayInTaipei(new Date(span.startsAt)) : '';
    if (!span || !(day < game.date)) return [game];
    const rows = (game.dateReleases || []) as any[];
    const steam: CatalogGame = { ...game, key: `${D.gameKey(game)}~early`, date: day, linkDate: game.date,
      releasePlatforms: platforms.filter(code => code === 'Steam'),
      dateReleases: rows.filter(row => row?.platform === 'Steam'), early: { ...span, from: game.date } as EarlyEvent };
    if (platforms.length === 1) return [steam];
    return [steam, { ...game, releasePlatforms: platforms.filter(code => code !== 'Steam'), dateReleases: rows.filter(row => row?.platform !== 'Steam') }];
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

export const REMINDER_TITLES: Partial<Record<string, string>> = {
  home: '可以提前玩的遊戲', saved: '你收藏的遊戲可以提前玩',
};
export const REMINDER_LEAD = (count: number) => `${count} 款・正式上市前就能先玩：買指定的 Steam 版本，或玩免費 Demo（只看 Steam）`;
export const REMINDER_NOTE = '時間都是台灣時間。點名稱開遊戲頁。';

/**
 * The ticker at the top of the home page and 我的收藏 (the owner, 11-30 22:43:
 * 「能提前玩的都顯示」): every edition a visitor can still use, soonest first,
 * then every free demo out before its launch, the soonest launch first, one
 * at a time; its list in groups (early-ticker.js). One entry per Steam game
 * and offer: its Steam listing, else the console game whose Steam version it
 * is. The link opens the game page on the Steam launch day.
 */
export function createEarlyPlayReminder(root: HTMLElement, { D, title }: { D: CatalogAPI; title: string }) {
  const ticker = createFlipTicker(root, { label: '提前玩', title, lead: REMINDER_LEAD, note: REMINDER_NOTE });
  return {
    render(games: CatalogGame[], document: unknown, now = Date.now()) {
      const byGame = new Map<number, CatalogGame>();
      for (const game of games) {
        const id = steamIdOf(game), known = byGame.get(id);
        if (Number.isSafeInteger(id) && id > 0 && (!known || (known.source === 'nintendo' && game.source !== 'nintendo'))) byGame.set(id, game);
      }
      const entries = [...byGame.values()].flatMap(game => {
        const found = steamAccess(document, game, D, true);
        const play = found ? earlyPlay(found.access, found.releaseAt, found.names, now) as EarlyPlayInfo | null : null;
        if (!play) return [];
        const href = D.detailURL(game.source === 'nintendo' ? game : { ...game, linkDate: undefined, date: taipeiDate(play.releaseAt) });
        return [{ id: steamIdOf(game), name: (D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name }).name, play, href }];
      }).sort((a, b) => a.play.startsAt - b.play.startsAt || a.play.releaseAt - b.play.releaseAt);
      const demos = [...byGame.values()].flatMap(game => {
        const demo = gameDemo(document, game, now);
        if (!demo) return [];
        const href = D.detailURL(game.source === 'nintendo' ? game : { ...game, linkDate: undefined, date: taipeiDate(demo.releaseAt) });
        return [{ id: steamIdOf(game), name: (D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name }).name, demo, href }];
      }).sort((a, b) => a.demo.releaseAt - b.demo.releaseAt);
      ticker.render([...entries.map(entry => earlyTickerItem({ ...entry, now })), ...demos.map(entry => demoTickerItem({ ...entry, now }))],
        `${taipeiDate(now)}|${entries.map(({ id, play }) => `${id}:${play.startsAt}:${play.open}`).join('|')}|${demos.map(({ id, demo }) => `${id}:demo:${demo.releasedAt}`).join('|')}`,
        earlyList([...entries, ...demos], { now }));
    },
    dispose: () => ticker.dispose(),
  };
}

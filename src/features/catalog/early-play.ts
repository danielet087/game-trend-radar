import { node } from './dom';
import { earlyAfterName, earlyPlay, earlySoon, earlyWindow, steamReleaseAt, storeFacts } from '../detail/store.js';
import type { CatalogAPI, CatalogGame } from './types';

// Steam Advance Access on the catalog pages (2026-11-30, the owner's ask): a
// chip on every card of a Steam game whose edition plays before the launch,
// and at the top of the home page and 我的收藏 the ones opening within a week.
// Read from data/store_facts.json (about 10 KB compressed), the file the game
// page and 開台選題 already read.

export interface EarlyWindow { startsAt: number; releaseAt: number; lead: string; edition: string }
export interface EarlyPlayInfo extends EarlyWindow { open: boolean }
/** A Steam version moved to the day its edition opens: the window and the day it left. */
export interface EarlyEvent extends EarlyWindow { from: string }

function steamAccess(document: unknown, game: CatalogGame, D: CatalogAPI) {
  if (!document || game.source === 'nintendo') return null;
  const appid = Number(game.appid);
  if (!Number.isSafeInteger(appid) || appid <= 0) return null;
  const store = storeFacts(document, appid);
  if (!store?.advanceAccess) return null;
  const display = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name, nameEn: game.nameEn };
  // The catalog's own Steam day and time, as the card shows it; Steam's store
  // time when the catalog has none.
  const releaseAt = steamReleaseAt(game) ?? store.release?.at ?? NaN;
  return { access: store.advanceAccess, releaseAt, names: [game.name, game.nameEn, display.name, display.nameEn] };
}

/** A Steam game's Advance Access while a visitor can still use it, else null. */
export function gameEarlyPlay(document: unknown, game: CatalogGame, D: CatalogAPI, now: number): EarlyPlayInfo | null {
  const found = steamAccess(document, game, D);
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

export const REMINDER_TITLES: Partial<Record<string, string>> = {
  home: '7 天內可以提前玩', saved: '你收藏的遊戲 7 天內可以提前玩',
};

/** The reminder at the top of a page: soonest first, each game linking to its page. */
export function createEarlyPlayReminder(root: HTMLElement, { D, title }: { D: CatalogAPI; title: string }) {
  return {
    render(games: CatalogGame[], document: unknown, now = Date.now()) {
      const seen = new Set<number>();
      const items = games.flatMap(game => {
        const play = gameEarlyPlay(document, game, D, now);
        if (!play || !earlySoon(play, now) || seen.has(Number(game.appid))) return [];
        seen.add(Number(game.appid));
        return [{ game, play }];
      }).sort((a, b) => a.play.startsAt - b.play.startsAt);
      root.hidden = !items.length;
      if (!items.length) { root.replaceChildren(); return; }
      const heading = node('h2', 'early-play-title', title);
      heading.id = 'earlyPlayTitle';
      const list = node('ul', 'early-play-list');
      list.append(...items.map(({ game, play }) => {
        const item = node('li', `early-play-item${play.open ? ' is-open' : ''}`);
        const name = (D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name }).name;
        const link = node('a', 'early-play-name', name);
        link.href = D.detailURL(game);
        item.append(link, earlyAfterName(play));
        return item;
      }));
      root.replaceChildren(heading, list,
        node('p', 'early-play-note', '買指定的 Steam 版本，正式上市前就能先玩（Steam 商店的「提前玩」）；主機版沒有這項。'));
    },
  };
}

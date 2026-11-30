import { node } from './dom';
import { earlyAfterName, earlyPlay, earlySoon, steamReleaseAt, storeFacts } from '../detail/store.js';
import type { CatalogAPI, CatalogGame } from './types';

// Steam Advance Access on the catalog pages (2026-11-30, the owner's ask): a
// chip on every card of a Steam game whose edition plays before the launch,
// and at the top of the home page and 我的收藏 the ones opening within a week.
// Read from data/store_facts.json (about 10 KB compressed), the file the game
// page and 開台選題 already read.

export interface EarlyPlayInfo { startsAt: number; releaseAt: number; open: boolean; lead: string; edition: string }

/** A Steam game's Advance Access while a visitor can still use it, else null. */
export function gameEarlyPlay(document: unknown, game: CatalogGame, D: CatalogAPI, now: number): EarlyPlayInfo | null {
  if (!document || game.source === 'nintendo') return null;
  const appid = Number(game.appid);
  if (!Number.isSafeInteger(appid) || appid <= 0) return null;
  const store = storeFacts(document, appid);
  if (!store?.advanceAccess) return null;
  const display = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name, nameEn: game.nameEn };
  // The catalog's own Steam day and time, as the card shows it; Steam's store
  // time when the catalog has none.
  const releaseAt = steamReleaseAt(game) ?? store.release?.at ?? NaN;
  return earlyPlay(store.advanceAccess, releaseAt, [game.name, game.nameEn, display.name, display.nameEn], now);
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

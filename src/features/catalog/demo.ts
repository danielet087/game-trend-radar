import { storeFacts, taipeiDate } from '../detail/store.js';
import { playstationDemo } from '../detail/console-offers.js';
import type { CatalogAPI, CatalogGame } from './types';

// Steam demos on the calendar (2026-12-04, the owner: 「在月曆上標註是TAG上架日期」):
// a Steam game whose free demo is out also sits on the day the demo went up,
// marked Demo in place of the platform, in 月曆, its list and 每日發售; its
// launch keeps its own day. Only until that version's launch day (2026-12-06
// 20:30, the owner: 「正式出了以後 提前玩 跟 DEMO 幫我從月曆上拿掉」). 近期新作 lists
// launches only. Read from data/store_facts.json, which the calendar and the
// day page wait for.

/** `platform`: the store, Steam unless PS5 (2026-12-05); a PS5 demo carries its store page. */
export interface DemoEvent { appid?: number; releasedAt: number; platform?: string; url?: string }

/** A calendar entry that is a demo going up, not a release. */
export const isDemoEvent = (game: CatalogGame) => !!(game as { demo?: DemoEvent }).demo;

/**
 * One more entry per Steam game with a demo, on the Taiwan day the demo went
 * up (not on the launch day itself). The link opens the game page on its
 * listed day. A console game's Steam version gets none, as it gets no Steam
 * calendar day.
 */
export function demoEvents(games: CatalogGame[], document: unknown, D: CatalogAPI,
  today: string = D.todayInTaipei()): CatalogGame[] {
  if (!document) return [];
  // Before the version's own launch day (Taiwan); a game without one keeps its demo.
  const ahead = (game: CatalogGame) => !game.date || today < game.date;
  const seen = new Set<number>();
  const steam = games.flatMap(game => {
    const appid = Number(game.appid);
    if (game.source === 'nintendo' || !(game.releasePlatforms || []).includes('Steam') || seen.has(appid) || !ahead(game)) return [];
    const demo = Number.isSafeInteger(appid) && appid > 0 ? storeFacts(document, appid)?.demo : null;
    if (!demo) return [];
    seen.add(appid);
    const day: string = taipeiDate(demo.releasedAt);
    if (day === game.date) return [];
    const rows = ((game.dateReleases || []) as any[]).filter(row => row?.platform === 'Steam');
    return [{ ...game, key: `${D.gameKey(game)}~demo`, date: day, linkDate: game.date, releasePlatforms: ['Steam'],
      dateReleases: rows, demo: { appid: demo.appid, releasedAt: demo.releasedAt } as DemoEvent } as CatalogGame];
  });
  // The day a free PS5 demo goes up (2026-12-05), from the PS5 release event:
  // a demo the store announces for a later day sits on that day too.
  const consoles = new Set<string>();
  const playstation = games.flatMap(game => {
    const key = String(game.identityKey || game.appid);
    const demo = (game.releasePlatforms || []).includes('PS5') ? (game as any).platformDemos?.PS5 : null;
    if (!demo || consoles.has(key) || !ahead(game)) return [];
    consoles.add(key);
    const day: string = taipeiDate(demo.releasedAt);
    if (day === game.date) return [];
    const rows = ((game.dateReleases || []) as any[]).filter(row => row?.platform === 'PS5');
    return [{ ...game, key: `${D.gameKey(game)}~demo-ps5`, date: day, linkDate: game.date, releasePlatforms: ['PS5'],
      dateReleases: rows, demo: { releasedAt: demo.releasedAt, platform: 'PS5', url: demo.url } as DemoEvent } as CatalogGame];
  });
  return [...steam, ...playstation];
}

/**
 * The platforms whose free demo can be played now, as the game page's 「Demo
 * 試玩」 line names them (2026-12-25, the owner: 「不同平台 也希望在月曆這邊顯示
 * 有試玩可以玩 就不用每個遊戲頁點進去查看」): on any platform's day, and after
 * the launch too. Only Steam's and the Taiwan PlayStation Store's demos are
 * known, so a platform left out is not known to have none.
 */
export function playableDemos(document: unknown, game: CatalogGame, now: number): string[] {
  const appid = Number(game.source === 'nintendo' ? game.steamAppid : game.appid);
  const steam = document && Number.isSafeInteger(appid) && appid > 0 ? storeFacts(document, appid)?.demo : null;
  return [...(steam && steam.releasedAt <= now ? ['Steam'] : []), ...(playstationDemo(game, now) ? ['PS5'] : [])];
}

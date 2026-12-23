// The search's group 「實況追蹤」 (2026-12-23, the owner): the games of 開台選題
// that have a page and are in no list — a Twitch game's Steam version (datasets'
// pageOnly) and a game known only from Twitch and IGDB (twitch_profiles.json).
// Only the search has them: 全部遊戲, the calendar, the rankings and 雷達動態 do not.
import { RadarData } from '../../domain/index.mjs';
import { steamRoute } from '../../domain/collections.mjs';
import { releaseWindowText } from '../../domain/dates.mjs';
import { twitchProfileView } from '../../features/detail/twitch-profile-view.js';
import { planLabel } from '../../features/twitch/plan-label.js';
import { gameRow, type Domain, type FollowedGame, type SearchGame } from './match.ts';
import { fold, wordsOf } from './words.ts';

interface Sources {
  /** The listed games' rows: what 全部遊戲 has is not repeated. */
  games: SearchGame[];
  /** Steam versions of Twitch games (datasets.mjs). */
  pageOnly: any[];
  catalog: unknown;
  references: unknown;
  native: unknown;
  profiles: any;
  /** 開台選題's published list, and its labels for every 我的台. */
  plan: any;
  slots: any;
}

export function followedGames({ games, pageOnly, catalog, references, native, profiles, plan, slots }: Sources): FollowedGame[] {
  const D = RadarData as any, listed = new Set(games.map(game => game.appid).filter(Boolean));
  const undated = (row: SearchGame) => row.date || row.estimate ? row : { ...row, estimate: '日期未定' };
  const steam = pageOnly.filter(game => !listed.has(String(game.appid))).map((game): FollowedGame => {
    const ids: string[] = game.referenceTwitchIds, id = ids.find(value => plan?.games[value]) ?? ids[0];
    const row = gameRow(game, D as Domain, game.date || '');
    return { ...undated(row), url: steamRoute(game), verdict: () => planLabel(id, plan, slots),
      words: wordsOf([...row.words.names, ...game.referenceTwitchTitles]) };
  });
  // The rest have a page of their own only when they have no Steam or console page.
  const paged = new Set([...D.twitchReferencePages(references).keys(), ...D.twitchCatalogPages(catalog).keys()]);
  const consoles = new Set(D.nintendoGames(native).map((game: any) => Number(game.igdbId)));
  const names = new Set(games.flatMap(game => game.words.names));
  const twitch = Object.entries<any>(profiles?.games ?? {}).flatMap(([id, profile]): FollowedGame[] => {
    const view = twitchProfileView(profile, null, id);
    if (!view.hasProfile || paged.has(id) || consoles.has(view.igdbId) || names.has(fold(view.nameEn)) ||
      (Array.isArray(profile.steam_appids) && profile.steam_appids.some((appid: unknown) => listed.has(String(appid))))) return [];
    const { date, precision } = view.release, day = precision === 'day' ? date : '';
    return [undated({ key: `twitch:${id}`, name: view.name, sub: view.nameEn === view.name ? '' : view.nameEn, appid: '',
      url: `./game.html?twitch=${id}`, art: view.art, date: day, ...(day ? { about: true } : date ? { estimate: `預計 ${releaseWindowText(date, precision)}` } : {}),
      // A platform the site has no name for (a browser game) is left out, not called 待確認.
      chips: D.cardPlatformChips({ knownPlatforms: view.platforms }, null).chips.filter((chip: any) => chip.code !== 'unknown')
        .map((chip: any) => ({ label: chip.label, family: chip.family })),
      interest: '', popularity: 0, words: wordsOf([view.name, view.nameEn]),
      verdict: () => planLabel(id, plan, slots) } as FollowedGame) as FollowedGame];
  });
  return [...steam, ...twitch];
}

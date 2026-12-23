// The search's group 「實況追蹤」 (2026-12-23, the owner): the games of 開台選題
// that have a page and are in no list — a Twitch game's Steam version (datasets'
// pageOnly) and a game known only from Twitch and IGDB (twitch_profiles.json).
// Only the search has them: 全部遊戲, the calendar, the rankings and 雷達動態 do not.
import { RadarData } from '../../domain/index.mjs';
import { steamRoute } from '../../domain/collections.mjs';
import { releaseWindowText } from '../../domain/dates.mjs';
import { twitchProfileView } from '../../features/detail/twitch-profile-view.js';
import { LABELS, REGION_NAMES, leadRegion } from '../../features/twitch/fit-words.js';
import { channelKey, readMyChannel } from '../../features/twitch/my-channel.js';
import { tableFit } from '../../features/twitch/plan-file.js';
import { gameRow, normalize, type Domain, type FollowedGame, type SearchGame, type SearchVerdict } from './match.ts';

type Labels = { global: string; zh: string };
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

/**
 * A game's label on today's 開台選題 for 我的台 as it is now: of the region that
 * has the better one, named when the two differ. Null when there is none to
 * show: no hourly record yet, not listed before its launch, or the labels of
 * this 我的台 were not read.
 */
export function verdictOf(id: string, plan: any, slots: any, channel = readMyChannel()): SearchVerdict | null {
  if (!plan) return null;
  if (!plan.games[id]) return { group: 'stopped', text: '已停止記錄' };
  let labels: Labels | undefined = plan.groups[id];
  if (channelKey(channel) !== channelKey(plan.channel)) {
    const fit = tableFit(slots?.today, id, channel);
    labels = fit ? { global: fit.global[0], zh: fit.zh[0] } : undefined;
  }
  if (!labels) return null;
  const region = leadRegion(labels) as keyof Labels, group = labels[region], text = (LABELS as Record<string, string>)[group];
  return text ? { group, text: `${labels.global === labels.zh ? '' : (REGION_NAMES as Labels)[region]}${text}` } : null;
}

export function followedGames({ games, pageOnly, catalog, references, native, profiles, plan, slots }: Sources): FollowedGame[] {
  const D = RadarData as any, listed = new Set(games.map(game => game.appid).filter(Boolean));
  const undated = (row: SearchGame) => row.date || row.estimate ? row : { ...row, estimate: '日期未定' };
  const steam = pageOnly.filter(game => !listed.has(String(game.appid))).map((game): FollowedGame => {
    const ids: string[] = game.referenceTwitchIds, id = ids.find(value => plan?.games[value]) ?? ids[0];
    const row = gameRow(game, D as Domain, game.date || '');
    return { ...undated(row), url: steamRoute(game), verdict: () => verdictOf(id, plan, slots),
      fields: [...new Set([...row.fields, ...game.referenceTwitchTitles.map(normalize)])] };
  });
  // The rest have a page of their own only when they have no Steam or console page.
  const paged = new Set([...D.twitchReferencePages(references).keys(), ...D.twitchCatalogPages(catalog).keys()]);
  const consoles = new Set(D.nintendoGames(native).map((game: any) => Number(game.igdbId)));
  const names = new Set(games.flatMap(game => game.fields));
  const twitch = Object.entries<any>(profiles?.games ?? {}).flatMap(([id, profile]): FollowedGame[] => {
    const view = twitchProfileView(profile, null, id);
    if (!view.hasProfile || paged.has(id) || consoles.has(view.igdbId) || names.has(normalize(view.nameEn)) ||
      (Array.isArray(profile.steam_appids) && profile.steam_appids.some((appid: unknown) => listed.has(String(appid))))) return [];
    const { date, precision } = view.release, day = precision === 'day' ? date : '';
    return [undated({ key: `twitch:${id}`, name: view.name, sub: view.nameEn === view.name ? '' : view.nameEn, appid: '',
      url: `./game.html?twitch=${id}`, art: view.art, date: day, ...(day ? { about: true } : date ? { estimate: `預計 ${releaseWindowText(date, precision)}` } : {}),
      // A platform the site has no name for (a browser game) is left out, not called 待確認.
      chips: D.cardPlatformChips({ knownPlatforms: view.platforms }, null).chips.filter((chip: any) => chip.code !== 'unknown')
        .map((chip: any) => ({ label: chip.label, family: chip.family })),
      interest: '', popularity: 0, fields: [...new Set([view.name, view.nameEn].map(normalize))].filter(Boolean),
      verdict: () => verdictOf(id, plan, slots) } as FollowedGame) as FollowedGame];
  });
  return [...steam, ...twitch];
}

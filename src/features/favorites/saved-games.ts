// What only 我的收藏 needs, read when it opens with something saved: the saved
// games that no list has, and what today's 開台選題 says of one that is out.
import { steamRoute } from '../../domain/collections.mjs';
// Through the facade: taken piece by piece, the domain's code would come to every page in two files.
import { RadarData as D } from '../../domain/index.mjs';
import { setting } from '../../shared/settings.js';
import type { SavedId } from '../../shared/state/favorites';
import type { CatalogDataset, CatalogGame } from '../catalog/types';
import { twitchProfileView, validProfiles } from '../detail/twitch-profile-view.js';
import { planLabel, readPlanLabels } from '../twitch/plan-label.js';

type ReadJSON = (path: string, valid: (value: any) => boolean) => Promise<any>;
export interface TodayLabel { group: string; text: string }
const DAY = 24 * 3600000;

/**
 * Reads what 開台選題 says today: a saved game's label for this device's 我的台 and region. Null for a game that is not
 * followed (any more), and for all of them when the list is more than a day old: the page has no place to say from when.
 */
export async function readTodayLabels(readJSON: ReadJSON): Promise<(game: CatalogGame) => TodayLabel | null> {
  const { plan, slots } = await readPlanLabels(readJSON) as { plan: any; slots: any };
  const kept = setting('region'), view = ['global', 'zh'].includes(kept) ? kept : 'both', followed = new Map<SavedId, string>();
  if (plan && Date.now() - plan.now < DAY)
    for (const [id, game] of Object.entries<any>(plan.games)) for (const own of game.ids ?? []) followed.set(own, id);
  return game => {
    const id = [game.appid, ...(game.savedAliases ?? [])].map(own => followed.get(own)).find(Boolean);
    return id ? planLabel(id, plan, slots, { view }) as TodayLabel | null : null;
  };
}

/** A game known only from Twitch and IGDB as a card's game: IGDB's day, or its window in `estimate`. */
function twitchGame(id: string, profile: unknown): CatalogGame {
  const view = twitchProfileView(profile, null, id), key = `igdb:${view.igdbId}` as const, { date, precision } = view.release;
  return { appid: key, identityKey: key, source: 'twitch', savedAliases: view.savedAliases, page: `./game.html?twitch=${id}`,
    name: view.name, nameEn: view.nameEn, nameTw: '', nameCn: '', date: precision === 'day' ? date : '',
    estimate: date && precision !== 'day' ? `預計 ${D.releaseWindowText(date, precision)}` : '',
    platforms: [], releasePlatforms: [], releases: [], dateReleases: [], knownPlatforms: view.platforms, followers: null,
    art: view.art, artSources: view.artSources, artVariants: view.artVariants };
}

/**
 * The dataset with the games that can be saved from their own page and that no list has: a Twitch game's Steam
 * version (datasets' pageOnly), and one that only Twitch and IGDB know. The rest of the site does not show them.
 */
export async function withUnlisted(data: CatalogDataset, saved: Set<SavedId>, readJSON: ReadJSON): Promise<CatalogDataset> {
  const listed = [...data.games, ...data.recent, ...(data.demoListed ?? [])], appids = new Set(listed.map(game => game.appid));
  const added: CatalogGame[] = data.pageOnly.filter((game: CatalogGame) => !appids.has(game.appid)).map((game: CatalogGame) => ({ ...game, page: steamRoute(game) }));
  const known = new Set([...listed, ...added].flatMap(game => game.savedAliases));
  const missing = new Set([...saved].filter(id => typeof id === 'string' && !known.has(id)));
  if (missing.size) {
    const profiles = await readJSON('./data/twitch_profiles.json', validProfiles).catch(() => null);
    for (const [id, profile] of Object.entries<any>(profiles?.games ?? {})) if (missing.has(`igdb:${profile?.igdb_id}`)) added.push(twitchGame(id, profile));
  }
  return { ...data, games: [...data.games, ...added.filter(game => game.date)], demoListed: [...(data.demoListed ?? []), ...added.filter(game => !game.date)] };
}

// Loaded only when someone opens the site search: the same published files,
// read the same way, as the 全部遊戲 page, so both find the same games; and
// 開台選題's, for the games only it has (followed.ts).
import { RadarStorage } from '../../data/storage.ts';
import { RadarData } from '../../domain/index.mjs';
import { RadarDiscovery } from '../../features/discovery/index.js';
import { catalogCardDate, normalizeCatalog } from '../../features/catalog/boundary.ts';
import { validProfiles } from '../../features/detail/twitch-profile-view.js';
import { channelKey, readMyChannel } from '../../features/twitch/my-channel.js';
import { PLAN_PATH, PLAN_SLOTS_PATH, validPlan, validPlanSlots } from '../../features/twitch/plan-file.js';
import { followedGames } from './followed.ts';
import { buildIndex, type SearchIndex } from './match.ts';

export { popularTags, searchIndex } from './match.ts';

let pending: Promise<SearchIndex> | null = null;

export function loadSearchIndex(): Promise<SearchIndex> {
  pending ??= (async () => {
    // Only the listed Steam games are needed; what the rest adds is left out when it cannot be read.
    const optional = (path: string, valid: (value: any) => boolean): Promise<any> => RadarStorage.readJSON(path, valid).catch(() => null);
    const [sources, native, profiles, [plan, slots]] = await Promise.all([
      RadarStorage.loadSources(),
      Promise.resolve(RadarStorage.loadNintendo()).catch(() => null),
      optional('./data/twitch_profiles.json', validProfiles),
      optional(PLAN_PATH, validPlan).then(async plan => [plan, plan && channelKey(readMyChannel()) !== channelKey(plan.channel)
        ? await optional(PLAN_SLOTS_PATH, value => validPlanSlots(value, plan)) : null]),
    ]);
    const { catalog: official, preview } = sources as any;
    const references = (sources as any).references ?? null;
    const followers = (sources as any).followers ?? null;
    const R = RadarDiscovery as any, D = RadarData as any;
    const { model, viewModel } = normalizeCatalog({ official, preview, native, references, followers } as any, 'all', R);
    if (!viewModel) throw new Error('Search data unavailable');
    const index = buildIndex(viewModel, D, R, D.todayInTaipei(), (game: any) => catalogCardDate(game, D, false, model));
    return { ...index, followed: followedGames({ games: index.games, pageOnly: (viewModel as any).pageOnly,
      catalog: official, references, native, profiles, plan, slots }) };
  })().catch(error => { pending = null; throw error; });
  return pending;
}

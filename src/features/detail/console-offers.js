// A console version's free demo and the edition that plays early (the Taiwan
// PlayStation Store's, from the IGDB backend: offers.mjs), in the shapes the
// Steam ones have (store.js), so the same words and chips serve both.
import { earlyPlay, earlyWindow } from './store.js';

const access = game => game?.platformEarlyAccess?.PS5 || null;

/** The PS5 edition's window whenever it is: { startsAt, releaseAt, lead, edition, platform } or null. */
export function playstationEarlyWindow(game) {
  const found = access(game);
  const span = found ? earlyWindow(found, found.releaseAt, []) : null;
  return span ? { ...span, platform: 'PS5' } : null;
}

/** The PS5 edition while a visitor can still use it: { startsAt, releaseAt, open, lead, edition, platform } or null. */
export function playstationEarlyPlay(game, now) {
  const found = access(game);
  const play = found ? earlyPlay(found, found.releaseAt, [], now) : null;
  return play ? { ...play, platform: 'PS5' } : null;
}

/** The free PS5 demo once it is up: { releasedAt, url, platform } or null. */
export function playstationDemo(game, now) {
  const demo = game?.platformDemos?.PS5;
  return demo && demo.releasedAt <= now ? { releasedAt: demo.releasedAt, url: demo.url, platform: 'PS5' } : null;
}

/** The PS5 version's own release time: its early edition's, else its Taiwan release row's. */
export function playstationReleaseAt(game) {
  const found = access(game);
  if (found) return found.releaseAt;
  const row = (Array.isArray(game?.releases) ? game.releases : []).find(release => release?.platform === 'PS5');
  const at = typeof row?.official_release_time_utc === 'string' ? Date.parse(row.official_release_time_utc) : NaN;
  return Number.isFinite(at) ? at : NaN;
}

// Host move (2026-12-21): github.io's redirect pages send the settings this
// browser saved there (localStorage is per address) in ?radar_carry=. Take in
// each one this address does not have yet, never overwriting, then drop the
// parameter from the address bar. Keep the keys in step with
// scripts/redirect_shell.py. Imported first, before anything reads the storage.
// Only a visit that came from the old address takes settings in (security
// fix 2026-12-21): a link from any other site gets the parameter dropped.
const PARAM = 'radar_carry';
const OLD_ORIGIN = 'https://danielet087.github.io';
const CARRIED = new Set(['game-trend-radar:saved:v1', 'game-trend-radar:my-channel:v1', 'game-trend-radar:compare:v1',
  'game-trend-radar:search:recent:v1', 'game-trend-radar:motion:v2']);

function fromOldAddress(referrer: string): boolean {
  try { return new URL(referrer).origin === OLD_ORIGIN; } catch { return false; }
}

export function carrySettings(location: Location, storage: Storage, history: History, referrer = ''): number {
  const url = new URL(location.href);
  const raw = url.searchParams.get(PARAM);
  if (raw === null) return 0;
  let taken = 0;
  if (fromOldAddress(referrer)) try {
    const carried = JSON.parse(raw);
    if (carried && typeof carried === 'object' && !Array.isArray(carried)) {
      for (const [key, value] of Object.entries(carried)) {
        if (!CARRIED.has(key) || typeof value !== 'string' || storage.getItem(key) !== null) continue;
        storage.setItem(key, value);
        taken++;
      }
    }
  } catch { /* A broken parameter carries nothing. */ }
  url.searchParams.delete(PARAM);
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
  return taken;
}

try { if (typeof window !== 'undefined') carrySettings(window.location, window.localStorage, window.history, document.referrer); } catch { /* Storage blocked. */ }

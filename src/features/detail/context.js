import { RadarData } from '../../domain/index.mjs';
import { RadarStorage } from '../../data/storage.ts';
import { RadarDiscovery } from '../discovery/index.js';

export function parseDetailRoute(search, pathname = '') {
  const query = new URLSearchParams(search);
  // A game's own page (scripts/seo_pages.py) names its Steam AppID or IGDB id in the file name.
  const [, igdb, own] = /\/game-(igdb-)?([1-9][0-9]{0,9})\.html$/.exec(pathname) || [];
  if (own) { for (const key of ['appid', 'igdb', 'twitch']) query.delete(key); query.set(igdb ? 'igdb' : 'appid', own); }
  const positiveId = value => /^[1-9][0-9]{0,9}$/.test(value || '') ? Number(value) : null;
  // Twitch category IDs: a game the radar follows on Twitch without a Steam or console page.
  const twitchId = /^[1-9][0-9]{0,15}$/.test(query.get('twitch') || '') ? query.get('twitch') : null;
  return { appid: positiveId(query.get('appid')), igdbId: positiveId(query.get('igdb')),
    nintendoRoute: query.has('igdb'), requestedDate: query.get('date'),
    twitchId, twitchRoute: query.has('twitch') && !query.has('appid') && !query.has('igdb') };
}

export function createDetailContext(options = {}) {
  const document = options.document || globalThis.document;
  const window = options.window || globalThis.window;
  const D = options.data || RadarData;
  const node = (tag, className = '', text = null) => {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== null) element.textContent = text;
    return element;
  };
  const isNativeConsole = game => game?.source === 'nintendo';
  const number = new Intl.NumberFormat('zh-TW');
  const cleanup = [];
  const on = (target, event, callback) => {
    target.addEventListener(event, callback);
    cleanup.push(() => target.removeEventListener(event, callback));
  };
  return {
    document, window, location: options.location || window.location, node, on,
    $: id => document.getElementById(id), D, R: options.discovery || RadarDiscovery,
    storage: options.storage || RadarStorage, number, isNativeConsole,
    today: options.today || D.todayInTaipei(),
    // The page's clock (tests pin it): countdowns and early play are read against it.
    ...(typeof options.now === 'function' ? { now: options.now } : {}),
    enhancements: options.enhancements || window.RadarEnhancements,
    motion: options.motion || window.RadarMotion,
    ...parseDetailRoute((options.location || window.location).search, (options.location || window.location).pathname),
    interestText: game => isNativeConsole(game)
      ? game.popularityBasis === 'igdb_popscore' ? D.consoleInterest(game).text
        : Number.isSafeInteger(game.hypes) ? `IGDB hypes ${number.format(game.hypes)}` : 'IGDB hypes 未知'
      : Number.isFinite(game.followers) ? `${number.format(game.followers)} 人關注` : 'Followers 未取得 · 收錄依據 Twitch',
    detailURL: game => D.detailURL(game),
    state: { currentGame: null, candidates: [], knownGames: [], tagsExpanded: false,
      selectedTag: '', recommendationsReady: false },
    dispose() { cleanup.splice(0).forEach(dispose => dispose()); },
  };
}

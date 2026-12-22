// The games that get a page of their own (scripts/seo_pages.py): every game the
// site's lists show, with the names, days and description its game page shows,
// by the site's own rules.
//
// usage: node scripts/seo_games.mjs DATA_DIR OUT_FILE
//   DATA_DIR is laid out like the site's ./data/. A game with a Steam version is
//   "<appid>", a console game without one "igdb-<IGDB id>".
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { RadarData as D } from '../src/domain/index.mjs';
import { releaseStateText } from '../src/domain/release-display.mjs';
import { chooseDescription } from '../src/domain/descriptions.mjs';
import { directoryReader } from './build_twitch_plan.mjs';

export function seoGames(read, today = D.todayInTaipei()) {
  const catalog = read('catalog.json');
  const optional = name => read(name, true);
  const data = D.datasets(catalog, optional('steam_preview.json'), optional('nintendo_upcoming.json'),
    optional('steam_references.json'), optional('followers.json'));
  // A listed game Steam has since delayed keeps its page (detail/load.js).
  const delayed = catalog.games.map(raw => D.normalizeDelayed(raw, today)).filter(Boolean);
  const pages = new Map();
  for (const game of [...data.games, ...data.recent, ...data.demoListed, ...delayed]) {
    const console = game.source === 'nintendo';
    const id = console ? `igdb-${game.igdbId}` : String(game.appid);
    if (pages.has(id)) continue;
    const own = console ? null : optional(`games/${game.appid}.json`); // catalog.json leaves descriptions out.
    const text = chooseDescription(game, own);
    pages.set(id, {
      id, name: game.name, name_en: game.nameEn || '',
      description: text.description, language: text.descriptionLanguage === 'zh-TW' ? 'zh-Hant' : 'en',
      image: game.art || '',
      store_url: console ? game.link || '' : `https://store.steampowered.com/app/${game.appid}/`,
      store_label: console ? game.linkLabel || '商店頁' : 'Steam 商店頁',
      releases: D.platformFirstReleases(game).map(({ platform, row, listed }) => ({
        platform: platform === 'Steam' ? 'PC（Steam）' : D.platformFullNames[platform] || platform,
        date: row?.date || '', basis: row ? D.dayEvidence([row])?.label || '台灣時間' : '',
        note: row ? '' : releaseStateText[listed ? 'undated' : 'unlisted'],
      })),
    });
  }
  return [...pages.values()];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dir, out] = process.argv.slice(2);
  if (!dir || !out) { console.error('usage: node scripts/seo_games.mjs DATA_DIR OUT_FILE'); process.exit(2); }
  const games = seoGames(directoryReader(dir));
  writeFileSync(out, JSON.stringify(games));
  console.log(`Games for pages: ${games.length} (${games.filter(game => game.id.startsWith('igdb-')).length} console only)`);
}

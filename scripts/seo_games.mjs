// The games that get a page of their own (scripts/seo_pages.py): every game the
// site's lists show, with the names, days and description its game page shows,
// by the site's own rules, and what a search result says of it: `topic` in the
// title, `facts` before the description.
//
// usage: node scripts/seo_games.mjs DATA_DIR OUT_FILE
//   DATA_DIR is laid out like the site's ./data/. A game with a Steam version is
//   "<appid>", a console game without one "igdb-<IGDB id>".
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { RadarData as D } from '../src/domain/index.mjs';
import { releaseWindowText } from '../src/domain/dates.mjs';
import { releaseStateText } from '../src/domain/release-display.mjs';
import { chooseDescription } from '../src/domain/descriptions.mjs';
import { storeFacts } from '../src/features/detail/store.js';
import { directoryReader } from './build_twitch_plan.mjs';

const names = versions => versions.map(version => version.platform).join('、');
const dayText = date => date.split('-').map(Number).join('/');
const fullDay = date => `${dayText(date)}（${'日一二三四五六'[new Date(`${date}T12:00:00Z`).getUTCDay()]}）`;
/** The versions of one day (or one clock time) together, earliest first. */
function together(versions, key) {
  const groups = new Map();
  for (const version of versions.toSorted((a, b) => key(a).localeCompare(key(b)))) groups.set(key(version), [...groups.get(key(version)) || [], version]);
  return [...groups.values()];
}

/** A day still to come. Only a store's own time is said (releaseClock); the other versions say their day. */
function comingWords(versions, first) {
  const day = fullDay(versions[0].row.date), times = together(versions.filter(version => version.clock), version => version.clock.time);
  const words = times.length > 1 ? [`${day}解鎖：${times.map(group => `${names(group)} ${group[0].clock.time}`).join('、')}`]
    : times.map(group => first ? `${day}${group[0].clock.time} 解鎖（${names(group)}）` : `${names(group)} ${day}${group[0].clock.time} 解鎖`);
  for (const group of together(versions.filter(version => !version.clock), version => version.unsure)) {
    const { unsure } = group[0];
    words.push(words.length ? `${names(group)} 同一天${unsure && `（${unsure}）`}`
      : first ? `${day}發售（${names(group)}${unsure && `，${unsure}`}）${unsure ? '' : '，幾點解鎖還沒公布'}` : `${names(group)} ${day}發售${unsure && `（${unsure}）`}`);
  }
  return `${first && versions.some(version => !version.unsure) ? '台灣時間 ' : ''}${words.join('，')}`;
}

function releaseWords(game, versions) {
  if (game.delayed) {
    const later = releaseWindowText(game.delayed.to, game.delayed.precision);
    return `延期${later === '日期未定' ? '，新的日期未定' : `到 ${later}`}（Steam，原定 ${dayText(game.delayed.from)}）`;
  }
  const days = (...states) => together(versions.filter(version => states.includes(version.state)), version => version.row.date);
  const out = days('released').reverse(), undated = versions.filter(version => version.state === 'undated');
  // The day the title promises a time for comes first.
  const coming = days('today', 'upcoming').toSorted((a, b) => b.some(version => version.clock) - a.some(version => version.clock));
  if (!coming.length && !out.length && game.demoListing)
    return `${game.demoListing.end ? `預計 ${D.estimateText(game.demoListing)}發售` : '發售日未定'}（Steam），現在有免費試玩`;
  return [
    ...coming.map((group, index) => comingWords(group, !index)),
    !out.length ? '' : coming.length ? `${names(out.flat())} 已發售` : `${dayText(out[0][0].row.date)} 已發售（${names(out[0])}）`,
    coming.length ? '' : out.slice(1).map(group => `${names(group)} ${dayText(group[0].row.date)}`).join('，'),
    undated.length ? `${names(undated)} 日期未定` : '',
  ].filter(Boolean).join('；');
}

/** From each version's own list of languages; '' while none is known. */
function languageWords(game, versions) {
  const known = versions.map(({ platform }) => ({ platform, has: (platform === 'Steam' ? game.languages : game.platformLanguages?.[platform]?.languages) || {} }));
  const kinds = [
    ['支援繁體中文', has => has.tchinese === true],
    ['有簡體中文，沒有繁體中文', has => has.schinese === true && has.tchinese === false],
    ['支援中文（繁體或簡體待確認）', has => has.chinese === true || has.schinese === true],
    ['沒有中文，支援英文', has => has.tchinese === false && has.schinese === false && has.english === true],
    ['沒有中文', has => has.tchinese === false && has.schinese === false],
  ];
  for (const [words, test] of kinds) {
    const where = known.filter(version => test(version.has));
    if (where.length) return `${words}${where.length < known.length ? `（${names(where)}）` : ''}`;
  }
  return '';
}

/**
 * The owner, 2026-12-23: a game's title and description say its Taiwan unlock time and whether it
 * has Chinese. The title names no day: a search engine reads a page again days later, and by then
 * the day may have moved.
 */
export function searchWords(game, today) {
  const all = D.platformFirstReleases(game).map(({ platform, row, listed }) => {
    const evidence = row && D.releaseEvidence(row);
    return { platform, row, state: row ? D.releaseState(row.date, today) : listed ? 'undated' : 'unlisted',
      clock: row && D.releaseClock(row), unsure: evidence && !evidence.taiwan ? evidence.badge : '' };
  });
  const listed = all.filter(version => version.state !== 'unlisted'), versions = listed.length ? listed : all;
  const language = languageWords(game, versions);
  return {
    topic: versions.some(version => version.clock && version.state !== 'released') ? '發售日・台灣解鎖時間' : `發售日・${language ? '有沒有中文' : '平台'}`,
    facts: [releaseWords(game, versions), language].filter(Boolean).map(words => `${words}。`).join(''),
  };
}

export function seoGames(read, today = D.todayInTaipei()) {
  const catalog = read('catalog.json');
  const optional = name => read(name, true);
  const data = D.datasets(catalog, optional('steam_preview.json'), optional('nintendo_upcoming.json'),
    optional('steam_references.json'), optional('followers.json'));
  // A listed game Steam has since delayed keeps its page (detail/load.js).
  const store = optional('store_facts.json');
  const delayed = catalog.games.map(raw => D.normalizeDelayed(raw, today)).filter(Boolean).map(game => {
    const steam = storeFacts(store, game.appid)?.release;
    return steam && D.todayInTaipei(new Date(steam.at)) === game.delayed.to ? { ...game, delayed: { ...game.delayed, precision: steam.precision } } : game;
  });
  const pages = new Map();
  for (const game of [...data.games, ...data.recent, ...data.demoListed, ...delayed]) {
    const console = game.source === 'nintendo';
    const id = console ? `igdb-${game.igdbId}` : String(game.appid);
    if (pages.has(id)) continue;
    const own = console ? null : optional(`games/${game.appid}.json`); // catalog.json leaves descriptions out.
    const text = chooseDescription(game, own);
    pages.set(id, {
      id, name: game.name, name_en: game.nameEn || '', ...searchWords(game, today),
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

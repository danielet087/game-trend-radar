// Merge only verified product identities while preserving independent platform releases.
import { validDate } from './dates.mjs';
import { nativePlatformOrder } from './constants.mjs';
import { normalizeKnownPlatforms } from './platforms.mjs';
import { unknownMultiplayer, mergeMultiplayerEvidence } from './multiplayer.mjs';
import { platformLanguageSupport } from './languages.mjs';
import { unique } from './collections.mjs';
import { chooseDescription } from './descriptions.mjs';

export function uniqueReleases(releases) {
  const result = new Map();
  for (const release of releases) {
    if (!release || !validDate(release.date) || release.precision !== "day" ||
      !["Steam", ...nativePlatformOrder].includes(release.platform)) continue;
    const key = `${release.platform}:${release.date}:${release.region || ""}`;
    if (!result.has(key)) result.set(key, release);
  }
  return [...result.values()].sort((a, b) => a.date.localeCompare(b.date) ||
    ["Steam", ...nativePlatformOrder].indexOf(a.platform) - ["Steam", ...nativePlatformOrder].indexOf(b.platform));
}

/**
 * A console game whose versions its stores all list without a day, with this Steam
 * version (native.mjs pages): kept on the Steam game as pageVersions, for its page
 * only; the lists and the calendar never show them (2026-12-06, the owner:
 * 「PS5版月曆不出現 只出現在遊戲頁那邊」; Warhammer 40,000: Dark Heresy).
 */
export function attachPageVersions(rows, pages) {
  if (!pages?.length) return rows;
  const byApp = new Map();
  for (const page of pages) byApp.set(page.steamAppid, [...(byApp.get(page.steamAppid) || []), page]);
  return rows.map(game => {
    const found = game && game.source !== "nintendo" ? byApp.get(game.appid) : null;
    // One console game for the Steam game, with versions the game does not have yet.
    if (found?.length !== 1 || found[0].platforms.some(code => game.platforms?.includes(code)) ||
      (game.steamReference && !game.referenceIgdbIds?.includes(found[0].igdbId))) return game;
    return { ...game, pageVersions: found[0] };
  });
}

/** The game as its page shows it: with its pageVersions (日期未定, or out before the calendar) among its versions. */
export function withPageVersions(game) {
  const page = game?.pageVersions;
  const codes = (page?.platforms || []).filter(code => !game.platforms?.includes(code));
  if (!codes.length) return game;
  const platforms = ["Steam", ...nativePlatformOrder].filter(code => game.platforms?.includes(code) || codes.includes(code));
  const add = field => ({ ...(game[field] || {}),
    ...Object.fromEntries(codes.flatMap(code => page[field]?.[code] ? [[code, page[field][code]]] : [])) });
  return {
    ...game, platforms, hasNativePlatforms: true, hasPlayStation: !!game.hasPlayStation || codes.includes("PS5"),
    undatedPlatforms: [...new Set([...(game.undatedPlatforms || []), ...codes.filter(code => page.undatedPlatforms?.includes(code))])],
    earlierReleases: [...(game.earlierReleases || []), ...(page.earlierReleases || []).filter(release => codes.includes(release.platform))],
    platformLinks: add("platformLinks"), platformPrices: add("platformPrices"), platformDemos: add("platformDemos"),
    platformEarlyAccess: add("platformEarlyAccess"), platformLanguages: add("platformLanguages"),
    platformEditions: add("platformEditions"), platformMultiplayer: add("platformMultiplayer"),
    exchangeRates: Object.keys(game.exchangeRates || {}).length ? game.exchangeRates : page.exchangeRates || {},
    knownPlatforms: normalizeKnownPlatforms([...(game.knownPlatforms || []), ...(page.knownPlatforms || [])]),
    platformBadges: [...(game.platformBadges || []).filter(badge => badge.status !== "multi"),
      ...codes.map(code => ({ label: code, status: code === "PS5" ? "playstation" : "nintendo",
        title: `已確認的原生版本平台：${platforms.join("／")}` }))],
  };
}

export function mergePlatformGames(steamRows, nintendoRows, steamReference = steamRows) {
  const steamByID = new Map(steamReference.map(game => [game.appid, game]));
  const groups = new Map();
  const unmatched = [];
  for (const game of nintendoRows) {
    const steam = game.steamAppid ? steamByID.get(game.steamAppid) : null;
    // A Steam reference names the console games it was checked against.
    if (!steam || (steam.steamReference && !steam.referenceIgdbIds?.includes(game.igdbId))) {
      unmatched.push(game);
      continue;
    }
    if (!groups.has(game.steamAppid)) groups.set(game.steamAppid, []);
    groups.get(game.steamAppid).push(game);
  }
  const result = steamRows.filter(game => !groups.has(game.appid));
  for (const [appid, rows] of groups) {
    const steam = steamByID.get(appid);
    const nintendo = rows[0];
    const igdbIds = [...new Set(rows.map(game => game.igdbId))];
    const platforms = ["Steam", ...nativePlatformOrder.filter(code => rows.some(game => game.platforms.includes(code)))];
    const releases = uniqueReleases([...steam.releases, ...rows.flatMap(game => game.releases)]);
    // An event belongs to this dataset only if that date was admitted here.
    // The complete release list may also retain an older Steam version.
    const dates = [...new Set([...steamRows.filter(game => game.appid === appid), ...rows]
      .map(game => game.date))].sort();
    const translated = !/[\u3400-\u9fff]/.test(steam.name) && /[\u3400-\u9fff]/.test(nintendo.name);
    // A Steam product titled with an edition or subtitle ("KINGDOM HEARTS III +
    // Re Mind (DLC)") does not rename the game; its Store title stays on the Steam row.
    const productTitle = steam.steamReference === true && steam.referenceTitleMatch !== "exact" &&
      !/[\u3400-\u9fff]/.test(steam.name);
    const platformSources = [...rows, ...(steam.knownPlatforms?.length ? [steam] : [])];
    const completeness = platformSources.map(row => row.platformDataComplete);
    const signatures = platformSources.map(row => JSON.stringify((row.knownPlatforms || []).map(platform => platform.id).sort((a, b) => a - b)));
    const platformDataComplete = completeness.every(value => value === true) && signatures.every(value => value === signatures[0])
      ? true : completeness.every(value => value === false) ? false : null;
    const metadata = {
      ...steam,
      ...chooseDescription(steam, ...rows),
      ...(translated || productTitle ? { name: nintendo.name, nameTw: nintendo.nameTw, nameCn: nintendo.nameCn } : {}),
      ...(productTitle ? { nameEn: nintendo.nameEn } : {}),
      nameOriginalTw: steam.nameOriginalTw || nintendo.nameOriginalTw,
      nameOriginalCn: steam.nameOriginalCn || nintendo.nameOriginalCn,
      nameSearchAliases: [...new Set([steam, ...rows].flatMap(game => [
        game.name, game.nameEn, game.nameTw, game.nameCn, game.nameOriginalTw, game.nameOriginalCn,
        ...(Array.isArray(game.nameSearchAliases) ? game.nameSearchAliases : []),
      ]).filter(Boolean))],
      igdbId: igdbIds[0], igdbIds, hasNintendo: true, hasNativePlatforms: true,
      hasPlayStation: platforms.includes("PS5"), sourceProvider: "Steam／IGDB", multiPlatform: true,
      identityKey: `steam:${appid}`, steamAppid: appid, steamLink: steam.link,
      savedAliases: [...new Set([...steam.savedAliases, ...igdbIds.map(id => `igdb:${id}`)])],
      nintendoLink: nintendo.link, nintendoLinkLabel: nintendo.linkLabel,
      // The game's IGDB page, for a platform without a store page (2026-12-06, 平台版本).
      igdbLink: rows.map(row => row.igdbLink).find(Boolean) || "",
      platformLinks: Object.fromEntries(nativePlatformOrder.flatMap(code => {
        const links = rows.map(row => row.platformLinks?.[code]).filter(Boolean);
        return links.length && links.every(link => link.url === links[0].url) ? [[code, links[0]]] : [];
      })),
      platformPrices: Object.fromEntries(nativePlatformOrder.flatMap(code => {
        const prices = rows.map(row => row.platformPrices?.[code]).filter(Boolean);
        return prices.length && prices.every(price => JSON.stringify(price) === JSON.stringify(prices[0])) ? [[code, prices[0]]] : [];
      })),
      exchangeRates: nintendo.exchangeRates || {},
      // A console version's demo and early edition, when its rows agree (offers.mjs).
      ...Object.fromEntries(['platformDemos', 'platformEarlyAccess'].map(field => [field,
        Object.fromEntries(nativePlatformOrder.flatMap(code => {
          const values = rows.map(row => row[field]?.[code]).filter(Boolean);
          return values.length && values.every(value => JSON.stringify(value) === JSON.stringify(values[0])) ? [[code, values[0]]] : [];
        }))])),
      hypes: nintendo.hypes, popularityBasis: nintendo.popularityBasis, popscoreTop: nintendo.popscoreTop,
      consoleUpdated: nintendo.updated || null,
      platforms, releases,
      // Each console version out before the calendar, when its rows agree (native.mjs).
      earlierReleases: nativePlatformOrder.flatMap(code => {
        const found = rows.map(row => (row.earlierReleases || []).find(release => release.platform === code)).filter(Boolean);
        return found.length && !releases.some(release => release.platform === code) &&
          found.every(release => JSON.stringify(release) === JSON.stringify(found[0])) ? [found[0]] : [];
      }),
      // A version its store lists without a day (native.mjs), when no row dates it.
      undatedPlatforms: nativePlatformOrder.filter(code => rows.some(row => row.undatedPlatforms?.includes(code)) &&
        !releases.some(release => release.platform === code) &&
        !rows.some(row => (row.earlierReleases || []).some(release => release.platform === code))),
      platformMultiplayer: Object.fromEntries(platforms.map(code => [code,
        code === "Steam" ? steam.platformMultiplayer?.Steam || unknownMultiplayer("Steam")
          : mergeMultiplayerEvidence(rows.filter(row => row.platforms.includes(code)), code)])),
      platformLanguages: Object.fromEntries(platforms.filter(code => code !== "Steam").map(code => {
        const sources = rows.map(row => row.platformLanguages?.[code]).filter(Boolean);
        return [code, sources.length && sources.every(source => JSON.stringify(source) === JSON.stringify(sources[0]))
          ? sources[0] : platformLanguageSupport(null, code)];
      })),
      platformEditions: Object.fromEntries([
        ...(productTitle && steam.nameEn ? [["Steam", { label: "", title: steam.nameEn, source_url: steam.link }]] : []),
        ...platforms.filter(code => code !== "Steam").flatMap(code => {
          const versions = rows.filter(row => row.platforms.includes(code));
          const editions = versions.map(row => row.platformEditions?.[code]);
          return editions.length && editions[0] && editions.every(edition =>
            edition && JSON.stringify(edition) === JSON.stringify(editions[0])) ? [[code, editions[0]]] : [];
        }),
      ]),
      platformLabel: platforms.join("／") + "・多平台",
      platformBadges: [
        ...platforms.map(code => ({ label: code,
          status: code === "Steam" ? "steam" : code === "PS5" ? "playstation" : "nintendo",
          title: `已確認的原生版本平台：${platforms.join("／")}` })),
        { label: "多平台", status: "multi", title: `同一款遊戲的 ${platforms.join("／")} 原生版本；各平台保留自己的發售日` },
      ],
      exclusivity: { status: "multi_platform" },
      knownPlatforms: normalizeKnownPlatforms([...(steam.knownPlatforms || []), ...rows.flatMap(row => row.knownPlatforms || [])]),
      platformDataComplete,
    };
    for (const date of dates) {
      const dateReleases = releases.filter(release => release.date === date);
      const releasePlatforms = platforms.filter(code => dateReleases.some(release => release.platform === code));
      result.push({
        ...metadata, key: `steam:${appid}@${date}`, date, dateReleases, releasePlatforms,
        platformShort: releasePlatforms.join("／"),
        dateRegion: dateReleases[0]?.region || "",
        dateSource: dateReleases[0]?.source || "IGDB",
      });
    }
  }
  return unique([...result, ...unmatched]);
}

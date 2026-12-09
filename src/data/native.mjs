// Native console public-record adapter for NS, NS2 and PS5.
import { decimalID, nintendoSteamIdentity } from '../domain/identity.mjs';
import { nativePlatformIDs, nativePlatformOrder } from '../domain/constants.mjs';
import { validDate } from '../domain/dates.mjs';
import { platformLanguageSupport, nintendoCardLanguages } from '../domain/languages.mjs';
import { platformEdition } from '../domain/editions.mjs';
import { nintendoURL, platformURL, storeLabel } from '../domain/storefronts.mjs';
import { consolePrices, exchangeRates } from '../domain/prices.mjs';
import { consoleDemos, consoleEarlyAccesses } from '../domain/offers.mjs';
import { normalizeKnownPlatforms, knownPlatformCompleteness } from '../domain/platforms.mjs';
import { nativeMultiplayer } from '../domain/multiplayer.mjs';
import { nintendoInTaipei, nintendoReleaseAudited } from '../domain/release-audit.mjs';
import { unique } from '../domain/collections.mjs';
import { descriptionRecord } from '../domain/descriptions.mjs';
import { popscoreTop } from '../domain/interest.mjs';
import { consoleProfile } from '../domain/console-profile.mjs';
import { unwrapTitle } from '../domain/names.mjs';

// The Taiwan store whose page says a version has no day yet (undated_releases).
const UNDATED_SOURCES = { PS5: "PlayStation Store 台灣", NS: "任天堂台灣官網", NS2: "任天堂台灣官網" };

export function nintendoGames(payload) {
  return consoleData(payload).games;
}

/**
 * The console games (games), and the games whose console versions their stores
 * all list without a day but that have a Steam version (pages, from the backend's
 * undated_games): those versions show on the Steam game's page only, never in the
 * lists or the calendar (2026-12-06, the owner: 「PS5版月曆不出現 只出現在遊戲頁那邊」).
 * So do a listed game's versions when none has a calendar day, only one from
 * before the calendar (a game listed at the owner's request, 2026-12-08: The
 * Witcher 3: Wild Hunt Remastered's PS5 and NS2 versions, out 2026-09-29).
 */
export function consoleData(payload) {
  if (!payload || payload.schema_version !== 1 || !Array.isArray(payload.games)) return { games: [], pages: [] };
  const games = [], pages = [];
  // The day's exchange rates for the HK$ and yen prices (one set for every game).
  const rates = exchangeRates(payload.exchange_rates);
  const undated = Array.isArray(payload.undated_games) ? payload.undated_games : [];
  for (const [raw, pageOnly] of [...payload.games.map(raw => [raw, false]), ...undated.map(raw => [raw, true])]) {
    const id = decimalID(raw?.igdb_id);
    if (!id || !Number.isSafeInteger(Number(id)) || raw.id !== `igdb:${id}` || raw.sexual_content_screened !== true ||
      !Array.isArray(raw.platforms) || !Array.isArray(raw.releases)) continue;
    const platforms = nativePlatformOrder.filter(code => raw.platforms.some(platform =>
      platform?.code === code && Number(platform.id) === nativePlatformIDs[code]));
    if (!platforms.length) continue;
    // IGDB hypes ≥ 30 admits any console game; NS/NS2 games may instead rank
    // in the top 20% of IGDB PopScore (page visits or Want to Play).
    const byHypes = Number.isSafeInteger(raw.hypes) && raw.hypes >= 30;
    const byPopscore = !byHypes && raw.popularity_basis === 'igdb_popscore' &&
      platforms.some(code => code === 'NS' || code === 'NS2') &&
      (raw.hypes === null || (Number.isSafeInteger(raw.hypes) && raw.hypes >= 0));
    // A game the owner asked for (2026-12-07, the 34 Twitch games' 7 console games
    // and Exterminauts): listed whatever its interest; the backend says so.
    const byRequest = !byHypes && !byPopscore && raw.popularity_basis === 'owner_request' &&
      raw.listed_on_request === true && (raw.hypes === null || (Number.isSafeInteger(raw.hypes) && raw.hypes >= 0));
    if (!byHypes && !byPopscore && !byRequest) continue;
    const platformLanguages = Object.fromEntries(platforms.map(code =>
      [code, platformLanguageSupport(raw.platform_language_support?.[code], code)]));
    const platformEditions = Object.fromEntries(platforms.flatMap(code => {
      const edition = platformEdition(raw.platform_editions?.[code], code);
      return edition ? [[code, edition]] : [];
    }));
    const nameEn = String(raw.name_en || raw.name || "").trim();
    const nameTw = String(raw.name_zh_tw_traditional || raw.name_zh_tw || "").trim();
    const nameCn = String(raw.name_zh_cn_traditional || "").trim();
    const wrapped = String(raw.display_name || nameTw || nameCn || raw.name_en_traditional || nameEn || `IGDB ${id}`).trim();
    const name = unwrapTitle(wrapped);
    const steamAppid = nintendoSteamIdentity(raw);
    const grouped = new Map();
    // Nintendo Japan's day in Taiwan time, the day before at 23:00 (japanInTaipei, 2026-12-06), and a
    // Taiwan or Hong Kong day at Japan's 00:00 when Japan lists it too (officialInJapanTime, 2026-12-08).
    const admittedReleases = raw.releases.filter(release => release?.precision === "day" &&
      validDate(release.date) && platforms.includes(release.platform) && nintendoReleaseAudited(release)).map(nintendoInTaipei);
    const officialPriority = release => ["igdb_timestamp_taipei", "igdb_calendar_day"].includes(release.date_basis) ? 3
      : release.timezone_status === "taiwan_official_date" ? 2
      : ["hong_kong_official_date", "japan_official_taipei_time"].includes(release.timezone_status) ? 1 : 0;
    for (const release of admittedReleases) {
      if (admittedReleases.some(other => other.platform === release.platform &&
        officialPriority(other) > officialPriority(release))) continue;
      if (!grouped.has(release.date)) grouped.set(release.date, []);
      const rows = grouped.get(release.date);
      if (!rows.some(row => row.platform === release.platform && row.region === release.region)) rows.push(release);
    }
    // A version out before the calendar's first day: the game page says when,
    // the calendar never shows it (earlier_releases, 2026-12-05: Coral Island's PS5 version).
    const earlierReleases = (Array.isArray(raw.earlier_releases) ? raw.earlier_releases : []).filter(release =>
      release?.precision === "day" && validDate(release.date) && platforms.includes(release.platform) &&
      !admittedReleases.some(other => other.platform === release.platform) && nintendoReleaseAudited(release)).map(nintendoInTaipei);
    // A version its Taiwan store page lists without a day: 日期未定, never IGDB's day.
    // PS5 on the Taiwan PlayStation Store (2026-12-06, the owner: 「PS商店頁 沒寫日期
    // 那就是日期未定」); NS/NS2 under Nintendo Taiwan's 發售日未定 (2026-12-07: 「如果有
    // 主機頁 但主機頁沒有 公布日期 就表示日期未定」).
    const undatedMarks = (Array.isArray(raw.undated_releases) ? raw.undated_releases : []).filter(release =>
      platforms.includes(release?.platform) && release.source === "official_registry" &&
      release.region === "taiwan" && release.official_source_name === UNDATED_SOURCES[release.platform] &&
      !!platformURL(release.official_source_url, release.platform) &&
      ![...admittedReleases, ...earlierReleases].some(other => other.platform === release.platform));
    const undatedPlatforms = nativePlatformOrder.filter(code => undatedMarks.some(release => release.platform === code));
    const platformLinks = Object.fromEntries(platforms.flatMap(code => {
      const url = platformURL(raw.platform_urls?.[code] ||
        (code === "PS5" ? raw.playstation_url : raw.nintendo_url), code);
      return url ? [[code, { url, label: storeLabel(url, code) }]] : [];
    }));
    if (pageOnly || !grouped.size) {
      // Only versions without a day (undated_games), or a listed game's versions out
      // before the calendar or without a day, of a game with a Steam version.
      const codes = nativePlatformOrder.filter(code => undatedPlatforms.includes(code) ||
        (!pageOnly && earlierReleases.some(release => release.platform === code)));
      if (steamAppid && codes.length && !grouped.size && (pageOnly ? !earlierReleases.length : earlierReleases.length)) {
        const only = record => Object.fromEntries(codes.flatMap(code => record?.[code] ? [[code, record[code]]] : []));
        pages.push({ igdbId: Number(id), steamAppid, platforms: codes, undatedPlatforms,
          earlierReleases: pageOnly ? [] : earlierReleases,
          platformLinks: only(platformLinks), platformPrices: consolePrices(raw, codes), exchangeRates: rates,
          platformDemos: consoleDemos(raw, codes), platformEarlyAccess: consoleEarlyAccesses(raw, codes),
          platformLanguages: only(platformLanguages), platformEditions: only(platformEditions),
          platformMultiplayer: nativeMultiplayer(raw, codes), knownPlatforms: normalizeKnownPlatforms(raw.known_platforms) });
      }
      continue;
    }
    for (const [date, releases] of grouped) {
      const releasePlatforms = platforms.filter(code => releases.some(release => release.platform === code));
      const exclusive = raw.exclusivity || {};
      const knownPlatforms = normalizeKnownPlatforms(raw.known_platforms);
      const soleKnown = knownPlatforms.length === 1 &&
        Number(knownPlatforms[0]?.id) === nativePlatformIDs[platforms[0]];
      const otherPlatforms = knownPlatforms.some(platform => !platforms.some(code =>
        nativePlatformIDs[code] === Number(platform?.id)));
      const exclusiveURL = platformURL(exclusive.url, platforms[0]);
      const confirmed = !steamAppid && exclusive.status === "confirmed" && platforms.length === 1 &&
        soleKnown && raw.platform_data_complete === true && exclusive.platform === platforms[0] &&
        !!exclusiveURL && !new URL(exclusiveURL).hostname.endsWith("igdb.com");
      const listed = !steamAppid && !confirmed && exclusive.status === "listed_only" && platforms.length === 1 &&
        soleKnown && raw.platform_data_complete === true && exclusive.platform === platforms[0];
      const platformShort = confirmed ? `${platforms[0]}獨佔` : releasePlatforms.join("／");
      const multiPlatform = !!steamAppid || otherPlatforms || platforms.length > 1;
      const platformLabel = confirmed ? `${platforms[0]} 獨佔` : listed
        ? `${platforms[0]}（目前僅此平台）` : platforms.join("／") + (multiPlatform ? "・多平台" : "");
      const platformTitle = confirmed ? `官方確認 ${platforms[0]} 獨佔；原生版本平台`
        : listed ? `IGDB 目前僅列 ${platforms[0]}；尚未視為官方獨佔確認`
        : `原生版本平台：${platforms.join("／")}${steamAppid ? "；另有已對應的 Steam 版本" : otherPlatforms ? "；另有其他平台" : ""}；向下相容不視為另一平台版本`;
      const art = nintendoURL(raw.cover_image, "image");
      const igdbLink = nintendoURL(raw.url);
      const profile = consoleProfile(raw);
      const eventLink = releasePlatforms.map(code => platformLinks[code]).find(Boolean);
      const link = eventLink?.url || igdbLink || "https://www.igdb.com/";
      games.push({
        appid: `igdb:${id}`, key: `igdb:${id}@${date}`, igdbId: Number(id), source: "nintendo",
        igdbIds: [Number(id)], identityKey: steamAppid ? `steam:${steamAppid}` : `igdb:${id}`,
        savedAliases: [`igdb:${id}`, ...(steamAppid ? [steamAppid] : [])],
        steamAppid, steamLink: steamAppid ? `https://store.steampowered.com/app/${steamAppid}/` : "",
        hasNintendo: true, hasNativePlatforms: true, hasPlayStation: platforms.includes("PS5"),
        sourceProvider: "IGDB", platformLinks, platformPrices: consolePrices(raw, platforms), exchangeRates: rates,
        platformDemos: consoleDemos(raw, platforms), platformEarlyAccess: consoleEarlyAccesses(raw, platforms),
        multiPlatform, knownPlatforms, platformDataComplete: knownPlatformCompleteness(raw),
        name, nameEn, nameTw, nameCn, nameOriginalTw: raw.name_zh_tw || "", nameOriginalCn: raw.name_zh_cn || "",
        nameSearchAliases: [...new Set([...(wrapped !== name ? [wrapped] : []),
          ...Object.values(platformEditions).flatMap(edition => [edition.title, edition.label])])],
        date, releases: [...grouped.values()].flat(), earlierReleases, undatedPlatforms, dateReleases: releases, dateRegion: releases[0]?.region || "",
        dateSource: releases[0]?.source || "IGDB", releasePlatforms, platforms,
        platformShort, platformLabel, platformBadges: [
          ...platforms.map(code => ({ label: confirmed ? `${code} 獨佔` : code,
            status: confirmed ? code === "PS5" ? "playstation-exclusive" : "exclusive"
              : code === "PS5" ? "playstation" : "nintendo", title: platformTitle })),
          ...(multiPlatform ? [{ label: "多平台", status: "multi", title: platformTitle }] : []),
        ],
        hypes: raw.hypes, popularityBasis: byHypes ? 'hypes' : byPopscore ? 'igdb_popscore' : 'owner_request',
        popscoreTop: popscoreTop(raw.popscore?.top_percent), followers: null, platformLanguages, platformEditions,
        platformMultiplayer: nativeMultiplayer(raw, platforms),
        ...nintendoCardLanguages(platformLanguages, releasePlatforms),
        art, artSources: art ? [art] : [], art2x: "", artVariants: {}, hasVerifiedHeader: !!art,
        recent: false, darkHorse: false, link, igdbLink: igdbLink || "",
        linkLabel: eventLink?.label || (igdbLink ? "IGDB 遊戲資料" : "IGDB 官網"),
        updated: raw.checked_at || payload.generated_at || null, exclusivity: exclusive,
        firstObservedAt: typeof raw.first_observed_at === "string" ? raw.first_observed_at : null,
        // IGDB genres and themes in the site's genre and tag names, plus companies, series and media.
        tags: [...new Set([...(Array.isArray(raw.tags) ? raw.tags.filter(tag => typeof tag === "string") : []), ...profile.tags])],
        genres: [...new Set([...(Array.isArray(raw.genres) ? raw.genres.filter(genre => typeof genre === "string") : []), ...profile.genres])],
        developers: profile.developers, publishers: profile.publishers, franchises: profile.franchises,
        igdbMedia: profile.igdbMedia,
        ...descriptionRecord({ ...raw, steamAppid }),
      });
    }
  }
  return { games: unique(games), pages };
}

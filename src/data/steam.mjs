// Steam public-record adapter; retains existing admission, localization and artwork policy.
import { validDate, todayInTaipei, awareTime, releaseWindowText } from '../domain/dates.mjs';
import { decimalID } from '../domain/identity.mjs';
import { normalizeKnownPlatforms, knownPlatformCompleteness } from '../domain/platforms.mjs';
import { steamMultiplayer } from '../domain/multiplayer.mjs';
import { descriptionRecord } from '../domain/descriptions.mjs';
import { unwrapTitle } from '../domain/names.mjs';

export function imageURL(value, appid) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(
      value,
      `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/`,
    );
    return url.protocol === "https:" &&
      /(^|\.)(steamstatic\.com|steamcdn-a\.akamaihd\.net)$/.test(url.hostname)
      ? url.href
      : "";
  } catch {
    return "";
  }
}

export function exactReleaseDate(raw) {
  if (!raw || typeof raw !== "object") return false;
  if (hasTaiwanStoreDateAuthority(raw) && isTwitchQualified(raw)) return true;
  const date = raw.release_start || raw.release_date;
  if (!validDate(date) ||
    (raw.release_precision && raw.release_precision !== "day") ||
    (raw.release_end && raw.release_end !== date) ||
    raw.release_date_conflict === true ||
    (raw.release_timestamp_taipei_date && raw.release_timestamp_taipei_date !== date))
    return false;
  if (raw.release_time_utc != null) {
    const instant = awareTime(raw.release_time_utc);
    if (instant === null || todayInTaipei(new Date(instant)) !== date) return false;
  }
  return true;
}

function validTwitchSource(proof) {
  const fields = ['source_database_revision', 'source_database_generation', 'source_database_namespace'];
  // Database evidence and legacy Git evidence are distinct immutable identities.
  // A partial or mixed database locator must never fall back to a Git commit.
  if (fields.some(field => Object.hasOwn(proof, field))) {
    return !Object.hasOwn(proof, 'source_frontend_commit') &&
      typeof proof.source_database_revision === 'string' &&
      /^[0-9a-f]{64}$/.test(proof.source_database_revision) &&
      Number.isSafeInteger(proof.source_database_generation) && proof.source_database_generation > 0 &&
      proof.source_database_namespace === 'danielet087/game-trend-radar@main';
  }
  return typeof proof.source_frontend_commit === 'string' &&
    /^[0-9a-f]{40}$/.test(proof.source_frontend_commit);
}

export function hasTwitchAdmission(raw) {
  const proof = raw?.twitch_admission;
  const evidence = proof?.source_enrollment;
  const checked = awareTime(proof?.checked_at);
  const observed = awareTime(evidence?.observed_at);
  return !!proof && proof.schema_version === 1 &&
    proof.method === "twitch_igdb_external_steam_v1" &&
    decimalID(raw.appid) !== null && decimalID(proof.appid) === decimalID(raw.appid) &&
    decimalID(proof.twitch_game_id) !== null && decimalID(proof.igdb_id) !== null &&
    checked !== null && observed !== null && observed <= checked &&
    validTwitchSource(proof) &&
    ["igdb_first_release_date", "twitch_original_release_date", "twitch_directory_dom"].includes(evidence.source) &&
    Number.isSafeInteger(evidence.viewer_count) && evidence.viewer_count >= 7000 &&
    evidence.min_viewers === 7000 && evidence.qualification !== "unverified";
}

export function hasTaiwanStoreDateAuthority(raw) {
  if (!hasTwitchAdmission(raw)) return false;
  const instant = awareTime(raw.release_time_utc);
  const day = raw.release_store_date;
  if (instant === null || !validDate(day)) return false;
  const timestampDay = todayInTaipei(new Date(instant));
  return raw.release_date_normalization === "steam_taiwan_store_date_authoritative" &&
    raw.release_display_provider === "Steam Store appdetails cc=TW l=tchinese" &&
    awareTime(raw.release_date_verified_at) !== null &&
    raw.release_start === day && raw.release_end === day &&
    raw.release_precision === "day" && raw.release_display_precision === "date_full" &&
    raw.release_date_timezone === "Asia/Taipei" &&
    raw.release_timestamp_taipei_date === timestampDay &&
    typeof raw.release_date_conflict === "boolean" &&
    raw.release_date_conflict === (day !== timestampDay);
}

export function isTwitchQualified(raw) {
  if (!hasTwitchAdmission(raw)) return false;
  const instant = awareTime(raw.release_time_utc);
  const consistentTimestampDay = raw.release_date_conflict !== true && instant !== null &&
    todayInTaipei(new Date(instant)) === raw.release_start &&
    (!Object.prototype.hasOwnProperty.call(raw, "release_timestamp_taipei_date") ||
      raw.release_timestamp_taipei_date === raw.release_start);
  return validDate(raw.release_start) &&
    raw.steam_type === "game" && raw.sexual_content_screened === true &&
    raw.release_precision === "day" && raw.release_display_precision === "date_full" &&
    raw.release_date_timezone === "Asia/Taipei" &&
    (consistentTimestampDay || hasTaiwanStoreDateAuthority(raw)) && raw.release_end === raw.release_start &&
    ((Object.hasOwn(raw, 'followers') && raw.followers === null && raw.follower_checked_at == null && raw.follower_source == null) ||
      (Number.isSafeInteger(raw.followers) && raw.followers >= 0 &&
       awareTime(raw.follower_checked_at) !== null));
}

export function normalize(raw, recent = false, translated = null) {
  if (!raw || typeof raw !== "object") return null;
  const date = raw.release_start || raw.release_date;
  const followers = raw.followers == null ? null : Number(raw.followers);
  const appid = Number(raw.appid);
  const twitchQualified = isTwitchQualified(raw);
  if (
    !exactReleaseDate(raw) ||
    !Number.isInteger(appid) ||
    appid <= 0 ||
    (!Number.isFinite(followers) && !(followers === null && twitchQualified))
  )
    return null;
  if (!twitchQualified && (
    recent
      ? !(
          followers >= 5000 ||
          (
            followers > 3000 &&
            ["tracked_release", "direct_release"].includes(raw.recent_source)
          )
        )
      : followers < 5000
  ))
    return null;
  return steamRow(raw, { appid, date, followers, recent, translated, twitchQualified });
}

/**
 * Steam's later day for a game it moved off the listed day: its time falls
 * more than one day later (one day is a Taiwan-day move). The same rule as
 * the insights' `delayed_release`.
 */
export function delayedRelease(raw) {
  if (!raw || typeof raw !== "object") return null;
  const from = raw.release_start;
  if (!validDate(from) || (raw.release_precision && raw.release_precision !== "day")) return null;
  const instant = awareTime(raw.release_time_utc);
  const to = instant !== null ? todayInTaipei(new Date(instant)) : raw.release_timestamp_taipei_date;
  if (!validDate(to)) return null;
  return (Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / 86400000 > 1 ? { from, to } : null;
}

/**
 * A listed game Steam has since moved to a later day or window, before that
 * time: its own page stays, with no day of its own, so no calendar or list
 * shows it. Otherwise the same admission as a listed game.
 */
export function normalizeDelayed(raw, today = todayInTaipei()) {
  const delay = raw && !exactReleaseDate(raw) ? delayedRelease(raw) : null;
  const appid = Number(raw?.appid);
  const followers = raw?.followers == null ? null : Number(raw.followers);
  if (!delay || delay.to < today || !Number.isInteger(appid) || appid <= 0 || !(followers >= 5000)) return null;
  const row = steamRow(raw, { appid, date: null, followers, recent: false, translated: null, twitchQualified: false });
  return { ...row, delayed: { ...delay, precision: null }, releases: [], dateReleases: [], releasePlatforms: [] };
}

export const REFERENCE_METHOD = "igdb_console_steam_link_v1";
export const DEMO_LISTING_METHOD = "steam_demo_without_exact_date_v1";
const ESTIMATE_DISPLAYS = { date_month: "month", date_quarter: "quarter", date_year: "year",
  text_comingsoon: "unknown", text_tba: "unknown" };

/**
 * A Twitch game the Steam queue lists for its released free demo while Steam
 * gives only an estimate (2026-12-07, the owner's approach A): Steam's
 * estimate (`precision` month/quarter/year, or unknown for 「即將推出」, with
 * its first and last day) and the demo. Its Steam reference row carries it
 * (reference.listing) with the Twitch proof it was accepted on; null otherwise.
 */
export function demoListing(raw) {
  const listing = raw?.reference?.listing;
  const appid = Number(raw?.appid);
  if (!listing || typeof listing !== "object" || listing.method !== DEMO_LISTING_METHOD) return null;
  const precision = ESTIMATE_DISPLAYS[listing.release_display_precision];
  const dated = ["month", "quarter", "year"].includes(precision);
  if (!precision || listing.release_precision !== precision ||
    (dated ? !validDate(listing.release_start) || !validDate(listing.release_end) || listing.release_end < listing.release_start
      : listing.release_start != null || listing.release_end != null) ||
    typeof listing.release_raw !== "string" || !listing.release_raw.trim() ||
    !Number.isSafeInteger(listing.demo_appid) || listing.demo_appid <= 0 || awareTime(listing.verified_at) === null ||
    !hasTwitchAdmission({ appid, twitch_admission: listing.twitch_admission })) return null;
  return { precision, start: dated ? listing.release_start : null, end: dated ? listing.release_end : null,
    raw: listing.release_raw.trim(), demoAppid: listing.demo_appid, verifiedAt: listing.verified_at };
}

/** Steam's estimate in words: 「2027 年第一季」「2027 年」「2027 年 3 月」, or Steam's own text (「即將推出」). */
export function estimateText(listing) {
  return !listing ? "" : listing.end ? releaseWindowText(listing.end, listing.precision) : listing.raw;
}

/**
 * A Steam release row: the developer's release time, kept only when it falls
 * on the Taiwan day shown, and the Store page's own day when it is another
 * time zone's day.
 */
function steamDayRow(raw, date) {
  const instant = awareTime(raw.release_time_utc);
  return { platform: "Steam", date, precision: "day", source: "Steam",
    ...(instant !== null && date && todayInTaipei(new Date(instant)) === date ? { time_utc: raw.release_time_utc } : {}),
    ...storeDay(raw, date) };
}

/** The Store page's day when it differs from the Taiwan day by a time zone (one day). */
function storeDay(raw, date) {
  const day = raw?.release_store_date;
  if (!validDate(day) || !validDate(date) || day === date) return {};
  const gap = Math.abs(Date.parse(day + "T00:00:00Z") - Date.parse(date + "T00:00:00Z")) / 86400000;
  return gap === 1 ? { store_date: day } : {};
}

/**
 * The Steam version of a public console game (data/steam_references.json).
 * It is only a merge target for the console games it names: it has no
 * Followers, no Steam calendar event and no Steam admission of its own. One
 * that also names Twitch games (referenceTwitchIds, 2026-12-08: the owner's 34
 * Twitch games whose IGDB lists one Steam page) is their game page too
 * (datasets' pageOnly), never a list row.
 */
export function normalizeReference(raw) {
  if (!raw || typeof raw !== "object") return null;
  const reference = raw.reference;
  const appid = Number(raw.appid);
  const igdbIds = Array.isArray(reference?.igdb_ids)
    ? reference.igdb_ids.filter(id => Number.isSafeInteger(id) && id > 0) : [];
  if (reference?.method !== REFERENCE_METHOD || !igdbIds.length || !Number.isSafeInteger(appid) || appid <= 0 ||
    raw.followers !== null || raw.sexual_content_screened !== true || raw.steam_type !== "game") return null;
  const date = raw.release_precision === "day" && validDate(raw.release_start) ? raw.release_start : null;
  const row = steamRow(raw, { appid, date, followers: null, recent: false, translated: null, twitchQualified: false });
  // The Steam version's own day, shown on the game page but never a radar event,
  // with its time as a radar Steam game's (Advance Access counts from it).
  const releases = date ? [{ ...steamDayRow(raw, date), reference: true }] : [];
  const twitchIds = Array.isArray(reference.twitch_game_ids)
    ? [...new Set(reference.twitch_game_ids.filter(id => typeof id === "string" && /^[1-9][0-9]{0,15}$/.test(id)))] : [];
  const twitchTitles = twitchIds.length && Array.isArray(reference.twitch_titles)
    ? [...new Set(reference.twitch_titles.filter(title => typeof title === "string" && title.trim()).map(title => title.trim()))] : [];
  // Listed for its demo (no day of its own): a Steam list game with Steam's estimate and no countdown.
  const listing = date ? null : demoListing(raw);
  return { ...row, steamReference: true, referenceIgdbIds: igdbIds, referenceTwitchIds: twitchIds, referenceTwitchTitles: twitchTitles,
    savedAliases: [appid, ...igdbIds.map(id => `igdb:${id}`)],
    releaseComingSoon: raw.release_coming_soon === true,
    referenceTitleMatch: typeof reference.title_match === "string" ? reference.title_match : "",
    releases, dateReleases: releases, releasePlatforms: date || listing ? ["Steam"] : [],
    ...(listing ? { demoListing: listing, twitchAdmission: raw.reference.listing.twitch_admission } : {}) };
}

function steamRow(raw, { appid, date, followers, recent, translated, twitchQualified }) {
  const nameEn = String(
    raw.name_en || raw.name || translated?.name_en || translated?.name || "",
  ).trim();
  // Language support comes from Steam's game-level supported_languages,
  // not from which language the Store description was translated into.
  const languages = raw.language_support || translated?.language_support || null;
  // Display text is script-converted, but Steam's original tchinese/schinese
  // names stay untouched for provenance and searching in either script.
  const nameTw = String(
    raw.name_zh_tw_traditional ||
      translated?.name_zh_tw_traditional ||
      raw.name_zh_tw ||
      translated?.name_zh_tw ||
      "",
  ).trim();
  const nameCn = String(
    raw.name_zh_cn_traditional ||
      translated?.name_zh_cn_traditional ||
      "",
  ).trim();
  const nameEnDisplay = String(
    raw.name_en_traditional ||
      translated?.name_en_traditional ||
      nameEn,
  ).trim();
  // Storefront title localization and the game's supported languages are
  // independent. Prefer an available official Traditional Chinese title,
  // then a Simplified title converted into Traditional, then English.
  const wrapped = String(
    raw.display_name ||
    translated?.display_name ||
    nameTw ||
    nameCn ||
    nameEnDisplay ||
    `Steam App ${appid}`,
  ).trim();
  const name = unwrapTitle(wrapped);
  // Independent badges: a game supporting both Chinese scripts gets BOTH.
  // Steam's supported_languages flags describe the game itself, not the
  // translated Store page or which language its marketing title uses.
  const languageBadges = [];
  if (languages?.tchinese === true)
    languageBadges.push({ label: "支援繁中", status: "traditional" });
  if (languages?.schinese === true)
    languageBadges.push({ label: "支援簡中", status: "simplified" });
  if (!languageBadges.length) {
    if (languages?.english === true)
      languageBadges.push({ label: "支援英文", status: "english" });
    // 日文 is named like 英文 (the owner, 2026-12-08); Steam lists it among other_languages.
    if (languages?.other_languages?.includes?.("日文"))
      languageBadges.push({ label: "支援日文", status: "japanese" });
    if (!languageBadges.length)
      languageBadges.push(languages?.other_languages?.length
        ? { label: "其他語言", status: "other" }
        : { label: "語言支援待確認", status: "unknown" });
  }
  const languageBadge = languageBadges.map((badge) => badge.label).join("・");
  const languageStatus = languageBadges[0].status;
  // Steam's small capsule is only 231x87; stretching it over a large
  // homepage/card banner makes it visibly soft. Prefer store header assets.
  // Modern Steam assets can have a different hash for header vs capsule, so
  // NEVER replace the capsule filename inside its hashed URL.
  // A game's localized Steam header is often different from its language-neutral
  // main capsule. Prefer a *source-provided* Traditional Chinese asset when the
  // game's record explicitly supports Traditional Chinese; retain the main image
  // as the next fallback. Do not guess locale variants from image filenames.
  const traditionalHeader = languages?.tchinese === true
    ? [raw.header_image, translated?.header_image]
        .map((value) => imageURL(value, appid))
        .find((value) => /\/header_tchinese\.(?:jpe?g|png)(?:\?|$)/i.test(value))
    : "";
  const suppliedHeader = [
    traditionalHeader,
    raw.main_capsule_image,
    raw.header_image,
    translated?.main_capsule_image,
    translated?.header_image,
  ]
    .map((value) => imageURL(value, appid))
    .filter(Boolean);
  const fallbackHeaders = [
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg`,
    `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/header.jpg`,
    `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appid}/capsule_616x353.jpg`,
  ];
  const smallCapsules = [
    raw.small_capsule_image,
    raw.capsule_image,
    translated?.small_capsule_image,
    translated?.capsule_image,
  ]
    .map((value) => imageURL(value, appid))
    .filter(Boolean);
  // Never delay the first painted image with a speculative _2x URL:
  // some modern hashed Steam artwork has no corresponding _2x asset.
  // Load the source-provided full-size image first; upgrade visible hero
  // cards in the background only if the optional _2x file really exists.
  const images = Array.from(new Set([
    ...suppliedHeader,
    ...fallbackHeaders,
    ...smallCapsules,
  ]));
  const artVariants = {};
  for (const record of [translated, raw]) {
    if (!record) continue;
    for (const field of ["header_image", "main_capsule_image"]) {
      const base = imageURL(record[field], appid);
      const high = imageURL(record[field + "_2x"], appid);
      if (base && high) artVariants[base] = high;
    }
  }
  const steamRelease = steamDayRow(raw, date);
  return {
    ...descriptionRecord(Object.hasOwn(raw, 'short_description') ? raw : translated || raw),
    appid,
    source: "steam",
    name,
    nameEn,
    nameTw,
    nameCn,
    // Keep source spellings searchable even when shown as Traditional.
    nameOriginalTw: raw.name_zh_tw || translated?.name_zh_tw || "",
    nameOriginalCn: raw.name_zh_cn || translated?.name_zh_cn || "",
    nameSearchAliases: wrapped !== name ? [wrapped] : [],
    languages,
    languageBadges,
    languageBadge,
    languageStatus,
    date,
    identityKey: `steam:${appid}`,
    // With the IGDB number Twitch knows it by, which it was saved as while it had no Steam page here.
    savedAliases: [appid, ...(twitchQualified ? [`igdb:${raw.twitch_admission.igdb_id}`] : [])],
    platforms: ["Steam"],
    knownPlatforms: normalizeKnownPlatforms(raw.known_platforms),
    platformDataComplete: knownPlatformCompleteness(raw),
    platformMultiplayer: { Steam: steamMultiplayer(Object.hasOwn(raw, "categories") ? raw : translated) },
    releasePlatforms: ["Steam"],
    platformShort: "Steam",
    platformLabel: "Steam",
    platformBadges: [{ label: "Steam", status: "steam", title: "Steam 商店收錄" }],
    releases: [steamRelease],
    dateReleases: [steamRelease],
    followers,
    // When the count was measured: list pages swap in a newer official count.
    followersCheckedAt: followers !== null && awareTime(raw.follower_checked_at) !== null ? raw.follower_checked_at : null,
    twitchAdmission: twitchQualified ? raw.twitch_admission : null,
    art: images[0] || "",
    artSources: images,
    art2x: artVariants[images[0]] || "",
    artVariants,
    hasVerifiedHeader: suppliedHeader.length > 0,
    recent,
    darkHorse:
      recent &&
      raw.recent_source === "direct_release" &&
      !!raw.first_week_qualified_at,
    link: `https://store.steampowered.com/app/${appid}/`,
  };
}

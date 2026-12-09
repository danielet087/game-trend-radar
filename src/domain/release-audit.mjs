// Reproducible release-date audits retain dates, timestamps and source claims separately.
import { nativePlatformOrder } from './constants.mjs';
import { validDate, todayInTaipei, awareTime } from './dates.mjs';
import { platformURL, playstationProduct, nintendoHongKongDateURL, nintendoJapanDateURL } from './storefronts.mjs';

export function nintendoReleaseAudited(release) {
  // The unified IGDB policy converts only the calendar date. A source
  // timestamp is retained for reproducibility, never as an unlock-time claim.
  if (["igdb_timestamp_taipei", "igdb_calendar_day"].includes(release.date_basis)) {
    if (!nativePlatformOrder.includes(release.platform) || release.precision !== "day" ||
      release.source !== "IGDB" || release.time_zone !== "Asia/Taipei" ||
      !validDate(release.date) || !validDate(release.source_date) ||
      typeof release.region !== "string" || !release.region || release.source_region !== release.region ||
      release.taiwan_release_confirmed !== false ||
      ["official_source_url", "official_source_name", "official_verified_at", "official_product_id",
        "official_concept_id", "official_release_time_utc"].some(field => release[field] != null)) return false;
    if (release.date_basis === "igdb_calendar_day") return release.timezone_status === "date_only" &&
      release.source_timestamp == null && release.timestamp_taipei_date == null && release.date === release.source_date;
    if (release.timezone_status !== "converted_to_taipei" ||
      !Number.isSafeInteger(release.source_timestamp) || release.source_timestamp < 0) return false;
    const instant = new Date(release.source_timestamp * 1000);
    return Number.isFinite(instant.getTime()) && instant.toISOString().slice(0, 10) === release.source_date &&
      todayInTaipei(instant) === release.timestamp_taipei_date && release.date === release.timestamp_taipei_date;
  }
  // Nintendo Japan's day in Taiwan time (japanInTaipei): the Japan row it came from.
  if (release.timezone_status === "japan_official_taipei_time") {
    const japan = { ...release, date: release.japan_date, timezone_status: "japan_official_date", official_release_time_utc: null };
    const taipei = validDate(release.japan_date) && nintendoReleaseAudited(japan) ? japanInTaipei(japan) : null;
    return !!taipei && taipei.date === release.date && taipei.official_release_time_utc === release.official_release_time_utc;
  }
  // Retain legacy audits for previously published and archived bundles.
  if (release.timezone_status == null) return release.platform !== "PS5" &&
    release.source !== "official_registry" && release.taiwan_release_confirmed !== true;
  if (release.time_zone !== "Asia/Taipei" ||
    !["same_calendar_day", "date_only", "taiwan_official_date", "hong_kong_official_date",
      "japan_official_date"].includes(release.timezone_status)) return false;
  if (release.source_date != null && !validDate(release.source_date)) return false;
  if (release.timestamp_taipei_date != null && !validDate(release.timestamp_taipei_date)) return false;
  if ((release.platform === "PS5" || ["hong_kong_official_date", "japan_official_date"].includes(release.timezone_status)) &&
    release.source_timestamp != null) {
    if (!Number.isSafeInteger(release.source_timestamp) || release.source_timestamp < 0) return false;
    const instant = new Date(release.source_timestamp * 1000);
    if (!Number.isFinite(instant.getTime()) || instant.toISOString().slice(0, 10) !== release.source_date ||
      todayInTaipei(instant) !== release.timestamp_taipei_date) return false;
  }
  if (release.timezone_status === "hong_kong_official_date") {
    return ["NS", "NS2"].includes(release.platform) && validDate(release.date) &&
      release.source === "official_registry" && release.region === "hong_kong" &&
      release.date_basis === "hong_kong_official_calendar_day" && release.taiwan_release_confirmed === false &&
      awareTime(release.official_verified_at) !== null &&
      typeof release.official_source_name === "string" && !!release.official_source_name.trim() &&
      !!nintendoHongKongDateURL(release.official_source_url) &&
      (release.official_release_time_utc == null || officialTaiwanReleaseTime(release) !== null);
  }
  // Nintendo Japan's release day as the data has it (Japan's calendar day), until
  // Taiwan's official day is known; the site shows it in Taiwan time (japanInTaipei).
  if (release.timezone_status === "japan_official_date") {
    return ["NS", "NS2"].includes(release.platform) && validDate(release.date) &&
      release.source === "official_registry" && release.region === "japan" &&
      release.date_basis === "japan_official_calendar_day" && release.taiwan_release_confirmed === false &&
      awareTime(release.official_verified_at) !== null &&
      typeof release.official_source_name === "string" && !!release.official_source_name.trim() &&
      !!nintendoJapanDateURL(release.official_source_url) && release.official_release_time_utc == null &&
      release.official_product_id == null && release.official_concept_id == null;
  }
  if (release.timezone_status === "taiwan_official_date") {
    if (!(release.source === "official_registry" && release.region === "taiwan" &&
      release.date_basis === "taiwan_official_calendar_day" && release.taiwan_release_confirmed === true)) return false;
    if (release.platform !== "PS5") return true;
    if (awareTime(release.official_verified_at) === null ||
      typeof release.official_source_name !== "string" || !release.official_source_name.trim()) return false;
    const url = platformURL(release.official_source_url, "PS5", "taiwan");
    if (!url) return false;
    const product = playstationProduct(url, "taiwan");
    if (product?.kind === "concept") {
      if (release.official_concept_id !== product.id || release.official_product_id != null ||
        officialTaiwanReleaseTime(release) === null) return false;
    } else if (product && release.official_product_id !== product.id) return false;
    return release.official_release_time_utc == null || officialTaiwanReleaseTime(release) !== null;
  }
  if (release.platform === "PS5") {
    return release.source === "IGDB" && release.date_basis === "regional_calendar_day" &&
      release.region !== "taiwan" && release.source_region !== "taiwan" &&
      release.taiwan_release_confirmed === false && release.source_date === release.date &&
      (release.timestamp_taipei_date == null || release.timestamp_taipei_date === release.date) &&
      (release.timezone_status === "same_calendar_day" ? release.source_timestamp != null
        : release.timezone_status === "date_only" && release.source_timestamp == null);
  }
  return release.taiwan_release_confirmed !== true && release.source !== "official_registry" &&
    (release.source_date == null || release.source_date === release.date) &&
    (release.timestamp_taipei_date == null || release.timestamp_taipei_date === release.date);
}

/**
 * Nintendo Japan's day in Taiwan time (2026-12-06 22:00, the owner: 「換成台灣時間，統一標『台灣時間』」):
 * its eShop opens at 00:00 in Japan, 23:00 the day before in Taiwan, so the site shows that
 * day and time (the calendar too). The data keeps Japan's day (`japan_date` here), which the
 * backend's month of looking for Taiwan's and Hong Kong's lists still counts from.
 */
export function japanInTaipei(release) {
  if (release?.timezone_status !== "japan_official_date" || !validDate(release.date)) return release;
  const opens = new Date(`${release.date}T00:00:00+09:00`);
  return { ...release, date: todayInTaipei(opens), japan_date: release.date,
    timezone_status: "japan_official_taipei_time", official_release_time_utc: opens.toISOString() };
}

/**
 * A Taiwan or Hong Kong official NS/NS2 day carrying Nintendo Japan's (`japan_date`:
 * the same day or the next one, which the backend checks): Nintendo publishes no
 * unlock times and each eShop opens at its own region's 00:00, Japan's being the
 * steadiest (2026-12-08 17:16, the owner), so the version counts down to Japan's
 * 00:00 in Taiwan time, 23:00 the day before; the calendar shows that day. The
 * official day stays as `official_date` for its source note.
 */
export function officialInJapanTime(release) {
  if (!["taiwan_official_date", "hong_kong_official_date"].includes(release?.timezone_status) ||
    !["NS", "NS2"].includes(release.platform) || !validDate(release.date) || !validDate(release.japan_date) ||
    release.official_release_time_utc != null) return release;
  const later = (Date.parse(`${release.japan_date}T00:00:00Z`) - Date.parse(`${release.date}T00:00:00Z`)) / 86400000;
  if (later !== 0 && later !== 1) return release;
  const opens = new Date(`${release.japan_date}T00:00:00+09:00`);
  return { ...release, date: todayInTaipei(opens), official_date: release.date, official_release_time_utc: opens.toISOString() };
}

/** Taiwan and Hong Kong official rows in Japan's time and Japan's own rows, in Taiwan time. */
export function nintendoInTaipei(release) {
  return officialInJapanTime(japanInTaipei(release));
}

const NEW_YORK = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** 00:00 of a day in New York (EST or EDT), or null. */
export function easternMidnight(day) {
  if (!validDate(day)) return null;
  for (const hours of [5, 4]) {
    const instant = new Date(`${day}T0${hours}:00:00Z`);
    const parts = Object.fromEntries(NEW_YORK.formatToParts(instant).map(part => [part.type, part.value]));
    if (`${parts.year}-${parts.month}-${parts.day}` === day && parts.hour === "00" && parts.minute === "00") return instant;
  }
  return null;
}

/**
 * An NS/NS2/PS5 version with only IGDB's worldwide or North American day (2026-12-09
 * 09:19, the owner on a card: 「美東 0 點（台灣 13:00）」): it counts down to that day's
 * 00:00 in New York, 13:00 Taiwan time in winter and 12:00 in summer. The day itself
 * stays (it is Taiwan's day too); otherwise null.
 */
export function usDateInTaipei(release) {
  if (!["NS", "NS2", "PS5"].includes(release?.platform) || release.source !== "IGDB" ||
    !["igdb_timestamp_taipei", "igdb_calendar_day"].includes(release.date_basis) ||
    !["worldwide", "north_america"].includes(release.region) || !nintendoReleaseAudited(release)) return null;
  const opens = easternMidnight(release.source_date);
  return opens && todayInTaipei(opens) === release.date ? opens.getTime() : null;
}

export function officialTaiwanReleaseTime(release) {
  const instant = awareTime(release?.official_release_time_utc);
  return instant !== null && todayInTaipei(new Date(instant)) === release.date ? instant : null;
}

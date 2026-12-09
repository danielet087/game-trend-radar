/** Verified source, region, timestamp and edition policy for detail releases. */
export function createReleasePolicy({ D, isNativeConsole }) {
  const nativePlatforms = ["NS", "NS2", "PS5"];
  const releasePlatformOrder = ["Steam", ...nativePlatforms];
  const regionNames = {
    worldwide: "全球", asia: "亞洲", taiwan: "台灣", japan: "日本",
    north_america: "北美", europe: "歐洲", australia: "澳洲",
    brazil: "巴西", south_korea: "韓國", china: "中國", united_kingdom: "英國", hong_kong: "香港",
  };
  // "日本時間", or "地區未確認" when the source names no region (2026-12-06 21:58, the owner: 「全球時間」).
  const regionTimeLabel = (region) => regionNames[region] ? `${regionNames[region]}時間` : "地區未確認";
  function publicSourceURL(value) {
    try {
      const consoleURL = D.platformURL?.(value, "PS5");
      if (consoleURL) return consoleURL;
      const url = new URL(value);
      return url.protocol === "https:" && !url.username && !url.password && !url.port && /(^|\.)(igdb\.com|nintendo\.com|nintendo\.com\.hk|nintendo\.co\.jp|sega\.com|konami\.com|playtombraider\.com|layton\.jp)$/.test(url.hostname)
        ? url.href : "";
    } catch { return ""; }
  }
  const taiwanOfficialRelease = (row) => row?.taiwan_release_confirmed === true &&
    row.source === "official_registry" && row.region === "taiwan" &&
    row.date_basis === "taiwan_official_calendar_day" && row.timezone_status === "taiwan_official_date" &&
    !!publicSourceURL(row.official_source_url) &&
    (row.platform !== "PS5" || D.nativeReleaseAudited?.(row) === true);
  const hongKongOfficialRelease = (row) => ["NS", "NS2"].includes(row?.platform) &&
    row?.source === "official_registry" && row.region === "hong_kong" &&
    row.timezone_status === "hong_kong_official_date" && D.nativeReleaseAudited?.(row) === true;
  // Nintendo Japan's day while Taiwan's is unknown, in Taiwan time: 23:00 the day before (japanInTaipei).
  const japanOfficialRelease = (row) => ["NS", "NS2"].includes(row?.platform) &&
    row?.source === "official_registry" && row.region === "japan" &&
    row.timezone_status === "japan_official_taipei_time" && D.nativeReleaseAudited?.(row) === true;
  const nativeOfficialRelease = (row) => taiwanOfficialRelease(row) || hongKongOfficialRelease(row) || japanOfficialRelease(row);
  // Whose time a coming day is in, ahead of its countdown on 平台版本's tags and the title card's
  // other lines (2026-12-06 21:57, the owner: 「都是有轉成台灣時間的話／那就統一用 "台灣時間"」;
  // 21:58 「全球時間」): 台灣時間 for Steam and the Taiwan, Hong Kong and Japan (converted)
  // official days; an IGDB day its region's (全球時間, 日本時間, 台灣時間), 地區未確認 without one.
  // An IGDB worldwide or North American day counts down to New York's 00:00, in Taiwan time (2026-12-09).
  const timeBasis = (row) => row?.platform === "Steam" || nativeOfficialRelease(row) || D.usDateInTaipei?.(row) != null
    ? "台灣時間" : regionTimeLabel(row?.region);
  const unifiedIGDBRelease = (row) => row?.source === "IGDB" &&
    ["igdb_timestamp_taipei", "igdb_calendar_day"].includes(row.date_basis) && D.nativeReleaseAudited?.(row) === true;
  const officialReleasePriority = (row) => unifiedIGDBRelease(row) ? 3
    : taiwanOfficialRelease(row) ? 2 : hongKongOfficialRelease(row) || japanOfficialRelease(row) ? 1 : 0;
  function officialReleaseClock(row) {
    const instant = nativeOfficialRelease(row) ? D.officialTaiwanReleaseTime?.(row) : D.usDateInTaipei?.(row);
    if (instant == null) return null;
    const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Taipei", hour: "2-digit",
      minute: "2-digit", hourCycle: "h23" }).format(new Date(instant));
    const utc = new Date(instant).toISOString();
    return { time, utc };
  }
  function detailReleaseRows(game) {
    const records = new Map();
    for (const row of Array.isArray(game.releases) ? game.releases : []) {
      if (!row || !releasePlatformOrder.includes(row.platform) ||
        !game.platforms?.includes(row.platform) || row.precision !== "day" || !D.validDate(row.date)) continue;
      const key = `${row.platform}|${row.date}|${row.region || ""}`;
      if (!records.has(key) || officialReleasePriority(row) > officialReleasePriority(records.get(key))) records.set(key, row);
    }
    const rows = [...records.values()].sort((a, b) => a.date.localeCompare(b.date) ||
      releasePlatformOrder.indexOf(a.platform) - releasePlatformOrder.indexOf(b.platform));
    const preferred = rows.filter(row => row.platform === "Steam" ||
      !rows.some(other => other.platform === row.platform &&
        officialReleasePriority(other) > officialReleasePriority(row)));
    const selected = preferred.find(row => row.date === game.date) || rows.find(row => row.date === game.date);
    // Keep the requested calendar event visible in the version's date list.
    if (selected) return [selected, ...preferred.filter(row => row !== selected)];
    if (preferred.length) return preferred;
    const platform = isNativeConsole(game)
      ? (game.releasePlatforms || game.platforms || []).find(code => nativePlatforms.includes(code))
      : "Steam";
    return platform && D.validDate(game.date) ? [{ platform, date: game.date, precision: "day", region: game.dateRegion,
      source: game.dateSource || (platform === "Steam" ? "Steam" : "IGDB") }] : [];
  }
  return { nativePlatforms, releasePlatformOrder, timeBasis, publicSourceURL,
    taiwanOfficialRelease, hongKongOfficialRelease, nativeOfficialRelease, japanOfficialRelease,
    unifiedIGDBRelease, officialReleasePriority, officialReleaseClock, detailReleaseRows };
}

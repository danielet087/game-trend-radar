/* Exact dated observations: missing history never becomes zero growth. */
import { dailyFollowerPoints as points, followerDay as taipeiDay } from '../../domain/followers.mjs';
import { releaseWindowText } from '../../domain/dates.mjs';
import { unwrapTitle } from '../../domain/names.mjs';
const DAY = 86400000;
const day = value => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(value + "T12:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? value : null;
};
const offset = (value, days) => day(value) ? new Date(Date.parse(value + "T12:00:00Z") + days * DAY).toISOString().slice(0, 10) : null;
/* Activity identities stay in their source namespace. A missing source is
   supported only for the existing Steam event format. */
function activityTime(value) {
  if (typeof value !== "string") return null;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-](\d{2}):(\d{2}))$/.exec(value);
  if (!match || !day(match[1]) || Number(match[2]) > 23 || Number(match[3]) > 59 ||
      Number(match[4]) > 59 || Number(match[6] || 0) > 23 || Number(match[7] || 0) > 59) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}
const activityId = value => Number.isSafeInteger(value) && value > 0 && /^[1-9]\d{0,9}$/.test(String(value));
const IGDB_ACTIVITY_PLATFORMS = ["NS", "NS2", "PS5"];
const ACTIVITY_REASONS = {
  steam_daily_search: "每日 Steam 搜尋",
  twitch_rankings: "Twitch 排行榜",
  igdb_update: "IGDB 更新",
  taiwan_official: "台灣官方公布",
  japan_official: "任天堂日本公布",
  steam_official_verification: "Steam 官方驗證",
  steam_metadata_refresh: "Steam 資料更新",
  steam_catalog_sync: "Steam 清單同步",
  steam_recent_release: "Steam 新上市補入",
  steam_store: "Steam 商店",
  legacy_unrecorded: "更新來源未記錄",
};
function activityEvent(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      typeof value.name !== "string" || !value.name.trim() || !day(value.date) || activityTime(value.at) === null) return null;
  const source = value.source === undefined ? "steam" : value.source;
  if (!["steam", "nintendo"].includes(source) || !["added", "release_date", "platform_added", "delayed", "demo"].includes(value.type)) return null;
  // A free Steam demo went up (2026-12-04): its day is the day it went up.
  if (value.type === "demo" && source !== "steam") return null;
  if (value.type === "release_date" && (!day(value.previous_date) || value.previous_date === value.date)) return null;
  // Steam moved a listed game to a later day, month, quarter or year (or one not known).
  if (value.type === "delayed" && (source !== "steam" || !day(value.previous_date) || value.date <= value.previous_date ||
      ![null, "day", "month", "quarter", "year"].includes(value.precision ?? null))) return null;
  const update_reason = typeof value.update_reason === "string" && Object.hasOwn(ACTIVITY_REASONS, value.update_reason)
    ? value.update_reason : value.update_reason === undefined && source === "nintendo" ? "igdb_update" : "legacy_unrecorded";
  const event = { source, type: value.type, name: unwrapTitle(value.name), date: value.date, at: value.at, update_reason };
  if (value.type === "release_date" || value.type === "delayed") event.previous_date = value.previous_date;
  if (value.type === "delayed") event.precision = value.precision ?? null;
  if (source === "nintendo") {
    if (!activityId(value.igdb_id) || value.game_id !== "igdb:" + value.igdb_id || value.appid !== undefined ||
        !Array.isArray(value.platforms) || !value.platforms.length || value.platforms.some(platform => !IGDB_ACTIVITY_PLATFORMS.includes(platform))) return null;
    event.igdb_id = value.igdb_id;
    event.game_id = value.game_id;
    event.platforms = IGDB_ACTIVITY_PLATFORMS.filter(platform => value.platforms.includes(platform));
  } else {
    if (!activityId(value.appid) || value.igdb_id !== undefined || value.game_id !== undefined || value.type === "platform_added") return null;
    event.appid = value.appid;
  }
  return event;
}
function activityEvents(values) {
  const events = (Array.isArray(values) ? values : []).map(activityEvent).filter(Boolean);
  events.sort((a, b) => activityTime(b.at) - activityTime(a.at));
  const seen = new Set();
  return events.filter(event => {
    const key = JSON.stringify([event.source, event.appid ?? event.game_id, event.type, event.date,
      event.previous_date ?? null, event.precision ?? null, event.platforms ?? null, activityTime(event.at)]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 400);
}
/** The news line's change: the day it moved from and to, or its release day. */
function activityChange(value) {
  const event = activityEvent(value);
  if (!event) return null;
  const label = date => date.replaceAll("-", "/");
  return event.type === "release_date" ? `${label(event.previous_date)} → ${label(event.date)}`
    : event.type === "delayed" ? `${label(event.previous_date)} → ${releaseWindowText(event.date, event.precision)}`
    : event.type === "demo" ? "免費試玩"
    : `${label(event.date)} 上市`;
}
function activityURL(value) {
  const event = activityEvent(value);
  return !event ? null : event.source === "nintendo"
    ? `./game.html?igdb=${event.igdb_id}&date=${event.date}` : `./game.html?appid=${event.appid}`;
}
function activityPlatform(value) {
  const event = activityEvent(value);
  return !event ? null : event.source === "nintendo" ? event.platforms.join("／") : "Steam";
}
function activityReason(value) {
  const event = activityEvent(value);
  return event ? ACTIVITY_REASONS[event.update_reason] : null;
}
/* Accepted games are measured weekly (every 2 days in the last 14 days), so a
   ranking compares the latest point with the one nearest to `span` days earlier,
   within a tolerance, and scales the rate to exactly `span` days. */
const STALE_DAYS = 8;
const BASELINE_TOLERANCE = { 7: 3, 30: 7, 90: 10 };
const between = (from, to) => Math.round((Date.parse(to + "T12:00:00Z") - Date.parse(from + "T12:00:00Z")) / DAY);
function nearest(series, target, tolerance, before) {
  let found = null, distance = Infinity;
  for (const point of series) {
    if (before && point.day >= before) continue;
    const gap = Math.abs(between(point.day, target));
    if (gap <= tolerance && gap < distance) { found = point; distance = gap; }
  }
  return found;
}
function metric(history, span, today) {
  const series = points(history, today);
  const latest = series.at(-1);
  if (!latest) return { status: "missing", series };
  if (latest.day < offset(today, -STALE_DAYS)) return { status: "stale", latest, series };
  const baseline = nearest(series, offset(latest.day, -span), BASELINE_TOLERANCE[span] ?? 0, latest.day);
  if (!baseline) return { status: "accumulating", latest, series };
  const days = between(baseline.day, latest.day);
  const delta = latest.followers - baseline.followers;
  return { status: "ready", latest, baseline, delta, days,
    percent: baseline.followers > 0 ? delta / baseline.followers * 100 * span / days : null, series };
}
// Followers are tracked through the release day; that measurement is final.
const POST_RELEASE_DAYS = 0;
const tracking = (release, today) => !!day(release) && !!day(today) && today <= offset(release, POST_RELEASE_DAYS);
function comparisonIds(value) {
  return [...new Set((Array.isArray(value) ? value : String(value || "").split(","))
    .map(String).filter(id => /^[1-9]\d{0,9}$/.test(id)).map(Number))].slice(0, 3);
}
/* Comparison uses one shared calendar window, including archived observations.
   Neither an absent daily sample nor an absent endpoint is estimated. */
function comparisonWindow(games, span = 30, end, today) {
  if (!day(today)) throw new TypeError("A valid Taipei calendar date is required");
  span = [7, 30, 90].includes(Number(span)) ? Number(span) : 30;
  const selected = [];
  const seen = new Set();
  for (const game of Array.isArray(games) ? games : []) {
    const appid = comparisonIds([game?.appid])[0];
    if (!appid || seen.has(appid)) continue;
    seen.add(appid);
    const release = day(game.date);
    const trackUntil = release ? offset(release, POST_RELEASE_DAYS) : null;
    const history = release ? points((Array.isArray(game.history) ? game.history : [])
      .filter(point => day(typeof point?.at === "string" ? point.at.slice(0, 10) : null)), today)
      .filter(point => point.day <= trackUntil) : [];
    selected.push({ appid, trackUntil, history });
    if (selected.length === 3) break;
  }
  const lastObserved = selected.map(game => game.history.at(-1)?.day)
    .filter(Boolean).sort().at(-1);
  end = day(end) && end <= today ? end : lastObserved || today;
  const start = offset(end, -span);
  const days = Array.from({ length: span + 1 }, (_, index) => offset(start, index));
  const series = selected.map(game => {
    const reach = BASELINE_TOLERANCE[span] ?? 0;
    const visible = game.history.filter(point => point.day >= start && point.day <= end);
    const nearby = game.history.filter(point => point.day >= offset(start, -reach) && point.day <= end);
    const byDay = new Map(visible.map(point => [point.day, point]));
    const values = days.map(date => byDay.get(date)?.followers ?? null);
    const daily = values.map((value, index) => index > 0 && value !== null && values[index - 1] !== null
      ? value - values[index - 1] : null);
    // Weekly samples rarely fall on the exact days: use the latest point within
    // a week of the end and the point nearest to the start, within tolerance.
    const endPoint = [...visible].reverse().find(point => point.day >= offset(end, -7)) || null;
    const baseline = endPoint ? nearest(nearby, start, reach, endPoint.day) : null;
    const delta = baseline && endPoint ? endPoint.followers - baseline.followers : null;
    const percent = delta !== null && baseline.followers > 0 ? delta / baseline.followers * 100 : null;
    return {
      appid: game.appid, points: visible, values, daily, baseline, endPoint, delta, percent,
      status: !game.trackUntil ? "invalid" : baseline && endPoint ? "ready" : visible.length ? "partial" : "missing",
      trackUntil: game.trackUntil, tracking: !!game.trackUntil && today <= game.trackUntil,
      observedDays: visible.length,
    };
  });
  return { start, end, days, span, series };
}
const RadarInsights = { day, offset, taipeiDay, activityEvent, activityEvents, activityChange, activityURL, activityPlatform, activityReason,
  points, metric, tracking, comparisonIds, comparisonWindow };
export { RadarInsights };
export default RadarInsights;

import { day, instant } from "./primitives.js";
import { clock, shortDay, when } from "./freshness.js";

// 最近更新: the newest lines of activity.json, and which of them this browser
// has not shown yet. Told by event id, not by time: an event of 08:04 reaches
// the site at 08:33, after a visit at 08:10. Pure except for the two storage calls.
const KEY = "game-trend-radar:scheduler-news", VERSION = 1;

/** { ids: Set, at } of the last visit, or null on the first one (or without storage). */
export function readSeen() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY));
    return value?.version === VERSION && Array.isArray(value.ids) && Number.isFinite(value.at) ? { ids: new Set(value.ids), at: value.at } : null;
  } catch { return null; }
}
export function writeSeen(events, now) {
  try { localStorage.setItem(KEY, JSON.stringify({ version: VERSION, at: now, ids: events.map(item => item.id) })); } catch { /* The page works without it. */ }
}

/** The public events with their ids, newest first. */
export function newsEvents(raw, insights) {
  const ids = new Set(), items = [];
  for (const value of Array.isArray(raw) ? raw : []) {
    const event = insights.activityEvent(value);
    if (!event) continue;
    const id = typeof value.id === "string" && value.id ? value.id : JSON.stringify(event);
    if (ids.has(id)) continue;
    ids.add(id); items.push({ id, event, at: instant(event.at) ?? Date.parse(event.at) });
  }
  return items.sort((a, b) => b.at - a.at);
}

const KIND = { release_date: "改日期", delayed: "延期", demo: "Demo 上架" };
/** One line: { id, event, time, day, note } with the day's words on the right. */
export function newsLine({ id, event, at }, insights, followers, now) {
  const released = event.date <= day(now), shown = shortDay(Date.parse(event.date + "T00:00:00+08:00"), now);
  const notes = [];
  if (event.type === "platform_added") notes.push("新增平台");
  if (KIND[event.type]) notes.push(insights.activityChange(event));
  const fans = event.type === "added" && event.source === "steam" ? followers.get(event.appid) : undefined;
  if (fans !== undefined) notes.push(`${fans.toLocaleString("zh-TW")} 人關注`);
  return { id, event, time: day(at) === day(now) ? clock(at) : shortDay(at, now), day: KIND[event.type] ?? `${shown} ${released ? "已上市" : "上市"}`, notes };
}

/**
 * The card's view: the first `size` lines, how many are unseen, where 「你上次
 * 看到這裡」 goes (after that many lines, or null) and yesterday's count.
 */
export function newsView(items, seen, now, size = 5) {
  const unseen = seen ? items.filter(item => !seen.ids.has(item.id)) : [];
  const isNew = new Set(unseen.map(item => item.id));
  const together = unseen.length > 0 && unseen.length < Math.min(size, items.length) && items.slice(0, unseen.length).every(item => isNew.has(item.id));
  const yesterday = day(now - 24 * 3600000);
  return { top: items.slice(0, size), isNew, unseen: unseen.length, divider: together ? unseen.length : null,
    seenAt: seen ? (day(seen.at) === day(now) ? "今天 " : "") + when(seen.at, now) : "", yesterday: items.filter(item => day(item.at) === yesterday).length };
}

/** The follower counts the page already has: the queue's last checks first, then the growth list. */
export function knownFollowers(queue, growth) {
  const known = new Map();
  for (const game of Array.isArray(growth?.games) ? growth.games : []) {
    const last = Array.isArray(game?.history) ? game.history.at(-1)?.followers : null;
    if (Number.isSafeInteger(last) && last >= 0) known.set(Number(game.appid), last);
  }
  for (const event of Array.isArray(queue?.events) ? queue.events : [])
    if (event?.status === "ok" && Number.isSafeInteger(event.official_followers)) known.set(Number(event.appid), event.official_followers);
  return known;
}

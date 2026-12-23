import freshness from "../../../config/freshness.json" with { type: "json" };
import { HOUR, DAY, num, instant, day } from "./primitives.js";

// Is each kind of data on the site as new as it should be? (2026-12-22, the
// owner's pick A.) Judged from the site's own receipts, never from GitHub's
// green lights: collectors run with continue-on-error, so green does not mean
// that data arrived. Pure functions; `now` is always passed in.
const MINUTE = 60000;
const LIMITS = freshness.max_hours, ASK = freshness.followers_429;
const every = (from, minute) => Array.from({ length: 24 - from }, (_, i) => (i + from) * 60 + minute);
const at = (hour, minute = 0) => hour * 60 + minute;

/**
 * What Steam's last 429 left (`follower_limit` of the queue's status; the
 * owner, 2026-12-23), or null when the queue asks its usual amount. A block
 * stops every check until 03:00; then one game a day is tried until Steam
 * answers, and the queue goes on one level lower, all by itself.
 * { blocked, amount, usual, days, ask } and, while blocked, `until` and
 * `floor`: even the lowest amount was refused. days: refused tests in a row,
 * or days without a 429. ask: what needs a person now, "identity" (go on with
 * the backup one?), "cause" (find it, the amount is not it) or "raise" (one
 * level up again?), else null.
 */
export function followersLimit(queue, now) {
  const limit = queue?.follower_limit, block = limit?.block, amount = num(limit?.per_run), usual = num(limit?.workflow_per_run);
  if (amount === null || usual === null) return null;
  if (!block) {
    const days = Math.floor((now - (instant(limit.quiet_since) ?? now)) / DAY);
    return amount < usual ? { blocked: false, amount, usual, days, ask: days >= ASK.ask_quiet_days ? "raise" : null } : null;
  }
  // The growth job's own refusal stops the queue too, without an amount to lower.
  const refused = num(block.per_run), days = num(block.failed_days) ?? 0, floor = refused === amount;
  return { blocked: true, amount, usual: refused ?? amount, days, until: instant(queue.cooldown?.until) ?? 0, floor,
    ask: days >= ASK.ask_failed_days ? "identity" : floor ? "cause" : null };
}
/**
 * Runs before this time were stopped on purpose by such a block: until its next
 * test (while the queue's hourly runs report it, else they stopped themselves),
 * or until the test that ended it. 0 without one.
 */
function heldUntil(queue, now) {
  const limit = queue?.follower_limit;
  if (!limit?.block) return instant(limit?.quiet_since) ?? 0;
  return now - instant(queue.generated_at) <= LIMITS.followers * HOUR ? instant(queue.cooldown?.until) ?? 0 : 0;
}

/*
 * runs: the minutes of the Taiwan day a collection starts. lag: minutes until
 *   its data is on the site at the latest (the hourly deploy starts at :30).
 * slack: due runs that may be missing before the data counts as late.
 * daily: later runs of a day only retry; one success covers the day.
 * read(receipt, now): { at, incomplete, idle, held }: when the data was
 *   collected, whether only part of it was, whether there was nothing left to
 *   collect, and the time before which its runs were stopped on purpose.
 * alert: how the watchdog names this data in its issue (radar-watchdog.cjs).
 */
export const SITE = { id: "site", name: "網站", runs: every(0, 30), lag: 5, slack: 1, maxHours: LIMITS.site, job: "frontend_pages",
  alert: "網站", impact: "整個網站的資料都停在那時",
  read: receipt => ({ at: instant(receipt?.built_at) }) };
export const SOURCES = [
  { id: "twitch", name: "Twitch 觀看人數", runs: every(0, 5), lag: 30, slack: 1, maxHours: LIMITS.twitch, job: "twitch",
    alert: "Twitch 每小時收集", uses: "開台選題、遊戲頁", impact: "開台選題和遊戲頁的 Twitch 數字都是舊的",
    how: () => "每小時 :05 收一次，要 10 到 20 分鐘，跟著 :30 那班上線。",
    read: ({ twitch }) => ({ at: instant(twitch?.completed_at) }) },
  { id: "followers", name: "Steam Followers", runs: every(3, 0), lag: 35, slack: 1, maxHours: LIMITS.followers, job: "steam_catchup",
    alert: "Steam 收集佇列", uses: "發售月曆、遊戲頁", impact: "發售月曆和遊戲頁的關注人數都是舊的",
    how: ({ queue }) => `03:00 到 23:00 每小時查${queue?.batch?.request_limit ? ` ${Number(queue.batch.request_limit)} 款` : "一次"}，跟著 :30 那班上線。`,
    read: ({ queue }, now) => ({ at: instant(queue?.source?.last_official_success_at), idle: queue?.summary?.total_pending === 0,
      held: followersLimit(queue, now)?.ask ? 0 : heldUntil(queue, now) }) },
  { id: "steam_new", name: "Steam 新遊戲", runs: [at(0), at(6), at(12), at(18)], lag: 95, slack: 0, daily: true, maxHours: LIMITS.steam_new, job: "steam_daily",
    uses: "發售月曆、全部遊戲", impact: "發售月曆和全部遊戲會少掉新的 Steam 遊戲",
    how: () => "每天 00:00 收一次，沒成功會在 06:00、12:00、18:00 再試。",
    // The status speaks of the snapshot's own day: after midnight it says "not
    // yet" while yesterday's list is still the newest and complete.
    read: ({ queue }) => { const screened = instant(queue?.source?.eligible_screened_at);
      return { at: screened, incomplete: screened !== null && day(screened) === queue.today_taipei && queue.source_status?.status !== "current_day_prefilter_complete" }; } },
  { id: "console", name: "主機新作", runs: [at(8, 30)], lag: 65, slack: 0, daily: true, maxHours: LIMITS.console, job: "nintendo_daily",
    alert: "Nintendo 每日更新", uses: "發售月曆（NS、NS2、PS5）", impact: "發售月曆會少掉 NS、NS2、PS5 的新遊戲",
    how: () => "每天 08:30 收一次。",
    read: ({ igdb }) => ({ at: instant(igdb?.committed_at), incomplete: igdb?.state_persisted !== true }) },
  { id: "descriptions", name: "遊戲介紹", runs: [at(1, 30), at(7, 30), at(13, 30), at(19, 30)], lag: 65, slack: 0, maxHours: LIMITS.descriptions, job: "steam_descriptions",
    alert: "Steam 簡介更新", uses: "遊戲頁", impact: "遊戲頁的介紹沒有換新",
    how: () => "每天 01:30、07:30、13:30、19:30 各更新一次。",
    read: ({ descriptions }) => ({ at: instant(descriptions?.generated_at) }) },
  { id: "growth", name: "關注成長榜", runs: [at(1, 15), at(7, 15), at(13, 15), at(19, 15)], lag: 80, slack: 0, daily: true, maxHours: LIMITS.growth, job: "steam_growth",
    uses: "關注成長榜", impact: "關注成長榜是舊的",
    how: () => "每天 01:15 量一次，沒成功會在 07:15、13:15、19:15 再試。",
    // A block of the Followers queue stops these runs too.
    read: ({ growth, queue }, now) => ({ at: instant(growth?.collection?.at), incomplete: growth?.collection?.collection_complete !== true, held: heldUntil(queue, now) }) },
];

const midnight = value => Date.parse(day(value) + "T00:00:00+08:00");
// A run's data is on the site by `due`; the page says :33, when it usually is.
const SHOWN_BEFORE = 2 * MINUTE;
function rounds(source, now, from, to) {
  const start = midnight(now), list = [];
  for (let offset = from; offset <= to; offset++) source.runs.forEach((minute, index) => {
    const run = start + offset * DAY + minute * MINUTE;
    list.push({ run, due: run + source.lag * MINUTE, first: index === 0, last: index === source.runs.length - 1 });
  });
  return list;
}

/** The next time new data is due on the site; always after `now`, from a run at `from` or later. */
function nextRound(source, collected, incomplete, now, from) {
  return rounds(source, now, -1, 2).find(round => {
    if (round.due - SHOWN_BEFORE <= now || round.run < from) return false;
    if (collected === null) return true;
    if (!source.daily) return round.run > collected;
    return incomplete || day(round.run) > day(collected) || collected < midnight(round.run) + source.runs[0] * MINUTE;
  }) ?? null;
}

/**
 * One source's state: ok, late (a run was missed or only part arrived: it
 * catches up by itself), stopped (needs a look) or unknown (cannot be read,
 * which is never taken as fine). `next` is { run, shown } or null. The time
 * that Steam's block held a source (`held`) counts as late, never as stopped.
 */
export function judge(source, receipt, now) {
  let read;
  try { read = source.read(receipt, now); } catch { read = { at: null }; }
  // A time in the future is not a collection time (ten minutes allow for clocks).
  const collected = read.at !== null && read.at !== undefined && read.at <= now + 10 * MINUTE ? read.at : null;
  const partial = collected !== null && read.incomplete === true;
  const held = read.held ?? 0, round = nextRound(source, collected, partial, now, held);
  const base = { id: source.id, source, at: collected, partial, held: held > (collected ?? held), next: round && { run: round.run, shown: round.due - SHOWN_BEFORE } };
  if (read.idle) return { ...base, state: "ok", idle: true };
  if (collected === null) return { ...base, state: "unknown" };
  if (now - Math.max(collected, held) > source.maxHours * HOUR) return { ...base, state: "stopped" };
  const due = rounds(source, now, -3, 0).filter(item => item.due <= now);
  if (partial) {
    // Part of the day's data: the day's last retry has had its chance, or it has
    // not. A source without retries only counts as late (its age decides the rest).
    const given = source.runs.length > 1 && due.some(item => item.last && item.run >= held && day(item.run) >= day(collected));
    return { ...base, state: given ? "stopped" : "late" };
  }
  const wanted = (source.daily ? due.filter(item => item.first) : due).at(-1 - source.slack);
  return { ...base, state: wanted && collected < wanted.run ? "late" : "ok" };
}

/** Every source and the site itself. `receipts`: { site, twitch, queue, igdb, descriptions, growth }. */
export function judgeAll(receipts, now) {
  return { site: judge(SITE, receipts.site, now), sources: SOURCES.map(source => judge(source, receipts, now)) };
}

const pad = value => String(value).padStart(2, "0");
/** 「08:33」 in Taiwan time. */
export const clock = value => new Date(value + 8 * HOUR).toISOString().slice(11, 16);
/** 「3/18」, with the year when it is far from `now`. */
export function shortDay(value, now) {
  const [year, month, date] = day(value).split("-").map(Number);
  return `${Math.abs(value - now) > 330 * DAY ? year + "/" : ""}${month}/${pad(date)}`;
}
/** 「08:33」 today, 「明天 08:33」, 「昨天 08:33」, else 「12/18 08:33」. */
export function when(value, now) {
  const gap = Math.round((midnight(value) - midnight(now)) / DAY);
  return (gap === 0 ? "" : gap === 1 ? "明天 " : gap === -1 ? "昨天 " : shortDay(value, now) + " ") + clock(value);
}
/** A time after a Chinese word: a space before a digit, none before 「昨天」. */
export const spaced = text => (/^\d/.test(text) ? " " : "") + text;
/** How long: 「40 分鐘」, 「快 4 小時」, 「3 個多小時」, 「2 天多」. */
export function duration(ms) {
  const minutes = Math.floor(ms / MINUTE), hours = Math.floor(minutes / 60), rest = minutes % 60;
  if (hours >= 48) return `${Math.floor(hours / 24)} 天${hours % 24 >= 3 ? "多" : ""}`;
  if (rest >= 40) return `快 ${hours + 1} 小時`;
  if (!hours) return `${minutes} 分鐘`;
  return rest >= 10 ? `${hours} 個多小時` : `${hours} 小時`;
}

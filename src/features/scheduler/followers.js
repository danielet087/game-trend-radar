import { HOUR, DAY, JOBS, num, appid, instant, day } from "./primitives.js";
import { queueGameState, wishlistQueueCounts } from "./queue.js";
import { clock, followersLimit, spaced, when } from "./freshness.js";
import { eachIn, gameWords, queryOf, rankOf } from "../../shared/search/words.ts";

// The Steam Followers queue in plain words: when the important games are done,
// about when each game's turn comes, and where one game is. Pure functions.
const HOURS = JOBS.find(job => job.id === "steam_catchup").hours;
/** An hour's checks are on the site at :33, with that hour's deploy. */
const SHOWN_AFTER = 33 * 60000;
const midnight = value => Date.parse(day(value) + "T00:00:00+08:00");
const count = value => Number(value).toLocaleString("zh-TW");

/** Games one run checks, and the most a day: the snapshot's own, else every run of the day at that size. */
export function followerLimits(queue) {
  const perRun = num(queue?.batch?.request_limit) || null;
  return { perRun, daily: num(queue?.summary?.daily_request_limit) || (perRun ? perRun * HOURS.length : null) };
}

/**
 * The runs that work on the snapshot's queue, in order: after its last batch
 * and not on the site yet, past Steam's cooldown, each with room in its day.
 * The first one after a 429 tries one game.
 */
export function* queueRounds(queue, now) {
  const { perRun, daily } = followerLimits(queue);
  if (!perRun) return;
  const last = instant(queue.batch?.last_updated_at) ?? instant(queue.generated_at) ?? now;
  const until = instant(queue.cooldown?.until) ?? 0;
  let testing = followersLimit(queue, now)?.blocked === true;
  const used = new Map([[queue.today_taipei, num(queue.summary?.today_attempts) ?? 0]]);
  const start = midnight(Math.min(last, now));
  for (let offset = 0; offset < 200; offset++) for (const hour of HOURS) {
    const at = start + offset * DAY + hour * HOUR, date = day(at), room = daily - (used.get(date) ?? 0);
    if (at <= last || at + SHOWN_AFTER <= now || at < until || room <= 0) continue;
    const size = testing ? 1 : Math.min(perRun, room);
    testing = false;
    used.set(date, (used.get(date) ?? 0) + size);
    yield { at, size };
  }
}

/** The run that reaches the game at `index` (0 first) of the queue. */
export function roundOf(queue, index, now) {
  let passed = 0;
  for (const round of queueRounds(queue, now)) if ((passed += round.size) > index) return round.at;
  return null;
}

/** 「今天 11:00」 with the day in front, for a sentence of its own. */
const dayTime = (at, now) => (day(at) === day(now) ? "今天 " : "") + when(at, now);
function turn(at, now, cold) {
  if (at === null) return "時間還不確定";
  if (at <= now) return `${clock(at)} 那輪查，${clock(at + SHOWN_AFTER)} 看得到`;
  return dayTime(at, now) + (cold ? " 以後" : "");
}

/** 「大約幾點查」 for each game of the queue, in its order. */
export function queueTimes(queue, now) {
  const rounds = queueRounds(queue, now), times = [];
  let round = null, left = 0;
  for (const game of queue.queue) {
    if (!left) { round = rounds.next().value ?? null; left = round?.size ?? Infinity; }
    left--;
    times.push(queueGameState(game, queue, now).awaitingGroup ? "先找群組 ID"
      : round && round.at <= now ? `${dayTime(round.at, now)}，${clock(round.at + SHOWN_AFTER)} 看得到` : turn(round?.at ?? null, now, game.cold === true));
  }
  return times;
}

const hourly = ({ amount, usual }) => amount < usual ? `改成每小時 ${amount} 款（原本 ${usual} 款）` : `照樣每小時 ${amount} 款`;

/**
 * What the page's first card says after a 429: { state, title, note }, or null
 * when there is nothing to know. The watchdog's issue says the same things
 * (limitProblems in scripts/radar-watchdog.cjs).
 */
export function followersNotice(queue, now) {
  const limit = followersLimit(queue, now);
  if (!limit) return null;
  const { ask, blocked, amount, usual, days, until, floor } = limit;
  if (!blocked) return ask ? { state: "late", title: `Followers 已經 ${days} 天沒被擋，要不要加回一級`,
    note: `現在每小時 ${amount} 款，原本 ${usual} 款。要加就跟 Claude 說，不說就維持。` } : null;
  const waits = until > now, stop = waits ? `停到${spaced(when(until, now))}` : "還沒恢復", then = waits ? "到時" : "下一輪";
  if (ask === "identity") return { state: "stopped", title: `Steam 擋下 Followers，試了 ${days} 天都沒過`,
    note: `${floor ? `每小時 ${amount} 款也被擋，不是次數的問題。` : ""}要不要換備用身分查，等你決定；不換就每天再試 1 款。` };
  if (ask === "cause") return { state: "stopped", title: `每小時 ${amount} 款也被 Steam 擋下，${stop}`,
    note: `不是次數的問題，要查原因。${then}再試 1 款。` };
  return { state: "late", title: `Steam 擋下 Followers，${stop}`, note: `${then}先查 1 款，過了${hourly(limit)}。會自己恢復，不用處理。` };
}

/** The card: { headline, note, today, daily, attempts, blocked }. */
export function followersSummary(queue, now) {
  if (!queue) return { headline: "待查清單讀不到", note: "沒有把待查當成 0 款，等一下再更新。", today: "今天查了", attempts: null, daily: null, blocked: null };
  const split = wishlistQueueCounts(queue, now), limit = followersLimit(queue, now);
  const waiting = split ? split.priority : num(queue.summary.ready_pending) ?? 0;
  const until = instant(queue.cooldown?.until), cooling = until !== null && until > now;
  const last = waiting ? roundOf(queue, waiting - 1, now) : null;
  const label = split ? "重要的" : "", left = `${label}還剩 ${count(waiting)} 款`;
  let headline;
  if (limit?.blocked) headline = `被 Steam 擋下，${cooling ? when(until, now) + " " : "下一輪"}先查 1 款`;
  else if (!waiting) headline = split ? "重要的都查完了" : "都查完了";
  else if (cooling) headline = `${left}，被 Steam 擋下，${when(until, now)} 後再查`;
  else if (last === null) headline = left;
  else if (last <= now) headline = `${left}，${turn(last, now)}`;
  else headline = `${left}，${when(last, now)} 查完`;
  const notes = [];
  if (limit?.blocked) notes.push(limit.ask === "identity" ? `試了 ${limit.days} 天都沒過。` : limit.floor ? `每小時 ${limit.amount} 款也被擋，要查原因。` : `過了${hourly(limit)}。`, waiting ? left + "。" : "");
  else if (limit) notes.push(`被擋過，現在每小時 ${limit.amount} 款（原本 ${limit.usual} 款）。`);
  if (split?.cold) notes.push(`冷門 ${count(split.cold)} 款排在後面，有空檔才查，不急。`);
  else if (split && !waiting) notes.push("冷門的也查完了。");
  if (num(queue.summary.parked)) notes.push(`${count(queue.summary.parked)} 款暫停處理。`);
  const gap = Math.round((midnight(now) - Date.parse(queue.today_taipei + "T00:00:00+08:00")) / DAY);
  return { headline, note: notes.join(""), today: gap === 0 ? "今天查了" : gap === 1 ? "昨天查了" : `${queue.today_taipei} 查了`,
    attempts: num(queue.summary.today_attempts), daily: followerLimits(queue).daily, blocked: num(queue.summary.today_429) };
}

/**
 * The site's Steam games by App ID: { name, words, followers, at }. The queue
 * and its checks only carry Steam's English names; people type the site's.
 */
export function siteGames(games) {
  return new Map(games.flatMap(game => {
    const id = appid(game.appid);
    return id === null ? [] : [[id, { name: game.name, followers: num(game.followers), at: instant(game.followersCheckedAt),
      words: gameWords(game) }]];
  }));
}

/**
 * 查一款遊戲: up to `limit` answers { name, text } for a name or App ID. The
 * queue and the paused games first, then the last 100 checks, then the other
 * games on the site (`games`, from siteGames) with their last count.
 */
export function findGame(queue, query, now, games = null, limit = 3) {
  const typed = queryOf(query);
  if (!typed.text || !queue) return [];
  const id = appid(typed.text), found = [];
  // The rules of the header's search, after an App ID or a whole name; words in another order last.
  const rank = words => words.names.includes(typed.text) ? 0 : Math.min(rankOf(words, typed), eachIn(words, typed) ? 5 : Infinity);
  const add = (game, order, answer) => {
    const number = Number(game.appid), site = games?.get(number);
    const score = number === id ? 0 : Math.min(rank(gameWords(game)), site ? rank(site.words) : Infinity);
    if (score < Infinity && !found.some(item => item.appid === number))
      found.push({ appid: number, name: site?.name || game.name || `App ID ${number}`, score, order, answer });
  };
  queue.queue.forEach((game, index) => add(game, 0, () => {
    const place = `排第 ${count(game.position || index + 1)}`, state = queueGameState(game, queue, now);
    if (state.awaitingGroup) return `${place}，要先找到群組 ID 才能查`;
    if (game.cold === true) return `冷門，有空檔才查（${place}）`;
    const at = roundOf(queue, index, now);
    return at === null ? place : at <= now ? `${place}，${turn(at, now)}` : `${place}，${dayTime(at, now)} 左右查`;
  }));
  for (const game of queue.parked) add(game, 1, () => "暫停處理，要先解決群組資料");
  const events = [...(queue.events || [])].sort((a, b) => (instant(b.at) ?? 0) - (instant(a.at) ?? 0));
  for (const event of events) {
    const at = instant(event.at);
    if (at === null || at > now + HOUR) continue;
    const followers = num(event.official_followers);
    add(event, 2, () => event.http === 429 || /rate_limit/.test(String(event.status)) ? `${dayTime(at, now)} 查的時候被 Steam 擋下，會再查`
      : event.status !== "ok" ? `${dayTime(at, now)} 查過但沒查到，會再查`
      : `${dayTime(at, now)} 查過${followers === null ? "" : `，${count(followers)} 人`}`);
  }
  for (const [number, { name, followers, at }] of games ?? [])
    add({ appid: number, name }, 3, () => followers === null || at === null ? "還沒有關注人數" : `${dayTime(at, now)} 查過，${count(followers)} 人`);
  return found.sort((a, b) => a.score - b.score || a.order - b.order).slice(0, limit).map(({ name, answer, appid: found }) => ({ appid: found, name, text: answer() }));
}

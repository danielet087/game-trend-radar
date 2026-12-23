// The checks behind the launch and heat rules, run with the same code the
// pages run. Shared by the backtest scripts (backtest_launch_advice.mjs,
// backtest_heat_signals.mjs) and the monthly review (rule_review.mjs); each
// takes what readLaunches(dir) returns (scripts/launch_sample.mjs).
import { HOUR } from '../src/features/twitch/metrics.js';
import { dateStart } from '../src/features/twitch/series.js';
import { analyzeCooldown } from '../src/features/twitch/cooldown-model.js';
import { LAUNCH_RULES, PEER_CURVE, doublingViewers, earlyCall, peerComparison } from '../src/features/twitch/launch-model.js';
import { quantile } from '../src/features/twitch/statistics-model.js';
import { projectRows } from '../src/features/twitch/region-views.js';
import { prereleaseActivity, prereleaseCall } from '../src/features/twitch/plan-prerelease.js';
import { planVerdicts } from '../src/features/twitch/plan-game.js';
import { RULE, fitFacts, fitGame } from '../src/features/twitch/channel-fit.js';
import { FIT_SIZES, SLOT_DAYS, SLOT_DEFAULTS, regionHours, slotLength, slotNumbers } from '../src/features/twitch/stream-slot-model.js';
import { adviceOf, inFirstWeek } from '../src/features/twitch/trend-verdict.js';
import { dayStartOf, regionDayOf } from '../src/features/twitch/stream-heat-model.js';
import { CHINESE_DAILY_HEAT_HITS, cooldownThreshold } from '../src/features/twitch/cooldown-model.js';
import { dayOf } from '../src/features/twitch/series.js';
import { awareTime, todayInTaipei } from '../src/domain/dates.mjs';
import { nintendoInTaipei } from '../src/domain/release-audit.mjs';

const DAY = 24 * HOUR;
const median = values => quantile(values, .5);

/** Small launches (first day 50-2,999, ten days known) with the median of the next week (days 4-10, 1-based). */
export function smallLaunches(launches) {
  return launches.filter(l => l.value(0) >= 50 && l.value(0) < LAUNCH_RULES.popular && l.days.length >= 10)
    .map(l => {
      const week = [3, 4, 5, 6, 7, 8, 9].map(l.value).filter(value => value !== null);
      return week.length >= 4 ? { ...l, week: median(week) } : null;
    }).filter(Boolean);
}

/** A small launch that still had 100 viewers a day the next week. */
export const stillWatched = l => l.week >= 100;

/** The site's trial rule: 300+ in the first 24 hours and 200+ on day 3. */
export const trialRule = l => l.value(0) >= LAUNCH_RULES.firstDay && (l.value(2) ?? 0) >= LAUNCH_RULES.trialDay;

/** How a rule split the small launches, and how many on each side were still watched. */
export function ruleOutcome(small, test) {
  const flagged = small.filter(test), rest = small.filter(l => !test(l));
  return { small: small.length, flagged: flagged.length, held: flagged.filter(stillWatched).length,
    rest: rest.length, restHeld: rest.filter(stillWatched).length };
}

/**
 * The launch-day calls (EARLY_RULES) replayed hour by hour over each launch's
 * first 24 hours, as the pages would have shown them: the first call stands
 * and is checked against the first day (hot: 3,000 or more, pass: 300 or
 * more, fail: under 300). `open` launches had no call within 24 hours.
 */
export function earlyOutcome(launches) {
  const known = launches.filter(l => l.value(0) !== null && Number.isFinite(l.launchAt));
  const calls = { hot: { said: 0, right: 0 }, pass: { said: 0, right: 0 }, fail: { said: 0, right: 0 } };
  const right = { hot: first => first >= LAUNCH_RULES.popular, pass: first => first >= LAUNCH_RULES.firstDay, fail: first => first < LAUNCH_RULES.firstDay };
  let open = 0;
  for (const l of known) {
    let call = null;
    for (let now = l.launchAt + HOUR; now < l.launchAt + DAY && !call; now += HOUR) call = earlyCall(l.rows, l.launchAt, now)?.call ?? null;
    if (!call) { open++; continue; }
    calls[call].said++;
    if (right[call](l.value(0))) calls[call].right++;
  }
  return { launches: known.length, open, ...calls };
}

/** Launches watched two weeks (or that already doubled), each marked a dark horse when a later day doubled the first. */
export function darkHorseLaunches(launches) {
  return launches.filter(l => l.value(0) >= 50 && l.value(2) !== null).map(l => {
    const later = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].filter(k => l.value(k) !== null);
    return { ...l, dark: later.some(k => l.value(k) >= 2 * l.value(0)), lasting: later.some(k => k >= 7 && l.value(k) >= 2 * l.value(0)) };
  }).filter(l => l.days.length >= 14 || l.dark);
}

/**
 * Whether a launch whose first day was under the bar was ever labelled: on some
 * whole day L (3rd to 14th) a day so far reached the bar and lateStart times the
 * first, and day L kept the label's rule (launchAdvice: candidate to day 7, burning after).
 * The doubling days count without their largest stream (doublingViewers), as the label does.
 */
export function lateDarkHorse(l, floor = LAUNCH_RULES.firstDay) {
  const first = l.value(0), R = LAUNCH_RULES;
  const double = k => (l.days ? doublingViewers(l.days[k]) : null) ?? l.value(k);
  if (!(first > 0) || first >= floor || l.value(2) === null) return false;
  for (let L = 2; L <= R.labelUntil; L++) {
    const latest = l.value(L);
    if (latest === null) continue;
    const off = Array.from({ length: L }, (_, k) => double(k + 1)).some(v => v !== null && v >= floor && v >= first * R.lateStart);
    if (!off) continue;
    if (L <= R.candidateUntil ? l.value(2) >= first * R.darkHorse && latest >= first : L >= R.burningFrom && double(L) >= first * R.burning) return true;
  }
  return false;
}

/** The dark-horse rule (day 3 at least the first day) for launches whose first day reached `floor`;
 * `late`: those under it that took off later (2026-12-06), counted on their own; `labels`: how many of all
 * the labelled ones were dark horses (2026-12-23), among launches whose two weeks are over, because one that
 * doubled early is known before one that never will. Doubling as another platform opens counts too (the owner). */
export function darkHorseOutcome(watched, floor = LAUNCH_RULES.firstDay) {
  const dark = watched.filter(l => l.dark);
  const flagged = watched.filter(l => l.value(0) >= floor && l.value(2) >= l.value(0) * LAUNCH_RULES.darkHorse);
  const caught = flagged.filter(l => l.dark);
  const lateFlagged = watched.filter(l => lateDarkHorse(l, floor));
  const labelled = [...flagged, ...lateFlagged].filter(l => l.days.length >= 14);
  return { watched: watched.length, dark: dark.length, lasting: dark.filter(l => l.lasting).length,
    eligible: dark.filter(l => l.value(0) >= floor).length, flagged: flagged.length, caught: caught.length,
    caughtLasting: caught.filter(l => l.lasting).length,
    late: { eligible: dark.filter(l => l.value(0) < floor).length, flagged: lateFlagged.length,
      caught: lateFlagged.filter(l => l.dark).length },
    labels: { said: labelled.length, right: labelled.filter(l => l.dark).length } };
}

/** Cooldown calls by the fixed 3,000 rule and the own-peak rule on the game page's worldwide days. */
export function cooldownOutcome(games) {
  const rules = { threshold: { covered: 0, calls: [] }, peak: { covered: 0, calls: [] } };
  const earlier = [];
  for (const { game, rows, now } of games) {
    const data = analyzeCooldown(rows, { region: 'global', now });
    const reference = game.release_reference?.precision === 'day' ? dateStart(game.release_reference.date) : null;
    const record = (rule, covered, episodes) => {
      if (!covered) return;
      rules[rule].covered++;
      for (const episode of episodes) {
        const confirmed = Date.parse(episode.confirmedAt);
        const back = episode.recoveryAt ? Date.parse(episode.recoveryAt) : null;
        rules[rule].calls.push({ back7: back !== null && back - confirmed < 7 * DAY,
          day: Number.isFinite(reference) && confirmed >= reference ? (confirmed - reference) / DAY : null });
      }
    };
    record('threshold', data.popularAt !== null, data.episodes);
    record('peak', data.peakCooldown.peak?.median >= data.peakCooldown.minPeak, data.peakCooldown.episodes);
    const [fixed, own] = [data.episodes[0]?.confirmedAt, data.peakCooldown.episodes[0]?.confirmedAt].map(Date.parse);
    if (Number.isFinite(fixed) && Number.isFinite(own)) earlier.push((fixed - own) / DAY);
  }
  return { games: games.length, rules, earlier };
}

/** Same-age labels on day k (0-based) against day k + 5, for launches with 300+ on their first day. */
export function sameAgeOutcome(launches) {
  const outcome = {};
  let counted = 0;
  for (const { days } of launches) {
    const first = days[0]?.median;
    if (!(first >= LAUNCH_RULES.firstDay)) continue;
    counted++;
    for (const day of days) {
      const later = days[day.index + 5];
      if (day.median === null || !PEER_CURVE[day.index] || !PEER_CURVE[later?.index] || later.median === null) continue;
      const { verdict } = peerComparison(days.slice(0, day.index + 1), first);
      const entry = outcome[verdict] ||= { labels: 0, above: 0 };
      entry.labels++;
      entry.above += later.median / first >= PEER_CURVE[later.index][1];
    }
  }
  return { launches: counted, outcome };
}

/**
 * The same-age curve (PEER_CURVE) recomputed: each day's median against the
 * first 24 hours, as [lower quartile, median, upper quartile] over launches
 * with at least 50 viewers in their first 24 hours, each column made
 * non-increasing with age.
 */
export function sameAgeCurve(launches) {
  const sample = launches.filter(({ days }) => days[0]?.median >= 50);
  const curve = {}, previous = [Infinity, Infinity, Infinity];
  for (let k = 2; k <= 20; k++) {
    const ratios = sample.map(({ days }) => days[k]?.median == null ? null : days[k].median / days[0].median).filter(value => value !== null);
    if (ratios.length < 8) break;
    const row = [.25, .5, .75].map((q, i) => Math.min(previous[i], quantile(ratios, q)));
    row.forEach((value, i) => { previous[i] = value; });
    curve[k] = row.map(value => Number(value.toFixed(3)));
  }
  return { sample: sample.length, curve };
}

/**
 * 提前試玩's conclusion (plan-prerelease.js) for the launches followed through
 * the three days before them (not a full release after Early Access): the
 * games with an hour of 450 viewers on 15 channels then (plan: 值得試播)
 * and the others streamed (wait), each with how many had a first day of 3,000
 * viewers or more (the median hour of the 24 after the launch, from 12 hours)
 * and how many still had 1,000 on days 7-9 (hours 144-216, from 36 hours).
 */
export function prelaunchOutcome(launches) {
  const calls = { plan: { said: 0, hot: 0, lasting: 0 }, wait: { said: 0, hot: 0, lasting: 0 } };
  let followed = 0;
  for (const l of launches) {
    if (l.kind === 'full_release' || !Number.isFinite(l.launchAt)) continue;
    const hourOf = row => Date.parse(row.hour), observed = row => row.status === 'observed' && Number.isFinite(row.viewer_count);
    if (!l.rows.some(row => observed(row) && hourOf(row) >= l.launchAt - 3 * DAY && hourOf(row) < l.launchAt)) continue;
    const first = l.rows.filter(row => observed(row) && hourOf(row) >= l.launchAt && hourOf(row) < l.launchAt + DAY).map(row => row.viewer_count);
    if (first.length < 12) continue;
    followed++;
    const activity = prereleaseActivity(l.rows, projectRows(l.rows, 'zh'), l.launchAt - 1);
    if (!activity) continue;
    const side = calls[prereleaseCall(activity)];
    side.said++;
    if (median(first) >= LAUNCH_RULES.popular) side.hot++;
    const week = l.rows.filter(row => observed(row) && hourOf(row) >= l.launchAt + 6 * DAY && hourOf(row) < l.launchAt + 9 * DAY).map(row => row.viewer_count);
    if (week.length >= 36 && median(week) >= 1000) side.lasting++;
  }
  return { followed, ...calls };
}

/**
 * 中文區's advice replayed on the last `nights` closed nights (from 08:00),
 * asked at each of `clocks` (hours after the night's start: 4.5 is 12:30,
 * 14.5 is 22:30) with the code the pages run (plan-game.js planVerdicts), and
 * scored against whether that night ended with four hours at 100 viewers.
 * Games that never had a Chinese hour at 100 in the span are left out (they
 * cannot be called worth streaming). Each chip counts as said, and right
 * when the night ended hot; `missed` counts hot nights with neither 值得開
 * nor 值得試播.
 */
export function chineseOutcome(games, { nights = 14, clocks = [4.5, 14.5] } = {}) {
  const line = cooldownThreshold('zh'), latest = Math.max(...games.map(item => item.now));
  const last = dayStartOf(regionDayOf(latest, 'zh'), 'zh') - DAY, first = last - (nights - 1) * DAY;
  const said = {}, tally = word => (said[word] ||= { said: 0, right: 0 });
  let hotNights = 0, missed = 0;
  for (const { game, rows, now: end, releaseTime, earlyAt } of games) {
    const zhRows = projectRows(rows, 'zh');
    const byHour = new Map(zhRows.filter(row => row.status === 'observed' && Number.isFinite(row.viewer_count)).map(row => [Date.parse(row.hour), row.viewer_count]));
    if (![...byHour].some(([at, viewers]) => at >= first - 3 * DAY && viewers >= line)) continue;
    for (let start = first; start <= last && start + DAY <= end; start += DAY) {
      const values = Array.from({ length: 24 }, (_, i) => byHour.get(start + i * HOUR)).filter(value => value !== undefined);
      const hits = values.filter(value => value >= line).length, hot = hits >= CHINESE_DAILY_HEAT_HITS;
      // Only nights that can be judged: hot, or too few hours at the line even with the missing ones.
      if (!hot && hits + 24 - values.length >= CHINESE_DAILY_HEAT_HITS) continue;
      if (hot) hotNights++;
      let positive = false;
      for (const clock of clocks) {
        const now = start + clock * HOUR;
        if (now >= end) continue;
        const word = adviceOf(planVerdicts(game, rows, zhRows, { date: dayOf(now), now, releaseTime, earlyAt }).verdicts.zh);
        const side = tally(word);
        side.said++;
        if (hot) side.right++;
        if (word === '值得開' || word === '值得試播') positive = true;
      }
      if (hot && !positive) missed++;
    }
  }
  return { nights, from: dayOf(first + 8 * HOUR), to: dayOf(last + 8 * HOUR), hotNights, missed, said };
}

/**
 * 中文區's first week (trend-verdict.js FIRST_WEEK) replayed each day at
 * `clock` (hours after the night's start, 4.5 is 12:30) over the last `asks`
 * days whose night and the two after it have closed, with the code the pages
 * run (plan-game.js planVerdicts): the cases the rule made 先觀察, against the
 * first-week cases left 先不用排 because the worldwide verdict was 先不用排 or
 * 已退燒. A case reached when a Chinese hour had 100 viewers in those three
 * nights. `launches` (readLaunches') leaves out the games with no launch near
 * the span, which cannot be in a first week.
 */
export function firstWeekOutcome(games, { asks = 14, clock = 4.5, launches = null } = {}) {
  const line = cooldownThreshold('zh'), latest = Math.max(...games.map(item => item.now));
  const last = dayStartOf(regionDayOf(latest, 'zh'), 'zh') - 3 * DAY, first = last - (asks - 1) * DAY;
  const near = at => at >= first - 15 * DAY && at <= last + 15 * DAY;
  const launched = launches && new Set(launches.filter(l => near(l.launchAt)).map(l => l.id));
  const rule = { said: 0, reached: 0 }, control = { said: 0, reached: 0 };
  for (const { id, game, rows, now: end, releaseTime, earlyAt } of games) {
    if (launched && !launched.has(id) && !near(earlyAt)) continue;
    const zhRows = projectRows(rows, 'zh');
    const busy = zhRows.filter(row => row.status === 'observed' && row.viewer_count >= line).map(row => Date.parse(row.hour));
    for (let start = first; start <= last && start + 3 * DAY <= end; start += DAY) {
      const now = start + clock * HOUR, { launch, verdicts } = planVerdicts(game, rows, zhRows, { date: dayOf(now), now, releaseTime, earlyAt });
      const side = verdicts.zh.firstWeek ? rule : inFirstWeek(launch, now) && ['skip', 'cooled'].includes(verdicts.global.group)
        && adviceOf(verdicts.zh) === '先不用排' ? control : null;
      if (!side) continue;
      side.said++;
      if (busy.some(at => at >= start && at < start + 3 * DAY)) side.reached++;
    }
  }
  return { asks, from: dayOf(first + 8 * HOUR), to: dayOf(last + 8 * HOUR), rule, control };
}

/**
 * 開台選題's worldwide 值得開 for 我的台 (channel-fit.js) replayed on the last
 * `days` closed days (2026-12-23, the owner: 「對」): asked each morning at `clock`
 * (10.5 is 10:30) for the default channel, in its own slot and in the evening,
 * with the code the deploy runs. Right when that same day's slot, once over,
 * had what the label promises: enough viewers beside the largest channel and
 * few enough channels ahead. A slot with under half its hours on record is
 * left out. `games` counts the games behind the labels: one that stays 值得開
 * all month is many labels.
 */
export function channelFitOutcome(games, { days = 30, clock = 10.5 } = {}) {
  const slots = { noon: SLOT_DEFAULTS, evening: { ...SLOT_DEFAULTS, start: 19, end: 23 } };
  const size = FIT_SIZES.indexOf(SLOT_DEFAULTS.viewers), enough = RULE.enough * SLOT_DEFAULTS.viewers, labelled = new Set();
  const today = dateStart(dayOf(Math.max(...games.map(item => item.now)))), first = today - days * DAY;
  const said = { noon: { said: 0, right: 0 }, evening: { said: 0, right: 0 } };
  for (const { id, game, rows, now: end, releaseTime, earlyAt } of games) {
    const zhRows = projectRows(rows, 'zh');
    const busy = rows.filter(row => row.status === 'observed' && row.viewer_count >= enough).map(row => Date.parse(row.hour));
    for (let start = first; start < today; start += DAY) {
      const now = start + clock * HOUR;
      // Not tracked then, or no hour in the days the label reads with enough viewers: it cannot be 值得開.
      if (now < Date.parse(game.first_hour) || now >= end || !busy.some(at => at >= start - SLOT_DAYS * DAY && at < start)) continue;
      const facts = fitFacts(planVerdicts(game, rows, zhRows, { date: dayOf(now), now, releaseTime, earlyAt }), rows, zhRows), cache = new Map();
      for (const [key, slot] of Object.entries(slots)) {
        if (fitGame(facts, slot, cache).global[0] !== 'hot') continue;
        // That day alone: the hours begin at its midnight.
        const own = slotNumbers(regionHours(rows, 'global', start, start + DAY), slot.start, slotLength(slot), { since: 0, last: 0 });
        if (!Number.isFinite(own?.ahead[size])) continue;
        labelled.add(id);
        said[key].said++;
        if (own.rest >= enough && own.ahead[size] <= RULE.top) said[key].right++;
      }
    }
  }
  return { days, from: dayOf(first), to: dayOf(today - DAY), games: labelled.size, ...said };
}

/**
 * Whether a version opened on the Taiwan day the site gives it, where a store says when
 * it really opened (2026-12-22 21:10, the owner: 「2. 對」). NS and NS2: an eShop's launch
 * discount (the console backend's platform_on_sale) against the page's day. Steam: the
 * time its store page gives once a game is out (store_facts release.at) against the
 * catalog's. `now` leaves out what is still to come. Each side: { measured, right }.
 */
export function releaseDayOutcome({ catalog, facts, consoles }, now) {
  const nintendo = { measured: 0, right: 0 }, steam = { measured: 0, right: 0 };
  const count = (side, at, day) => {
    if (at === null || at > now || !day) return;
    side.measured++;
    if (todayInTaipei(new Date(at)) === day) side.right++;
  };
  for (const game of consoles?.games ?? []) {
    for (const [platform, sale] of Object.entries(game.platform_on_sale ?? {})) {
      const row = [...(game.releases ?? []), ...(game.earlier_releases ?? [])].find(release => release?.platform === platform);
      count(nintendo, awareTime(sale?.time_utc), row && nintendoInTaipei(row).date);
    }
  }
  for (const game of catalog?.games ?? []) {
    const planned = awareTime(game.release_time_utc);
    count(steam, awareTime(facts?.games?.[String(game.appid)]?.release?.at), planned !== null && todayInTaipei(new Date(planned)));
  }
  return { nintendo, steam };
}

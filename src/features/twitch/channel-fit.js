import { HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';
import { FIT_SIZES, SLOT_FIRST, regionHours, slotLength, slotNumbers } from './stream-slot-model.js';

// 開台選題 for 我的台: whether a game suits a channel of this size in this
// slot (the owner, 2026-12-22: 標籤照「我的台」算). It sits on top of the
// site's own verdicts (trend-verdict.js), whose thresholds do not move.
// The judging lives only here and the pages get codes from it: a label, a
// reason and, for some, one more value (channelFit, chineseFit). fit-words.js
// turns the codes into sentences. Only the deploy (build_twitch_plan.mjs) and
// plan-list.js import this module, so it can leave the browser in one step.

const DAY = 24 * HOUR;
export const RULE = Object.freeze({ enough: 2, ample: 4, top: 9, crowded: 20, channels: 25, days: 3, largest: 0.6, nightHours: 4, nightChannels: 2 });
export const REGIONS = Object.freeze(['global', 'zh']);

const sizeAt = size => FIT_SIZES.indexOf(size);
const aloneIn = slot => slot?.share !== null && slot?.share >= RULE.largest;

/**
 * 全球: [label, reason, more]. `why` holds the codes of the site's own verdict
 * (globalWhy), `better` finds another slot of the same length that is 值得開
 * with more viewers, `young` under three days since the launch, `latest` the latest
 * hour's channels ahead while no slot has closed since the launch.
 */
export function channelFit({ base, why, slot, better = () => null, young = false, latest = null }, size) {
  const i = sizeAt(size), enough = RULE.enough * size, alone = aloneIn(slot), ahead = slot?.ahead[i] ?? 0;
  if (base.group === 'unknown') return ['unknown', ...why];
  if (base.group === 'skip') return ['skip', why[0] === 'prelaunch' ? 'prelaunch' : alone && slot.viewers >= enough ? 'one_stream' : slot?.rest >= enough ? 'small' : 'quiet'];
  if (!slot) {
    if (!young) return ['unknown', 'gap'];
    if (base.group === 'cooled') return ['cooled', 'quiet'];
    if (latest?.[i] >= RULE.crowded) return ['crowded', 'crowded'];
    return base.pulse ? ['watch', ...why] : ['trial', 'fresh'];
  }
  if (slot.rest < enough) {
    const reason = alone && slot.viewers >= enough ? 'one_stream' : 'quiet';
    const other = better();
    if (other) return ['shift', reason, other.start];
    return [['hot', 'cooled'].includes(base.group) ? 'cooled' : 'skip', reason];
  }
  if (ahead >= RULE.crowded) return ['crowded', 'crowded'];
  const reason = ahead > RULE.top ? 'behind' : alone ? 'one_stream' : slot.rest < RULE.ample * size ? 'thin'
    : slot.channels < RULE.channels ? 'few_channels' : young ? 'fresh' : null;
  if (!reason) return ['hot', 'clear'];
  return base.group === 'horse' ? ['horse', ...why] : ['trial', reason];
}

/** 中文區: only a night the site calls 值得開 goes on, with more than one channel watched that night (`broad`). */
export function chineseFit({ base, why, broad, slot, better = () => null, young = false, latest = null }, size) {
  const i = sizeAt(size);
  if (base.pulse) return ['watch', ...why];
  if (base.group !== 'hot') return [base.group, ...why];
  if (!broad) return ['watch', slot && slot.viewers < size ? 'zh_one_late' : 'zh_one_night'];
  if (!slot) {
    if (!young) return ['unknown', 'gap'];
    return latest?.[i] >= RULE.crowded ? ['crowded', 'crowded'] : ['trial', 'fresh'];
  }
  const alone = aloneIn(slot), ahead = slot.ahead[i] ?? 0;
  if (slot.rest < size) {
    const other = better();
    if (other) return ['shift', slot.viewers >= size ? 'one_stream' : 'quiet', other.start];
    return ['watch', alone ? 'one_stream' : 'quiet'];
  }
  if (ahead >= RULE.crowded) return ['crowded', 'crowded'];
  if (ahead > RULE.top) return ['trial', 'behind'];
  if (alone) return ['trial', 'one_stream'];
  return young ? ['trial', 'fresh'] : ['hot', 'clear'];
}

/** Another slot of the same length, not overlapping, that is 值得開 with more viewers than this one: the one with the most viewers beside its largest channel. */
function betterSlot(numbers, start, length, size, passes) {
  const own = new Set(Array.from({ length }, (_, k) => (start + k) % 24));
  let best = null;
  for (let other = 0; other < 24; other++) {
    const slot = numbers[other];
    if (!slot || Array.from({ length }, (_, k) => (other + k) % 24).some(hour => own.has(hour))) continue;
    if (!(slot.viewers > (numbers[start]?.viewers ?? 0)) || !passes(slot, size)) continue;
    if (!best || slot.rest > best.rest) best = { start: other, rest: slot.rest };
  }
  return best;
}

// The hours since a launch as a code (trend-verdict.js launchPulse's labels).
const PULSE = { 剛上市: 'new', 剛開放: 'new', 還沒人播: 'nobody', 一兩台在撐: 'carried', 人數上升中: 'up', 人數持平: 'flat', 人數下滑中: 'down' };
const FIRST_WEEK = { 還沒人播: 'week_nobody', 最近沒人播: 'week_lately', 有人播但人不多: 'week_few' };
const recorded = verdict => verdict.label === '剛開始記錄' ? 'new' : 'gap';

function globalWhy(base, launch) {
  if (base.group === 'unknown') return [recorded(base)];
  if (base.group === 'skip') return [launch.stage === 'prelaunch' ? 'prelaunch' : 'small'];
  if (base.group === 'horse') return [launch.darkHorse?.kind === 'burning' ? 'horse_burning' : launch.darkHorse?.late ? 'horse_late' : 'horse'];
  return base.pulse ? ['launch_day', PULSE[base.label] ?? 'new'] : ['base'];
}

function chineseWhy(base, night, silent) {
  if (base.group === 'unknown') return [recorded(base)];
  // The launch day's hours speak before the nights do (chineseVerdict).
  const quiet = !night || ['skip', 'unknown'].includes(night.call);
  if (base.firstWeek && FIRST_WEEK[base.label]) return [FIRST_WEEK[base.label]];
  if (base.pulse && quiet) return PULSE[base.label] ? ['launch_day', PULSE[base.label]] : ['gap'];
  if (base.group === 'skip' && night?.why === 'low' && silent) return ['zh_none'];
  return [night?.why ?? 'low'];
}

const knownBy = (row, now) => !(Date.parse(row.generated_at) > now);
const watchedChannels = row => row.streamer_counts_above_viewers?.[0] ?? null;

/**
 * What one game's result depends on besides 我的台, as known at `asOf`: the
 * site's verdicts as codes, each region's last days by the hour, and 中文區's
 * nights. `plan` is planVerdicts' result.
 */
export function fitFacts(plan, rows, zhRows) {
  const { verdicts: base, launch, days, asOf, pre } = plan;
  // A past date is seen from its last moment, so its own day counts as closed.
  const today = dateStart(dayOf(asOf)), from = today - SLOT_FIRST * DAY, startAt = launch.anchor?.startAt ?? null;
  const hours = { global: regionHours(rows, 'global', from, asOf), zh: regionHours(zhRows, 'zh', from, asOf) };
  const nightStart = dateStart(days.zh.date) + 8 * HOUR, night = days.zh.night;
  const inNight = start => zhRows.filter(row => { const at = Date.parse(row.hour);
    return at >= start && at < start + DAY && at <= asOf && knownBy(row, asOf) && row.status === 'observed'; });
  // The night's fourth busiest hour by channels over the lowest tier, the one behind the first gate and the card's 昨晚 N 台有人看.
  const fourth = list => list.map(row => watchedChannels(row) ?? 0).sort((a, b) => b - a)[RULE.nightHours - 1] ?? 0;
  const last = night?.last ? inNight(dateStart(night.last.date) + 8 * HOUR) : [], tonight = inNight(nightStart);
  const counted = last.some(row => watchedChannels(row) !== null);
  const broad = night?.why === 'broad' || !counted || fourth(last) >= RULE.nightChannels || fourth(tonight) >= RULE.nightChannels;
  const watched = { last: counted ? fourth(last) : 0, tonight: fourth(tonight) };
  // Nobody streamed it in Chinese in any recorded hour of the last three nights to now.
  const lately = zhRows.filter(row => { const at = Date.parse(row.hour); return at >= nightStart - 3 * DAY && at <= asOf && knownBy(row, asOf) && row.status !== 'missing'; })
    .map(row => row.status === 'absent' ? 0 : row.streamer_count).filter(Number.isFinite);
  const silent = lately.length > 0 && lately.every(value => value === 0);
  return { pre: Boolean(pre), base, hours, silent, broad,
    why: { global: globalWhy(base.global, launch), zh: chineseWhy(base.zh, night, silent) },
    young: Number.isFinite(startAt) && asOf - startAt < RULE.days * DAY, since: Number.isFinite(startAt) ? (startAt - from) / HOUR : null,
    age: Number.isFinite(startAt) ? Math.floor((asOf - startAt) / DAY) : null,
    watched: watched.tonight > watched.last ? { night: 'tonight', count: watched.tonight }
      : { night: !night?.last || night.last.lastNight ? 'last' : night.last.date, count: watched.last } };
}

const slotsOf = (facts, region, length, cache) => {
  const key = `${region}:${length}`;
  if (!cache.has(key)) cache.set(key, Array.from({ length: 24 }, (_, start) => slotNumbers(facts.hours[region], start, length, { since: facts.since })));
  return cache.get(key);
};

/** Both regions' [label, reason, more] for one channel ({ viewers, start, end }). `cache` keeps a game's slot numbers between channels. */
export function fitGame(facts, channel, cache = new Map()) {
  if (facts.pre) return { global: ['pre', 'pre'], zh: ['pre', 'pre'] };
  const length = slotLength(channel), result = {};
  for (const region of REGIONS) {
    const numbers = slotsOf(facts, region, length, cache), slot = numbers[channel.start], rule = region === 'zh' ? chineseFit : channelFit;
    const input = { base: facts.base[region], why: facts.why[region], broad: facts.broad, young: facts.young, latest: facts.hours[region].findLast(Boolean)?.above ?? null };
    const passes = (other, size) => rule({ ...input, slot: other }, size)[0] === 'hot';
    const better = () => betterSlot(numbers, channel.start, length, channel.viewers, passes);
    result[region] = rule({ ...input, slot, better }, channel.viewers);
  }
  return result;
}

/**
 * The game page's four things, each { key, ok, code } with the numbers its
 * words need; all four pass exactly when the label is 值得開. Null when the
 * region has nothing to check (no closed slot since the launch, no data, 中文區
 * without a Chinese channel); only the first when hardly anyone watches the slot.
 */
export function fitChecks(facts, channel, region) {
  const base = facts.base[region], zh = region === 'zh', size = channel.viewers;
  const slot = slotNumbers(facts.hours[region], channel.start, slotLength(channel), { since: facts.since });
  if (facts.pre || !slot || base.group === 'unknown' || (zh && facts.silent)) return null;
  const least = (zh ? 1 : RULE.enough) * size, alone = aloneIn(slot), ahead = slot.ahead[sizeAt(size)] ?? 0;
  const seen = slot.rest >= (zh ? 1 : RULE.ample) * size;
  const checks = [{ key: 'seen', ok: seen, code: seen ? 'seen' : alone && slot.viewers >= least ? 'one_stream' : slot.rest < least ? 'quiet' : 'thin', viewers: slot.viewers }];
  if (slot.rest < least) return checks;
  checks.push({ key: 'place', ok: ahead <= RULE.top, code: 'place', ahead });
  const many = zh || slot.channels >= RULE.channels;
  checks.push({ key: 'spread', ok: many && !alone && (!zh || facts.broad), code: many || alone ? 'watched' : 'few_channels', channels: slot.channels,
    watched: zh ? facts.watched : { night: null, count: slot.watched }, share: zh && !facts.broad ? Math.max(slot.share ?? 0, RULE.largest) : slot.share });
  if (facts.young) checks.push({ key: 'lasting', ok: false, code: 'young', age: facts.age });
  else if (zh) checks.push({ key: 'lasting', ok: base.group === 'hot', code: base.group === 'hot' ? 'nights' : facts.why.zh[0] });
  else {
    const small = base.group === 'skip';
    checks.push({ key: 'lasting', ok: !small, code: small ? 'small' : 'days', days: slot.rests.length, seen: slot.rests.filter(rest => rest >= least).length });
  }
  return checks;
}

// The lookup for every 我的台: a character a cell, [size][start][end - 1], from the results in use (plan-file.js tableFit reads it).
/** Every game's result for every channel: { codes, games: { id: { global, zh } } }; a region alike everywhere is one character. */
export function fitTable(entries) {
  const codes = [], known = new Map(), games = {};
  const mark = fit => {
    const key = JSON.stringify(fit);
    if (!known.has(key)) { known.set(key, String.fromCharCode(48 + codes.length)); codes.push(fit); }
    return known.get(key);
  };
  for (const [id, facts] of entries) {
    const cache = new Map(), cells = { global: '', zh: '' };
    for (const viewers of FIT_SIZES) for (let start = 0; start < 24; start++) for (let end = 1; end <= 24; end++) {
      // A slot has at least an hour; the empty cell repeats its neighbour.
      const fit = end === start ? null : fitGame(facts, { viewers, start, end }, cache);
      for (const region of REGIONS) cells[region] += fit ? mark(fit[region]) : cells[region].at(-1);
    }
    games[id] = Object.fromEntries(REGIONS.map(region => [region, [...cells[region]].every(cell => cell === cells[region][0]) ? cells[region][0] : cells[region]]));
  }
  return { codes, games };
}

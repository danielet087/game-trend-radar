import { HOUR } from './metrics.js';
import { REGIONS } from './fit-words.js';
import { dayStartOf } from './region-day.js';
import { FIT_SIZES, slotLength, slotNumbers } from './stream-slot-model.js';
import { tableFit } from './plan-file.js';
import { slotViews, unpackFacts } from './plan-view.js';

// The published result of one Twitch game page (game-result.js, written by
// scripts/build_twitch_verdicts.mjs each hour): where it is, what it must hold
// and how the page reads it. Nothing is judged here.
export const VERDICT_SCHEMA = 1;
export const verdictPath = id => `./data/twitch_verdicts/${id}.json.gz`;

const DAY = 24 * HOUR;
const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const both = (value, check) => object(value) && REGIONS.every(region => check(value[region]));

/** Whether a file is the result of this game that this page can use. */
export function validVerdict(value, id) {
  return object(value) && value.schema_version === VERDICT_SCHEMA && value.game_id === id && Number.isFinite(value.now)
    && typeof value.index_generated_at === 'string' && object(value.fit) && Array.isArray(value.fit.codes)
    && both(value.fit, cells => typeof cells === 'string') && both(value.hours, packed => typeof packed?.recorded === 'string')
    && both(value.days, Array.isArray) && object(value.cooledOn) && object(value.tiles)
    && object(value.next) && Array.isArray(value.next.windows) && Array.isArray(value.next.lines) && both(value.next.base, object)
    && both(value.cooldown, item => object(item) && Array.isArray(item.days) && Array.isArray(item.episodes) && object(item.decline))
    && (value.pre === null || both(value.pre, object));
}

/** A region's four things (channel-fit.js fitChecks) from their codes and the slot's numbers. */
function checksOf(codes, slot, at, watched, { narrow, age }) {
  return codes && slot && codes.map(([key, ok, code, seen]) => {
    const check = { key, ok: ok === 1, code };
    if (key === 'seen') return { ...check, viewers: slot.viewers };
    if (key === 'place') return { ...check, ahead: slot.ahead[at] ?? 0 };
    // One channel had most of the night's viewers even when the slot's share does not show it.
    if (key === 'spread') return { ...check, channels: slot.channels, watched, share: narrow ? 1 : slot.share };
    return code === 'young' ? { ...check, age } : code === 'days' ? { ...check, days: slot.rests.length, seen } : check;
  });
}

/** Both regions' label, slot and four things for a 我的台 ({ viewers, start, end }). */
export function channelResult(file, channel) {
  const facts = unpackFacts(file.hours), cells = tableFit({ codes: file.fit.codes, games: { game: file.fit } }, 'game', channel);
  const slots = Object.fromEntries(REGIONS.map(region => [region, slotNumbers(facts.hours[region], channel.start, slotLength(channel), { since: facts.since })]));
  const at = FIT_SIZES.indexOf(channel.viewers);
  return { fit: Object.fromEntries(REGIONS.map(region => [region, cells[region][0]])), slot: slotViews(facts, channel),
    silent: file.silent, early: file.anchor?.kind === 'early_play',
    checks: { global: checksOf(cells.global[1], slots.global, at, { night: null, count: slots.global?.watched }, { age: file.age }),
      zh: checksOf(cells.zh[1], slots.zh, at, file.watched, { narrow: file.narrow, age: file.age }) } };
}

const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');

/** A region's cooldown record with each day's start and end, and the hours it was read from ({ hour, raw }). */
export function cooldownRecord(file, region, rows) {
  const value = file.cooldown[region], last = Date.parse(value.lastHour);
  const points = rows.flatMap(row => {
    const at = Date.parse(row.hour);
    return at <= last ? [{ hour: iso(at), raw: row.status === 'observed' && Number.isSafeInteger(row.viewer_count) ? row.viewer_count : null }] : [];
  });
  const days = value.days.map(day => { const start = dayStartOf(day.date, region); return { ...day, startAt: iso(start), endAt: iso(start + DAY) }; });
  return { ...value, region, days, points };
}

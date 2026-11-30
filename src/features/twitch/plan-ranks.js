import { latestRanks, slotPeriod, slotStats } from './stream-slot-model.js';
import { formatCount as fmt } from './number-format.js';
import { compactCount } from './trend-verdict.js';

// 你開的話排第幾 on each 開台選題 card, for 我的台 (my-channel.js): where a
// channel with that many viewers usually lands among the game's channels in
// that slot over the last seven closed days, in each region, the same way as
// the game page's 什麼時候開 (stream-slot-model.js). While the slot has under
// three days of records, the latest collected hour instead.
//
// A place alone misleads: in the 2026-11-30 backtest (60 viewers,
// 11:00～15:00) 90 of 102 games had one, and most small games put the
// channel first in a slot almost nobody watched. So a place counts as seen
// only in the top 10 with at least twice the channel's own viewers watching,
// and the list's order (我開的話排得前面) puts those first.

export const TOP_PLACES = 10;
export const AUDIENCE_FACTOR = 2;
const REGIONS = ['global', 'zh'];

function spot(rank, viewers) {
  if (!rank || !Number.isFinite(viewers)) return null;
  const low = rank.ahead ?? rank.low, high = rank.ahead ?? rank.high;
  return Number.isFinite(low) && Number.isFinite(high) ? { low, high, viewers } : null;
}

/**
 * Both regions' places for a channel ({ viewers, start, end }) as of `asOf`:
 * { basis: 'slot' | 'latest', at?, global, zh }, each { low, high, viewers }
 * (channels ahead, as a range between two counted tiers) or null; null when
 * neither region has one.
 */
export function channelRanks(index, chunks, gameId, asOf, channel) {
  const period = slotPeriod(index.games[gameId], asOf), slot = { start: channel.start, end: channel.end };
  const slots = Object.fromEntries(REGIONS.map(region => {
    const stats = slotStats(index, chunks, gameId, period, slot, region, channel.viewers);
    return [region, spot(stats.rank, stats.viewers)];
  }));
  if (slots.global) return { basis: 'slot', ...slots };
  const latest = latestRanks(index, chunks, gameId, period.now, channel.viewers);
  if (latest) return { basis: 'latest', at: latest.at, global: spot(latest.global, latest.viewers.global), zh: spot(latest.zh, latest.viewers.zh) };
  return slots.zh ? { basis: 'slot', ...slots } : null;
}

/**
 * How a place serves the channel: seen (top 10, at least twice its viewers
 * watching), top (top 10, fewer watching), buried (more than nine channels
 * ahead) or empty (fewer watching than the channel's own viewers).
 */
export function placeKind(place, channel) {
  if (!place) return null;
  if (place.viewers < channel.viewers) return 'empty';
  if (place.high < TOP_PLACES) return place.viewers >= channel.viewers * AUDIENCE_FACTOR ? 'seen' : 'top';
  return 'buried';
}

/** The sort key of 我開的話排得前面 for one region. */
export function mineKey(ranks, region, channel) {
  const place = ranks?.[region] ?? null, kind = placeKind(place, channel);
  return { tier: { seen: 0, top: 1, buried: 1, empty: 2 }[kind] ?? 3, ahead: place?.low ?? Infinity, viewers: place?.viewers ?? -1 };
}

/** Seen places first by the slot's viewers, then the others by place, then the empty slots; 0 for games without a place. */
export function compareMine(a, b) {
  return a.tier - b.tier || (a.tier === 1 ? a.ahead - b.ahead : 0) || (a.tier < 3 ? b.viewers - a.viewers : 0);
}

/** "第 8 名", or "第 6～9 名" between two counted tiers. */
export function placeText(place) {
  return place.low === place.high ? `第 ${fmt(place.low + 1)} 名` : `第 ${fmt(place.low + 1)}～${fmt(place.high + 1)} 名`;
}

const people = value => { const text = compactCount(value); return `${text}${text.endsWith('萬') ? '' : ' '}人`; };

/** The words after a place: who watches the slot, or how many channels are ahead. */
export function placeNote(place, kind, basis) {
  const span = basis === 'latest' ? '這一小時' : '這段';
  if (kind === 'empty') return `${span}幾乎沒人看`;
  if (kind === 'buried') return place.low === place.high ? `前面 ${fmt(place.low)} 台比你多人` : `前面 ${fmt(place.low)}～${fmt(place.high)} 台比你多人`;
  return basis === 'latest' ? `這一小時 ${fmt(Math.round(place.viewers))} 人在看` : `這段約 ${people(place.viewers)}在看`;
}

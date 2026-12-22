// 我開的話排得前面 (開台選題): the list's order by how a channel does in its
// slot, from the slot's numbers (stream-slot-model.js slotView).
//
// A place alone misleads: in the 2026-11-30 backtest (60 viewers,
// 11:00～15:00) 90 of 102 games had one, and most small games put the
// channel first in a slot almost nobody watched. So a place counts as seen
// only in the top 10 with at least twice the channel's own viewers watching,
// and those come first.

export const TOP_PLACES = 10;
export const AUDIENCE_FACTOR = 2;

/**
 * How a slot ({ viewers, ahead }) serves the channel: seen (top 10, at least
 * twice its viewers watching), top (top 10, fewer watching), buried (more than
 * nine channels ahead) or empty (fewer watching than the channel's own viewers).
 */
export function placeKind(slot, channel) {
  const viewers = slot?.viewers ?? slot?.latest;
  if (!Number.isFinite(viewers) || !Number.isFinite(slot.ahead)) return null;
  if (viewers < channel.viewers) return 'empty';
  if (slot.ahead < TOP_PLACES) return viewers >= channel.viewers * AUDIENCE_FACTOR ? 'seen' : 'top';
  return 'buried';
}

/** The sort key of 我開的話排得前面 for one region's slot. */
export function mineKey(slot, channel) {
  const kind = placeKind(slot, channel);
  return { tier: { seen: 0, top: 1, buried: 1, empty: 2 }[kind] ?? 3, ahead: slot?.ahead ?? Infinity, viewers: slot?.viewers ?? slot?.latest ?? -1 };
}

/** Seen places first by the slot's viewers, then the others by place, then the empty slots; 0 for games without a place. */
export function compareMine(a, b) {
  return a.tier - b.tier || (a.tier === 1 ? a.ahead - b.ahead : 0) || (a.tier < 3 ? b.viewers - a.viewers : 0);
}

import { select } from './selection.js';
import { REGIONS, listedGroup } from './fit-words.js';
import { HOUR } from './metrics.js';
import { dateStart, dayOf } from './series.js';
import { slotView } from './stream-slot-model.js';
import { unpackHours } from './plan-file.js';

// The half of 開台選題's list that the page runs: which games it lists and what
// it reads out of the published files (plan-file.js). Nothing is judged here;
// that is plan-list.js, which only the deploy runs (scripts/build_twitch_plan.mjs).

// The groups worth streaming. A card that moved into one since the list at
// the end of yesterday says 今天新進, one that left them 昨天還…; both go first
// in their group (建議優先).
export const ACTIONABLE = new Set(['hot', 'trial', 'horse']);
const LEFT_TEXT = { hot: '昨天還值得開', trial: '昨天還值得試播', horse: '昨天還是黑馬候選' };

/** The list's games: the snapshot's, then the ones before their release ({ game, upcoming }). */
export function planEntries(snapshot) {
  if (!snapshot || snapshot.legacy) return [];
  return [...select(snapshot.games, { filter: 'all', sort: 'viewers' }).map(game => ({ game, upcoming: false })),
    ...(snapshot.upcoming_games ?? []).map(game => ({ game, upcoming: true }))];
}

/** What a card shows of a channel's slot in both regions (stream-slot-model.js slotView). */
export const slotViews = (facts, channel) => Object.fromEntries(REGIONS.map(region => [region, slotView(facts.hours[region], facts.since, channel)]));

/** Both regions' labels of a result, as the file keeps a day's groups. */
export const labelsOf = fit => Object.fromEntries(REGIONS.map(region => [region, fit[region][0]]));

/** The hours of a published game (plan-list.js packFacts), as slotViews reads them. */
export const unpackFacts = packed => ({ since: packed.since, hours: Object.fromEntries(REGIONS.map(region => [region, unpackHours(packed[region])])) });

/** What a card says about yesterday's list, both days as labels by region: { kind: 'new' | 'left', text } or null. */
export function changeMark(now, before, view) {
  const today = listedGroup(now, view), yesterday = before ? listedGroup(before, view) : null;
  if (ACTIONABLE.has(today) && today !== yesterday) return { kind: 'new', text: '今天新進' };
  if (!ACTIONABLE.has(today) && ACTIONABLE.has(yesterday)) return { kind: 'left', text: LEFT_TEXT[yesterday] };
  return null;
}

/** The day the page shows for a chosen one: today for none, or for one that has not begun. */
export const planDate = (date, now = Date.now()) => dateStart(date) <= now ? date : dayOf(now);
/** The last whole day behind that day's trends. */
export const planThrough = (date, now = Date.now()) => dayOf(Math.min(dateStart(planDate(date, now)), dateStart(dayOf(now)) - 24 * HOUR));

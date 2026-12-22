// The published 開台選題 files (plan-list.js; scripts/build_twitch_plan.mjs writes
// them each hour): where they are, what they must hold and how to read a cell.
// Their own small module, so a page that only reads the list's console openings
// (the Twitch game page) does not load the list's whole code.
//
// data/twitch_plan.json is the list for the default 我的台; twitch_plan_slots.json
// has every other 我的台, read only when it is set to something else.
export const PLAN_SCHEMA = 2;
export const PLAN_PATH = './data/twitch_plan.json';
export const PLAN_SLOTS_PATH = './data/twitch_plan_slots.json';
// The same two files for each past date (packed: a year of them is large),
// worked out once a day by scripts/build_twitch_plans.mjs.
export const pastPlanPath = date => `./data/twitch_plans/${date}.json.gz`;
export const pastSlotsPath = date => `./data/twitch_plans/${date}-slots.json.gz`;

const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const SIZES = [30, 50, 60, 100];
const table = value => object(value) && Array.isArray(value.codes) && object(value.games);

/** Whether a file is a published list this page can use. */
export function validPlan(value) {
  return object(value) && value.schema_version === PLAN_SCHEMA && /^\d{4}-\d{2}-\d{2}$/.test(value.date ?? '')
    && typeof value.snapshot_generated_at === 'string' && Number.isFinite(value.now) && object(value.games) && object(value.groups)
    && Object.values(value.games).every(game => !game?.plan?.pre || object(game.plan.pre.verdict))
    && object(value.channel) && [value.channel.viewers, value.channel.start, value.channel.end].every(Number.isSafeInteger)
    && (value.previous === null || (object(value.previous) && object(value.previous.groups)))
    && (value.openings === undefined || object(value.openings));
}

/** Whether a file has the other 我的台 settings of `plan`, worked out in the same run (any run without `plan`). */
export function validPlanSlots(value, plan = null) {
  return object(value) && value.schema_version === PLAN_SCHEMA && /^\d{4}-\d{2}-\d{2}$/.test(value.date ?? '') && Number.isFinite(value.now)
    && table(value.today) && (value.previous === null || (table(value.previous) && typeof value.previous.date === 'string')) && object(value.hours)
    && (!plan || (value.now === plan.now && value.date === plan.date));
}

/** One game's [label, reason, more] in both regions for a channel, from a table of channel-fit.js fitTable; null without the game. */
export function tableFit(value, id, { viewers, start, end }) {
  const game = value?.games?.[id], at = (SIZES.indexOf(viewers) * 24 + start) * 24 + end - 1;
  const pick = cells => typeof cells === 'string' ? value.codes[(cells.length === 1 ? cells : cells.charAt(at)).charCodeAt(0) - 48] ?? null : null;
  const global = pick(game?.global), zh = pick(game?.zh);
  return global && zh ? { global, zh } : null;
}

const COLUMNS = ['viewers', 'channels', 'largest'];

/** A region's hours (stream-slot-model.js regionHours) as columns; a column that is 0 in every recorded hour is just 0. */
export function packHours(hours) {
  const column = pick => hours.every(hour => !hour || pick(hour) === 0) ? 0 : hours.map(hour => hour ? pick(hour) : null);
  return { recorded: hours.map(hour => hour ? 1 : 0).join(''), ...Object.fromEntries(COLUMNS.map(key => [key, column(hour => hour[key])])),
    above: SIZES.map((_, i) => column(hour => hour.above?.[i] ?? null)) };
}

/** packHours' columns back as hours. */
export function unpackHours(packed) {
  const value = (column, i) => column === 0 ? 0 : column[i];
  return [...packed.recorded].map((flag, i) => flag === '1' ? { ...Object.fromEntries(COLUMNS.map(key => [key, value(packed[key], i)])),
    above: packed.above.map(column => value(column, i)) } : null);
}

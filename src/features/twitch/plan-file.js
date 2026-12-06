// The published 開台選題 list (plan-list.js; scripts/build_twitch_plan.mjs writes it
// each hour): where it is and what it must hold. Its own small module, so a page
// that only reads the list's console openings (the Twitch game page) does not
// load the list's whole code.
export const PLAN_SCHEMA = 1;
export const PLAN_PATH = './data/twitch_plan.json';

const object = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Whether a file is a published list this page can use. */
export function validPlan(value) {
  return object(value) && value.schema_version === PLAN_SCHEMA && /^\d{4}-\d{2}-\d{2}$/.test(value.date ?? '')
    && typeof value.snapshot_generated_at === 'string' && object(value.games) && object(value.groups)
    && object(value.channel) && [value.channel.viewers, value.channel.start, value.channel.end].every(Number.isSafeInteger)
    && (value.previous === null || (object(value.previous) && object(value.previous.groups)))
    && (value.openings === undefined || object(value.openings));
}

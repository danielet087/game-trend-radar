// A game's label on today's 開台選題, for the places that show only that: the
// site search and 我的收藏. The list itself is stream-planning.js's.
import { LABELS, REGION_NAMES, leadRegion } from './fit-words.js';
import { channelKey, readMyChannel } from './my-channel.js';
import { PLAN_PATH, PLAN_SLOTS_PATH, tableFit, validPlan, validPlanSlots } from './plan-file.js';

/** Today's list and, when this 我的台 is another than its own, the file with every other one's labels. Null for one that cannot be read. */
export async function readPlanLabels(readJSON) {
  const optional = (path, valid) => Promise.resolve(readJSON(path, valid)).catch(() => null);
  const plan = await optional(PLAN_PATH, validPlan);
  const slots = plan && channelKey(readMyChannel()) !== channelKey(plan.channel)
    ? await optional(PLAN_SLOTS_PATH, value => validPlanSlots(value, plan)) : null;
  return { plan, slots };
}

/**
 * A game's { group, text } on today's list for 我的台 as it is now, of the region that `view` (both, global or zh)
 * goes by, named when the two regions differ. Null when there is none to show: no hourly record yet, not listed
 * before its launch, or the labels of this 我的台 were not read.
 */
export function planLabel(id, plan, slots, { channel = readMyChannel(), view = 'both' } = {}) {
  if (!plan) return null;
  if (!plan.games[id]) return { group: 'stopped', text: '已停止記錄' };
  let labels = plan.groups[id];
  if (channelKey(channel) !== channelKey(plan.channel)) {
    const fit = tableFit(slots?.today, id, channel);
    labels = fit ? { global: fit.global[0], zh: fit.zh[0] } : null;
  }
  if (!labels) return null;
  const region = leadRegion(labels, view), group = labels[region], text = LABELS[group];
  return text ? { group, text: `${labels.global === labels.zh ? '' : REGION_NAMES[region]}${text}` } : null;
}

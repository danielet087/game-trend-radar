import { fullSeriesRows } from './series.js';
import { steamAppOf } from './launch-model.js';
import { planGame } from './plan-game.js';
import { prereleaseActivity } from './plan-prerelease.js';

// The heavy half of 開台選題's list (plan-list.js): the deploy runs it, and the
// page reads it only when it has to work a game out itself.

/**
 * One game's analysis from its hourly chunks. Before its release a game is
 * listed once streamed (an hour of 100 viewers in the last three days): in
 * 快上市, or among the others once its early play has opened (`early`, from
 * earlyStarts); otherwise it is hidden.
 */
export function analyzeGame({ id, record, index, chunks, upcoming = false, date, now, times, early = null, compare = false }) {
  const rows = fullSeriesRows(index, chunks, id), appid = steamAppOf(record) ?? '';
  const plan = planGame(record, rows, { date, now, releaseTime: times.get(appid), earlyAt: early?.get(appid) ?? null, compare });
  const streamed = plan.pre || (plan.launch.anchor?.kind === 'early_play' && prereleaseActivity(rows, [], plan.asOf));
  return { state: upcoming && !streamed ? 'hidden' : 'ready', plan };
}

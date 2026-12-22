import { fullSeriesRows } from './series.js';
import { steamAppOf } from './launch-model.js';
import { planGame } from './plan-game.js';
import { prereleaseActivity } from './plan-prerelease.js';

// The heavy half of 開台選題's list (plan-list.js), which only the deploy runs.

/**
 * One game's analysis from its hourly chunks. Before its release a game is
 * listed once streamed (an hour of 100 viewers in the last three days): in
 * 提前試玩, or among the others once its early play has opened (`early`, from
 * earlyStarts); otherwise it is hidden. `offers` is this game's own (launchTimes).
 */
export function analyzeGame({ id, record, index, chunks, upcoming = false, date, now, times, early = null, offers = null, compare = false }) {
  const rows = fullSeriesRows(index, chunks, id), appid = steamAppOf(record) ?? '';
  const plan = planGame(record, rows, { date, now, releaseTime: times.get(appid), earlyAt: early?.get(appid) ?? null, offers, compare });
  const streamed = plan.pre || (plan.launch.anchor?.kind === 'early_play' && prereleaseActivity(rows, [], plan.asOf));
  return { state: upcoming && !streamed ? 'hidden' : 'ready', plan };
}

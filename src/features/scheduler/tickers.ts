// The home page's two tickers on 排程觀測 too (the owner, 2026-12-21: 「排程觀測
// 補上兩個跑馬燈 這樣我就不用一直切到主頁去看 跑馬燈有沒有更新」): 雷達動態
// from activity.json and 提前玩 from the catalog plus store_facts.json, read
// and drawn by the same code as on the home page, so both show what the home
// page shows. Both are optional: a file that fails leaves the schedule alone.
import { createHelpers } from '../../shared/interactions/helpers.js';
import { createActivity } from '../../shared/interactions/activity.js';
import { REMINDER_MEMORY, REMINDER_TITLES, createEarlyPlayReminder } from '../catalog/early-play';
import { normalizeCatalog } from '../catalog/boundary';
import type { BoundaryInput } from '../../domain/contracts';

interface TickerContext {
  /** Settles once the schedule is on screen: 提前玩's large files wait for it. */
  scheduleDrawn: Promise<unknown>;
  data: any; discovery: any; insights: unknown; motion: unknown;
  storage: { readJSON: Function; loadSources: () => Promise<any>; loadNintendo: () => Promise<any>;
    loadNintendoResult?: () => Promise<{ data: any }>; loadStoreFacts?: () => Promise<unknown> };
}

export async function mountHomeTickers({ data: D, discovery: R, storage, insights, motion, scheduleDrawn }: TickerContext) {
  createActivity({ insights, storage, motion, helpers: createHelpers(motion) });
  const root = document.getElementById('earlyPlay');
  if (!root) return;
  if (!storage.loadStoreFacts) { root.hidden = true; return; }
  const reminder = createEarlyPlayReminder(root, { D, title: REMINDER_TITLES.home!, memory: REMINDER_MEMORY });
  try {
    await scheduleDrawn;
    const [facts, sources, native] = await Promise.all([
      storage.loadStoreFacts(), storage.loadSources(),
      storage.loadNintendoResult ? storage.loadNintendoResult().then(result => result.data) : storage.loadNintendo()]);
    if (!facts || !sources) return reminder.unavailable();
    const { catalog: official, preview } = sources;
    const references = sources.references ?? null, followers = (sources.followers ?? null) as BoundaryInput['followers'];
    const { viewModel } = normalizeCatalog({ official, preview, native, references, followers }, 'home', R);
    if (!viewModel) return reminder.unavailable();
    reminder.render(viewModel.games, facts);
  } catch (error) { reminder.unavailable(); throw error; }
}

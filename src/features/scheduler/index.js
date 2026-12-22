import { JOBS } from "./primitives.js";
import { createSchedulerState } from "./state.js";
import { createSchedulerLoader } from "./load.js";
import { createSchedulerRenderer } from "./render.js";
import { validateReview } from "./review.js";
export { RadarScheduler } from "./data.js";
const controllers = new WeakMap();
const activeControllers = new Set();
if (import.meta.hot) import.meta.hot.dispose(() => { for (const controller of activeControllers) controller.destroy(); });

export function initSchedulerPage() {
const $ = id => document.getElementById(id);
const anchor = $("scheduleTimeline");
if (!anchor) return;
if (controllers.has(anchor)) return controllers.get(anchor);
const events = new AbortController();
const on = (target, event, handler) => target.addEventListener(event, handler, { signal:events.signal });
const state = createSchedulerState();
const { snapshotLoad, readReceipt, readRuns } = createSchedulerLoader(state);
const { render, renderQueue, toggleJob } = createSchedulerRenderer(state, $);
let drawn;
const firstDraw = new Promise(resolve => { drawn = resolve; });
async function refresh() {
  if (state.busy || state.disposed) return; state.busy = true; $("refreshButton").disabled = true; $("errorMessage").hidden = true;
  try { await snapshotLoad(); } catch { if (state.disposed) return; $("errorMessage").hidden = false; $("errorMessage").textContent = state.queue ? "佇列更新失敗，目前保留上次快照。" : "佇列暫時無法讀取；待查數量保留未知，稍後可再更新。"; }
  if (state.disposed) return;
  render(); drawn();
  const results = await Promise.allSettled([readReceipt("growth.json"), readReceipt("content_refresh_status.json"), readReceipt("twitch_collection_status.json"), readReceipt("nintendo_refresh_status.json"), readReceipt("rule_review.json"), ...[...new Set(JOBS.map(j => j.repo))].map(readRuns)]);
  if (state.disposed) return;
  for (const [i, key] of ["growth", "content", "twitch", "igdb"].entries()) if (results[i].status === "fulfilled" && results[i].value) state[key] = results[i].value;
  const review = results[4].status === "fulfilled" ? validateReview(results[4].value) : null;
  if (review) state.review = review;
  render(); state.busy = false; $("refreshButton").disabled = false;
}
on($("refreshButton"), "click", refresh);
on($("queueSearch"), "input", () => renderQueue()); on($("queueFilter"), "change", () => renderQueue());
on($("queueMore"), "click", () => renderQueue(true));
// Folded rows: #timeline, #events, #queue, #review, #sources open the row, and
// so do the first screen's links (a paused issue also filters the list).
const ROWS = new Set(["timeline", "events", "queue", "review", "sources"]);
function openRow(id, { scroll = true } = {}) {
  const row = ROWS.has(id) ? $(id) : null;
  if (!row) return false;
  row.open = true;
  if (scroll) row.scrollIntoView?.({ block: "start" });
  return true;
}
on(document, "click", e => {
  const chip = e.target.closest?.("[data-job]");
  if (chip) { toggleJob(chip.dataset.job); return; }
  const link = e.target.closest?.("[data-open]");
  if (link) {
    if (link.dataset.filter && $("queueFilter")) { $("queueFilter").value = link.dataset.filter; renderQueue(); }
    if (openRow(link.dataset.open)) { e.preventDefault(); history.replaceState(null, "", "#" + link.dataset.open); }
    return;
  }
  const toggle = e.target.closest?.(".row-toggle");
  const row = toggle ? toggle.closest("tr") : e.target.closest?.("tr.queue-row");
  if (row && !e.target.closest("a")) {
    const detail = $(row.dataset.row), button = row.querySelector(".row-toggle");
    if (detail) { detail.hidden = !detail.hidden; button?.setAttribute("aria-expanded", String(!detail.hidden)); }
  }
});
const fromHash = () => openRow(String(globalThis.location?.hash || "").slice(1));
on(window, "hashchange", fromHash);
on($("scheduleTimeline"), "click", e => { const button = e.target.closest("[data-slot-note]"); if (button) $("scheduleCaption").textContent = button.dataset.slotNote; });
const interval = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
on(document, "visibilitychange", () => { if (!document.hidden) refresh(); });
const controller = { state, refresh, firstDraw, destroy() {
  if (state.disposed) return;
  state.disposed = true; events.abort(); clearInterval(interval); controllers.delete(anchor); activeControllers.delete(controller);
} };
controllers.set(anchor, controller);
activeControllers.add(controller);
refresh();
fromHash();
return controller;
}

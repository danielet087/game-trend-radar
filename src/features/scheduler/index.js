import { JOBS } from "./primitives.js";
import { createSchedulerState } from "./state.js";
import { createSchedulerLoader } from "./load.js";
import { createSchedulerRenderer } from "./render.js";
import { SOURCES } from "./freshness.js";
export { RadarScheduler } from "./data.js";
const controllers = new WeakMap();
const activeControllers = new Set();
if (import.meta.hot) import.meta.hot.dispose(() => { for (const controller of activeControllers) controller.destroy(); });
const REPOS = [...new Set(JOBS.map(job => job.repo))];
/** The panel an address opens; #events was the timeline's list of runs. */
const PANELS = { timeline: "timeline", events: "timeline", queue: "queue", review: "review", sources: "sources" };

export function initSchedulerPage() {
const $ = id => document.getElementById(id);
const anchor = $("statusBar");
if (!anchor) return;
if (controllers.has(anchor)) return controllers.get(anchor);
const events = new AbortController();
const on = (target, event, handler) => target.addEventListener(event, handler, { signal:events.signal });
const state = createSchedulerState();
const { readSite, readAlert, readRuns } = createSchedulerLoader(state);
const renderer = createSchedulerRenderer(state, $);
const listeners = new Set();
let drawn;
const firstDraw = new Promise(resolve => { drawn = resolve; });
function draw() { if (state.disposed || !state.filesRead) return; renderer.render(); for (const listener of listeners) listener(); drawn(); }
/** GitHub's run records, only for what is open: every job, or one source's. */
async function readOpenRuns() {
  const repos = renderer.view.panel === "timeline" ? REPOS
    : JOBS.filter(job => job.id === SOURCES.find(source => source.id === renderer.view.source)?.job).map(job => job.repo);
  if (!repos.length) return;
  await Promise.all(repos.map(readRuns));
  draw();
}
async function refresh(force = false) {
  if (state.busy || state.disposed) return;
  state.busy = true; $("refreshButton").disabled = true;
  const first = !state.filesRead, alert = readAlert();
  await readSite(force);
  // The alert belongs in the first card; a slow GitHub does not hold the page up.
  if (first) await Promise.race([alert, new Promise(resolve => setTimeout(resolve, 1500))]);
  if (state.disposed) return;
  draw(); state.busy = false; $("refreshButton").disabled = false;
  await Promise.all([alert.then(draw), readOpenRuns()]);
}
on($("refreshButton"), "click", () => refresh(true));
on($("queueSearch"), "input", () => renderer.renderQueue()); on($("queueFilter"), "change", () => renderer.renderQueue());
on($("queueMore"), "click", () => renderer.renderQueue(true));
on($("findGame"), "input", () => renderer.renderFound());
function openPanel(id, { scroll = true } = {}) {
  const panel = Object.hasOwn(PANELS, id) ? PANELS[id] : null;
  if (!panel) return false;
  renderer.setPanel(panel);
  readOpenRuns();
  if (scroll) $(panel).scrollIntoView?.({ block: "start" });
  return true;
}
async function copyReport(button) {
  const text = renderer.report(Number(button.dataset.copy));
  if (!text) return;
  let copied = true;
  try { await navigator.clipboard.writeText(text); } catch {
    // Without the clipboard permission: the older way, from a field of its own.
    const field = document.createElement("textarea");
    field.value = text; field.className = "sr-only"; document.body.append(field); field.select();
    copied = document.execCommand("copy"); field.remove(); button.focus();
  }
  const label = button.querySelector("span");
  label.textContent = copied ? "已複製" : "複製失敗，請再按一次";
  setTimeout(() => { label.textContent = "複製給 Claude"; }, 2500);
}
on(document, "click", e => {
  const find = selector => e.target.closest?.(selector);
  const copy = find("[data-copy]"), panel = find("[data-panel]"), source = find("[data-source]"), link = find("[data-open]");
  if (copy) return void copyReport(copy);
  if (panel) {
    const id = panel.dataset.panel, open = renderer.view.panel !== id;
    if (open) openPanel(id, { scroll: false }); else renderer.setPanel(null);
    history.replaceState(null, "", open ? "#" + id : location.pathname + location.search);
    return;
  }
  if (source) { renderer.toggleSource(source.dataset.source); readOpenRuns(); return; }
  if (find("#freshToggle")) { renderer.toggleFreshness(); return; }
  if (link) {
    if (link.dataset.filter) $("queueFilter").value = link.dataset.filter;
    if (openPanel(link.dataset.open)) { e.preventDefault(); history.replaceState(null, "", "#" + link.dataset.open); }
    return;
  }
  const row = find("tr.queue-row");
  if (row && !find("a")) {
    const detail = $(row.dataset.row), button = row.querySelector(".row-toggle");
    if (detail) { detail.hidden = !detail.hidden; button?.setAttribute("aria-expanded", String(!detail.hidden)); }
  }
});
const fromHash = () => openPanel(String(globalThis.location?.hash || "").slice(1));
on(window, "hashchange", fromHash);
const interval = setInterval(() => { if (!document.hidden) refresh(); }, 60000);
on(document, "visibilitychange", () => { if (!document.hidden) refresh(); });
const controller = { state, refresh, firstDraw,
  /** The site's games for 查一款遊戲 (siteGames), or false when they cannot be read. */
  knowGames(games) { state.games = games; if (!state.disposed && state.filesRead) renderer.renderFound(); },
  /** Runs `listener` after each drawing with new or older data; returns the way out. */
  onDraw(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  destroy() {
  if (state.disposed) return;
  state.disposed = true; listeners.clear(); events.abort(); clearInterval(interval); controllers.delete(anchor); activeControllers.delete(controller);
} };
controllers.set(anchor, controller);
activeControllers.add(controller);
refresh();
// The address's panel is in view once the page above it has its height.
if (globalThis.location?.hash) firstDraw.then(fromHash);
return controller;
}

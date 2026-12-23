import { prepared } from '../first-screen.js';
import { arrive } from "../arrive.js";
import { readRemembered, remember } from "../remembered.js";

const FEATURED = 8;
const KIND_LABELS = { added: "新收錄", release_date: "日期更新", platform_added: "新增平台", delayed: "延期", demo: "Demo 上架" };
/** What the 14-day list can be narrowed to. A delay is one of the date changes there. */
const LIST_KINDS = ["added", "release_date", "platform_added", "demo"];
const listKind = event => event.type === "delayed" ? "release_date" : event.type;

const dateLabel = value => String(value || "").replaceAll("-", "/");
/** One event as a link with all its facts: a line of the ticker, or of the 14-day list. */
export function activityLink(event, { insights: I, make }, clone = false) {
  const a = make("a", "activity-item");
  a.href = I.activityURL(event);
  const addedDay = I.taipeiDay(event.at);
  const added = make("time", "activity-added-at", addedDay ? "" : "日期未提供");
  if (addedDay) {
    added.append(make("span", "activity-year", `${addedDay.slice(0, 4)}/`), make("span", "", dateLabel(addedDay.slice(5))));
    added.dateTime = addedDay;
  }
  added.title = "這則動態的新增日期（台灣時間）";
  const type = make("span", "activity-kind " + (event.type === "added" ? "is-new" : event.type === "delayed" ? "is-delay" : event.type === "demo" ? "is-demo" : "is-date"),
    KIND_LABELS[event.type]);
  a.append(added, type);
  const reason = make("span", "activity-kind activity-origin", I.activityReason(event));
  reason.title = `更新原因：${I.activityReason(event)}；平台：${I.activityPlatform(event)}`;
  a.append(reason);
  a.append(make("span", "activity-kind activity-platform", I.activityPlatform(event)));
  a.append(make("span", "activity-name", event.name));
  a.append(make("span", "activity-change", I.activityChange(event)));
  a.title = [...a.children].map(child => child === reason ? reason.title : child.textContent).join(" · ");
  a.setAttribute("aria-label", a.title);
  if (clone) { a.tabIndex = -1; a.setAttribute("aria-hidden", "true"); }
  return a;
}

// `motion` below is the ticker's own update function; the shared preference is motionState.
export function createActivity({ insights: I, storage, motion: motionState, helpers }) {
const { make } = helpers;
  const ticker = document.getElementById("activityTicker");
  if (!ticker) return;
  const viewport = document.getElementById("activityViewport");
  const track = document.getElementById("activityTrack");
  const pause = document.getElementById("activityPause");
  const open = document.getElementById("activityMore");
  const dialog = document.getElementById("activityDialog");
  const kinds = document.getElementById("activityKinds");
  const list = document.getElementById("activityList");
  open.disabled = true;
  let manualPause = false, events = [], featured = [], current = 0, timer = null, flip = null;
  const eventLink = (event, clone = false) => activityLink(event, { insights: I, make }, clone);
  function cancelFlip() {
    if (!flip) return;
    const animation = flip;
    flip = null;
    animation.cancel();
    track.lastElementChild?.remove();
  }
  function canFlip() {
    return !!motionState?.enabled && featured.length > 1 && typeof track.animate === "function" &&
      !manualPause && !document.hidden && !dialog.open && !ticker.matches(":hover, :focus-within");
  }
  function schedule() {
    clearTimeout(timer);
    timer = canFlip() && !flip ? setTimeout(advance, 4500) : null;
  }
  function advance() {
    if (!canFlip()) { schedule(); return; }
    const next = (current + 1) % featured.length;
    track.append(eventLink(featured[next], true));
    const animation = track.animate([
      { transform: "translateY(0)" },
      { transform: `translateY(-${viewport.clientHeight}px)` },
    ], { duration: 460, easing: "cubic-bezier(.22,1,.36,1)" });
    flip = animation;
    animation.finished.then(() => {
      if (flip !== animation) return;
      flip = null;
      current = next;
      track.replaceChildren(eventLink(featured[current]));
      schedule();
    }, () => {});
  }
  function motion() {
    const animated = !!motionState?.enabled && featured.length > 1 && typeof track.animate === "function";
    ticker.classList.toggle("ticker-static", !animated);
    ticker.classList.toggle("ticker-paused", manualPause);
    pause.disabled = !animated;
    pause.setAttribute("aria-pressed", String(manualPause || !animated));
    pause.setAttribute("aria-label", manualPause || !animated ? "播放雷達動態" : "暫停雷達動態");
    pause.textContent = manualPause || !animated ? "▶" : "Ⅱ";
    if (!canFlip()) cancelFlip();
    schedule();
  }
  pause.addEventListener("click", () => { manualPause = !manualPause; motion(); });
  document.addEventListener("radar:motionchange", motion);
  ticker.addEventListener("mouseenter", motion);
  ticker.addEventListener("mouseleave", motion);
  ticker.addEventListener("focusin", motion);
  ticker.addEventListener("focusout", () => queueMicrotask(motion));
  document.addEventListener("visibilitychange", () => { ticker.classList.toggle("ticker-background", document.hidden); motion(); });
  /** The full list, one kind of it or all. */
  function showKind(kind) {
    for (const button of kinds.children) button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    list.replaceChildren(...events.filter(event => kind === "all" || listKind(event) === kind).map(event => {
      const item = make("li");
      item.append(eventLink(event));
      return item;
    }));
  }
  /** Drawn when the dialog opens: 14 days can bring hundreds of lines. */
  function drawDialog() {
    const counts = LIST_KINDS.map(kind => [kind, events.filter(event => listKind(event) === kind).length]).filter(([, count]) => count);
    kinds.hidden = counts.length < 2;
    kinds.replaceChildren(...[["all", events.length], ...counts].map(([kind, count]) => {
      const button = make("button", "filter-chip", `${KIND_LABELS[kind] || "全部"} ${count}`);
      button.type = "button";
      button.dataset.kind = kind;
      button.addEventListener("click", () => showKind(kind));
      return button;
    }));
    showKind("all");
  }
  open.addEventListener("click", () => { drawDialog(); dialog.showModal(); ticker.classList.add("ticker-reading"); motion(); });
  document.getElementById("activityClose").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => { ticker.classList.remove("ticker-reading"); open.focus({ preventScroll: true }); motion(); });
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  const sameEvent = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** Runs `next`, keeping the line on screen where the new events still have it. */
  function feature(next) {
    if (next.length === featured.length && next.every((event, index) => sameEvent(event, featured[index]))) return;
    const first = !featured.length, shown = featured[current];
    const kept = shown ? next.findIndex(event => sameEvent(event, shown)) : -1;
    cancelFlip();
    featured = next;
    current = Math.max(0, kept);
    if (kept >= 0) return;
    const link = eventLink(featured[current]);
    if (first && track.firstElementChild?.isEqualNode(link)) return;
    track.replaceChildren(link);
    if (first) arrive(link);
  }
  // The last visit's lines run at once; the full list waits for today's file.
  const remembered = prepared() ? [] : I.activityEvents(readRemembered("activity")).slice(0, FEATURED);
  if (remembered.length) { feature(remembered); motion(); }
  async function loadActivity() {
    const data = await storage.readJSON("./data/activity.json", value => value?.version === 1 && Array.isArray(value.events));
    events = I.activityEvents(data?.events);
    if (!events.length) {
      cancelFlip(); featured = []; current = 0;
      track.replaceChildren(make("span", "activity-empty", data ? "近期沒有新收錄、發售日期、平台異動或新 Demo。" : "更新動態暫時無法讀取。"));
      open.hidden = true; pause.hidden = true; motion(); return;
    }
    feature(events.slice(0, FEATURED));
    remember("activity", featured);
    open.disabled = false;
    motion();
  }
  loadActivity();
}

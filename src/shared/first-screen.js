// The deploy writes each page's first screen into its HTML (scripts/first_screens.mjs), so a page
// opens with its content. The scripts then take the same places over without a visible change.
import { nextTick } from 'vue';

/** Whether this page came with its first screen written in, for the address it was opened at. */
export const prepared = () => globalThis.document?.documentElement?.dataset?.firstScreen === '1';

/** Resolves once the browser has painted what it has. */
export const painted = () => new Promise(done => {
  if (typeof requestAnimationFrame !== 'function' || document.hidden) done();
  else requestAnimationFrame(() => setTimeout(done));
});

/** What stood back for a visitor's own 我的台 or region is there: it shows. */
export const showOwn = () => { delete globalThis.document?.documentElement?.dataset?.own; };

/** The live content stands in its place: the first screen is spent, and the deploy may take its picture. */
export const settle = () => {
  const root = globalThis.document?.documentElement;
  if (!root?.dataset) return;
  if (root.dataset.firstScreen) root.dataset.firstScreen = '0';
  delete root.dataset.otherDay;
  showOwn();
  root.dataset.contentReady = '1';
};

/** The page fills in as it goes for another day or a search: its place, kept empty at first, opens. */
export const openPlace = () => {
  const root = globalThis.document?.documentElement;
  if (root?.dataset?.firstScreen === 'off') root.dataset.firstScreen = '0';
};

/**
 * Files that land together draw once: at most one drawing a frame, and the last one when
 * `finish()` says all are in. A page that came with its first screen keeps it until then.
 */
export function drawTogether(draw) {
  let held = prepared(), due = false, failed = false;
  const flush = () => {
    if (!due) return;
    due = false; failed = true; // Until it is through: the next file draws again, and so does finish(), where its error is told.
    draw();
    failed = false;
  };
  return {
    ask() {
      if (due) return;
      due = true;
      if (held) return;
      if (typeof requestAnimationFrame !== 'function') flush();
      else if (document.hidden) setTimeout(flush); // A tab in the background gets no frames.
      else requestAnimationFrame(flush);
    },
    finish() { held = false; due ||= failed; flush(); },
  };
}

/** Waits (0.4s at most) until the pictures in `nodes` can be painted at once. */
export async function picturesReady(nodes, limit = 400) {
  const images = nodes.flatMap(node => node.matches?.('img') ? [node] : [...node.querySelectorAll('img')]).filter(image => image.getAttribute('src'));
  for (const image of images) { image.loading = 'eager'; image.decoding = 'sync'; }
  await Promise.race([Promise.all(images.map(image => image.decode().catch(() => {}))), new Promise(done => setTimeout(done, limit))]);
  await nextTick();
}

// Keeps a page's first screen still while its files arrive.
import { nextTick } from 'vue';

/** Files that land together draw once: at most one drawing a frame, and the last one when `finish()` says all are in. */
export function drawTogether(draw) {
  let due = false, failed = false;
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
      if (typeof requestAnimationFrame !== 'function') flush();
      else if (document.hidden) setTimeout(flush); // A tab in the background gets no frames.
      else requestAnimationFrame(flush);
    },
    finish() { due ||= failed; flush(); },
  };
}

/** Waits (0.4s at most) until the pictures in `nodes` can be painted at once. */
export async function picturesReady(nodes, limit = 400) {
  const images = nodes.flatMap(node => node.matches?.('img') ? [node] : [...node.querySelectorAll('img')]).filter(image => image.getAttribute('src'));
  for (const image of images) { image.loading = 'eager'; image.decoding = 'sync'; }
  await Promise.race([Promise.all(images.map(image => image.decode().catch(() => {}))), new Promise(done => setTimeout(done, limit))]);
  await nextTick();
}

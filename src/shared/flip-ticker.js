// A one-line ticker of its own for Steam early play (2026-11-30, the owner's
// ask: 「改成另外一個跑馬燈 專門一筆一筆跑」): one entry at a time, flipping
// to the next every 4.5 seconds like 雷達動態 (activity.js). It waits while
// pointed at or focused, behind a hidden tab, while its list is open or when
// paused, and stands still when motion is off. 「全部 N 款」 opens every entry.
//
// Entries are factories, item(clone) → element: the copy flipping in is
// hidden from assistive technology and the keyboard until it settles.

import { arrive } from './arrive.js';

const FLIP_MS = 4500;
const ICON = 'M4 6.5v11l7.5-5.5zM12.5 6.5v11l7.5-5.5z';

const make = (tag, className = '', text = null) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
};

function icon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICON);
  svg.append(path);
  return svg;
}

/** Marks an entry's copy that is flipping in: not read out, not focusable. */
export function hideClone(element) {
  element.setAttribute('aria-hidden', 'true');
  for (const target of [element, ...element.querySelectorAll('a, button')]) if (target.matches('a, button')) target.tabIndex = -1;
  return element;
}

/**
 * `shortLabel` stands in for the label on phones; `lead(count)` is a line
 * under the list's title.
 * @param {HTMLElement} root
 * @param {{ label: string, shortLabel?: string, title: string, lead?: ((count: number) => string) | null, note?: string, unit?: string }} options
 */
export function createFlipTicker(root, { label, shortLabel = '', title, lead = null, note = '', unit = '款' }) {
  const id = root.id || 'flipTicker';
  const heading = make('h2', 'flip-ticker-label');
  heading.id = `${id}Title`;
  heading.append(icon(), make('span', shortLabel ? 'flip-ticker-label-long' : '', label),
    ...(shortLabel ? [make('span', 'flip-ticker-label-short', shortLabel)] : []));
  const viewport = make('div', 'flip-ticker-viewport'), track = make('div', 'flip-ticker-track');
  viewport.append(track);
  const pause = make('button', 'flip-ticker-pause');
  pause.type = 'button';
  const more = make('button', 'flip-ticker-more');
  more.type = 'button';
  more.setAttribute('aria-haspopup', 'dialog');
  // A root the page shows from the start holds its line until the first render().
  const ready = root.querySelector('.flip-ticker-track > :not(.load-bar)'), readyMore = root.querySelector('.flip-ticker-more');
  if (ready && readyMore) {
    track.append(ready); pause.textContent = 'Ⅱ'; more.append(...readyMore.childNodes);
  } else if (!root.hidden) {
    track.append(make('span', 'load-bar is-now'));
    pause.textContent = 'Ⅱ';
    more.append(make('span', 'flip-ticker-more-text', `全部 — ${unit}`), make('span', '', ' ↗'));
    pause.disabled = more.disabled = true;
    root.setAttribute('aria-busy', 'true');
  }
  const dialog = make('dialog', 'flip-ticker-dialog');
  dialog.setAttribute('aria-labelledby', `${id}DialogTitle`);
  const head = make('div', 'flip-ticker-dialog-head'), dialogTitle = make('h2', '', title), close = make('button', 'flip-ticker-close', '×');
  dialogTitle.id = `${id}DialogTitle`;
  close.type = 'button';
  close.setAttribute('aria-label', `關閉${label}清單`);
  const headText = make('div', 'flip-ticker-dialog-text'), leadLine = lead ? make('p', 'flip-ticker-lead') : null;
  headText.append(dialogTitle, ...(leadLine ? [leadLine] : []));
  head.append(headText, close);
  // The entries as they run, unless render() is given a list of its own.
  const list = make('ol', 'flip-ticker-list'), body = make('div', 'flip-ticker-body');
  dialog.append(head, body, ...(note ? [make('p', 'flip-ticker-note', note)] : []));
  root.classList.add('flip-ticker');
  root.setAttribute('aria-labelledby', heading.id);
  root.replaceChildren(heading, viewport, pause, more, dialog);

  /** @type {Array<(clone: boolean) => HTMLElement>} */
  let entries = [];
  /** @type {string | null} */
  let key = null;
  /** @type {string[] | null} */
  let ids = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  /** @type {Animation | null} */
  let flip = null;
  let current = 0, paused = false;
  const motionOn = () => window.RadarMotion?.enabled !== false;
  const animated = () => motionOn() && entries.length > 1 && typeof track.animate === 'function';
  const canFlip = () => animated() && !paused && !document.hidden && !dialog.open && !root.matches(':hover, :focus-within');

  function cancelFlip() {
    if (!flip) return;
    const animation = flip;
    flip = null;
    animation.cancel();
    track.lastElementChild?.remove();
  }
  function schedule() {
    clearTimeout(timer);
    timer = canFlip() && !flip ? setTimeout(advance, FLIP_MS) : null;
  }
  function advance() {
    if (!canFlip()) { schedule(); return; }
    const next = (current + 1) % entries.length;
    track.append(hideClone(entries[next](true)));
    const animation = track.animate([{ transform: 'translateY(0)' }, { transform: `translateY(-${viewport.clientHeight}px)` }],
      { duration: 460, easing: 'cubic-bezier(.22,1,.36,1)' });
    flip = animation;
    animation.finished.then(() => {
      if (flip !== animation) return;
      flip = null;
      current = next;
      track.replaceChildren(entries[current](false));
      schedule();
    }, () => {});
  }
  function sync() {
    const moving = animated();
    root.classList.toggle('is-static', !moving);
    pause.hidden = entries.length < 2;
    pause.disabled = !moving;
    pause.setAttribute('aria-pressed', String(paused || !moving));
    pause.setAttribute('aria-label', paused || !moving ? `播放${label}` : `暫停${label}`);
    pause.textContent = paused || !moving ? '▶' : 'Ⅱ';
    if (!canFlip()) cancelFlip();
    schedule();
  }

  const listen = (target, type, handler) => { target.addEventListener(type, handler); return () => target.removeEventListener(type, handler); };
  const offs = [
    listen(pause, 'click', () => { paused = !paused; sync(); }),
    listen(more, 'click', () => { dialog.showModal(); sync(); }),
    listen(close, 'click', () => dialog.close()),
    listen(dialog, 'close', () => { more.focus({ preventScroll: true }); sync(); }),
    listen(dialog, 'click', event => { if (event.target === dialog) dialog.close(); }),
    listen(root, 'mouseenter', sync), listen(root, 'mouseleave', sync),
    listen(root, 'focusin', sync), listen(root, 'focusout', () => queueMicrotask(sync)),
    listen(document, 'visibilitychange', sync), listen(document, 'radar:motionchange', sync),
  ];

  return {
    /**
     * Shows `items` (factories); the same `itemsKey` as last time keeps the
     * ticker where it is. `listNodes` replaces the list of the entries. With
     * `itemIds`, new entries go on from the one on screen when they still have it.
     * @param {Array<(clone: boolean) => HTMLElement>} items
     * @param {string | null} [itemsKey]
     * @param {Node[] | null} [listNodes]
     * @param {string[] | null} [itemIds]
     */
    render(items, itemsKey = null, listNodes = null, itemIds = null) {
      if (itemsKey !== null && itemsKey === key && entries.length) return;
      key = itemsKey;
      cancelFlip();
      const first = !entries.length, shown = ids?.[current];
      entries = items;
      current = Math.max(0, shown && itemIds ? itemIds.indexOf(shown) : 0);
      ids = itemIds;
      root.hidden = !entries.length;
      root.removeAttribute('aria-busy');
      more.disabled = false;
      const line = entries.length ? entries[current](false) : null;
      // The same line stays as it is, with its focus.
      if (!line || !track.firstElementChild?.isEqualNode?.(line)) {
        track.replaceChildren(...(line ? [line] : []));
        if (first && line) arrive(line);
      }
      more.replaceChildren(make('span', 'flip-ticker-more-text', `全部 ${entries.length} ${unit}`), make('span', '', ' ↗'));
      more.setAttribute('aria-label', `看全部 ${entries.length} ${unit}${label}`);
      if (leadLine && lead) leadLine.textContent = lead(entries.length);
      if (listNodes) body.replaceChildren(...listNodes);
      else {
        list.replaceChildren(...entries.map(item => { const row = make('li'); row.append(item(false)); return row; }));
        body.replaceChildren(list);
      }
      if (!entries.length && dialog.open) dialog.close();
      sync();
    },
    get current() { return current; },
    dispose() { clearTimeout(timer); cancelFlip(); offs.forEach(off => off()); },
  };
}

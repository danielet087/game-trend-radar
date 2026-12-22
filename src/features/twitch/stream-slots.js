import { node } from './presentation.js';
import { compactCount, formatCount as fmt } from './number-format.js';
import { setInfoLines } from './info-notes.js';
import { dayOf } from './series.js';
import { HOUR } from './metrics.js';
import { unpackFacts } from './plan-view.js';
import { shortDate } from './verdict-words.js';
import { SLOT_DAYS, SLOT_DEFAULTS, VIEWER_CHOICES, busiestSlot, slotHours, slotLabel, slotNumbers, slotOf } from './stream-slot-model.js';
import { onMyChannelChange, readMyChannel, saveMyChannel } from './my-channel.js';

// 什麼時候開: the viewer's usual audience and stream slot (60 viewers and
// 11:00～15:00 by default), its numbers and place, and one other slot of the
// same length to compare (by default the busiest one that does not overlap).
// The numbers are the ones 適不適合你開 above reads, from the same file
// (verdict-file.js). The audience and slot are 我的台 (my-channel.js), shared
// with 開台選題; the address keeps this page's own choice too.

const hh = hour => `${String(hour).padStart(2, '0')}:00`;
const people = value => { const text = compactCount(value); return `${text}${text.endsWith('萬') ? '' : ' '}人`; };

/** One hour's place from channelsAboveRange: "第 9 名", or "第 6～9 名" between two tiers. */
export function placeText(range) {
  if (!range) return null;
  return range.low === range.high ? `第 ${fmt(range.low + 1)} 名` : `第 ${fmt(range.low + 1)}～${fmt(range.high + 1)} 名`;
}

/** "14:00" in Taiwan time. */
export const hourText = at => new Date(at + 8 * HOUR).toISOString().slice(11, 16);

function options(select, values, label) {
  select.replaceChildren(...values.map(value => {
    const option = node('option', '', label(value));
    option.value = String(value);
    return option;
  }));
}

export function createStreamSlots({ $, params, onChange, onMove, signal }) {
  const panel = $('slotPanel'), tiles = $('slotTiles'), status = $('slotStatus'), info = $('slotInfo');
  const viewersSelect = $('slotViewers'), startSelect = $('slotStart'), endSelect = $('slotEnd'), compareSelect = $('slotCompare');
  options(viewersSelect, VIEWER_CHOICES, value => `${value} 人`);
  options(startSelect, Array.from({ length: 24 }, (_, i) => i), hh);
  options(endSelect, Array.from({ length: 24 }, (_, i) => i + 1), hh);
  const saved = readMyChannel(), chosen = Number(params.get('slot_viewers'));
  viewersSelect.value = String(VIEWER_CHOICES.includes(chosen) ? chosen : saved.viewers);
  const initial = slotOf(params.get('slot_start') ?? String(saved.start), params.get('slot_end') ?? String(saved.end));
  startSelect.value = String(initial.start); endSelect.value = String(initial.end);
  // The published result of the game: undefined while it loads, null when it cannot be read.
  let result, facts = null, region = 'global';

  function compareOptions() {
    const length = slotHours(slot()).length, previous = compareSelect.value || params.get('slot_compare') || 'auto';
    const automatic = node('option', '', '看的人最多的時段');
    automatic.value = 'auto';
    compareSelect.replaceChildren(automatic, ...Array.from({ length: 24 }, (_, start) => {
      const option = node('option', '', slotLabel({ start, end: (start + length) % 24 || 24 }));
      option.value = String(start);
      return option;
    }));
    compareSelect.value = /^(auto|\d{1,2})$/.test(previous) && (previous === 'auto' || Number(previous) < 24) ? previous : 'auto';
  }

  const slot = () => slotOf(startSelect.value, endSelect.value);
  const channel = () => ({ viewers: Number(viewersSelect.value), ...slot() });

  function tile(numbers, label, more) {
    const box = node('div', 'tw-slot-tile');
    if (more) box.dataset.more = 'true';
    box.append(node('span', 'tw-slot-label', label));
    if (!numbers) {
      box.append(node('strong', '', '—'), node('span', 'tw-slot-sub', '這段時間還沒有紀錄'));
      return box;
    }
    const { viewers, channels } = numbers, ahead = numbers.ahead[VIEWER_CHOICES.indexOf(channel().viewers)];
    if (viewers < 1) {
      box.append(node('strong', '', '沒人在看'), node('span', 'tw-slot-sub', `${fmt(Math.round(channels))} 台在開`));
      return box;
    }
    box.append(node('strong', '', `約 ${people(viewers)}`),
      node('span', 'tw-slot-sub', `${fmt(Math.round(channels))} 台在開・每台約 ${channels > 0 ? people(viewers / channels) : '—'}`));
    if (ahead !== null) box.append(node('span', 'tw-slot-sub', `你約排第 ${fmt(ahead + 1)} 名`));
    return box;
  }

  function writeInfo() {
    const day = back => shortDate(dayOf(result.now - back * 24 * HOUR));
    setInfoLines(info, [
      `數字跟上面「適不適合你開」同一組：${day(SLOT_DAYS)}～${day(1)} 每天這段時間的平均，取中間那天。`,
      '你的位置：平常觀眾跟你差不多的台，在這段時間開時常見排第幾；觀眾一樣多的算並列。',
      '比較：預設找不跟你重疊、看的人最多的同長度時段。',
      '上市後這段時間還沒完整過一次之前，上面先放最近一個小時：那小時觀眾比你平常人數多的台數＋1。',
    ]);
  }

  function render() {
    if (!result) {
      tiles.replaceChildren();
      status.textContent = result === null ? '暫時無法取得這些數字。請按頁首的重新載入。' : '正在讀取…';
      return;
    }
    const mine = slot(), hours = facts.hours[region], length = slotHours(mine).length, choice = compareSelect.value;
    const numbersOf = ({ start }) => slotNumbers(hours, start, length, { since: facts.since });
    const other = choice === 'auto' ? busiestSlot(hours, mine, facts.since) : { start: Number(choice), end: (Number(choice) + length) % 24 || 24 };
    const own = numbersOf(mine), compared = other && numbersOf(other), gap = own && compared ? own.viewers - compared.viewers : 0;
    const parts = [tile(own, `${slotLabel(mine)}・你的時段${gap > 0 ? '・看的人較多' : ''}`, gap > 0)];
    if (other && slotLabel(other) !== slotLabel(mine)) parts.push(tile(compared, `${slotLabel(other)}${gap < 0 ? '・看的人較多' : ''}`, gap < 0));
    // The place is in the tiles; no sentence or record count under them (the owner,
    // 2026-12-01 16:24). The status line only says loading or failing.
    tiles.replaceChildren(...parts);
    status.textContent = '';
  }

  function change(key, value, fallback) {
    if (value === String(fallback)) params.delete(key); else params.set(key, value);
    onChange();
  }
  // 我的台 follows this page's choice, and this page follows a change made on 開台選題.
  const moved = () => { saveMyChannel(channel()); onMove(channel()); render(); };
  viewersSelect.addEventListener('change', () => { change('slot_viewers', viewersSelect.value, SLOT_DEFAULTS.viewers); moved(); });
  for (const [select, key, fallback] of [[startSelect, 'slot_start', SLOT_DEFAULTS.start], [endSelect, 'slot_end', SLOT_DEFAULTS.end]]) {
    select.addEventListener('change', () => {
      const value = slot();
      startSelect.value = String(value.start); endSelect.value = String(value.end);
      change(key, select.value, fallback);
      compareOptions(); moved();
    });
  }
  onMyChannelChange(next => {
    const now = channel();
    if (now.viewers === next.viewers && now.start === next.start && now.end === next.end) return;
    viewersSelect.value = String(next.viewers);
    startSelect.value = String(next.start); endSelect.value = String(next.end);
    for (const [key, value, fallback] of [['slot_viewers', next.viewers, SLOT_DEFAULTS.viewers], ['slot_start', next.start, SLOT_DEFAULTS.start],
      ['slot_end', next.end, SLOT_DEFAULTS.end]]) if (params.has(key) || value !== fallback) change(key, String(value), fallback);
    compareOptions(); onMove(channel()); render();
  }, signal);
  compareSelect.addEventListener('change', () => { change('slot_compare', compareSelect.value, 'auto'); render(); });
  compareOptions();

  return {
    /** 我的台 as this page has it now. */
    channel,
    show() { panel.hidden = false; render(); },
    /** The game's published result (verdict-file.js), or null when it cannot be read. */
    update(next) {
      result = next;
      facts = result ? unpackFacts(result.hours) : null;
      if (result) writeInfo();
      render();
    },
    setRegion(value) { region = value; render(); },
    reset() { result = undefined; facts = null; panel.hidden = true; },
  };
}

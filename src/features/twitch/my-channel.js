import { SLOT_DEFAULTS, VIEWER_CHOICES, slotLabel, slotOf } from './stream-slot-model.js';

// 我的台: the viewers a channel usually has and its stream slot, shared by
// 開台選題, the game page's 值得開嗎 and 詳細分析's 什麼時候開. It is kept in
// this browser; changing it on one page changes it on the others, in other
// tabs too. Until it is set the pages use the default one and ask for theirs.

export const MY_CHANNEL_KEY = 'game-trend-radar:my-channel:v1';
const CHANGE_EVENT = 'radar:mychannelchange';
// Without storage (a private window that refuses it) the setting lasts for the visit.
let fallback = null;

/** A valid setting from stored or typed values; anything missing or invalid is the default. */
export function channelOf(value) {
  const viewers = Number(value?.viewers);
  const text = key => Number.isSafeInteger(value?.[key]) || /^\d{1,2}$/.test(value?.[key] ?? '') ? String(value[key]) : undefined;
  const slot = slotOf(text('start'), text('end'));
  return { viewers: VIEWER_CHOICES.includes(viewers) ? viewers : SLOT_DEFAULTS.viewers, start: slot.start, end: slot.end };
}

export const channelKey = channel => `${channel.viewers}:${channel.start}:${channel.end}`;
/** 「平常 60 人・11:00～15:00」, as every page names one. */
export const channelText = channel => `平常 ${channel.viewers} 人・${slotLabel(channel)}`;

// Unreadable storage counts as unset.
const kept = () => { try { return localStorage.getItem(MY_CHANNEL_KEY); } catch { return null; } };
function stored() {
  try {
    const value = JSON.parse(kept());
    if (value) return channelOf(value);
  } catch { /* As unset. */ }
  return fallback;
}
export const readMyChannel = () => stored() ?? channelOf();
/** Whether it was set here, even to the default one. */
export const hasMyChannel = () => stored() !== null;
/** Whose channel a page's conclusions are for: this visitor's (`more` ends that line), or the default one until it is set. */
export const channelNote = (channel, more = '') => hasMyChannel() ? `照「我的台」算：${channelText(channel)}${more}` : `還沒設定「我的台」，先照${channelText(channel)}算`;

export function saveMyChannel(value) {
  const channel = channelOf(value);
  fallback = channel;
  try { localStorage.setItem(MY_CHANNEL_KEY, JSON.stringify(channel)); } catch { /* Kept for this visit only. */ }
  document.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: channel }));
  return channel;
}

/** Calls `listener` with the new setting when this page, another tab or the page gone to changes it. */
export function onMyChannelChange(listener, signal) {
  document.addEventListener(CHANGE_EVENT, event => listener(event.detail), { signal });
  window.addEventListener('storage', event => { if (event.key === MY_CHANNEL_KEY) listener(readMyChannel()); }, { signal });
  // Changed on another page before the browser's back brings this one out of its memory.
  let left = null;
  window.addEventListener('pagehide', () => { left = kept(); }, { signal });
  window.addEventListener('pageshow', event => { if (event.persisted && kept() !== left) listener(readMyChannel()); }, { signal });
}

const hh = hour => `${String(hour).padStart(2, '0')}:00`;
/** Fills a page's three selects for it: the usual viewers, the slot's start and its end. */
export function channelFields([viewers, start, end]) {
  const fill = (select, values, label) => select.replaceChildren(...values.map(value => {
    const option = document.createElement('option');
    option.value = String(value); option.textContent = label(value);
    return option;
  }));
  const hours = from => Array.from({ length: 24 }, (_, i) => i + from);
  fill(viewers, VIEWER_CHOICES, value => `${value} 人`);
  fill(start, hours(0), hh);
  fill(end, hours(1), hh);
  return {
    show(channel) { viewers.value = String(channel.viewers); start.value = String(channel.start); end.value = String(channel.end); },
    read: () => channelOf({ viewers: viewers.value, start: start.value, end: end.value }),
  };
}

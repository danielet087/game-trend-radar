import { SLOT_DEFAULTS, VIEWER_CHOICES, slotOf } from './stream-slot-model.js';

// 我的台: the viewers a channel usually has and its stream slot, shared by
// 開台選題 (每張卡片的「你開的話排第幾」) and the game page's 什麼時候開.
// It is kept in this browser; changing it on one page changes it on the
// other, in other tabs too.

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

export function readMyChannel() {
  try {
    const stored = localStorage.getItem(MY_CHANNEL_KEY);
    if (stored) return channelOf(JSON.parse(stored));
  } catch { /* Unreadable storage counts as unset. */ }
  return channelOf(fallback);
}

export function saveMyChannel(value) {
  const channel = channelOf(value);
  fallback = channel;
  try { localStorage.setItem(MY_CHANNEL_KEY, JSON.stringify(channel)); } catch { /* Kept for this visit only. */ }
  document.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: channel }));
  return channel;
}

/** Calls `listener` with the new setting when this page or another tab changes it. */
export function onMyChannelChange(listener, signal) {
  document.addEventListener(CHANGE_EVENT, event => listener(event.detail), { signal });
  window.addEventListener('storage', event => { if (event.key === MY_CHANNEL_KEY) listener(readMyChannel()); }, { signal });
}

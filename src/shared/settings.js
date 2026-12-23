// What a visitor chose to keep on this device, as one small object for every page: { region: 'zh' }.
// A page checks what it reads: another version of the site may have written it.
const KEY = 'game-trend-radar:settings:v1';
let kept = null; // Without storage (a private window that refuses it) a choice lasts for the visit.

function all() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY));
    if (value && typeof value === 'object') return value;
  } catch { /* Unreadable storage counts as nothing kept. */ }
  return kept ?? {};
}

export const setting = name => all()[name];
export function keepSetting(name, value) {
  kept = { ...all(), [name]: value };
  try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* Kept for this visit only. */ }
}

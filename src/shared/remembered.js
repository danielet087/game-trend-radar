// What a ticker showed last, kept in this browser so the next visit starts with
// it instead of a placeholder (2026-12-22, the owner's pick: 記住上次內容).
// Raise VERSION when a stored shape changes: older copies are then ignored.
const VERSION = 1;
const PREFIX = 'game-trend-radar:ticker:';

export function readRemembered(name) {
  try {
    const value = JSON.parse(localStorage.getItem(PREFIX + name));
    return value?.version === VERSION && Array.isArray(value.items) ? value.items : [];
  } catch { return []; }
}

export function remember(name, items) {
  try {
    if (items.length) localStorage.setItem(PREFIX + name, JSON.stringify({ version: VERSION, items }));
    else localStorage.removeItem(PREFIX + name);
  } catch { /* A full or blocked storage only loses the head start. */ }
}

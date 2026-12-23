// A name a store wrapped whole in 《》 (「《古墓奇兵：亞特蘭提斯遺跡》」) is shown
// without them (2026-12-06, the owner: 「為什麼這款遊戲的標題 短短的就換行?」,
// 01:46 「好」): the marks made a short title wrap early and its first line look
// indented. A name with 《》 inside it, or other brackets, stays as it is; the
// wrapped spelling stays searchable.
export function unwrapTitle(value) {
  const name = String(value ?? '').trim();
  const inner = name.slice(1, -1).trim();
  return name.startsWith('《') && name.endsWith('》') && inner && !/[《》]/.test(inner) ? inner : name;
}

// A name counts as Chinese only when it carries Han characters; an English
// store name is never labelled 中文名稱.
export const hasChineseName = name => /[\u3400-\u9fff\uf900-\ufaff]/.test(String(name || ''));

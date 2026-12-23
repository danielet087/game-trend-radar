import { node } from '../catalog/dom';
import { PHONE_QUERY } from '../../shared/phone-slots';
import { queryOf, rankOf, tagWords } from '../../shared/search/words';
import type { CatalogAPI } from '../catalog/types';
import type { FilterState } from '../catalog/filter-state';
interface TagControl extends HTMLElement { value: string }
export function createTagExplorer(R: CatalogAPI, filters: FilterState, changeFilters: () => void, notify: (message: string) => void) {
  const $ = (id: string) => document.getElementById(id) as TagControl;
  const mode = filters.mode;
  const controller = new AbortController();
  let allTagChoices: {tag: string; label: string; count: number}[] = [];
  let showAllTags = false;
  let tagIntent: "include" | "exclude" = "include";
  function renderTagSelection() {
    const f = filters.state.tags;
    $("tagActive").hidden = !f.include.length && !f.exclude.length;
    const chips = [];
    for (const kind of ["include", "exclude"] as const) for (const tag of f[kind]) {
      const button = node("button", "selected-tag" + (kind === "exclude" ? " excluded" : ""));
      button.type = "button";
      button.append(node("span", "", (kind === "exclude" ? "排除 · " : "") + R.label(tag)), node("span", "", "×"));
      button.setAttribute("aria-label", `移除${kind === "exclude" ? "排除" : ""} ${R.label(tag)} 篩選`);
      button.addEventListener("click", () => {
        f[kind] = f[kind].filter(value => R.key(value) !== R.key(tag));
        changeFilters();
        $("tagSelectionSummary").focus({ preventScroll: true });
      }, { signal: controller.signal });
      chips.push(button);
    }
    $("selectedTags").replaceChildren(...chips);
    $("tagSelectionSummary").textContent = `${f.match === "all" ? "全部符合" : "任一符合"} ${f.include.length} 個 TAG${f.exclude.length ? ` · 排除 ${f.exclude.length} 個` : ""}`;
    $("tagMatch").value = f.match;
    $("tagIntentInclude").setAttribute("aria-pressed", String(tagIntent === "include"));
    $("tagIntentExclude").setAttribute("aria-pressed", String(tagIntent === "exclude"));
    document.querySelectorAll<HTMLButtonElement>("#tagCatalog button, #tagSearchResults button").forEach(button => {
      const included = f.include.some(tag => R.key(tag) === R.key(button.dataset.tag));
      const excluded = f.exclude.some(tag => R.key(tag) === R.key(button.dataset.tag));
      button.setAttribute("aria-pressed", String(included || excluded));
      button.classList.toggle("is-excluded", excluded);
      button.title = `${button.dataset.tag}${excluded ? "（已排除）" : included ? "（已選取）" : ""}`;
    });
  }
  function renderTagCatalog() {
    if (mode !== "explore") return;
    const query = queryOf($("tagSearch")?.value), term = query.text;
    const matches = allTagChoices.filter(entry => rankOf(tagWords(entry.tag, entry.label), query) < Infinity);
    // On phones the search is in the 篩選 sheet, and what it finds shows right under it.
    const inSheet = !!$("tagSearch").closest(".filter-sheet"), searching = !!term && !inSheet;
    const visible = searching ? matches : showAllTags ? [...allTagChoices] : allTagChoices.slice(0, 14);
    const selected = [...filters.state.tags.include, ...filters.state.tags.exclude];
    if (!searching && !showAllTags) for (const tag of selected) {
      const entry = allTagChoices.find(value => R.key(value.tag) === R.key(tag));
      if (entry && !visible.includes(entry)) visible.push(entry);
    }
    const tagButton = (entry: typeof allTagChoices[number]) => {
      const button = node("button", "explore-tag");
      button.type = "button";
      button.dataset.tag = entry.tag;
      button.setAttribute("aria-label", `${entry.label}，${entry.count} 款遊戲`);
      const count = node("small", "", String(entry.count));
      count.setAttribute("aria-hidden", "true");
      button.append(node("span", "", entry.label), count);
      button.addEventListener("click", () => {
        const f = filters.state.tags;
        const already = f[tagIntent].some(tag => R.key(tag) === R.key(entry.tag));
        if (!already && f[tagIntent].length >= 12) { notify("同一組最多選擇 12 個 TAG。"); return; }
        f[tagIntent] = already ? f[tagIntent].filter(tag => R.key(tag) !== R.key(entry.tag)) : [...f[tagIntent], entry.tag];
        const other = tagIntent === "include" ? "exclude" : "include";
        f[other] = f[other].filter(tag => R.key(tag) !== R.key(entry.tag));
        changeFilters();
      }, { signal: controller.signal });
      return button;
    };
    const nothing = "找不到這個 TAG，試試中文或英文名稱。";
    $("tagCatalog").replaceChildren(...visible.map(tagButton));
    $("tagCatalog").classList.toggle("is-open", searching || showAllTags);
    $("tagSearchResults").hidden = !inSheet || !term;
    $("tagSearchResults").replaceChildren(...(inSheet && term ? matches.length ? matches.map(tagButton) : [node("p", "tag-catalog-empty", nothing)] : []));
    $("tagCatalogEmpty").hidden = visible.length > 0;
    $("tagCatalogEmpty").textContent = searching ? nothing : "目前尚未提供 TAG，仍可瀏覽下方清單。";
    $("moreTags").hidden = searching || allTagChoices.length <= 14;
    $("moreTags").replaceChildren(showAllTags ? "收合" : "全部", node("span", "more-tags-count", showAllTags ? " TAG" : ` ${allTagChoices.length} 個 TAG`));
    $("moreTags").setAttribute("aria-expanded", String(showAllTags));
    renderTagSelection();
  }
  function showConditions(open: boolean) {
    $("tagConditions").hidden = !open;
    $("moreConditions").setAttribute("aria-expanded", String(open));
  }
  function bind() {
    // A link that sets one of them opens them, so nothing filters unseen.
    showConditions(!!filters.state.language || filters.state.tags.match !== "all");
    // Crossing 800px takes the search into the sheet or back.
    if (typeof matchMedia === "function") matchMedia(PHONE_QUERY).addEventListener("change", () => setTimeout(renderTagCatalog), { signal: controller.signal });
    $("tagSearch").addEventListener("input", renderTagCatalog, { signal: controller.signal });
    $("moreTags").addEventListener("click", () => { showAllTags = !showAllTags; renderTagCatalog(); }, { signal: controller.signal });
    $("moreConditions").addEventListener("click", () => showConditions($("tagConditions").hidden), { signal: controller.signal });
    $("clearTags").addEventListener("click", () => { filters.state.tags.include = []; filters.state.tags.exclude = []; changeFilters(); ($("tagCatalog").querySelector("button") ?? $("moreConditions")).focus(); }, { signal: controller.signal });
    $("tagIntentInclude").addEventListener("click", () => { tagIntent = "include"; renderTagSelection(); }, { signal: controller.signal });
    $("tagIntentExclude").addEventListener("click", () => { tagIntent = "exclude"; renderTagSelection(); }, { signal: controller.signal });
    $("tagMatch").addEventListener("change", () => { filters.state.tags.match = ($("tagMatch") as HTMLSelectElement).value as 'all' | 'any'; changeFilters(); }, { signal: controller.signal });
  }
  return { render: renderTagCatalog, renderSelection: renderTagSelection, bind,
    setCatalog(choices: typeof allTagChoices) {
      allTagChoices = choices;
      for (const kind of ['include', 'exclude'] as const) filters.state.tags[kind] = filters.state.tags[kind].map(tag =>
        allTagChoices.find(entry => R.key(entry.tag) === R.key(tag))?.tag || tag);
      renderTagCatalog();
    },
    reset() { $("tagSearch").value = ""; renderTagCatalog(); },
    dispose() { controller.abort(); },
  };
}

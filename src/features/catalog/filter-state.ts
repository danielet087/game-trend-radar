import { reactive } from 'vue';
import { keepSetting } from '../../shared/settings.js';
import { keptTerms, LANGUAGES, PLATFORMS } from '../../shared/terms.js';
import type { CatalogAPI, CatalogMode, FilterValues, TagFilters } from './types';

export const PAGE_SIZE = 36;
export const MONTH_PATTERN = /^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/;
const noTags = (): TagFilters => ({ include: [], exclude: [], match: 'all' });

/** One source of truth. Controls mirror this state; selectors and URLs never read controls. */
export class FilterState {
  readonly state: FilterValues;
  readonly defaults = { minimum: '0', sort: 'date', period: '' };
  private choices: Record<string, string[]> = {};

  constructor(readonly mode: CatalogMode, readonly today: string, private domain: CatalogAPI,
    private discovery: CatalogAPI, params = new URLSearchParams(), compact = false) {
    // TAG 探索's switch opens on what is still to come; the other two are 'past' and 'all'.
    if (mode === 'explore') this.defaults.period = 'future';
    this.state = reactive({ term: '', ...this.defaults, language: '', platforms: [], savedOnly: false, tags: noTags(),
      month: today.slice(0, 7), view: compact ? 'list' : 'calendar', date: null });
    this.restore(params);
  }

  configure(choices: Record<string, string[]>) {
    this.choices = choices;
    for (const key of ['minimum', 'sort', 'period'] as const)
      if (choices[key]?.length) this.defaults[key] = choices[key][0];
  }

  restore(params: URLSearchParams) {
    const state = this.state;
    state.term = params.get('q') || '';
    state.savedOnly = this.mode !== 'saved' && params.get('saved') === '1';
    state.tags = this.mode === 'explore' ? this.discovery.tagFilters(params) : noTags();
    const fields = { minimum: 'min', sort: 'sort', period: 'period' };
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      const value = params.get(fields[key]);
      state[key] = value !== null && (!this.choices[key] || this.choices[key].includes(value))
        ? value : this.defaults[key];
    }
    if (MONTH_PATTERN.test(params.get('month') || '')) state.month = params.get('month')!;
    if (['calendar', 'list'].includes(params.get('view') || '')) state.view = params.get('view') as FilterValues['view'];
    state.date = this.domain.validDate(params.get('date')) ? params.get('date') : null;
    this.restoreTerms(params);
  }

  /** The language and the platforms: the address's, else the ones kept on this device (2026-12-23, the owner:
      one choice for every list and 開台選題). 我的收藏 lists what is saved, whatever it speaks and runs on.
      Says whether they are others now. */
  restoreTerms(params: URLSearchParams) {
    if (this.mode === 'saved') return false;
    const f = this.state, before = String([f.language, f.platforms]), kept = keptTerms(), language = params.get('language') ?? kept.language;
    f.language = LANGUAGES.includes(language) ? language : '';
    f.platforms = params.has('platform') ? PLATFORMS.filter(code => params.getAll('platform').includes(code)) : kept.platforms;
    return String([f.language, f.platforms]) !== before;
  }

  /** Another language or other platforms, for the pages that come after this one too. */
  ask(terms: Partial<Pick<FilterValues, 'language' | 'platforms'>>) {
    Object.assign(this.state, terms);
    for (const [name, value] of Object.entries(terms)) keepSetting(name, value);
  }

  /** What is looked for on this page alone. */
  get searching() {
    const f = this.state;
    return !!(f.term.trim() || f.minimum !== this.defaults.minimum || f.tags.include.length ||
      f.tags.exclude.length || f.savedOnly || (this.mode === 'all' && f.period));
  }
  get active() { return this.searching || !!(this.state.language || this.state.platforms.length); }

  /** 清除篩選. TAG 探索's switch says which games the page is about, and stays. */
  reset() {
    const f = this.state;
    Object.assign(f, { term: '', minimum: this.defaults.minimum,
      period: this.mode === 'explore' ? f.period : this.defaults.period, savedOnly: false, tags: noTags() });
    if (f.language) this.ask({ language: '' });
    if (f.platforms.length) this.ask({ platforms: [] });
  }

  url(href: string) {
    const url = new URL(href), f = this.state;
    const set = (key: string, value: string) => value ? url.searchParams.set(key, value) : url.searchParams.delete(key);
    if (this.mode === 'home') { set('month', f.month); set('view', f.view); }
    set('q', f.term.trim());
    set('min', f.minimum !== this.defaults.minimum ? f.minimum : '');
    set('sort', f.sort !== this.defaults.sort ? f.sort : '');
    set('saved', f.savedOnly ? '1' : '');
    if (this.mode === 'explore') {
      url.searchParams.delete('tag'); url.searchParams.delete('exclude');
      f.tags.include.forEach(tag => url.searchParams.append('tag', tag));
      f.tags.exclude.forEach(tag => url.searchParams.append('exclude', tag));
      set('match', f.tags.match === 'any' ? 'any' : '');
    }
    if (['all', 'explore'].includes(this.mode)) set('period', f.period !== this.defaults.period ? f.period : '');
    if (this.mode !== 'saved') {
      // 「any」: something is kept on this device, and this page goes without it.
      const kept = keptTerms();
      set('language', f.language || (kept.language && 'any'));
      url.searchParams.delete('platform');
      for (const code of !f.platforms.length && kept.platforms.length ? ['any'] : f.platforms) url.searchParams.append('platform', code);
    }
    return url;
  }
}

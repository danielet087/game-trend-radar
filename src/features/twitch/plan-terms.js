// 我的條件 and ♡ 只看收藏 on 開台選題 (2026-12-23, the owner: 「繁中、價格、平台」): which games the list keeps; the cards
// say nothing more. The deploy wrote what each game has (`terms`, scripts/build_twitch_plan.mjs). One whose language or
// price nobody lists is never called without it: a line says how many there are, and lists them when asked.
import { keepSetting, onOtherSettings, setting } from '../../shared/settings.js';
import { isSaved, savedCount, subscribeSaved } from '../../shared/state/favorites.ts';

/** What a game answers, of its published `terms`: 'yes', 'no', or with nothing against it the names of what is not known. */
export function answerOf(terms, { language, price, platforms }) {
  const has = terms ?? {}, unknown = [];
  if (language) {
    if (!has.languages) unknown.push('語言'); else if (!has.languages.includes(language)) return 'no';
  }
  if (price) {
    if (has.price == null) unknown.push('價格'); else if (has.price > Number(price)) return 'no';
  }
  if (platforms.length) {
    if (!has.platforms) unknown.push('平台'); else if (!platforms.some(code => has.platforms.includes(code))) return 'no';
  }
  return unknown.length ? unknown : 'yes';
}

/** The row itself. `changed` is called when what it asks for is another. */
export function createPlanTerms($, { signal, changed }) {
  const box = $('planTerms'), toggle = $('planTermsToggle'), language = $('planTermsLanguage'), price = $('planTermsPrice');
  const platforms = [...box.querySelectorAll('[data-platform]')], savedOnly = $('planSavedOnly'), clear = $('planTermsClear'), line = $('planTermsUnsure');
  const isPressed = button => button.getAttribute('aria-pressed') === 'true', press = (button, on) => button.setAttribute('aria-pressed', String(on));
  let unsure = false, asked = null;

  /** Takes over what the fields say now. */
  function read() {
    asked = { language: language.value, price: price.value, platforms: platforms.filter(isPressed).map(button => button.dataset.platform) };
    const words = [language, price].filter(select => select.value).map(select => select.selectedOptions[0].text);
    if (asked.platforms.length) words.push(asked.platforms.join('、'));
    if (isPressed(savedOnly)) words.push('只看收藏');
    $('planTermsSummary').textContent = words.join('・') || '語言、價格、平台';
    toggle.querySelector('.tw-plan-channel-edit').textContent = words.length ? '改 ›' : '選 ›';
    clear.hidden = !words.length;
  }
  /** Fills the fields in with what is kept on this device. */
  function show() {
    for (const [select, name] of [[language, 'language'], [price, 'price']]) {
      select.value = setting(name) ?? '';
      if (select.selectedIndex < 0) select.value = ''; // Not one of the choices.
    }
    const kept = setting('platforms');
    for (const button of platforms) press(button, Array.isArray(kept) && kept.includes(button.dataset.platform));
    unsure = setting('unsure') === true;
    read();
  }
  function keep(...names) {
    read();
    for (const name of names) keepSetting(name, asked[name]);
    changed();
  }
  show();

  language.addEventListener('change', () => keep('language'), { signal });
  price.addEventListener('change', () => keep('price'), { signal });
  for (const button of platforms) button.addEventListener('click', () => { press(button, !isPressed(button)); keep('platforms'); }, { signal });
  savedOnly.addEventListener('click', () => { press(savedOnly, !isPressed(savedOnly)); read(); changed(); }, { signal });
  clear.addEventListener('click', () => {
    language.value = price.value = '';
    for (const button of [...platforms, savedOnly]) press(button, false);
    keep('language', 'price', 'platforms');
    language.focus({ preventScroll: true });
  }, { signal });
  line.querySelector('button').addEventListener('click', () => { unsure = !unsure; keepSetting('unsure', unsure); changed(); }, { signal });
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') !== 'true';
    toggle.setAttribute('aria-expanded', String(open));
    box.classList.toggle('is-open', open);
  }, { signal });
  onOtherSettings(() => { show(); changed(); }, signal);
  signal.addEventListener('abort', subscribeSaved(() => { if (isPressed(savedOnly)) changed(); }, { immediate: false }));

  return {
    get savedOnly() { return isPressed(savedOnly); },
    set savedOnly(on) { press(savedOnly, on); read(); },
    /** Whether the list has a game, and what is asked of it that nobody lists. */
    ask({ ids, terms }) {
      if (isPressed(savedOnly) && !isSaved({ savedAliases: ids })) return { listed: false };
      const answer = answerOf(terms, asked);
      return Array.isArray(answer) ? { listed: unsure, unknown: answer } : { listed: answer === 'yes' };
    },
    /** Says how many games nobody can tell of (`unknown` of each), and whether they are listed. */
    tell(games) {
      const names = ['語言', '價格', '平台'].filter(name => games.some(unknown => unknown.includes(name))).join('或');
      line.hidden = !games.length;
      line.querySelector('span').textContent = `${unsure ? '含' : '另有'} ${games.length} 款查不到${names}`;
      line.querySelector('button').textContent = unsure ? '不要列' : '也列出來';
    },
    /** Why nothing is left of the games there are. */
    get nothing() {
      if (!isPressed(savedOnly)) return '這個條件下沒有符合的遊戲。';
      return savedCount() ? '這份清單裡沒有你收藏的遊戲。' : '還沒有收藏遊戲，在遊戲頁按 ♡ 就能收藏。';
    },
  };
}

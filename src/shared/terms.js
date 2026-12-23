// 我的條件 (2026-12-23, the owner: 「選一次，到處都照著篩」): the language and the platforms a visitor asks of a game.
// 開台選題 and the lists go by one choice, kept on this device (settings.js); the price is 開台選題's own.
import { setting } from './settings.js';

/** What a page can ask of a game's languages: 有繁中, 有中文（繁或簡）, 有簡中, 有英文, 有日文. */
export const LANGUAGES = ['tchinese', 'chinese', 'schinese', 'english', 'japanese'];
/** PC is Steam and every other PC store. */
export const PLATFORMS = ['PC', 'PS5', 'NS2', 'NS'];

const BADGES = { tchinese: 'traditional', schinese: 'simplified' };
const named = (game, code) => game.languages?.[code] === true || !!game.languageBadges?.some(badge => badge.status === (BADGES[code] ?? code));
/** Whether a listed game has a language, as its card names it: one of the versions the card is for is enough. */
export const speaks = (game, code) => code === 'chinese' ? ['tchinese', 'schinese', 'chinese'].some(one => named(game, one)) : named(game, code);
/** Which of PLATFORMS are among the codes of a card's platform chips (domain/platforms.mjs). */
export const platformsAmong = codes => PLATFORMS.filter(code => codes.includes(code) || (code === 'PC' && codes.includes('Steam')));

/** The language and the platforms kept on this device, as far as this version of the site knows them. */
export function keptTerms() {
  const language = setting('language'), platforms = setting('platforms');
  return { language: LANGUAGES.includes(language) ? language : '', platforms: Array.isArray(platforms) ? PLATFORMS.filter(code => platforms.includes(code)) : [] };
}
/** The address (it has a query) of a list that is said to have so many games: 「any」 there is none of what is kept. */
export function withoutTerms(url) {
  const { language, platforms } = keptTerms();
  return language || platforms.length ? `${url}&language=any&platform=any` : url;
}

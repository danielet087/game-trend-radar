// How typed words find a name (2026-12-23, the owner: 「少打標點、空白或打縮寫也
// 找得到」): one rule for the header's search and the lists' own, so 「在全部遊戲
// 看全部 N 筆」 is the number that page shows. Pure and shared with the tests.

// Characters written two ways are one: the store's converted Simplified names
// bring 羣, 裏 and 爲, and 戰錘 is 戰鎚 here.
const VARIANTS = new Map(('臺台 裏裡 羣群 爲為 啓啟 祕秘 麪麵 峯峰 僞偽 衆眾 牀床 着著 綫線 污汙 錘鎚 煉鍊 鏈鍊 闇暗 蹟跡 ' +
  '踪蹤 僵殭 恒恆 賬帳 愈癒 周週').split(' ').map(pair => [...pair] as [string, string]));
const ROMAN = new Map(['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi']
  .map((numeral, i) => [numeral, String(i + 1)]));
export const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/** Letters and digits in one spelling (case, width, accents, variants), a space for what stands between words; ™ and apostrophes are nothing. */
export const spell = (value: string): string => value.replace(/[™℠®©'’‘ʼ´`\ufe0e\ufe0f]/g, '').replace(/&/g, ' and ').normalize('NFKC').toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').replace(/[\u4e00-\u9fff]/g, char => VARIANTS.get(char) ?? char);
/** A whole name, or what was typed; one of nothing but marks (「？？？」) keeps them. */
export function fold(value: unknown): string {
  const text = String(value ?? '');
  return spell(text).trim() || text.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

/** Roman numerals after the first word as digits; I, V and X alone stay letters. */
const digits = (text: string) => text.split(' ').map((word, i) => i && word.length > 1 && ROMAN.get(word) || word).join(' ');
const joined = (text: string) => text.replaceAll(' ', '');

/** The names of one game (or a TAG's), ready to be searched: as written, without spaces, and shortened to their initials. */
export interface Words { names: string[]; flats: string[]; initials: string[] }
export function wordsOf(values: unknown[], short = true): Words {
  const folded = values.map(fold).filter(Boolean), names = [...new Set([...folded, ...folded.map(digits)])];
  // FF7 and FFVII for FINAL FANTASY VII, MW4 for what follows a colon, LOZ without its The; only Latin names shorten this way.
  const initial = (name: string, number: boolean) => name.split(' ')
    .map(word => number && ROMAN.get(word) || (ROMAN.has(word) || /^\d/.test(word) ? word : word[0])).join('');
  const parts = short ? values.flatMap(value => [value, ...String(value ?? '').split(/[:：–—|/(（]/).slice(1)]).map(fold) : [];
  const latin = parts.flatMap(name => [name, name.replace(/^the /, '')]).filter(name => /^[a-z0-9]+(?: [a-z0-9]+)+$/.test(name));
  return { names, flats: names.map(joined), initials: [...new Set(latin.flatMap(name => [initial(name, true), initial(name, false)]))] };
}

interface Form { text: string; start: string; flat: string; short: boolean; spaced: RegExp | null }
export interface Query {
  text: string; flat: string; forms: Form[];
  /** Each of several words on its own. */
  words: Query[];
  /** One letter or digit among other words. */
  lone: boolean;
  /** The TAGs already compared with it. */
  tags: Map<string, boolean>;
}
/** The typed words, with what each rule of rankOf needs. */
export function queryOf(input: unknown, among = false): Query {
  const text = fold(input), words = text.split(' ');
  const forms = [...new Set([text, digits(text)])].filter(Boolean).map((form): Form => {
    const flat = joined(form), chars = [...flat], loose = (from: number) => chars.slice(from).join(' ?');
    // Spaces left out or added: anywhere in Chinese; else whole words, or on from a first word of four letters or before a digit (「spiderm」, 「nba2」).
    const first = flat.match(/^\p{L}{2,3}(?=\p{N})|^.{4}/u)?.[0].length ?? 0;
    const spaced = /[^\p{L}\p{M}\p{N}]/u.test(flat) ? '' : CJK.test(flat) ? loose(0)
      : first ? `(?:^| )(?:${loose(0)}(?= |$)|${flat.slice(0, first)} ?${loose(first)})` : '';
    return { text: form, start: ` ${form}`, flat, short: /^[a-z0-9]{2,6}$/.test(flat), spaced: spaced ? new RegExp(spaced, 'u') : null };
  });
  return { text, flat: joined(text), forms, words: words.length > 1 ? words.map(word => queryOf(word, true)) : [],
    lone: among && text.length < 2, tags: new Map() };
}

/**
 * Where the words are in the names, best first: 1 a name or a word starts with
 * them, 2 its initials do (FF7, GTA6), 3 a name contains them, 4 only the
 * spaces differ; else Infinity.
 */
export function rankOf({ names, flats, initials }: Words, query: Query): number {
  let best = Infinity;
  for (const { text, start, flat, short, spaced } of query.forms) {
    if (names.some(name => name.startsWith(text) || name.includes(start))) return 1;
    if (short && initials.some(name => name.startsWith(flat))) best = 2;
    // 「evil 2」 is not every name with a 2 in it.
    else if (best > 3 && (!query.lone || CJK.test(text)) && names.some(name => name.includes(text))) best = 3;
    else if (best > 4 && spaced && flats.some((name, i) => name.includes(flat) && spaced.test(names[i]))) best = 4;
  }
  return best;
}
/** Each word is somewhere in the names, in any order: 「天空 kingdom」. */
export const eachIn = (words: Words, query: Query): boolean =>
  query.words.length > 0 && query.words.every(word => rankOf(words, word) < Infinity);

const games = new WeakMap<object, Words>(), tags = new Map<string, Words>();
/** A game's names, by every spelling its stores use. */
export function gameWords(game: any): Words {
  let words = games.get(game);
  if (!words) games.set(game, words = wordsOf([game.name, game.nameEn, game.nameOriginalTw, game.nameOriginalCn, ...(game.nameSearchAliases || [])]));
  return words;
}
/** A TAG's Chinese and Steam names, without initials (AR is not Action Roguelike). */
export function tagWords(tag: string, label: string): Words {
  if (!tags.has(tag)) tags.set(tag, wordsOf([label, tag], false));
  return tags.get(tag)!;
}

/**
 * Which games a list shows for the words: those whose names, AppID or, with
 * `label` (全部遊戲), TAGs have them as typed. Only when none of `all` has, those
 * with each word in one of these (「恐怖 合作」): 「co-op」 is that TAG, not every
 * game with a 「co」 and an 「op」 somewhere.
 */
export function finder(all: any[], query: Query, label: ((tag: string) => string) | null = null): (game: any) => boolean {
  const tagged = (tag: string, part: Query) => {
    if (!part.tags.has(tag)) part.tags.set(tag, rankOf(tagWords(tag, label!(tag)), part) < Infinity);
    return part.tags.get(tag)!;
  };
  const has = (game: any, part: Query) => rankOf(gameWords(game), part) < Infinity ||
    !!label && !part.lone && (game.tags || []).some((tag: string) => tagged(tag, part));
  const typed = (game: any) => has(game, query) || /^\d+$/.test(query.text) && String(game.appid ?? '').includes(query.text);
  return !query.words.length || all.some(typed) ? typed : game => query.words.every(word => has(game, word));
}

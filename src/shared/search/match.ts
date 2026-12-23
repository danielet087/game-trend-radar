// Site search over every published game and TAG: pure index building and
// matching, so the header and the tests share one set of rules (words.ts has
// how words find a name, which the lists use too).
import { CJK, eachIn, finder, gameWords, queryOf, rankOf, spell, tagWords, type Query, type Words } from './words.ts';
import { withoutTerms } from '../terms.js';

export interface SearchChip { label: string; family: string }
export interface SearchGame {
  key: string;
  name: string;
  sub: string;
  appid: string;
  url: string;
  art: string;
  date: string;
  chips: SearchChip[];
  interest: string;
  popularity: number;
  words: Words;
  /** A game listed for its free demo with no day: Steam's estimate (「預計 2027 年第一季」), shown for its status. */
  estimate?: string;
  /** No store gives the day's versions a time: 「約 N 天後」. */
  about?: boolean;
}
/** 開台選題's label for a game: the group it is listed in there (or 'stopped') and its words. */
export interface SearchVerdict { group: string; text: string }
/** A game of 開台選題 that has a page and is in no list (followed.ts): the group 「實況追蹤」. */
export interface FollowedGame extends SearchGame { verdict(): SearchVerdict | null }
export interface SearchTag { key: string; label: string; count: number; url: string; words: Words }
export interface SearchIndex {
  today: string;
  games: SearchGame[];
  followed: FollowedGame[];
  tags: SearchTag[];
  /** How many games the 全部遊戲 page shows for the words, for 「看全部 N 筆」. */
  listed(query: Query): number;
}
export interface Part { text: string; hit: boolean }
export interface GameHit extends SearchGame { titleParts: Part[]; subParts: Part[]; status: string; statusKind: string; exact: boolean; label?: SearchVerdict | null }
export interface TagHit extends SearchTag { labelParts: Part[]; keyParts: Part[] }
export interface SearchResult {
  query: string;
  games: GameHit[];
  gameCount: number;
  followed: GameHit[];
  followedCount: number;
  tags: TagHit[];
  tagCount: number;
  pageCount: number;
  allURL: string;
}

export const LIMITS = { games: 6, followed: 3, tags: 3 };

export function daysBetween(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

export function releaseStatus(today: string, date: string, about = false): { status: string; kind: string } {
  const days = daysBetween(today, date);
  if (!Number.isFinite(days)) return { status: '', kind: 'unknown' };
  if (days === 0) return { status: '今天', kind: 'today' };
  return days > 0 ? { status: `${about ? '約 ' : ''}${days} 天後`, kind: 'upcoming' } : { status: '已上市', kind: 'released' };
}

/** A text with the typed words marked where it has them: all together, else each that is there; an unmatched text stays whole. */
export function highlight(text: string, query: Query | null): Part[] {
  const value = String(text || '');
  // Its letters as the search compares them, each with its place in the text and whether a word starts there.
  let flat = '', at = 0, open = true;
  const places: { from: number; to: number; first: boolean }[] = [];
  for (const char of value) {
    for (const letter of spell(char)) {
      if (letter !== ' ') { places.push({ from: at, to: at + char.length, first: open }); flat += letter; }
      open = letter === ' ';
    }
    at += char.length;
  }
  /** Where a word starts with them, else inside one word. */
  const find = (words: string) => {
    let inside = -1;
    for (let i = words ? flat.indexOf(words) : -1; i >= 0; i = flat.indexOf(words, i + 1)) {
      if (places[i].first || CJK.test(words)) return i;
      if (inside < 0 && !places.slice(i + 1, i + words.length).some(place => place.first)) inside = i;
    }
    return inside;
  };
  const spot = (words: string) => ({ at: find(words), length: words.length });
  let found = query ? [spot(query.flat)] : [];
  if (found[0]?.at === -1) found = query!.words.map(word => spot(word.flat)).sort((a, b) => a.at - b.at);
  const parts: Part[] = [];
  let done = 0;
  for (const { at: i, length } of found) {
    if (i < 0 || places[i].from < done) continue;
    const { from } = places[i], { to } = places[i + length - 1];
    parts.push({ text: value.slice(done, from), hit: false }, { text: value.slice(from, to), hit: true });
    done = to;
  }
  return [...parts, { text: value.slice(done), hit: false }].filter(part => part.text);
}

export function searchIndex(index: SearchIndex | null, input: string, limits = LIMITS): SearchResult {
  const query = queryOf(input), term = String(input || '').trim();
  const allURL = withoutTerms(`./games.html?${new URLSearchParams({ q: term }).toString()}`);
  if (!index || !query.text) return { query: term, games: [], gameCount: 0, followed: [], followedCount: 0, tags: [], tagCount: 0, pageCount: 0, allURL };
  // Where the words are as typed; when nothing has them so, each word on its own.
  let rank = ({ words }: { words: Words }) => rankOf(words, query);
  if (query.words.length && ![...index.games, ...index.followed, ...index.tags].some(row => rank(row) < Infinity)) {
    rank = ({ words }) => eachIn(words, query) ? 5 : Infinity;
  }
  // A game without a day comes after those with one.
  const away = (game: SearchGame) => game.date ? Math.abs(daysBetween(index.today, game.date)) : Number.MAX_SAFE_INTEGER;
  /** The rows that match: an exact Steam AppID (rank 0), then by where the words are and how close the day is. */
  const matching = <T extends SearchGame>(rows: T[]) => rows
    .map(game => ({ game, rank: game.appid && game.appid === query.text ? 0 : rank(game) }))
    .filter(row => row.rank < Infinity)
    .sort((a, b) => a.rank - b.rank || away(a.game) - away(b.game)
      || b.game.popularity - a.game.popularity
      || a.game.name.localeCompare(b.game.name, 'zh-TW'));
  const hit = ({ game, rank }: { game: SearchGame; rank: number }): GameHit => {
    const { status, kind } = game.estimate ? { status: game.estimate, kind: 'unknown' } : releaseStatus(index.today, game.date, game.about);
    const words = rank ? query : null;
    return { ...game, exact: !rank, status, statusKind: kind, titleParts: highlight(game.name, words), subParts: highlight(game.sub, words) };
  };
  const games = matching(index.games), followed = matching(index.followed);
  const tags = index.tags
    .map(tag => ({ tag, rank: rank(tag) }))
    .filter(row => row.rank < Infinity)
    .sort((a, b) => a.rank - b.rank || b.tag.count - a.tag.count || a.tag.label.localeCompare(b.tag.label, 'zh-TW'));
  return {
    query: term,
    games: games.slice(0, limits.games).map(hit),
    gameCount: games.length,
    followed: followed.slice(0, limits.followed).map(row => ({ ...hit(row), label: row.game.verdict() })),
    followedCount: followed.length,
    tags: tags.slice(0, limits.tags).map(({ tag }) => ({ ...tag, labelParts: highlight(tag.label, query), keyParts: highlight(tag.key, query) })),
    tagCount: tags.length,
    pageCount: index.listed(query),
    allURL,
  };
}

/** The most common TAGs, for the search's first screen. */
export function popularTags(index: SearchIndex | null, count = 6): SearchTag[] {
  return index ? [...index.tags].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'zh-TW')).slice(0, count) : [];
}

export interface Domain {
  selectGames(data: unknown, mode: string, today: string): any[];
  cardGames(games: any[]): any[];
  detailURL(game: any): string;
  releaseCardNames?(game: any, platforms?: string[]): { name: string; nameEn: string; edition: string };
  cardPlatformChips(game: any, platforms: string[] | null): { chips: { label: string; family: string }[] };
  consoleInterest(game: any): { text: string } | null;
  estimateText?(listing: any): string;
  platformFirstReleases?(game: any): { row: any }[];
  estimatedDay?(rows: any[]): boolean;
}
interface Discovery { label(tag: string): string; url(tag?: string, period?: string): string }

const number = new Intl.NumberFormat('zh-TW');
/** A game as one row, with the day its card shows. */
export function gameRow(game: any, D: Domain, date: string): SearchGame {
  const names = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name, nameEn: game.nameEn, edition: '' };
  const sub = names.nameEn && names.nameEn !== names.name ? names.nameEn : names.edition || '';
  const followers = Number.isFinite(game.followers) ? game.followers : null;
  const dayRows = (D.platformFirstReleases?.(game) || []).map(entry => entry.row).filter(row => row && row.date === date);
  return {
    key: String(game.identityKey || game.appid || game.igdbId || names.name),
    name: names.name,
    sub,
    appid: game.appid ? String(game.appid) : '',
    url: D.detailURL(game),
    art: String(game.art || ''),
    date,
    ...(D.estimatedDay?.(dayRows) ? { about: true } : {}),
    ...(game.demoListing && !game.date ? { estimate: game.demoListing.end
      ? `預計 ${D.estimateText?.(game.demoListing) || ''}` : D.estimateText?.(game.demoListing) || '日期未定' } : {}),
    chips: (D.cardPlatformChips(game, null)?.chips || []).map(chip => ({ label: chip.label, family: chip.family })),
    interest: followers !== null ? `${number.format(followers)} 人關注` : D.consoleInterest(game)?.text || '',
    popularity: followers ?? 0,
    words: gameWords(game),
  };
}

/** One entry per game, as the 全部遊戲 page shows them, and every TAG with its count; load.ts adds the games it follows (followed.ts). */
export function buildIndex(data: unknown, D: Domain, R: Discovery, today: string,
  cardDate: (game: any) => string = game => game.date): SearchIndex {
  const events = D.selectGames(data, 'all', today);
  // The Steam games listed for a free demo without a day close 全部遊戲 (selectCatalog), with Steam's estimate.
  const listed: any[] = (data as { demoListed?: any[] } | null)?.demoListed || [];
  const cards = [...D.cardGames(events), ...listed];
  const games = cards.map(game => gameRow(game, D, game.demoListing && !game.date ? '' : cardDate(game)));
  const counts = new Map<string, number>();
  for (const game of cards) for (const tag of new Set<string>(game.tags || [])) counts.set(tag, (counts.get(tag) || 0) + 1);
  const tags: SearchTag[] = [...counts].map(([key, count]) => {
    const label = R.label(key);
    // The count is of every game, out or not and whatever is kept on this device, so the page opens on all of them.
    return { key, label, count, get url() { return withoutTerms(R.url(key, 'all')); }, words: tagWords(key, label) };
  });
  const all = [...events, ...listed];
  return { today, games, followed: [], tags, listed: query =>
    new Set(all.filter(finder(all, query, tag => R.label(tag))).map(game => String(game.identityKey || game.appid))).size };
}

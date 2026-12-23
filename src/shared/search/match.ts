// Site search over every published game and TAG: pure index building and
// matching, so the header and the tests share one set of rules.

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
  fields: string[];
  /** A game listed for its free demo with no day: Steam's estimate (「預計 2027 年第一季」), shown for its status. */
  estimate?: string;
  /** No store gives the day's versions a time: 「約 N 天後」. */
  about?: boolean;
}
/** 開台選題's label for a game: the group it is listed in there (or 'stopped') and its words. */
export interface SearchVerdict { group: string; text: string }
/** A game of 開台選題 that has a page and is in no list (followed.ts): the group 「實況追蹤」. */
export interface FollowedGame extends SearchGame { verdict(): SearchVerdict | null }
export interface SearchTag { key: string; label: string; count: number; url: string; fields: string[] }
export interface SearchIndex {
  today: string;
  games: SearchGame[];
  followed: FollowedGame[];
  tags: SearchTag[];
  // What the 全部遊戲 page matches, per game, so 「看全部 N 筆」 states its count.
  page: { identity: string; text: string }[];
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

/** Width, case and spacing never decide a match: 「ＫＩＮＧＤＯＭ」 finds Kingdom. */
export const normalize = (value: unknown): string =>
  String(value ?? '').normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/g, ' ').trim();

export function daysBetween(today: string, date: string): number {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

export function releaseStatus(today: string, date: string, about = false): { status: string; kind: string } {
  const days = daysBetween(today, date);
  if (!Number.isFinite(days)) return { status: '', kind: 'unknown' };
  if (days === 0) return { status: '今天', kind: 'today' };
  return days > 0 ? { status: `${about ? '約 ' : ''}${days} 天後`, kind: 'upcoming' } : { status: '已上市', kind: 'released' };
}

/** The first place the query appears, marked; an unmatched text stays whole. */
export function highlight(text: string, query: string): Part[] {
  const value = String(text || ''), needle = String(query || '').trim().toLocaleLowerCase('en-US');
  if (!value) return [];
  const at = needle ? value.toLocaleLowerCase('en-US').indexOf(needle) : -1;
  if (at < 0) return [{ text: value, hit: false }];
  return [
    { text: value.slice(0, at), hit: false },
    { text: value.slice(at, at + needle.length), hit: true },
    { text: value.slice(at + needle.length), hit: false },
  ].filter(part => part.text);
}

function tier(fields: string[], query: string): number {
  let best = Infinity;
  for (const field of fields) {
    if (field.startsWith(query) || field.includes(` ${query}`)) return 1;
    if (field.includes(query)) best = 2;
  }
  return best;
}

export function searchIndex(index: SearchIndex | null, input: string, limits = LIMITS): SearchResult {
  const query = normalize(input), term = String(input || '').trim();
  const allURL = `./games.html?${new URLSearchParams({ q: term }).toString()}`;
  if (!index || !query) return { query: term, games: [], gameCount: 0, followed: [], followedCount: 0, tags: [], tagCount: 0, pageCount: 0, allURL };
  // A game without a day comes after those with one.
  const away = (game: SearchGame) => game.date ? Math.abs(daysBetween(index.today, game.date)) : Number.MAX_SAFE_INTEGER;
  /** The rows that match: an exact Steam AppID (rank 0), then by where the words are and how close the day is. */
  const matching = <T extends SearchGame>(rows: T[]) => rows
    .map(game => ({ game, rank: game.appid && game.appid === query ? 0 : tier(game.fields, query) }))
    .filter(row => row.rank < Infinity)
    .sort((a, b) => a.rank - b.rank || away(a.game) - away(b.game)
      || b.game.popularity - a.game.popularity
      || a.game.name.localeCompare(b.game.name, 'zh-TW'));
  const hit = ({ game, rank }: { game: SearchGame; rank: number }): GameHit => {
    const { status, kind } = game.estimate ? { status: game.estimate, kind: 'unknown' } : releaseStatus(index.today, game.date, game.about);
    const words = rank ? term : '';
    return { ...game, exact: !rank, status, statusKind: kind, titleParts: highlight(game.name, words), subParts: highlight(game.sub, words) };
  };
  const games = matching(index.games), followed = matching(index.followed);
  const tags = index.tags
    .map(tag => ({ tag, rank: tier(tag.fields, query) }))
    .filter(row => row.rank < Infinity)
    .sort((a, b) => a.rank - b.rank || b.tag.count - a.tag.count || a.tag.label.localeCompare(b.tag.label, 'zh-TW'));
  const pageTerm = term.toLocaleLowerCase();
  const pageCount = new Set(index.page.filter(row => row.text.includes(pageTerm)).map(row => row.identity)).size;
  return {
    query: term,
    games: games.slice(0, limits.games).map(hit),
    gameCount: games.length,
    followed: followed.slice(0, limits.followed).map(row => ({ ...hit(row), label: row.game.verdict() })),
    followedCount: followed.length,
    tags: tags.slice(0, limits.tags).map(({ tag }) => ({ ...tag, labelParts: highlight(tag.label, term), keyParts: highlight(tag.key, term) })),
    tagCount: tags.length,
    pageCount,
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
interface Discovery { label(tag: string): string; url(tag?: string): string }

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
    fields: [game.name, game.nameEn, game.nameOriginalTw, game.nameOriginalCn, ...(game.nameSearchAliases || [])]
      .map(normalize).filter(Boolean),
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
    return { key, label, count, url: R.url(key), fields: [normalize(label), normalize(key)] };
  });
  const page = [...events, ...listed].map(game => ({
    identity: String(game.identityKey || game.appid),
    text: `${game.name} ${game.nameEn} ${game.nameOriginalTw || ''} ${game.nameOriginalCn || ''} ${(game.nameSearchAliases || []).join(' ')} ${game.appid} ${(game.tags || []).map((tag: string) => `${tag} ${R.label(tag)}`).join(' ')}`.toLocaleLowerCase(),
  }));
  return { today, games, followed: [], tags, page };
}

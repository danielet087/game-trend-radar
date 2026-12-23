import type { CatalogAPI, CatalogDataset, CatalogGame, CatalogMode } from './types';
import type { FilterState } from './filter-state';
import { finder, queryOf } from '../../shared/search/words.ts';
import { platformsAmong, speaks } from '../../shared/terms.js';

export const NATIVE_PLATFORMS = ['NS', 'NS2', 'PS5'];
export function cardDate(game: CatalogGame, domain: CatalogAPI, event = false): string {
  if (event) return game.date;
  const dates = (Array.isArray(game.releases) ? game.releases : [])
    .filter((release: any) => release?.precision === 'day' && domain.validDate(release.date) && release.reference !== true &&
      ['Steam', ...NATIVE_PLATFORMS].includes(release.platform)).map((release: any) => release.date);
  return dates.sort()[0] || game.date;
}

/** Pages whose games are those of certain days: a platform asked for is one that comes out then. 全部遊戲 and TAG 探索 go by the game. */
const DAYS: CatalogMode[] = ['home', 'date', 'upcoming', 'released'];
/** Whether a card is one day's release, with its platforms. 即將上市 and 近期上市 show a game's first day, and with a platform asked for that one's. */
export const cardsByDay = ({ mode, state }: FilterState) => mode === 'home' || mode === 'date' || (DAYS.includes(mode) && state.platforms.length > 0);

/** What a game's languages are known from: a console version that comes out by itself has its own, once a store lists them. */
function languagesOf(game: CatalogGame, domain: CatalogAPI, oneDay: boolean) {
  const released: string[] = game.releasePlatforms || [], native = released.filter(platform => NATIVE_PLATFORMS.includes(platform));
  const own = oneDay && native.length && !released.includes('Steam') ? domain.nativeCardLanguages(game.platformLanguages || {}, native) : null;
  return own?.languageBadges.some((badge: { status: string }) => badge.status !== 'unknown') ? own : game;
}
const platformsOf = (game: CatalogGame, domain: CatalogAPI, mode: CatalogMode): string[] => platformsAmong(DAYS.includes(mode) && game.date
  ? game.releasePlatforms || [] : domain.cardPlatformChips(game, null).chips.map((chip: { code: string }) => chip.code));

export function releaseEventGames(games: CatalogGame[]): CatalogGame[] {
  const events = new Map<string, CatalogGame>();
  for (const game of games) {
    // A Steam version moved to its early day (early-play.ts), and a demo going up (demo.ts), are events of their own.
    const key = `${game.identityKey || game.appid}@${game.date}${game.early ? `~early${game.early.platform ? `-${game.early.platform}` : ''}` : ''}${
      game.demo ? `~demo${game.demo.platform ? `-${game.demo.platform}` : ''}` : ''}`;
    if (!events.has(key)) events.set(key, game);
  }
  return [...events.values()];
}

/**
 * The lists that end with the Steam games listed for a free demo without a day
 * (datasets' demoListed, 2026-12-07: the owner's approach A), in a last group
 * 「日期未定・有 Demo」 with no countdown. 月曆 and 每日發售 show them on their
 * demo's day only; 近期上市 not at all.
 */
const UNDATED_MODES: CatalogMode[] = ['upcoming', 'all', 'saved', 'explore'];

/** That group's order: Steam's estimate, the earliest window first, 「即將推出」 last; then the name. */
export function undatedOrder(games: CatalogGame[]): CatalogGame[] {
  const end = (game: CatalogGame) => game.demoListing?.end || '9999-12-31';
  return [...games].sort((a, b) => end(a).localeCompare(end(b)) || a.name.localeCompare(b.name, 'zh-TW'));
}

/** The first whole days of `games` (by day) that bring a list of `listed` rows up to `least`. */
export function fillDays(games: CatalogGame[], listed: number, least: number): CatalogGame[] {
  const missing = least - listed;
  if (missing <= 0 || !games.length) return [];
  const last = games[Math.min(missing, games.length) - 1].date;
  return games.filter(game => game.date <= last);
}

/** What the calendar's other months have of `events`, the matches of every month: each game once, and not one that this month's
    `releases` have. From today both ways: the next ones first, then those that came, the latest first. */
export function otherMonths(events: CatalogGame[], releases: CatalogGame[], today: string): CatalogGame[] {
  const key = (game: CatalogGame) => String(game.identityKey || game.appid), counted = new Set(releases.map(key));
  return [...events].sort((a, b) => a.date < today || b.date < today ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date))
    .filter(game => !counted.has(key(game)) && !!counted.add(key(game)));
}

/** `source` is what the page lists before its filters. `periods`: TAG 探索's switch, the games each side has with the filters. */
interface Selection { source: CatalogGame[]; items: CatalogGame[]; events: CatalogGame[]; periods?: Record<string, number> }

/** `month`: the calendar's, unless another is asked for ('' for all of them). `shift` moves release events of the calendar and the day page, and adds the days demos went up, before they are picked by day (early-play.ts, demo.ts). */
export function selectCatalog(data: CatalogDataset | null, filters: FilterState, domain: CatalogAPI,
  discovery: CatalogAPI, saved: Set<number | string>, shift: ((games: CatalogGame[]) => CatalogGame[]) | null = null,
  month: string = filters.state.month): Selection {
  if (!data) return { source: [], items: [], events: [] };
  const f = filters.state, mode: CatalogMode = filters.mode, today = filters.today;
  const listed: CatalogGame[] = data.demoListed || [];
  // A listed game without a day joins the calendar's days by its demo only (demo.ts).
  let source: CatalogGame[] = shift && (mode === 'home' || mode === 'date')
    ? shift([...data.games, ...listed]).filter(game => !!game.date && (mode !== 'date' || game.date === f.date))
    : domain.selectGames(data, mode === 'explore' ? 'all' : mode, today, f.date);
  let undated = UNDATED_MODES.includes(mode) ? listed : [];
  if (mode === 'home') source = source.filter(game => game.date.startsWith(month));
  if (mode === 'saved') {
    source = source.filter(game => domain.isSaved(game, saved));
    undated = undated.filter(game => domain.isSaved(game, saved));
  }
  const query = queryOf(f.term), minimum = Number(f.minimum);
  // The words are looked for in every game, so that a filter or a month never changes what they mean.
  const finds = query.text ? finder([...domain.selectGames(data, 'all', today), ...listed], query,
    mode === 'all' ? tag => discovery.label(tag) : null) : null;
  const period = mode === 'all' ? f.period : '', oneDay = cardsByDay(filters);
  // A game without a day is still to come, and has no Followers to pass a minimum.
  const matches = (game: CatalogGame) =>
    (!finds || finds(game)) &&
    (minimum === 0 || (game.source !== 'nintendo' && game.followers >= minimum)) &&
    (!period || (!game.date ? period === 'future' : period === 'future' ? game.date >= today : game.date < today)) &&
    (!f.language || speaks(languagesOf(game, domain, oneDay), f.language)) &&
    (!f.platforms.length || platformsOf(game, domain, mode).some(code => f.platforms.includes(code))) && (!f.savedOnly || domain.isSaved(game, saved));
  const events = releaseEventGames(source.filter(matches));
  const eventScoped = mode === 'home' || mode === 'date';
  const items: CatalogGame[] = eventScoped ? [...events] : domain.cardGames(events,
    f.sort === 'newest' || mode === 'released' ? 'latest' : 'earliest');
  const day = (game: CatalogGame) => cardDate(game, domain, oneDay);
  /** A game is out once its first version is: the day its card shows. One without a day is still to come. */
  const isOut = (game: CatalogGame) => !!game.date && day(game) < today;
  // TAG 探索 goes from today both ways: the next ones to come first, then those that came, the latest first.
  const byDay = (a: CatalogGame, b: CatalogGame) => mode === 'explore' && (isOut(a) || isOut(b))
    ? day(b).localeCompare(day(a)) : day(a).localeCompare(day(b));
  items.sort((a, b) => f.sort === 'followers' ? domain.popularityCompare(a, b) : f.sort === 'name'
    ? a.name.localeCompare(b.name, 'zh-TW')
    : (f.sort === 'newest' ? day(b).localeCompare(day(a)) : byDay(a, b)) || domain.popularityCompare(a, b));
  const rows: CatalogGame[] = eventScoped ? releaseEventGames(source) : domain.cardGames(source);
  rows.push(...undated);
  items.push(...undatedOrder(undated.filter(matches)));
  if (mode !== 'explore') return { source: rows, items, events };
  // A TAG is looked for on the card, as each TAG's number counts cards: the games of one collection can have different TAGs.
  const tagged = items.filter(game => discovery.matchesTags(game, f.tags)), out = tagged.filter(isOut).length;
  const chosen = (game: CatalogGame) => f.period === 'all' || isOut(game) === (f.period === 'past');
  return { source: rows.filter(chosen), items: tagged.filter(chosen), events,
    periods: { future: tagged.length - out, past: out, all: tagged.length } };
}

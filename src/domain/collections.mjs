// Event selection and identity-scoped list representatives.
import { gameKey } from './identity.mjs';
import { offsetDate } from './dates.mjs';
import { consoleInterestCompare } from './interest.mjs';

// A listed game's own page (scripts/seo_pages.py), which opens with its first screen.
// A release event moved to another day (a Steam edition that plays early)
// still opens the game page on its listed day (linkDate). A saved game that no
// list has names its page itself (`page`, favorites/saved-games.ts).
export function detailURL(game) {
  if (game.page) return game.page;
  const date = game.linkDate || game.date;
  return game.source === "nintendo"
    ? `./game-igdb-${game.igdbId}.html?date=${date}`
    : `./game-${game.appid}.html${game.hasNintendo ? `?date=${date}` : ""}`;
}

/** The game page by its parameters, for a Steam game that may have no page of its own. */
export const steamRoute = game =>
  `./game.html?appid=${game.appid}${game.hasNintendo ? `&date=${game.linkDate || game.date}` : ""}`;

// A console game shown on its Steam version (a Steam reference) has no Steam
// Followers; it keeps its console interest for ranking.
export const consoleRanked = game => game.source === "nintendo" || game.steamReference === true;

export function popularityCompare(a, b) {
  // Counts belong to different communities; only compare within their source.
  if (consoleRanked(a) !== consoleRanked(b)) return consoleRanked(a) ? 1 : -1;
  return (consoleRanked(a) ? consoleInterestCompare(a, b) : b.followers - a.followers) ||
    a.date.localeCompare(b.date) || a.name.localeCompare(b.name, "zh-TW");
}

export function calendarFeatured(games) {
  const ranked = [...games].sort(popularityCompare);
  const steam = ranked.filter(game => !consoleRanked(game));
  const nintendo = ranked.filter(consoleRanked);
  return steam.length && nintendo.length ? [steam[0], nintendo[0]] : ranked.slice(0, 2);
}

export const unique = (items) =>
  Array.from(new Map(items.map((game) => [gameKey(game), game])).values());

export function cardGames(items, direction = "earliest") {
  const groups = new Map();
  for (const game of items) {
    const key = game.identityKey || `game:${game.appid}`;
    const current = groups.get(key);
    if (!current || (direction === "latest" ? game.date > current.date : game.date < current.date))
      groups.set(key, game);
  }
  return [...groups.values()];
}

export function selectGames(data, mode, today, date = null) {
  if (mode === "released")
    return data.recent.filter(
      (game) => game.date >= offsetDate(today, -30) && game.date <= today,
    );
  if (mode === "upcoming")
    return data.games.filter(
      (game) => game.date >= today && game.date <= offsetDate(today, 45),
    );
  if (mode === "date") return data.games.filter((game) => game.date === date);
  if (mode === "saved" || mode === "all")
    return unique([...data.games, ...data.recent]);
  return data.games;
}

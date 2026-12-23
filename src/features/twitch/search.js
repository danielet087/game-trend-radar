import { finder, queryOf } from '../../shared/search/words.ts';

/**
 * 開台選題's games that the typed words find, by the rules of the header's
 * search (2026-12-23, the owner): a game's names on Twitch and on Steam, its
 * Twitch ID and Steam AppIDs, and its TAGs. Every game when nothing is typed.
 */
export function searchGames(games, words) {
  const query = queryOf(words);
  if (!query.text) return games;
  const labels = {}, rows = games.map(game => {
    const steam = game.steam_matches || [];
    for (const match of steam) Object.assign(labels, match.tag_labels_zh_tw);
    return { name: game.game_name, nameEn: game.twitch_name, nameSearchAliases: steam.flatMap(match => [match.display_name, match.name, match.name_en]),
      appid: [game.game_id, ...[...steam, ...(game.steam_store_links || [])].map(match => match.steam_appid)].join(' '),
      tags: steam.flatMap(match => match.tags || []) };
  });
  const finds = finder(rows, query, tag => labels[tag] || tag);
  return games.filter((game, i) => finds(rows[i]));
}

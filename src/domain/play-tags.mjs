// Two TAGs that say how a game plays, for a card that has room for little more
// than its name (2026-12-23, the owner, on 「開台選題的卡片，名字下面多寫兩個
// 玩法 TAG」: 對). The deploy picks them (scripts/build_twitch_plan.mjs).

// Steam's TAGs by what they say of the play. A game never gets two that say the
// same (射擊 and 第一人稱射擊), so a TAG that says two things is in two rows.
// Looks, moods and themes (3D, 可愛, 奇幻) are in none.
const PLAY = {
  company: ['PvP', 'Online Co-Op', 'Co-op', 'Local Co-Op', 'Co-op Campaign', 'PvE', 'Massively Multiplayer', 'MMORPG', 'MOBA', 'Battle Royale'],
  shooting: ['FPS', 'Third-Person Shooter', 'Top-Down Shooter', 'Hero Shooter', 'Looter Shooter', 'Extraction Shooter', 'Arena Shooter', 'Boomer Shooter',
    'On-Rails Shooter', 'Twin Stick Shooter', "Shoot 'Em Up", 'Bullet Hell', 'Bullet Heaven'],
  melee: ['Hack and Slash', "Beat 'em up", 'Fighting', '2D Fighter', '3D Fighter', 'Spectacle fighter', 'Character Action Game', 'Musou', 'Boxing', 'Wrestling'],
  souls: ['Souls-like'],
  arena: ['MOBA', 'Battle Royale'],
  party: ['Party Game', 'Party', 'Social Deduction', 'Trivia'],
  horror: ['Horror', 'Survival Horror', 'Psychological Horror'],
  roles: ['Action RPG', 'JRPG', 'CRPG', 'Party-Based RPG', 'Tactical RPG', 'Strategy RPG', 'MMORPG'],
  dungeons: ['Dungeon Crawler', 'Mystery Dungeon'],
  creatures: ['Creature Collector'],
  rogue: ['Roguelike', 'Roguelite', 'Action Roguelike', 'Traditional Roguelike', 'Roguelike Deckbuilder', 'Mystery Dungeon'],
  cards: ['Card Game', 'Card Battler', 'Deckbuilding', 'Roguelike Deckbuilder', 'Trading Card Game', 'Solitaire', 'Board Game', 'Tabletop'],
  gambling: ['Gambling', 'Poker'],
  strategy: ['RTS', 'Real Time Tactics', 'Action RTS', 'Turn-Based Strategy', 'Turn-Based Tactics', 'Grand Strategy', '4X', 'Wargame', 'Tactical RPG', 'Strategy RPG'],
  defense: ['Tower Defense'],
  autobattle: ['Auto Battler'],
  turns: ['Turn-Based Combat', 'Turn-Based Strategy', 'Turn-Based Tactics'],
  building: ['Base Building', 'City Builder', 'Colony Sim', 'Building', 'Automation', 'God Game'],
  survival: ['Survival', 'Open World Survival Craft', 'Survival Horror', 'Crafting'],
  world: ['Open World', 'Sandbox', 'Open World Survival Craft'],
  jobs: ['Job Simulator', 'Farming Sim', 'Agriculture', 'Farming', 'Life Sim', 'Shop Keeper', 'Cooking', 'Cleaning', 'Fishing', 'Hunting', 'Mining', 'Medical Sim',
    'Hobby Sim', 'Outbreak Sim', 'Political Sim'],
  managing: ['Management', 'Resource Management', 'Time Management', 'Economy', 'Trading'],
  idling: ['Idler', 'Incremental', 'Clicker'],
  platforms: ['Platformer', '2D Platformer', '3D Platformer', 'Precision Platformer', 'Puzzle Platformer', 'Metroidvania', 'Collectathon', 'Runner', 'Parkour'],
  puzzles: ['Puzzle', 'Puzzle Platformer', 'Hidden Object', 'Escape Room', 'Logic', 'Sokoban', 'Match 3', 'Word Game', 'Typing', 'Organizing'],
  sleuthing: ['Investigation', 'Detective'],
  stealth: ['Stealth', 'Heist'],
  stories: ['Visual Novel', 'Interactive Fiction', 'Choose Your Own Adventure', 'Dating Sim', 'Otome', 'FMV', 'Text-Based'],
  walking: ['Walking Simulator'],
  pointing: ['Point & Click'],
  driving: ['Racing', 'Combat Racing', 'Driving', 'Automobile Sim', 'Offroad', 'Vehicular Combat', 'Motorbike', 'Motocross', 'Trains', 'Transportation'],
  flying: ['Flight', 'Space Sim'],
  sports: ['Football (Soccer)', 'Football (American)', 'Golf', 'Mini Golf', 'Baseball', 'Basketball', 'Tennis', 'Volleyball', 'Hockey', 'Cricket', 'Bowling', 'Billiards',
    'Skateboarding', 'Snowboarding', 'Skiing', 'Skating', 'BMX', 'Cycling'],
  music: ['Rhythm'],
  pinball: ['Pinball'],
};
// The broad ones, only where those above leave room.
const BROAD = { company: ['Multiplayer', 'Local Multiplayer'], shooting: ['Shooter'], melee: ['Action-Adventure'], roles: ['RPG'], strategy: ['Strategy', 'Tactical'], turns: ['Turn-Based'], jobs: ['Simulation'],
  sports: ['Sports'], stories: ['Story Rich', 'Choices Matter'] };
// Steam puts the most voted TAGs first. Few voted for those after this many, so they only fill what is still open.
const WELL_VOTED = 12;

const byTag = table => {
  const kinds = new Map();
  for (const [kind, tags] of Object.entries(table)) for (const tag of tags) kinds.set(tag, [...kinds.get(tag) ?? [], kind]);
  return kinds;
};
const PLAY_KINDS = byTag(PLAY), BROAD_KINDS = byTag(BROAD);
const COMPANY = new Set([...PLAY.company.filter(tag => PLAY_KINDS.get(tag).length === 1), ...BROAD.company]);

/** Up to two of a game's TAGs (in Steam's order), what it is before who plays it together: 第一人稱射擊, 玩家對戰. */
export function playTags(tags) {
  const picked = [], said = new Set();
  for (const from of [tags.slice(0, WELL_VOTED), tags]) for (const kinds of [PLAY_KINDS, BROAD_KINDS]) for (const tag of from) {
    const own = kinds.get(tag);
    if (picked.length === 2 || !own || own.some(kind => said.has(kind))) continue;
    for (const kind of own) said.add(kind);
    picked.push(tag);
  }
  return picked.sort((a, b) => COMPANY.has(a) - COMPANY.has(b) || tags.indexOf(a) - tags.indexOf(b));
}

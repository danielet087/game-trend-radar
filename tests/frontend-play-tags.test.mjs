import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playTags } from '../src/domain/play-tags.mjs';

// The two TAGs under a game's name on 開台選題 (src/domain/play-tags.mjs), on Steam's TAGs of 2026-12-23, the most voted first.
test('two TAGs say what a game is, then who plays it together', () => {
  // WARDOGS.
  assert.deepEqual(playTags(['Early Access', 'FPS', 'Multiplayer', 'Action', 'Military', 'Tactical', 'PvP', 'Realistic', 'War']), ['FPS', 'PvP']);
  // HUNGER: 玩家對戰 has more votes, and still comes second.
  assert.deepEqual(playTags(['Early Access', 'Combat', 'PvP', 'FPS', 'Looter Shooter', 'Multiplayer', 'Zombies', 'Horror']), ['FPS', 'PvP']);
  // Two that both say what it is keep Steam's order.
  assert.deepEqual(playTags(['Job Simulator', 'Lovecraftian', 'Crafting', 'RPG', 'Shop Keeper']), ['Job Simulator', 'Crafting']);
  assert.deepEqual(playTags(['Crafting', 'RPG', 'Job Simulator']), ['Crafting', 'Job Simulator']);
});

test('the two never say the same thing', () => {
  assert.deepEqual(playTags(['Horror', 'Psychological Horror', 'Survival Horror', 'Co-op', 'Online Co-Op']), ['Horror', 'Co-op']);
  assert.deepEqual(playTags(['FPS', 'Shooter', 'Looter Shooter', 'Arena Shooter']), ['FPS']);
  // A TAG that says two things leaves room for neither of them.
  assert.deepEqual(playTags(['Roguelike Deckbuilder', 'Roguelike', 'Deckbuilding', 'Card Battler', 'Turn-Based Combat']), ['Roguelike Deckbuilder', 'Turn-Based Combat']);
  assert.deepEqual(playTags(['MOBA', 'PvP', 'RTS']), ['MOBA', 'RTS']);
});

test('a broad TAG only fills what the others leave, and so does one that few voted for', () => {
  assert.deepEqual(playTags(['Simulation', 'Strategy', 'Farming Sim', 'Cozy', 'Fishing', 'Tower Defense']), ['Farming Sim', 'Tower Defense']);
  assert.deepEqual(playTags(['RPG', 'Adventure', 'Open World']), ['RPG', 'Open World']);
  const filler = ['Singleplayer', 'Adventure', 'Atmospheric', 'Colorful', '3D', 'Indie', 'Casual', 'Cute', 'Funny', 'Anime'];
  // 駕駛 comes fifteenth: the broad 劇情豐富 near the top says more of the game.
  assert.deepEqual(playTags(['Stealth', 'Story Rich', ...filler, 'Noir', 'Retro', 'Driving']), ['Stealth', 'Story Rich']);
  assert.deepEqual(playTags(['Stealth', 'Action', ...filler, 'Noir', 'Retro', 'Driving']), ['Stealth', 'Driving']);
});

test('looks, moods and the store’s own marks are not how a game plays', () => {
  assert.deepEqual(playTags(['Early Access', 'Cute', '3D', 'Indie', 'Casual', 'Singleplayer', 'Free to Play', 'Anime', 'Sci-fi']), []);
  assert.deepEqual(playTags([]), []);
});

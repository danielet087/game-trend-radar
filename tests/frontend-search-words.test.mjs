import test from 'node:test';
import assert from 'node:assert/strict';
import { RadarData as D } from '../src/domain/index.mjs';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';
import { FilterState } from '../src/features/catalog/filter-state.ts';
import { cardDate, selectCatalog } from '../src/features/catalog/selectors.ts';
import { buildIndex, highlight, searchIndex } from '../src/shared/search/match.ts';
import { fold, queryOf, rankOf, tagWords, wordsOf } from '../src/shared/search/words.ts';

// 2026-12-23, the owner's 「對」 to 「搜尋修好：…少打標點、空白或打縮寫也找得到」.
const TODAY = '2026-12-23';
let appid = 1000;
const steam = (name, display_name = name, tags = [], release_start = '2026-12-30') => ({ appid: ++appid, name, name_en: name, display_name,
  followers: 6000, release_start, language_support: { tchinese: true }, tags });
const games = [
  steam('FINAL FANTASY VII REVELATION'),
  steam('Grand Theft Auto VI'),
  steam('Call of Duty®: Modern Warfare® 4'),
  steam('EA SPORTS FC™ 27', undefined, ['Sports']),
  steam('NBA 2K27'),
  steam('Resident Evil 2', '惡靈古堡2 重製版', ['Horror']),
  steam('Monster Hunter Wilds', '魔物獵人 荒野', ['Action', 'Co-op']),
  steam('Kingdom Rush 6: Genesis TD', '王國保衛戰 6：重啟', ['Strategy', 'Tower Defense']),
  steam("Dragon's Dogma 2", '龍族教義 2', ['Action', 'Open World', 'RPG']),
  steam('Dungeons & Dragons: Long Rest Tavern', '龍與地下城：長休酒館'),
  steam('The Séance of Blake Manor', undefined, ['Horror', 'Action RPG']),
  steam('Warhammer Survivors', '戰錘倖存者', ['Action Roguelike']),
  steam('FATAL FURY: City of the Wolves', '餓狼傳說：羣狼之城'),
  steam('Company of Opera', undefined, ['Horror', 'Online Co-Op']),
  steam('Rush to the Fallen Kingdom', undefined, [], '2027-02-10'),
];
const data = R.enrich(D.datasets({ games }, null, null), { games }, null);
const index = buildIndex(data, D, R, TODAY, game => cardDate(game, D));
const found = words => searchIndex(index, words).games.map(game => game.sub || game.name);
const catalog = (term, change = {}, mode = 'all') => {
  const filters = new FilterState(mode, TODAY, D, R, new URLSearchParams());
  filters.configure({ minimum: ['0', '5000'], sort: ['date', 'followers', 'name', 'newest'], period: ['', 'future', 'past'], language: ['', 'tchinese'] });
  Object.assign(filters.state, { term, ...change });
  return selectCatalog(data, filters, D, R, new Set()).items.map(game => game.nameEn);
};

test('marks, accents, width and characters written two ways are one spelling', () => {
  assert.equal(fold(' Dragon’s Dogma™ ２： Dark-Arisen '), 'dragons dogma 2 dark arisen');
  assert.equal(fold('Pokémon Götterdämmerung'), 'pokemon gotterdammerung');
  assert.equal(fold('餓狼傳說：羣狼之城'), fold('餓狼傳說 群狼之城'));
  assert.equal(fold('ガンダム'), 'ガンダム');
  assert.equal(fold('？？？'), '???');
  assert.equal(fold('  '), '');
});

test('a name is found without its punctuation, spaces or accents, and shortened', () => {
  for (const [words, name] of [
    ['call of duty modern warfare 4', 'Call of Duty®: Modern Warfare® 4'], ['kingdom rush 6 genesis td', 'Kingdom Rush 6: Genesis TD'],
    ['dragons dogma', "Dragon's Dogma 2"], ['dragon s dogma', "Dragon's Dogma 2"], ['seance', 'The Séance of Blake Manor'],
    ['王國保衛戰6', 'Kingdom Rush 6: Genesis TD'], ['魔物獵人荒野', 'Monster Hunter Wilds'], ['kingdomrush', 'Kingdom Rush 6: Genesis TD'],
    ['nba2k', 'NBA 2K27'], ['dungeons and dragons', 'Dungeons & Dragons: Long Rest Tavern'], ['戰鎚', 'Warhammer Survivors'],
    ['群狼之城', 'FATAL FURY: City of the Wolves'], ['final fantasy 7', 'FINAL FANTASY VII REVELATION'], ['grand theft auto 6', 'Grand Theft Auto VI'],
    ['ff7', 'FINAL FANTASY VII REVELATION'], ['ffvii', 'FINAL FANTASY VII REVELATION'], ['gta6', 'Grand Theft Auto VI'], ['gta 6', 'Grand Theft Auto VI'],
    ['mw4', 'Call of Duty®: Modern Warfare® 4'], ['cod', 'Call of Duty®: Modern Warfare® 4'], ['fc27', 'EA SPORTS FC™ 27'], ['re2', 'Resident Evil 2'],
    ['mhw', 'Monster Hunter Wilds'], ['ea fc', 'EA SPORTS FC™ 27'], ['獵人 monster', 'Monster Hunter Wilds'], ['rush kingdom', 'Kingdom Rush 6: Genesis TD'],
    ['resident 2', 'Resident Evil 2'],
  ]) assert.equal(found(words)[0], name, words);
  assert.deepEqual(found('petit'), []);
});

test('the start of a word goes before initials, those before the middle of a word, and spaces last', () => {
  const rank = (name, words) => rankOf(wordsOf([name]), queryOf(words));
  assert.deepEqual([rank('Codex', 'cod'), rank('Call of Duty', 'cod'), rank('Barcode', 'cod'), rank('King Dom', 'kingdom'), rank('Other', 'kingdom')],
    [1, 2, 3, 4, Infinity]);
  // Initials start with the name, without its The, or after a colon; a TAG is never shortened.
  const zelda = words => rank('The Legend of Zelda: Ocarina of Time', words);
  assert.deepEqual([zelda('loz'), zelda('tloz'), zelda('oot'), zelda('zoo')], [2, 2, 2, Infinity]);
  assert.equal(rankOf(tagWords('Action Roguelike', '動作類 Rogue'), queryOf('ar')), Infinity);
  // Short words are not put together from the ends of others.
  assert.equal(rank('Save the Men', 'them'), Infinity);
  // I, V and X alone are letters.
  assert.equal(rank('Mega Man X', 'mega man 10'), Infinity);
});

test('each word on its own only when nothing has them as typed', () => {
  // 「合作」 is on Online Co-Op as well; Company of Opera is no 「co-op」 by its letters, but it has that TAG.
  assert.deepEqual(catalog('co-op').sort(), ['Company of Opera', 'Monster Hunter Wilds']);
  assert.deepEqual(catalog('coop').sort(), ['Company of Opera', 'Monster Hunter Wilds']);
  assert.deepEqual(catalog('恐怖 合作'), ['Company of Opera']);
  assert.deepEqual(catalog('action rpg'), ['The Séance of Blake Manor']);
  assert.deepEqual(catalog('rpg 開放世界'), ["Dragon's Dogma 2"]);
  // One digit among other words is a word of a name or its start: not the end of 27, nor a TAG's.
  assert.deepEqual([catalog('sports 2'), catalog('sports 7')], [['EA SPORTS FC™ 27'], []]);
  // What the words mean does not change with the month shown: 「kingdom rush」 is December's game, not February's with both words.
  const february = { month: '2027-02' };
  assert.deepEqual([catalog('kingdom rush', february, 'home'), catalog('rush fallen', february, 'home')], [[], ['Rush to the Fallen Kingdom']]);
});

test('「看全部 N 筆」 counts what 全部遊戲 shows for these words too', () => {
  for (const words of ['ff7', 'co-op', '恐怖 合作', 'rogue like', '1001', 'gta6', '???', '動作', 'dragons', 'rush kingdom', 'e']) {
    assert.equal(searchIndex(index, words).pageCount, catalog(words).length, words);
  }
});

test('the letters are marked where the name has them', () => {
  const marked = (text, words) => highlight(text, queryOf(words)).map(part => part.hit ? `[${part.text}]` : part.text).join('');
  assert.equal(marked('王國保衛戰 6：重啟', '王國保衛戰6'), '[王國保衛戰 6]：重啟');
  assert.equal(marked('The Séance of Blake Manor', 'seance'), 'The [Séance] of Blake Manor');
  assert.equal(marked("Dragon's Dogma 2", 'dragons dogma'), "[Dragon's Dogma] 2");
  assert.equal(marked('Kingdom Rush 6: Genesis TD', 'rush kingdom'), '[Kingdom] [Rush] 6: Genesis TD');
  assert.equal(marked('Mykingdom Kingdom', 'kingdom'), 'Mykingdom [Kingdom]');
  assert.equal(marked('Dungeons & Dragons', 'dungeons and'), '[Dungeons &] Dragons');
  // Initials do not stand together anywhere.
  assert.equal(marked('FINAL FANTASY VII', 'ff7'), 'FINAL FANTASY VII');
});

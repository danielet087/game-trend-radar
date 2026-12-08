const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/domain/index.mjs').RadarData;

// Kingdom Hearts III: the Steam version came out in 2024, the NS2 version is new.
const reference = (changes = {}) => ({
  appid: 2552450, name: 'KINGDOM HEARTS III + Re Mind (DLC)', name_en: 'KINGDOM HEARTS III + Re Mind (DLC)',
  display_name: '王國之心 III + Re Mind (DLC)', display_name_source: 'tchinese',
  name_zh_tw: 'KINGDOM HEARTS III + Re Mind (DLC)', name_zh_tw_traditional: null, steam_type: 'game',
  language_support: { tchinese: true, schinese: true, english: true },
  categories: [{ id: 2, description: 'Single-player' }],
  categories_source: 'Steam IStoreBrowseService/GetItems supported_player_categoryids',
  categories_checked_at: '2026-11-19T16:25:28Z',
  release_start: '2024-06-13', release_precision: 'day', release_coming_soon: false,
  release_date_basis: 'steam_taiwan_store_date', release_time_utc: '2024-06-13T00:00:00Z',
  release_date_timezone: 'Asia/Taipei', followers: null, sexual_content_screened: true, content_descriptorids: [],
  header_image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2552450/header.jpg?t=1',
  main_capsule_image: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/2552450/capsule_616x353.jpg?t=1',
  header_image_2x: '', main_capsule_image_2x: '',
  short_description: '此為系列最新作品，是從第一部作品開始的「黑暗探求者篇」的完結篇。',
  short_description_en: 'The final chapter of the Dark Seeker Saga.',
  short_description_language: 'zh-TW', short_description_source: 'steam_tchinese',
  tags: ['Action', 'RPG'], tag_labels_zh_tw: { Action: '動作', RPG: '角色扮演' }, genres: ['Action'],
  genre_labels_zh_tw: { Action: '動作' },
  reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [2933], console_titles: ['Kingdom Hearts III'],
    title_match: 'subtitle' },
  checked_at: '2026-11-19T16:25:28Z',
  ...changes,
});
const consoleGame = (changes = {}) => ({
  id: 'igdb:2933', igdb_id: 2933, name_en: 'Kingdom Hearts III', display_name: 'Kingdom Hearts III',
  sexual_content_screened: true, hypes: 120, platform_data_complete: true,
  platforms: [{ id: 508, code: 'NS2' }],
  known_platforms: [{ id: 6, name: 'PC' }, { id: 508, code: 'NS2' }],
  exclusivity: { status: 'multi_platform' },
  releases: [{ date: '2026-10-08', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
  websites: [{ url: 'https://store.steampowered.com/app/2552450' }],
  url: 'https://www.igdb.com/games/kingdom-hearts-iii',
  cover_image: 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg',
  ...changes,
});
const payload = games => ({ schema_version: 1, generated_at: '2026-11-19T16:25:28Z', games });
const steamGame = (changes = {}) => ({
  appid: 3161310, name_en: 'Hela', followers: 39021, release_start: '2026-10-08',
  language_support: { tchinese: true }, ...changes,
});
const data = ({ references = [reference()], consoles = [consoleGame()], steam = [] } = {}) =>
  D.datasets({ games: steam }, null, payload(consoles), payload(references));

test('a console game with a Steam reference becomes one Steam-based game on the console date', () => {
  const result = data();
  assert.equal(result.games.length, 1);
  const game = result.games[0];
  assert.equal(game.source, 'steam');
  assert.equal(game.appid, 2552450);
  assert.equal(game.steamReference, true);
  assert.equal(game.followers, null);
  assert.equal(game.igdbId, 2933);
  assert.equal(game.date, '2026-10-08');
  assert.deepEqual(game.platforms, ['Steam', 'NS2']);
  assert.deepEqual(game.releasePlatforms, ['NS2']);
  // The Steam version's own day is kept for the page, marked as not a radar release.
  assert.deepEqual(game.releases.map(row => [row.platform, row.date, row.reference === true]),
    [['Steam', '2024-06-13', true], ['NS2', '2026-10-08', false]]);
  assert.equal(game.name, '王國之心 III + Re Mind (DLC)');
  assert.equal(game.description, reference().short_description);
  assert.equal(game.descriptionSource, 'steam_tchinese');
  assert.equal(game.languages.tchinese, true);
  assert.equal(game.steamLink, 'https://store.steampowered.com/app/2552450/');
  assert.equal(D.detailURL(game), './game.html?appid=2552450&date=2026-10-08');
});

test('a reference never shows up on its own, and a same-day Steam release joins the event', () => {
  assert.equal(data({ consoles: [] }).games.length, 0);
  const sameDay = data({ references: [reference({ release_start: '2026-10-08', release_coming_soon: true })] }).games[0];
  assert.deepEqual(sameDay.releasePlatforms, ['Steam', 'NS2']);
  const undated = data({ references: [reference({ release_start: null, release_precision: null })] }).games[0];
  assert.deepEqual(undated.platforms, ['Steam', 'NS2']);
  assert.deepEqual(undated.releases.map(row => row.platform), ['NS2']);
});

test('a reference merges only the console games it was checked against', () => {
  const other = consoleGame({ id: 'igdb:26676', igdb_id: 26676, name_en: 'Kingdom Hearts 0.2' });
  const result = data({ consoles: [consoleGame(), other] });
  assert.deepEqual(result.games.map(game => [game.source, game.igdbId]).sort(), [['nintendo', 26676], ['steam', 2933]]);
});

test('a catalog row wins over a reference for the same product', () => {
  const steam = [steamGame({ appid: 2552450, name_en: 'KINGDOM HEARTS III', followers: 52000, release_start: '2026-10-08' })];
  const game = data({ steam }).games.find(row => row.appid === 2552450);
  assert.equal(game.followers, 52000);
  assert.equal(game.steamReference, undefined);
});

test('malformed references are ignored', () => {
  const broken = [
    reference({ reference: { method: 'other', igdb_ids: [2933] } }),
    reference({ reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [] } }),
    reference({ followers: 9000 }),
    reference({ sexual_content_screened: false }),
    reference({ steam_type: 'dlc' }),
  ];
  for (const row of broken) {
    const result = data({ references: [row] });
    assert.equal(result.games[0].source, 'nintendo');
  }
  assert.equal(data({ references: null }).games[0].source, 'nintendo');
});

test('reference games rank with console games by IGDB interest, after Steam Followers', () => {
  const steam = [steamGame()];
  const quieter = consoleGame({ id: 'igdb:9', igdb_id: 9, name_en: 'Quiet', display_name: 'Quiet', hypes: 31, websites: [] });
  const result = data({ steam, consoles: [consoleGame(), quieter] });
  const ranked = [...result.games].sort(D.popularityCompare);
  assert.deepEqual(ranked.map(game => game.name), ['Hela', '王國之心 III + Re Mind (DLC)', 'Quiet']);
  assert.deepEqual(D.calendarFeatured(result.games).map(game => game.name), ['Hela', '王國之心 III + Re Mind (DLC)']);
});

test('a Steam product titled with an edition keeps the game name; the Store title stays on the Steam row', () => {
  const english = { display_name: 'KINGDOM HEARTS III + Re Mind (DLC)', display_name_source: 'english', name_zh_tw: null };
  const game = data({ references: [reference(english)] }).games[0];
  assert.equal(game.name, 'Kingdom Hearts III');
  assert.equal(game.nameEn, 'Kingdom Hearts III');
  assert.deepEqual(game.platformEditions.Steam, { label: '', title: 'KINGDOM HEARTS III + Re Mind (DLC)',
    source_url: 'https://store.steampowered.com/app/2552450/' });
  assert.ok(game.nameSearchAliases.includes('KINGDOM HEARTS III + Re Mind (DLC)'));
  // The same title on Steam, or an official Chinese Store title, names the game as before.
  const exact = { ...english, name: 'Kingdom Hearts III', name_en: 'Kingdom Hearts III', display_name: 'Kingdom Hearts III',
    reference: { ...reference().reference, title_match: 'exact' } };
  const same = data({ references: [reference(exact)] }).games[0];
  assert.equal(same.name, 'Kingdom Hearts III');
  assert.equal(same.platformEditions.Steam, undefined);
  assert.equal(data().games[0].name, '王國之心 III + Re Mind (DLC)');
});

// 2026-12-08, the owner's 34 Twitch games: a Twitch game whose IGDB lists one Steam page
// gets that Steam version's page, as a console game's Steam reference.
const art = appid => ({
  header_image: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/header.jpg?t=1`,
  main_capsule_image: `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appid}/capsule_616x353.jpg?t=1`,
});
const twitchReference = (changes = {}) => reference({
  appid: 3669200, name: 'Guildrun', name_en: 'Guildrun', display_name: 'Guildrun', display_name_source: 'english',
  name_zh_tw: null, release_start: '2026-11-20', release_time_utc: '2026-11-20T17:00:00Z', ...art(3669200),
  reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [410290], console_titles: [],
    twitch_game_ids: ['415998825'], twitch_titles: ['Guildrun'], title_match: 'exact' },
  ...changes,
});
const ps5Day = date => ({ date, platform: 'PS5', precision: 'day', source: 'IGDB', date_basis: 'igdb_calendar_day',
  time_zone: 'Asia/Taipei', timezone_status: 'date_only', source_date: date, region: 'worldwide',
  source_region: 'worldwide', taiwan_release_confirmed: false });

test('a Twitch game\'s Steam version is a page of its own, never a list row', () => {
  const result = data({ references: [twitchReference()], consoles: [] });
  assert.deepEqual([result.games.length, result.recent.length], [0, 0]);
  assert.equal(result.pageOnly.length, 1);
  const page = result.pageOnly[0];
  assert.equal(page.appid, 3669200);
  assert.equal(page.steamReference, true);
  assert.equal(page.followers, null);
  assert.deepEqual(page.referenceTwitchIds, ['415998825']);
  assert.deepEqual(page.releases.map(row => [row.platform, row.date, row.reference]), [['Steam', '2026-11-20', true]]);
  assert.equal(D.detailURL(page), './game.html?appid=3669200');
  // The Twitch pages' links (開台選題, the old game.html?twitch= address) go there.
  const pages = D.twitchReferencePages(payload([twitchReference(), reference()]));
  assert.deepEqual([...pages], [['415998825', './game.html?appid=3669200']]);
  assert.deepEqual([...D.twitchReferencePages(null)], []);
  // A console game's reference is no page; a catalog row wins; bad Twitch ids are dropped.
  assert.deepEqual(data({ consoles: [] }).pageOnly, []);
  assert.deepEqual(data({ references: [twitchReference()], consoles: [],
    steam: [steamGame({ appid: 3669200, name_en: 'Guildrun' })] }).pageOnly, []);
  const odd = twitchReference({ reference: { ...twitchReference().reference, twitch_game_ids: ['0', 'x', 7, '415998825', '415998825'] } });
  assert.deepEqual(data({ references: [odd], consoles: [] }).pageOnly[0].referenceTwitchIds, ['415998825']);
  const none = twitchReference({ reference: { ...twitchReference().reference, twitch_game_ids: ['x'] } });
  assert.deepEqual(data({ references: [none], consoles: [] }).pageOnly, []);
});

test('a Twitch game listed on the console list merges with its Steam version, as a console game does', () => {
  // Hazard Levels: listed at the owner's request, with its PS5 day.
  const hazard = consoleGame({ id: 'igdb:371097', igdb_id: 371097, name_en: 'Hazard Levels', display_name: '危險等級',
    hypes: null, popularity_basis: 'owner_request', listed_on_request: true, platforms: [{ id: 167, code: 'PS5' }],
    known_platforms: [{ id: 6, name: 'PC' }, { id: 167, code: 'PS5' }], releases: [ps5Day('2026-11-12')],
    websites: [{ url: 'https://store.steampowered.com/app/1374680/' }] });
  const steam = twitchReference({ appid: 1374680, name: 'Hazard Levels', name_en: 'Hazard Levels', display_name: '危險等級',
    release_start: '2026-11-12', release_time_utc: '2026-11-12T09:00:00Z', ...art(1374680),
    reference: { ...twitchReference().reference, igdb_ids: [371097], console_titles: ['Hazard Levels'],
      twitch_game_ids: ['1377036571'], twitch_titles: ['Hazard Levels'] } });
  const result = data({ references: [steam], consoles: [hazard] });
  const game = result.games.find(row => row.appid === 1374680);
  assert.deepEqual(game.platforms, ['Steam', 'PS5']);
  assert.equal(game.popularityBasis, 'owner_request');
  assert.deepEqual(game.releases.map(row => row.platform), ['Steam', 'PS5']);
  assert.deepEqual(D.twitchReferencePages(payload([steam])).get('1377036571'), './game.html?appid=1374680');
});

test('a requested game with versions out before the calendar shows them on its Steam version\'s page only', () => {
  // The Witcher 3: Wild Hunt Remastered: IGDB names the 2015 Steam product; PS5 and NS2 out 2026-09-29.
  const day = '2026-09-29';
  const witcher = consoleGame({ id: 'igdb:415005', igdb_id: 415005, name_en: 'The Witcher 3: Wild Hunt Remastered',
    display_name: '巫師3：狂獵 — 重製版', hypes: 20, popularity_basis: 'igdb_popscore', listed_on_request: true,
    game_type: 'update', platforms: [{ id: 167, code: 'PS5' }, { id: 508, code: 'NS2' }],
    known_platforms: [{ id: 6, name: 'PC' }, { id: 167, code: 'PS5' }, { id: 508, code: 'NS2' }],
    releases: [], earlier_releases: [{ ...ps5Day(day), platform: 'NS2' }, ps5Day(day)],
    websites: [{ url: 'https://store.steampowered.com/app/292030/' }] });
  const steam = twitchReference({ appid: 292030, name: 'The Witcher 3: Wild Hunt', name_en: 'The Witcher 3: Wild Hunt',
    display_name: 'The Witcher 3: Wild Hunt', release_start: '2015-05-19', release_time_utc: '2015-05-18T23:00:00Z',
    ...art(292030), reference: { ...twitchReference().reference, igdb_ids: [415005], twitch_game_ids: ['1254042066'],
      twitch_titles: ['The Witcher 3: Wild Hunt Remastered'], title_match: 'remaster' } });
  const result = data({ references: [steam], consoles: [witcher] });
  assert.deepEqual([result.games.length, result.recent.length], [0, 0]);
  const page = D.withPageVersions(result.pageOnly[0]);
  assert.deepEqual(page.platforms, ['Steam', 'NS2', 'PS5']);
  assert.deepEqual(page.earlierReleases.map(row => [row.platform, row.date]), [['NS2', day], ['PS5', day]]);
  // The page keeps the Twitch game's title; the Store's stays on the Steam row.
  assert.equal(page.name, 'The Witcher 3: Wild Hunt Remastered');
  assert.deepEqual(page.platformEditions.Steam, { label: '', title: 'The Witcher 3: Wild Hunt',
    source_url: 'https://store.steampowered.com/app/292030/' });
  // An official Chinese Store title names it as before; so does an exact match.
  const chinese = { ...steam, display_name: '巫師 3：狂獵', display_name_source: 'tchinese', name_zh_tw: '巫師 3：狂獵' };
  assert.equal(data({ references: [chinese], consoles: [witcher] }).pageOnly[0].name, '巫師 3：狂獵');
  // A console version out before the calendar without the owner's request is not listed (no page either).
  const { listed_on_request, ...unrequested } = witcher;
  assert.equal(D.withPageVersions(data({ references: [steam], consoles: [{ ...unrequested, popularity_basis: null, hypes: 20 }] })
    .pageOnly[0]).platforms.join(), 'Steam');
});

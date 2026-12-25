import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The PS5 demo and the edition that plays early (2026-12-05, the owner: 進擊的巨人３'s
// PlayStation Store page has a DEMO and a Digital Deluxe Edition that plays 72 hours
// early). At 12/05 12:00 Taiwan time, 白銀之城 (PS5, out 12/14 00:00) has had a demo
// since 12/02 00:00, and its 數位豪華版 opens 12/12 00:00.
const DATA = 'tests/fixtures/site-data';
const now = new Date('2026-12-05T04:00:00Z');
const page = (id: string) => `https://store.playstation.com/zh-hant-tw/product/${id}`;
const DEMO = 'JP0000-PPSA00001_00-SILVERDEMO000000', DELUXE = 'JP0000-PPSA00000_00-SILVERDELUXE0000';
const consoles = JSON.parse(readFileSync(resolve(DATA, 'nintendo_upcoming.json'), 'utf8'));
const silver = consoles.games.find((row: any) => row.id === 'igdb:343335');
silver.platform_demos = { PS5: { title: '白銀之城 DEMO', url: page(DEMO), released_at: '2026-12-01T16:00:00Z',
  source: 'PlayStation Store 台灣', checked_at: '2026-12-05T00:30:00Z' } };
silver.platform_early_access = { PS5: { edition: '數位豪華版', title: '白銀之城 數位豪華版', url: page(DELUXE),
  starts_at: '2026-12-11T16:00:00Z', release_time_utc: '2026-12-13T16:00:00Z', source: 'PlayStation Store 台灣',
  checked_at: '2026-12-05T00:30:00Z' } };

async function open(target: Page, path: string) {
  await target.clock.install({ time: now });
  await target.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await target.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: consoles }));
  await target.goto(path);
}

test('the game page says the PS5 edition plays early and the PS5 demo can be played', async ({ page: tab }) => {
  await open(tab, 'game.html?igdb=343335&date=2026-12-14');
  await expect(tab.locator('#gameTitle')).toHaveText('白銀之城');
  // Title card (2026-12-06, the owner: 「豪華版先玩 在 Demo 試玩上面」, 「改成TAG就好 沒有點擊效果」):
  // two lines of tags that link nowhere; 「選擇平台購買 ↓」 leads to 平台版本.
  const early = tab.locator('#gameHeroEarly');
  await expect(early.locator('.game-hero-offer-label')).toHaveText('豪華版提前玩');
  await expect(early.locator('.game-hero-early-tag')).toHaveText('PS5 還有 6 天');
  const demo = tab.locator('#gameHeroDemo');
  await expect(demo.locator('.game-hero-offer-label')).toHaveText('Demo 試玩');
  await expect(demo.locator('.game-hero-demo-tag')).toHaveText(['PS5']);
  await expect(tab.locator('#gameHeroEarly a, #gameHeroDemo a')).toHaveCount(0);
  const [earlyBox, demoBox] = await Promise.all([early.locator('.game-hero-offer-tags').boundingBox(), demo.locator('.game-hero-offer-tags').boundingBox()]);
  expect(Math.abs(earlyBox!.x - demoBox!.x)).toBeLessThan(1);
  // 平台版本: the PS5 row is white in a thin outline, its tag in the leaf color of its
  // own day (2026-12-06 21:36), the gold bar under it. IGDB has only the worldwide day, no
  // store a time, so the day is estimated (2026-12-22, the owner).
  const row = tab.locator('#gameVersionRows tr[data-platform="PS5"]');
  await expect(row.locator('td').first()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(row.locator('td').first()).toHaveCSS('border-top-color', 'rgb(235, 231, 222)');
  const tag = row.locator('.game-version-tag');
  await expect(tag).toHaveText('台灣時間 還有約 9 天');
  await expect(tag).toHaveCSS('background-color', 'rgb(242, 248, 234)');
  await expect(tag).toHaveCSS('color', 'rgb(63, 106, 46)');
  const bar = tab.locator('#gameVersionRows tr.game-version-promo-line .game-version-promo');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveCSS('background-color', 'rgb(255, 241, 201)');
  // The time, then a 提前玩 N 天 tag that stays whole (2026-12-06 20:53).
  await expect(bar.locator('.game-version-promo-title')).toHaveText('PS5 豪華版 12/12（六）00:00提前玩 2 天');
  await expect(bar.locator('.game-version-promo-lead')).toHaveText('提前玩 2 天');
  await expect(bar.locator('.game-version-promo-lead')).toHaveCSS('white-space', 'nowrap');
  await expect(bar.locator('.game-version-promo-sub')).toHaveText('適用：數位豪華版');
  await expect(bar.locator('.game-version-promo-count')).toHaveText('還有 6 天開放');
  await expect(bar.locator('.game-version-promo-shop')).toHaveText('看豪華版 ↗');
  await expect(bar.locator('.game-version-promo-shop')).toHaveAttribute('href', page(DELUXE));
  await expect(bar.locator('.game-version-promo-price')).toHaveCount(0);
  // The date column has no early line any more; the demo stays, green in every theme.
  await expect(row.locator('.game-version-early:not(.is-demo)')).toHaveCount(0);
  await expect(row.locator('.game-version-promo')).toBeHidden();
  await expect(row.locator('.game-version-early.is-demo')).toHaveText('Demo試玩 ↗');
  await expect(row.locator('.game-version-early.is-demo a')).toHaveAttribute('href', page(DEMO));
  await expect(row.locator('.game-version-early.is-demo a')).toHaveCSS('color', 'rgb(43, 106, 46)');
  // A phone keeps the bar in the PS5 card, under the date; the card is white, the tag keeps its color.
  await tab.setViewportSize({ width: 390, height: 844 });
  await expect(bar).toBeHidden();
  await expect(row.locator('.game-version-promo')).toBeVisible();
  await expect(row).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await expect(row.locator('th')).toHaveCSS('border-left-width', '0px');
  await expect(tag).toHaveCSS('background-color', 'rgb(242, 248, 234)');
  expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  // No 資料來源與說明 under the table any more (2026-12-06, the owner: 「刪除 資料來源與說明 區塊」).
  await expect(tab.locator('#gameVersionSourceList')).toHaveCount(0);
});

test('月曆 puts the PS5 version on the day its edition opens and on the day its demo went up', async ({ page: tab }) => {
  await open(tab, 'index.html?month=2026-12');
  const cell = (day: string) => tab.locator('.calendar-day').filter({ has: tab.locator(`a.date-link[href="./date.html?date=${day}"]`) });
  const early = cell('2026-12-12').locator('.day-game').filter({ hasText: '白銀之城' });
  await expect(early.locator('.day-platform')).toHaveText('提前玩');
  await expect(early.locator('.day-platform')).toHaveAttribute('title', /^本日開放提前玩：PS5（買 PS5 數位豪華版，這天 00:00 起就能玩，比正式上市早 2 天）/);
  await expect(early).toHaveAttribute('href', './game-igdb-343335.html?date=2026-12-14');
  const demo = cell('2026-12-02').locator('.day-game').filter({ hasText: '白銀之城' });
  await expect(demo.locator('.day-platform')).toHaveText('Demo');
  await expect(demo.locator('.day-platform')).toHaveAttribute('title', 'PS5 免費 Demo 這天 00:00 上架，現在就能試玩。正式上市日在遊戲頁。');
  // Its launch day no longer has the PS5 version: it opened early.
  await expect(cell('2026-12-14').locator('.day-game').filter({ hasText: '白銀之城' })).toHaveCount(0);

  await tab.goto('date.html?date=2026-12-12');
  const card = tab.locator('#gamesGrid .game-card').filter({ hasText: '白銀之城' });
  await expect(card.locator('.card-early-tag')).toHaveText('提前玩');
  await expect(card.locator('time')).toHaveAttribute('title', /^PS5 提前玩開始/);
  await tab.goto('date.html?date=2026-12-02');
  const demoCard = tab.locator('#gamesGrid .game-card').filter({ hasText: '白銀之城' });
  await expect(demoCard.locator('.card-demo-lead')).toHaveText('PS5 免費試玩版');
});

// On Steam and NS2 too, like 進擊的巨人３ (2026-12-05, the owner: it was two cards on
// 12/07): Steam's edition and the PS5 one both open 12/12, PS5's at 00:00 and Steam's
// at 09:00, so that day has one entry; NS2 stays on its 12/14 launch.
test('月曆 and 每日發售 hold one 提前玩 entry when Steam and PS5 open early the same day', async ({ page: tab }) => {
  const both = structuredClone(consoles);
  const row = both.games.find((game: any) => game.id === 'igdb:343335');
  row.websites = [...(row.websites || []), { url: 'https://store.steampowered.com/app/99001/' }];
  row.platforms = [...row.platforms, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }];
  row.releases = [...row.releases, { ...row.releases[0], platform: 'NS2' }];
  const catalog = JSON.parse(readFileSync(resolve(DATA, 'catalog.json'), 'utf8'));
  catalog.games.push({ appid: 99001, name: 'Silver Palace', name_en: 'Silver Palace', display_name: '白銀之城', name_zh_tw: '白銀之城',
    language_support: { tchinese: true, english: true }, release_start: '2026-12-14', release_end: '2026-12-14', release_precision: 'day',
    release_display_precision: 'date_full', release_date_timezone: 'Asia/Taipei', release_time_utc: '2026-12-14T01:00:00Z',
    followers: 30000, steam_type: 'game', sexual_content_screened: true });
  catalog.count += 1;
  const facts = JSON.parse(readFileSync(resolve(DATA, 'store_facts.json'), 'utf8'));
  facts.games['99001'] = { checked_at: '2026-12-05T00:30:00Z',
    advance_access: { starts_at: '2026-12-12T01:00:00Z', editions: ['白銀之城 數位豪華版 with Pre-purchase Bonus'] } };
  await tab.clock.install({ time: now });
  await tab.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await tab.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: both }));
  await tab.route('**/data/catalog.json', route => route.fulfill({ json: catalog }));
  await tab.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await tab.goto('index.html?month=2026-12');
  const cell = (day: string) => tab.locator('.calendar-day').filter({ has: tab.locator(`a.date-link[href="./date.html?date=${day}"]`) });
  const early = cell('2026-12-12').locator('.day-game').filter({ hasText: '白銀之城' });
  await expect(early).toHaveCount(1);
  await expect(early.locator('.day-platform')).toHaveAttribute('title', new RegExp('^本日開放提前玩：Steam、PS5（買 PS5 數位豪華版，這天 00:00 起就能玩，' +
    '比正式上市早 2 天；買 Steam 數位豪華版，這天 09:00 起就能玩，比正式上市早 2 天）'));
  const launch = cell('2026-12-14').locator('.day-game').filter({ hasText: '白銀之城' });
  await expect(launch).toHaveCount(1);
  await expect(launch.locator('.day-platform')).toHaveAttribute('title', /^本日發售：NS2/);

  await tab.goto('date.html?date=2026-12-12');
  const card = tab.locator('#gamesGrid .game-card').filter({ hasText: '白銀之城' });
  await expect(card).toHaveCount(1);
  await expect(card.locator('time')).toHaveText('00:00');
  await expect(card.locator('time')).toHaveAttribute('title', '提前玩開始（台灣時間 PS5 00:00、Steam 09:00）');
  await expect(card.locator('.countdown')).toHaveText('Steam、PS5 版 7 天後提前玩');
  await expect(card.locator('.platform-chip.is-released')).toHaveText(['Steam', 'PS5']);
  await expect(card.locator('.platform-chip.is-elsewhere').first()).toHaveText('NS2');
});

test('the 提前玩 ticker lists the PS5 edition and the PS5 demo', async ({ page: tab }) => {
  await open(tab, 'index.html?month=2026-12');
  const ticker = tab.locator('#earlyPlay');
  await expect(ticker).toBeVisible();
  await ticker.locator('.flip-ticker-more').click();
  const dialog = ticker.locator('dialog');
  const rows = dialog.locator('.early-row').filter({ hasText: '白銀之城' });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).locator('.early-row-buy')).toHaveText('要買 PS5 數位豪華版');
  await expect(rows.nth(0).locator('.early-line')).toHaveText('提前玩 12/12（六）00:00早 2 天正式上市 12/14（一）');
  await expect(rows.nth(1).locator('.early-row-buy')).toHaveText('PS5 免費 Demo');
  await expect(rows.nth(1).locator('.early-line')).toHaveText('PS5 Demo 12/02（三）上架正式上市 12/14（一）');
});

// 2026-12-05, the owner (Coral Island): a version out before the calendar says
// when it came out, and a Switch version with nothing else uses Nintendo Japan's languages.
test('the game page shows a version out before the calendar and Nintendo Japan languages', async ({ page: tab }) => {
  const older = structuredClone(consoles);
  const row = older.games.find((game: any) => game.id === 'igdb:343335');
  row.platforms = [...row.platforms, { id: 508, name: 'Nintendo Switch 2', code: 'NS2' }];
  row.earlier_releases = [{ date: '2025-06-05', platform: 'NS2', precision: 'day', source: 'IGDB', date_basis: 'igdb_calendar_day',
    time_zone: 'Asia/Taipei', timezone_status: 'date_only', source_date: '2025-06-05', region: 'worldwide',
    source_region: 'worldwide', taiwan_release_confirmed: false, source_timestamp: null, timestamp_taipei_date: null,
    official_source_url: null, official_source_name: null, official_verified_at: null, official_product_id: null,
    official_concept_id: null, official_release_time_utc: null }];
  row.platform_language_support = { ...row.platform_language_support, NS2: { status: 'confirmed', region: 'japan',
    languages: { tchinese: false, schinese: true, english: true, chinese: true },
    supported_languages: [{ code: 'ja', name: '日文' }, { code: 'en', name: '英文' }, { code: 'zh-Hans', name: '簡體中文' }],
    complete: true, source: 'Nintendo 日本 eShop', source_url: 'https://store-jp.nintendo.com/item/software/D70010000128617',
    checked_at: '2026-12-05T13:10:00Z', evidence_type: 'official_product_languages' } };
  // Not sold in Taiwan or Hong Kong: the Japan eShop page; the PS5 store lists four players online.
  row.platform_urls = { ...row.platform_urls, NS2: 'https://store-jp.nintendo.com/item/software/D70010000128617' };
  row.platform_play_modes = { PS5: { status: 'multiplayer', local_players: 1, online_players: 4, source: 'PlayStation Store 台灣',
    source_url: row.platform_urls.PS5 || 'https://store.playstation.com/zh-hant-tw/product/HP0001-PPSA12345_00-BASEGAME00000000',
    checked_at: '2026-12-05T15:20:00Z' },
  // The Japan eShop lists one player and one to four online (the owner, 23:44).
  NS2: { status: 'multiplayer', local_players: 1, wireless_players: null, online_players: 4, source: 'Nintendo 日本 eShop',
    source_url: 'https://store-jp.nintendo.com/item/software/D70010000128617', checked_at: '2026-12-05T16:20:00Z' } };
  await tab.clock.install({ time: now });
  await tab.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await tab.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: older }));
  await tab.goto('game.html?igdb=343335&date=2026-12-14');
  const ns2 = tab.locator('#gameVersionRows tr[data-platform="NS2"]');
  await expect(ns2.locator('.game-version-shop')).toHaveText('任天堂 eShop（日本） ↗');
  await expect(ns2.locator('.game-version-shop')).toHaveAttribute('href', 'https://store-jp.nintendo.com/item/software/D70010000128617');
  // The game also plays alone (2026-12-06: 「單人、多人」).
  await expect(tab.locator('#gameVersionRows tr[data-platform="PS5"] .game-version-modes')).toHaveText('單人、多人');
  await expect(ns2.locator('.game-version-modes')).toHaveText('單人、多人');
  await expect(ns2.locator('.game-version-date time')).toHaveText('2025/06/05（四）');
  // Out over a month: a quiet 已發售 tag (2026-12-06 21:36), read aloud as it is shown.
  await expect(ns2.locator('.game-version-tag')).toHaveText('已發售');
  await expect(ns2.locator('.game-version-tag')).toHaveClass(/is-fallen/);
  await expect(ns2.locator('.game-version-date .sr-only')).toHaveCount(0);
  await expect(ns2.locator('.game-version-languages')).toContainText('簡中');
  await expect(tab.locator('#gameHeroOthers')).toContainText('NS2 版2025.06.05（四）已發售');
  await expect(tab.locator('#gameVersionRows')).not.toContainText('日期未收錄');
});

test('月曆\'s list names PS5 on a game whose PS5 demo can be played', async ({ page: tab }) => {
  await open(tab, 'date.html?date=2026-12-12');
  await expect(tab.locator('#gamesGrid .game-card').filter({ hasText: '白銀之城' }).locator('.card-demos b')).toHaveText(['PS5']);
});

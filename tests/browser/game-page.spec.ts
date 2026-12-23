import { test, expect } from '@playwright/test';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { RadarData } from '../../src/domain/index.mjs';
import { chooseDescription } from '../../src/domain/descriptions.mjs';
import { publishPlans } from './support/plans';

// The game page sections on the frozen data the preview serves (tests/fixtures/site-data).
const DATA = 'tests/fixtures/site-data';
const readData = (file: string) => JSON.parse(readFileSync(resolve(DATA, file), 'utf8'));
const dataset = RadarData.datasets(readData('catalog.json'), readData('steam_preview.json'), readData('nintendo_upcoming.json'));
const frozenAt = new Date(readData('catalog.json').generated_at);
const mediaFile = (appid: number) => resolve(DATA, 'media', `${appid}.json`);
const game = dataset.games.find((row: any) => row.source !== 'nintendo' && existsSync(mediaFile(row.appid)) &&
  JSON.parse(readFileSync(mediaFile(row.appid), 'utf8')).trailers.length &&
  JSON.parse(readFileSync(mediaFile(row.appid), 'utf8')).screenshots.length > 6);
const media = JSON.parse(readFileSync(mediaFile(game.appid), 'utf8'));

test.beforeEach(async ({ page }) => {
  await page.clock.install({ time: frozenAt });
  // Steam's CDN is not needed to verify the layout: images fall back without it.
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
});

test('game page opens on the key art, title card and the sections that have content', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  await page.goto(`game.html?appid=${game.appid}`);
  await expect(page.locator('#detailPage')).toBeVisible();
  await expect(page.locator('#gameHeroImage')).toHaveAttribute('src', media.hero_image);
  await expect(page.locator('#gameHeroDate')).toHaveText(game.date.replaceAll('-', '.'));
  await expect(page.locator('#gameMedia')).toBeVisible();
  await expect(page.locator('#gameMediaStage .game-trailer')).toHaveCount(1);
  await expect(page.locator('#gameMediaStage .game-media-side .game-shot')).toHaveCount(2);
  await expect(page.locator('#gameShots .game-shot')).toHaveCount(4);
  await page.locator('#gameShotsMore').click();
  await expect(page.locator('#gameShots .game-shot')).toHaveCount(media.screenshots.length - 2);
  await page.locator('#gameShots .game-shot').first().click();
  await expect(page.locator('#artDialog')).toBeVisible();
  await expect(page.locator('#artDialogCount')).toHaveText(`截圖 3／${media.screenshots.length}`);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#artDialogCount')).toHaveText(`截圖 4／${media.screenshots.length}`);
  await page.keyboard.press('Escape');
  await expect(page.locator('#artDialog')).toBeHidden();
  // Section links skip hidden sections and every visible one lands on its section.
  for (const link of await page.locator('#gameSectionNav a:visible').all()) {
    const target = await link.getAttribute('data-section');
    await expect(page.locator(`#${target}`)).toBeVisible();
  }
  await expect(page.locator('#gameHeat')).toBeVisible();
  await expect(page.locator('#gameFacts')).toContainText(media.developers[0]);
  expect(failures).toEqual([]);
});

test('a game out over 30 days on every version shows no price; the info card keeps the CSRR rating and Steam Deck status', async ({ page }) => {
  const facts = readData('store_facts.json').games['2638890'];
  expect(facts.rating.code).toBe('R');
  expect(facts.price.final_cents).toBe(199000);
  await page.goto('game.html?appid=2638890');
  await expect(page.locator('#detailPage')).toBeVisible();
  // Onimusha, on Steam since 9/3 and nowhere else: its price went 30 days later (2026-12-06, the owner).
  const steam = page.locator('#gameVersionRows tr[data-platform="Steam"]');
  await expect(steam.locator('.game-version-shop')).toHaveAttribute('href', 'https://store.steampowered.com/app/2638890/');
  await expect(steam.locator('.game-version-price')).toHaveCount(0);
  await expect(page.locator('#gameVersionSourceList')).toHaveCount(0);
  const row = (label: string) => page.locator('#gameFacts .game-fact').filter({ has: page.locator('dt', { hasText: label }) });
  await expect(row('售價')).toHaveCount(0);
  await expect(row('分級').locator('dd')).toHaveText('限制級（暴力）');
  await expect(row('Steam Deck').locator('dd')).toHaveText('可遊玩');
});

test('a console game with a Steam version opens on the Steam version from either link, every platform in 平台版本', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  // Monster Hunter Wilds: on Steam since 2025 (a Steam reference), on NS2 from 2026-12-04.
  const steamMedia = JSON.parse(readFileSync(mediaFile(2246340), 'utf8'));
  for (const route of ['game.html?appid=2246340&date=2026-12-04', 'game.html?igdb=279661&date=2026-12-04']) {
    await page.goto(route);
    await expect(page.locator('#detailPage')).toBeVisible();
    await expect(page.locator('#gameTitle')).toHaveText('魔物獵人 荒野');
    await expect(page.locator('#gameHeroImage')).toHaveAttribute('src', steamMedia.hero_image);
    await expect(page.locator('#gameHeroDate')).toHaveText('2026.12.04');
    const steam = page.locator('#gameVersionRows tr[data-platform="Steam"]');
    await expect(steam.locator('a[href="https://store.steampowered.com/app/2246340/"]')).toBeVisible();
    await expect(steam).toContainText('2025/02/27');
    await expect(steam).toContainText('已發售');
    await expect(page.locator('#gameVersionRows tr[data-platform="NS2"]')).toContainText('2026/12/04');
    await expect(page.locator('#descriptionSource')).toContainText('Steam 官方繁中');
    await expect(page.locator('#gameShots .game-shot').first()).toBeVisible();
  }
  // A same-day Steam version joins the console release in the title card.
  await page.goto('game.html?appid=4507990&date=2027-03-04');
  await expect(page.locator('#gameVersionRows tr[data-platform="Steam"]')).toContainText('2027/03/04');
  await expect(page.locator('#gameHeroNote')).toContainText('同一天');
  expect(failures).toEqual([]);
});

test('lists date a console game shown on its Steam version by the console release and link to the Steam page', async ({ page }) => {
  await page.goto('games.html?q=Monster');
  const link = page.locator('a[href*="game-2246340.html"]').first();
  await expect(link).toHaveAttribute('href', './game-2246340.html?date=2026-12-04');
  const card = page.locator('.game-card, article').filter({ has: link }).first();
  // The card's date is the console release; the earlier Steam launch is named apart, never as this day.
  // IGDB has only the worldwide day: the day alone, without a time (2026-12-22, the owner).
  await expect(card.locator('.card-release-date time')).toHaveText('2026/12/04');
  await expect(card.locator('.countdown')).toContainText('NS2 版');
  // The earlier Steam launch is named on hover only: its faded chip (2026-12-01).
  await expect(card.locator('.card-release-platform')).toHaveCount(0);
  await expect(card.locator('.platform-chip.is-elsewhere').filter({ hasText: 'Steam' })).toHaveAttribute('title', 'Steam 2025/02/27 已上市');
  // The console link and the Steam link are one page, on the same day.
  await page.goto('game.html?igdb=279661&date=2026-12-04');
  await expect(page).toHaveURL(/\/game-2246340\.html\?date=2026-12-04$/);
  await expect(page.locator('#gameHeroLabel')).toHaveText('Nintendo Switch 2 版發售・台灣時間');
  await expect(page.locator('#gameHeroOthers li')).toHaveText(['Steam 版2025.02.27（四）已發售', 'PS5 版日期未收錄']);
});

test('平台版本 is a table on wide screens and labelled cards on phones, with no sources list under it', async ({ page }) => {
  await page.goto(`game.html?appid=${game.appid}`);
  await expect(page.locator('#gameVersions')).toBeVisible();
  const head = page.locator('#gameVersionTable thead');
  await expect(head).toBeVisible();
  // The column says 語言 (the owner, 2026-12-05; its cells still name Chinese and English only).
  await expect(head.locator('th').nth(2)).toHaveText('語言');
  // Both title-card columns start at the top (the owner, 2026-12-05): the name
  // no longer sinks to the bottom of a taller release column.
  const tops = await page.evaluate(() => ['.game-headline', '.game-hero-release']
    .map(selector => document.querySelector(selector)!.getBoundingClientRect()));
  expect(Math.abs(tops[0].top - tops[1].top)).toBeLessThan(1);
  expect(Math.abs(tops[0].height - tops[1].height)).toBeGreaterThan(8);
  // 2026-12-06, the owner: 「刪除 資料來源與說明 區塊」.
  await expect(page.locator('#gameVersionSources')).toHaveCount(0);
  await expect(page.locator('#gameVersions')).not.toContainText('資料來源與說明');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(head).toBeHidden();
  const row = page.locator('#gameVersionRows tr').first();
  expect(await row.evaluate(element => getComputedStyle(element).display)).toBe('block');
  await expect(row.locator('td.game-version-dates')).toHaveAttribute('data-label', '發售日（台灣）');
  await expect(row.locator('td.game-version-languages')).toHaveAttribute('data-label', '語言');
  // Each card line is label | content (the store button spans the card): nothing drops into the label column.
  const misplaced = await page.evaluate(() => [...document.querySelectorAll('#gameVersionRows td[data-label]:not(.game-version-store) > *')]
    .map(child => [child.getBoundingClientRect(), child.parentElement!.getBoundingClientRect()])
    .filter(([box, cell]) => box.width && box.left < cell.left + 80).length);
  expect(misplaced).toBe(0);
});

test('the trailer waits for a click: nothing plays and no hls.js loads before it', async ({ page }) => {
  // 2026-12-06, the owner: 「影音 影片的部分 網頁沒辦法決定是否要撥放以及聲音」, 01:43 「B」.
  const scripts: string[] = [];
  page.on('request', request => { if (/\/hls\.light-[\w-]+\.js$/.test(new URL(request.url()).pathname)) scripts.push(request.url()); });
  await page.goto(`game.html?appid=${game.appid}`);
  const trailer = page.locator('#gameMediaStage .game-trailer');
  await trailer.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await expect(trailer.locator('video')).toHaveCount(0);
  await expect(trailer.locator('.game-trailer-play')).toHaveAttribute('aria-label', /^播放預告：.+（有聲）$/);
  await expect(trailer.locator('.game-trailer-caption span')).toHaveText('完整預告・有聲・按下播放');
  expect(scripts).toEqual([]);
  await trailer.locator('.game-trailer-play').click();
  const video = trailer.locator('video');
  await expect(video).toHaveAttribute('controls', '');
  await expect(video).not.toHaveAttribute('muted', '');
  // Steam's video host is unreachable here, so the browser's own HLS fails and hls.js is loaded, only now.
  await expect.poll(() => scripts.length).toBe(1);
});

test('the desktop dock appears once the title card scrolls away; phones always show it', async ({ page }) => {
  await page.goto(`game.html?appid=${game.appid}`);
  await expect(page.locator('#detailPage')).toBeVisible();
  await expect(page.locator('#gameDock')).toBeHidden();
  await page.locator('#gameInfo').scrollIntoViewIfNeeded();
  await expect(page.locator('#gameDock')).toBeVisible();
  // One store too: 「選擇平台購買 ↓」 to 平台版本 (2026-12-06).
  await expect(page.locator('#gameDock .button.primary')).toHaveAttribute('href', '#gameVersions');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('#gameDock')).toBeVisible();
  await expect(page.locator('.game-hero-actions')).toBeHidden();
});

test('an English description is translated in the page only when asked', async ({ page }) => {
  // A stand-in for the on-device Translator of desktop Chrome and Edge.
  await page.addInitScript(() => {
    (window as any).Translator = { create: async () => ({ translate: async (text: string) => `譯：${text}` }) };
  });
  await page.goto('game.html?appid=4182430');
  await expect(page.locator('#detailPage')).toBeVisible();
  const button = page.locator('#descriptionSource button.description-translate');
  // The description comes with the game's own file, which may land after the hero.
  await expect(button).toHaveText('翻譯成中文');
  const original = await page.locator('#gameDescription').textContent();
  await expect(page.locator('#gameDescriptionNote')).toBeHidden();
  await button.click();
  await expect(page.locator('#gameDescription')).toHaveAttribute('lang', 'zh-Hant');
  await expect(page.locator('#gameDescription')).toContainText('譯：');
  await expect(page.locator('#gameDescriptionNote')).toHaveText('瀏覽器機器翻譯，僅供參考；原文是英文。');
  await button.click();
  await expect(page.locator('#gameDescription')).toHaveText(original!);
  await expect(page.locator('#gameDescriptionNote')).toBeHidden();
});

test('without a built-in translator an English description opens Google Translate in a new tab', async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).Translator; });
  await page.goto('game.html?appid=4182430');
  await expect(page.locator('#detailPage')).toBeVisible();
  const link = page.locator('#descriptionSource a.description-translate');
  await expect(link).toHaveText('Google 翻譯 ↗');
  await expect(link).toHaveAttribute('href', /^https:\/\/translate\.google\.com\/\?sl=en&tl=zh-TW&text=/);
  await expect(link).toHaveAttribute('target', '_blank');
});

// catalog.json leaves out descriptions: a game page reads its own games/<appid>.json.
async function holdGameFile(page: any, appid: number) {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/data/games/${appid}.json`, async (route: any) => { await held; await route.continue(); });
  return () => release();
}

test('the description holds its place until the game file arrives, never saying there is none', async ({ page }) => {
  const expected = chooseDescription(readData(`games/${game.appid}.json`)).description;
  expect(expected).toBeTruthy();
  expect(readData('catalog.json').games.find((row: any) => row.appid === game.appid)).not.toHaveProperty('short_description');
  const release = await holdGameFile(page, game.appid);
  await page.goto(`game.html?appid=${game.appid}`);
  await expect(page.locator('#detailPage')).toBeVisible();
  const description = page.locator('#gameDescription');
  await expect(description).toHaveClass(/is-pending/);
  await expect(description).toHaveAttribute('aria-busy', 'true');
  await expect(description).toHaveText('');
  await expect(page.locator('#descriptionSource')).toBeHidden();
  release();
  await expect(description).toHaveText(expected);
  await expect(description).not.toHaveClass(/is-pending/);
  await expect(description).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#descriptionSource')).toBeVisible();
});

test('a console link to a game also on Steam shows the Steam copy, not the IGDB text first', async ({ page }) => {
  const steamRow = readData('catalog.json').games.find((row: any) =>
    readData(`games/${row.appid}.json`).short_description_source === 'steam_tchinese');
  const record = readData(`games/${steamRow.appid}.json`);
  const nintendo = readData('nintendo_upcoming.json');
  const base = nintendo.games.find((row: any) => !row.steam_appid && row.short_description_en);
  const consoleRow = { ...base, steam_appid: steamRow.appid,
    websites: [{ url: `https://store.steampowered.com/app/${steamRow.appid}/` }] };
  await page.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: { ...nintendo, games: [consoleRow] } }));
  const release = await holdGameFile(page, steamRow.appid);
  await page.goto(`game.html?igdb=${consoleRow.igdb_id}`);
  await expect(page.locator('#detailPage')).toBeVisible();
  await expect(page.locator('#gameVersionRows tr[data-platform="Steam"]')).toHaveCount(1);
  await expect(page.locator('#gameDescription')).toHaveClass(/is-pending/);
  await expect(page.locator('#gameDescription')).toHaveText('');
  release();
  await expect(page.locator('#gameDescription')).toHaveText(record.short_description);
  await expect(page.locator('#descriptionSource')).toContainText('Steam 官方繁中');
});

test('the game page never scrolls sideways, with Steam key art or a console cover', async ({ page }) => {
  const consoleGame = dataset.games.find((row: any) => row.source === 'nintendo');
  for (const route of [`game.html?appid=${game.appid}`, `game.html?igdb=${consoleGame.igdbId}&date=${consoleGame.date}`]) {
    for (const width of [390, 800, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(route);
      await expect(page.locator('#detailPage')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${route} at ${width}px`).toBe(width);
    }
  }
});

test('text on the game page is at least 12px at desktop and phone widths', async ({ page }) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`game.html?appid=${game.appid}`);
    await expect(page.locator('#detailPage')).toBeVisible();
    const small = await page.evaluate(() => [...document.querySelectorAll('#detailPage *')].filter(element => {
      const text = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim());
      return text && element.checkVisibility({ visibilityProperty: true }) && parseFloat(getComputedStyle(element).fontSize) < 12;
    }).map(element => `${element.tagName}.${element.className} ${getComputedStyle(element).fontSize}`));
    expect(small).toEqual([]);
  }
});

test('a Steam game without media yet shows its Store capsule, blurred as the hero and whole in the title card', async ({ page }) => {
  // 11-20: games admitted at 09:03 had no image of their own until the 13:30 media run.
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await page.route(/steamstatic\.com/, route => route.fulfill({ contentType: 'image/png', body: png }));
  await page.route(`**/data/media/${game.appid}.json*`, route => route.fulfill({ status: 404, body: '' }));
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`game.html?appid=${game.appid}`);
    await expect(page.locator('#detailPage')).toBeVisible();
    await expect(page.locator('#gameHeroArt')).toHaveAttribute('data-kind', 'cover');
    await expect(page.locator('#gameHeroArt')).toHaveAttribute('data-state', 'ready');
    await expect(page.locator('#gameHeroImage')).toHaveAttribute('src', game.art);
    await expect(page.locator('#gameCover')).toBeVisible();
    await expect(page.locator('#gameCover')).toHaveAttribute('data-shape', 'wide');
    await expect(page.locator('#gameCover img')).toBeVisible();
    await expect(page.locator('#gameMedia')).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect(failures).toEqual([]);
});

test('while a console version is coming every version shows its price, a sale in two lines at 1440px and 390px', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  // Monster Hunter Wilds' NS2 version (12/4): its eShop page and a running sale, as the console backend publishes them;
  // its Steam version, out since 2025, shows its price again while NS2 is coming (2026-12-06, the owner).
  const eshop = 'https://ec.nintendo.com/HK/zh/titles/70010000102605';
  const nintendo = readData('nintendo_upcoming.json');
  const wilds = nintendo.games.find((row: any) => row.igdb_id === 279661);
  Object.assign(wilds, { platform_urls: { ...wilds.platform_urls, NS2: eshop }, platform_prices: { NS2: {
    currency: 'HKD', free: false, final_cents: 22300, original_cents: 29800, discount_pct: 25,
    discount_ends_at: '2027-01-07T15:59:59Z', status: 'preorder', source: '任天堂 eShop 香港', source_url: eshop,
    checked_at: '2026-11-18T00:30:00Z' } } });
  const facts = readData('store_facts.json');
  Object.assign(facts.games['2246340'], { checked_at: '2026-11-18T09:07:00Z', price: { free: false, final_cents: 95200,
    original_cents: 119000, discount_pct: 20, discount_ends_at: '2026-12-18T18:00:00Z' } });
  await page.route('**/data/nintendo_upcoming.json*', route => route.fulfill({ json: nintendo }));
  await page.route('**/data/store_facts.json*', route => route.fulfill({ json: facts }));
  // Each of the price's lines is one line: its words sit at one height.
  const oneLine = (cell: any) => cell.locator('.game-version-price, .game-version-was').evaluateAll((lines: Element[]) => lines.map(line => {
    const range = document.createRange();
    const tops = [...line.querySelectorAll('*'), line].flatMap(part => [...part.childNodes]
      .filter(child => child.nodeType === Node.TEXT_NODE && child.textContent!.trim() && !child.parentElement!.closest('.sr-only'))
      .flatMap(child => { range.selectNodeContents(child); return [...range.getClientRects()].map(rect => rect.top); }));
    return Math.max(...tops) - Math.min(...tops) < 10 && line.scrollWidth <= line.clientWidth + 1;
  }));
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('game.html?appid=2246340&date=2026-12-04');
    await expect(page.locator('#detailPage')).toBeVisible();
    const row = page.locator('#gameVersionRows tr[data-platform="NS2"]');
    await expect(row.locator('.game-version-shop')).toHaveText('任天堂 eShop（香港） ↗');
    await expect(row.locator('.game-version-shop')).toHaveAttribute('href', eshop);
    await expect(row.locator('.game-version-price')).toHaveText('HK$ 223-25%');
    await expect(row.locator('.game-version-cut')).toHaveText('-25%');
    await expect(row.locator('.game-version-was')).toHaveText('原價 HK$ 298・特價到 1/7 23:59');
    await expect(row.locator('.game-version-was s')).toHaveText('HK$ 298');
    await expect(row.locator('.game-version-store > .game-version-meta')).toHaveCount(0);
    const steam = page.locator('#gameVersionRows tr[data-platform="Steam"]');
    await expect(steam.locator('.game-version-price')).toHaveText('NT$ 952-20%');
    await expect(steam.locator('.game-version-was')).toHaveText('原價 NT$ 1,190・特價到 12/19 02:00');
    for (const cell of [row, steam]) expect(await oneLine(cell)).toEqual([true, true]);
  }
  expect(failures).toEqual([]);
});

test('the Steam version says when a deluxe edition played early, and its stopped Twitch record gives no conclusion', async ({ page }) => {
  // Warhammer Survivors: released 2026-11-10 17:51 Taiwan time, before the frozen clock.
  const appid = 3669620;
  const facts = readData('store_facts.json');
  facts.games[String(appid)].advance_access = { starts_at: '2026-11-07T09:51:02Z', editions: ['Warhammer Survivors - Deluxe Edition'] };
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: {
    schema_version: 1, timezone: 'Asia/Taipei', generated_at: '2026-11-18T10:00:00Z', months: {},
    games: { 9001: { name: 'Warhammer Survivors', months: [], archive_eligible: true, tracking_status: 'ended',
      steam_appids: [String(appid)], first_hour: '2026-10-27T10:00:00Z', first_live_hour: '2026-11-06T13:00:00Z',
      last_hour: '2026-11-18T09:00:00Z', sample_count: 528, peak_viewer_count: 4321 } } } }));
  await page.goto(`game.html?appid=${appid}`);
  const steam = page.locator('#gameVersionRows tr[data-platform="Steam"]');
  // Out already: no early line, no 適用 and no note for it (2026-12-06).
  await expect(steam.locator('.game-version-early:not(.is-demo)')).toHaveCount(0);
  await expect(steam.locator('.game-version-dates .game-version-meta')).toHaveCount(0);
  // Released already: nothing left to play early, so no line under the date.
  await expect(page.locator('#gameHeroEarly')).toBeHidden();
  await expect(page.locator('#gameVerdictBody')).toHaveText('11/18 停止記錄，看不出現在的狀況');
  await expect(page.locator('#gameChannel')).toBeHidden();
  await expect(page.locator('#gameVerdictLink')).toHaveAttribute('href', './twitch-game.html?game=9001');
});

test('值得開嗎 stands under the title card, one conclusion for each region, and follows 我的台', async ({ page }) => {
  const appid = 3669620, id = '9001', from = Date.parse('2026-11-10T09:00:00Z'), to = Date.parse('2026-11-18T09:00:00Z');
  const iso = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z'), hours: Record<string, any> = {}, generated: Record<string, string> = {};
  for (let at = from; at <= to; at += 3600000) {
    const evening = new Date(at + 8 * 3600000).getUTCHours() >= 18;
    generated[iso(at)] = iso(at + 600000);
    hours[iso(at)] = { generated_at: iso(at + 600000), viewer_count: evening ? 5200 : 2600, streamer_count: evening ? 90 : 40,
      streamer_counts_above_viewers: evening ? [40, 25, 12, 6] : [9, 6, 4, 2], largest_stream_viewer_count: 500 };
  }
  await page.clock.setFixedTime(new Date(to + 1800000));
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: { schema_version: 1, timezone: 'Asia/Taipei',
    generated_at: iso(to + 600000), months: { '2026-11': generated }, games: { [id]: { name: 'Warhammer Survivors', months: ['2026-11'],
      archive_eligible: true, tracking_status: 'active', steam_appids: [String(appid)], first_hour: iso(from), last_hour: iso(to),
      release_reference: { date: '2026-11-10', precision: 'day', source: 'Steam', steam_appid: appid } } } } }));
  await page.route(`**/data/twitch_series/${id}/2026-11.json`, route => route.fulfill({ json: { schema_version: 1,
    timezone: 'Asia/Taipei', game_id: id, month: '2026-11', hours } }));
  await publishPlans(page);
  await page.goto(`game.html?appid=${appid}`);
  const line = page.locator('#gameVerdict'), regions = line.locator('.game-verdict-region');
  await expect(line).toBeVisible();
  await expect(regions.locator('small')).toHaveText(['全球', '中文區']);
  await expect(regions.locator('.tw-verdict-chip')).toHaveText([/./, /./]);
  await expect(page.locator('#gameVerdictLink')).toHaveAttribute('href', `./twitch-game.html?game=${id}`);
  const words = await regions.allTextContents(), box = (await line.boundingBox())!;
  // Whose they are, and where to say so: the default one's until it is set.
  const whose = page.locator('#gameChannel summary');
  await expect(whose).toHaveText('還沒設定「我的台」，先照平常 60 人・11:00～15:00算 設定');
  // Another 我的台, set on 開台選題: the words change, the line stays where it was.
  await page.evaluate(() => localStorage.setItem('game-trend-radar:my-channel:v1', JSON.stringify({ viewers: 100, start: 11, end: 15 })));
  await page.reload();
  await expect(regions.locator('.tw-verdict-chip')).toHaveText([/./, /./]);
  await expect(whose).toHaveText('照「我的台」算：平常 100 人・11:00～15:00 改');
  expect(await regions.allTextContents()).not.toEqual(words);
  expect(await line.boundingBox()).toEqual(box);
  // Set here: the words follow at once, and 開台選題 has it too.
  await whose.click();
  await expect(page.locator('#gameChannelViewers')).toHaveValue('100');
  await page.locator('#gameChannelViewers').selectOption('60');
  expect(await regions.allTextContents()).toEqual(words);
  await page.locator('#gameChannelStart').selectOption('20');
  await page.locator('#gameChannelEnd').selectOption('20');
  await expect(page.locator('#gameChannelEnd')).toHaveValue('21');
  await expect(whose).toHaveText('照「我的台」算：平常 60 人・20:00～21:00 改');
  await page.goto('stream-planning.html');
  await expect(page.locator('#planChannelStart')).toHaveValue('20');
  await expect(page.locator('#planChannelAsk')).toBeHidden();
});

// 2026-12-06, the owner (FINAL FANTASY VII REVELATION): a long 「適用：…」 is one line
// cut with …, the whole text on hover; a tap opens it on a phone.
// In the gold bar under the Steam row since 2026-12-06 (the owner: 「放到 … 下面當小標」).
test('a long 適用 line stays on one line, cut with …, and opens on a tap', async ({ page }) => {
  const appid = 3669620;
  const facts = readData('store_facts.json');
  const editions = ['Warhammer Survivors - Deluxe Edition With A Very Long Name', 'Warhammer Survivors - Ultimate Edition With An Even Longer Name'];
  facts.games[String(appid)].advance_access = { starts_at: '2026-11-07T09:51:02Z', editions };
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await page.clock.setFixedTime(new Date('2026-11-06T00:00:00Z'));
  await page.goto(`game.html?appid=${appid}`);
  const applies = page.locator('#gameVersionRows tr.game-version-promo-line .game-version-promo-sub');
  const text = `適用：${editions.join('、')}`;
  await expect(applies).toHaveText(text);
  await expect(applies).toHaveAttribute('title', text);
  // The bar is wide on a desktop: the line is cut only when it does not fit.
  expect(await applies.evaluate(element => [getComputedStyle(element).textOverflow, getComputedStyle(element).whiteSpace]))
    .toEqual(['ellipsis', 'nowrap']);
  // On a phone the bar is in the Steam card.
  await page.setViewportSize({ width: 390, height: 844 });
  const phone = page.locator('#gameVersionRows tr[data-platform="Steam"] .game-version-promo-sub');
  const phoneCut = async () => phone.evaluate(element => element.scrollWidth > element.clientWidth + 1);
  expect(await phoneCut()).toBe(true);
  await phone.click();
  await expect(phone).toHaveClass(/is-open/);
  expect(await phoneCut()).toBe(false);
});

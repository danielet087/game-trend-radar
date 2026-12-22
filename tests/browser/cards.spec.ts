import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Cards (2026-11-19): on phones every list is one compact row per game; art of
// another shape than Steam's 616×353 capsule (IGDB's portrait covers, Steam
// headers) is shown whole over a blurred copy instead of being cropped.
const DATA = 'tests/fixtures/site-data';
const frozenAt = new Date(JSON.parse(readFileSync(resolve(DATA, 'catalog.json'), 'utf8')).generated_at);
const portrait = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAAECAIAAADETxJQAAAAF0lEQVR42mOMylvAwMDAwMDAxAAD2FgANfIBcIq8wmcAAAAASUVORK5CYII=', 'base64');
const capsule = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAcAAAAECAIAAADNpLIqAAAAFElEQVR42mOMylvAgAGYGLABUkQBemIBcI2g5x0AAAAASUVORK5CYII=', 'base64');
const phone = { width: 390, height: 844 }, desktop = { width: 1280, height: 900 };

/** IGDB covers arrive 3:4 and Steam art 7:4, standing in for the real files. */
async function open(page: Page, path: string, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.clock.install({ time: frozenAt });
  await page.route('**/*', route => {
    const host = new URL(route.request().url()).hostname;
    if (host === '127.0.0.1') return route.continue();
    if (host === 'images.igdb.com') return route.fulfill({ body: portrait, contentType: 'image/png' });
    if (host.endsWith('steamstatic.com')) return route.fulfill({ body: capsule, contentType: 'image/png' });
    return route.abort();
  });
  await page.goto(path);
}

test('phones list one compact row per game: name, date, then platform, language and one number', async ({ page }) => {
  await open(page, 'games.html', phone);
  const rows = page.locator('#gamesGrid .game-card');
  const row = rows.first();
  await expect(row).toBeVisible();
  const card = (await row.boundingBox())!, art = (await row.locator('.cover-link').boundingBox())!;
  const chips = (await row.locator('.card-platforms').boundingBox())!, title = (await row.locator('.card-title').boundingBox())!;
  const number = (await row.locator('.card-followers').boundingBox())!, date = (await row.locator('.card-release-date').boundingBox())!;
  expect(card.height).toBeLessThan(110);
  expect(art.width).toBeLessThan(120);
  for (const box of [title, date, chips]) expect(box.x).toBeGreaterThan(art.x + art.width);
  expect(date.y).toBeGreaterThanOrEqual(title.y + title.height - 1);
  expect(chips.y).toBeGreaterThanOrEqual(date.y + date.height - 1);
  // The number ends the platforms' line.
  expect(Math.abs((number.y + number.height / 2) - (chips.y + chips.height / 2))).toBeLessThanOrEqual(3);
  // The countdown moves beside the date; English names, tags and store links stay off the row.
  await expect(row.locator('.card-countdown')).toBeVisible();
  await expect(row.locator('.card-countdown')).toHaveText(/^(今天|(約 )?\d+ 天後|已上市)$/);
  await expect(row.locator('.countdown')).toBeHidden();
  await expect(row.locator('.card-english')).toBeHidden();
  await expect(row.locator('.explorer-card-tags')).toHaveCount(0);
  await expect(row.locator('.steam-store-link')).toHaveCount(0);
  const heights = await rows.evaluateAll(cards => cards.slice(0, 8).map(card => card.getBoundingClientRect().height));
  expect(heights.reduce((sum, height) => sum + height, 0) / heights.length).toBeLessThan(110);
});

test('phones name the day\'s platform and count the others; desktop names them all', async ({ page }) => {
  await open(page, 'upcoming.html', phone);
  const card = page.locator('#gamesGrid .game-card').filter({ hasText: 'Grand Theft Auto VI' });
  await expect(card.locator('.platform-chip').filter({ visible: true })).toHaveText(['PS5']);
  await expect(card.locator('.platform-more').filter({ visible: true })).toHaveText('＋1');
  await page.setViewportSize(desktop);
  await expect(card.locator('.platform-chip').filter({ visible: true })).toHaveText(['PS5', 'Xbox']);
  await expect(card.locator('.platform-more').filter({ visible: true })).toHaveCount(0);
});

test('lists open on their games: four whole cards on a desktop, five on a phone', async ({ page }) => {
  await page.clock.install({ time: frozenAt });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  for (const [viewport, least] of [[{ width: 1440, height: 900 }, 4], [phone, 5]] as const) {
    await page.setViewportSize(viewport);
    for (const path of ['games.html', 'upcoming.html', 'released.html', 'explore.html']) {
      await page.goto(path);
      const cards = page.locator('#gamesGrid .game-card');
      await expect(cards.first()).toBeVisible();
      // The phone's menu covers the foot of the screen.
      expect(await cards.evaluateAll(items => {
        const nav = [...document.querySelectorAll('nav')].filter(item => getComputedStyle(item).position === 'fixed')
          .map(item => item.getBoundingClientRect()).filter(box => box.height > 0 && box.top > innerHeight / 2);
        const floor = Math.min(innerHeight, ...nav.map(box => box.top));
        return items.filter(item => item.getBoundingClientRect().bottom <= floor).length;
      }), `${path} ${viewport.width}px`).toBeGreaterThanOrEqual(least);
    }
  }
});

test('every phone width has one column, and the number is never under the heart', async ({ page }) => {
  await open(page, 'explore.html', phone);
  await expect(page.locator('#gamesGrid .game-card').first()).toBeVisible();
  for (const width of [360, 390, 430, 600]) {
    await page.setViewportSize({ width, height: 844 });
    const seen = await page.locator('#gamesGrid .game-card').evaluateAll(cards => ({
      columns: new Set(cards.map(card => Math.round(card.getBoundingClientRect().left))).size,
      covered: cards.filter(card => {
        const heart = card.querySelector('.save-button')!.getBoundingClientRect();
        return [...card.querySelectorAll('.card-followers')].some(item => {
          const box = item.getBoundingClientRect();
          return box.width > 0 && box.right > heart.left && box.top < heart.bottom - 2 && box.bottom > heart.top;
        });
      }).length,
      numbers: Math.max(...cards.map(card => [...card.querySelectorAll('.card-followers')].filter(item => item.getBoundingClientRect().width > 0).length)),
    }));
    expect(seen, `${width}px`).toEqual({ columns: 1, covered: 0, numbers: 1 });
  }
});

test('desktop keeps the card grid with art in the capsule shape', async ({ page }) => {
  await open(page, 'games.html', desktop);
  const card = page.locator('#gamesGrid .game-card').first();
  await expect(card).toBeVisible();
  const art = (await card.locator('.cover-link').boundingBox())!;
  expect(art.width / art.height).toBeCloseTo(616 / 353, 1);
  await expect(card.locator('.countdown')).toBeVisible();
  await expect(card.locator('.card-countdown')).toBeHidden();
  await expect(card.locator('.steam-store-link')).toHaveCount(0);
  // Steam capsule art fills its box.
  await expect(card.locator('.cover-link img.art-loaded')).toHaveCount(1);
  await expect(card.locator('.cover-link')).not.toHaveClass(/art-whole/);
});

test('portrait console covers are shown whole over a blurred copy, on cards and the 近期新作 strip', async ({ page }) => {
  await open(page, 'upcoming.html', desktop);
  const cover = page.locator('#gamesGrid .game-card').filter({ hasText: 'Grand Theft Auto VI' }).locator('.cover-link');
  await expect(cover).toHaveClass(/art-whole/);
  expect(await cover.evaluate(element => (element as HTMLElement).style.getPropertyValue('--art-backdrop')))
    .toMatch(/^url\("https:\/\/images\.igdb\.com\//);
  await expect(cover.locator('img')).toHaveCSS('object-fit', 'contain');
  await page.goto('index.html');
  const strip = page.locator('#homeReleases .release-card').filter({ hasText: 'Grand Theft Auto VI' }).locator('.release-card-art');
  await expect(strip).toHaveClass(/art-whole/);
  await expect(strip.locator('img')).toHaveCSS('object-fit', 'contain');
});

test('phone cards name one language, clear of the heart in the home list', async ({ page }) => {
  await open(page, 'index.html?view=list&month=2026-12', phone);
  const row = page.locator('.schedule-list .game-card').filter({ hasText: '雷頓教授與蒸氣新世界' });
  await expect(row).toBeVisible();
  await expect(row.locator('.card-language')).toHaveText(['繁中']);
  const heart = (await row.locator('.save-button').boundingBox())!;
  const first = (await row.locator('.card-languages').boundingBox())!;
  expect(first.y).toBeGreaterThanOrEqual(heart.y + heart.height - 1);
});

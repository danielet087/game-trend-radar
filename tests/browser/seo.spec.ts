import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A game's own page (scripts/seo_games.mjs, seo_pages.py) reads without
// JavaScript, then the page's script takes over as on game.html?appid=…/?igdb=….
const root = mkdtempSync(join(tmpdir(), 'seo-'));
const rows = join(root, 'games.json');
copyFileSync('dist/game.html', join(root, 'game.html'));
execFileSync('node', ['scripts/seo_games.mjs', 'tests/fixtures/site-data', rows]);
execFileSync('python3', ['scripts/seo_pages.py', root, rows]);
const games: { id: string; name: string; topic: string }[] = JSON.parse(readFileSync(rows, 'utf8'));
const steam = games.find(game => game.id === '2638890')!;
const native = games.find(game => game.id.startsWith('igdb-'))!;

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const own = /\/(game-[\w-]+\.html)$/.exec(url.pathname)?.[1];
    if (own) return route.fulfill({ body: readFileSync(join(root, own), 'utf8'), contentType: 'text/html; charset=utf-8' });
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
});

for (const game of [steam, native]) {
  test(`game-${game.id}.html is readable before its data arrives, then becomes the full game page`, async ({ page }) => {
    const failures: string[] = [];
    page.on('pageerror', error => failures.push(error.message));
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/data/**', async route => { await held; await route.continue(); });
    await page.goto(`game-${game.id}.html`);
    await expect(page.locator('.game-summary h1')).toHaveText(game.name);
    await expect(page.locator('.game-summary')).toContainText('發售日');
    const title = `${game.name} ${game.topic}｜新作發售雷達`;
    await expect(page).toHaveTitle(title);
    release();
    await expect(page.locator('#detailPage')).toBeVisible();
    await expect(page.locator('.game-summary')).toBeHidden();
    await expect(page.locator('#gameTitle')).toHaveText(game.name);
    await expect(page).toHaveTitle(title); // Search engines read the title the script leaves.
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/game-${game.id}\\.html$`));
    expect(failures).toEqual([]);
  });
}

test('an address with a parameter names the page of its own', async ({ page }) => {
  for (const [query, id] of [[`appid=${steam.id}`, steam.id], [`igdb=${native.id.slice(5)}`, native.id]]) {
    await page.goto(`game.html?${query}`);
    await expect(page.locator('#detailPage')).toBeVisible();
    await expect(page).toHaveTitle(/ 遊戲資訊｜新作發售雷達$/);
    await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/game-${id}\\.html$`));
  }
});

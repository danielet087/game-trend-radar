import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A game's own page (scripts/seo_pages.py) reads without JavaScript, then the
// page's script takes over as on game.html?appid=….
const APPID = 2638890;
const root = mkdtempSync(join(tmpdir(), 'seo-'));
mkdirSync(join(root, 'data/games'), { recursive: true });
copyFileSync('dist/game.html', join(root, 'game.html'));
copyFileSync(`tests/fixtures/site-data/games/${APPID}.json`, join(root, `data/games/${APPID}.json`));
execFileSync('python3', ['scripts/seo_pages.py', root]);
const body = readFileSync(join(root, `game-${APPID}.html`), 'utf8');

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith(`/game-${APPID}.html`)) return route.fulfill({ body, contentType: 'text/html; charset=utf-8' });
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
});

test('the page is readable before its data arrives, then becomes the full game page', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/data/**', async route => { await held; await route.continue(); });
  await page.goto(`game-${APPID}.html`);
  await expect(page.locator('.game-summary h1')).toHaveText('鬼武者 Way of the Sword');
  await expect(page.locator('.game-summary')).toContainText('2026 年 9 月 3 日');
  release();
  await expect(page.locator('#detailPage')).toBeVisible();
  await expect(page.locator('.game-summary')).toBeHidden();
  await expect(page.locator('#gameTitle')).toHaveText('鬼武者 Way of the Sword');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/game-${APPID}\\.html$`));
  expect(failures).toEqual([]);
});

test('the address with a parameter names the page of its own', async ({ page }) => {
  await page.goto(`game.html?appid=${APPID}`);
  await expect(page.locator('#detailPage')).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/game-${APPID}\\.html$`));
});

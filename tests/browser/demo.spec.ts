import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Steam demos (2026-12-04, the owner: 「在月曆上標註是TAG上架日期 遊戲頁也會標註有DEMO可以試玩」).
// At 10/16 12:00 Taiwan time, Nomad Drive (out 10/20) has had a demo since
// 10/11 09:00, Warhammer Survivors (out 11/10) one since 10/14, a day of ten
// releases, and We Were Here Tomorrow one since 2025/08/01.
const DATA = 'tests/fixtures/site-data';
const now = new Date('2026-10-16T04:00:00Z');
const facts = JSON.parse(readFileSync(resolve(DATA, 'store_facts.json'), 'utf8'));
facts.games['2223980'].demo = { appid: 4517540, released_at: '2026-10-11T01:00:00Z' };
facts.games['3669620'].demo = { appid: 4517542, released_at: '2026-10-14T05:00:00Z' };
facts.games['2315050'].demo = { appid: 4517541, released_at: '2025-08-01T03:00:00Z' };

async function open(page: Page, path: string) {
  await page.clock.install({ time: now });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await page.goto(path);
}

test('月曆 and 每日發售 put a game on the day its demo went up, tagged Demo; the launch keeps its day', async ({ page }) => {
  await open(page, 'index.html');
  const cell = (day: string) => page.locator('.calendar-day').filter({ has: page.locator(`a.date-link[href="./date.html?date=${day}"]`) });
  const entry = cell('2026-10-11').locator('.day-game').filter({ hasText: 'Nomad Drive' });
  await expect(entry.locator('.day-platform')).toHaveText('Demo');
  await expect(entry.locator('.day-platform')).toHaveClass(/is-demo/);
  await expect(entry.locator('.day-platform')).toHaveAttribute('title', 'Steam 免費 Demo 這天 09:00 上架，現在就能試玩。正式上市日在遊戲頁。');
  await expect(entry).toHaveAttribute('href', './game.html?appid=2223980');
  await expect(cell('2026-10-20').locator('.day-game').filter({ hasText: 'Nomad Drive' }).locator('.day-platform')).toHaveText('Steam');
  // A day's releases take its two places first; the rest are counted apart.
  await expect(cell('2026-10-14').locator('.day-platform.is-demo')).toHaveCount(0);
  await expect(cell('2026-10-14').locator('.day-more')).toHaveText(/^\+\d+ 款新作・1 個 Demo$/);
  await expect(page.locator('.calendar-help .day-platform.is-demo')).toHaveText('Demo');
  await expect(page.locator('#resultCount')).toContainText('・2 個 Demo 上架');
  // 近期新作 lists launches only.
  await expect(page.locator('#homeReleases .release-day[data-date="2026-10-11"]')).toHaveCount(0);

  // The home list has the day above: the card keeps Demo and what it is. The
  // month's earlier days fold, the demos counted apart.
  await page.goto('index.html?view=list&month=2026-10');
  await expect(page.locator('.schedule-earlier')).toHaveText(/^10\/1～10\/15 已發售 \d+ 款・2 個 Demo$/);
  await page.locator('.schedule-earlier').click();
  const row = page.locator('#gamesGrid.schedule-list .game-card[data-appid="2223980"]').filter({ has: page.locator('.card-demo-tag') });
  await expect(row.locator('.card-demo-tag')).toBeVisible();
  await expect(row.locator('.card-demo-lead')).toHaveText('Steam 免費試玩版');

  await page.goto('date.html?date=2026-10-11');
  const card = page.locator('#gamesGrid .game-card[data-appid="2223980"]');
  await expect(card).toHaveCount(1);
  // One date, the card's: the hour it went up, Demo before it; the launch day nowhere.
  await expect(card.locator('.card-release-date .card-demo-tag')).toHaveText('Demo');
  await expect(card.locator('time')).toHaveText('2026/10/11 09:00');
  await expect(card.locator('time')).toHaveAttribute('title', 'Steam 免費 Demo 上架（台灣時間 09:00）');
  await expect(card.locator('.countdown')).toHaveText('可以試玩');
  await expect(card.locator('.card-demo-lead')).toHaveText('Steam 免費試玩版');
  await expect(card.locator('.card-early')).toHaveCount(0);
  await expect(card.locator('.card-meta')).not.toContainText('10/20');
  await expect(page.locator('#resultCount')).toHaveText('共 0 款・1 個 Demo 上架');
});

test('the game page says a demo can be played, and links to it', async ({ page }) => {
  await open(page, 'game.html?appid=2223980');
  const line = page.locator('#gameHeroDemo');
  await expect(line).toHaveText('有免費 Demo 可以試玩（10/11 上架）下載 Demo ↗');
  await expect(line.locator('a')).toHaveAttribute('href', 'https://store.steampowered.com/app/4517540/');
  await expect(line.locator('a')).toHaveAttribute('target', '_blank');
  // Another year's day carries its year.
  await page.goto('game.html?appid=2315050');
  await expect(page.locator('#gameHeroDemo')).toContainText('有免費 Demo 可以試玩（2025/08/01 上架）');
  await page.goto('game.html?appid=3469910');
  await expect(page.locator('#gameTitle')).toHaveText('Star Trek: 未知前哨站');
  await expect(page.locator('#gameHeroDemo')).toBeHidden();
});

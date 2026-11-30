import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Steam Advance Access on the catalog pages and the game page (2026-11-30,
// the owner's ask). The fixture's Steam games release in October; at 10/16
// 12:00 Taiwan time 我們曾到此：明日's edition is open already, Nomad Drive's
// opens tomorrow evening and 戰錘倖存者's on 11/07, beyond the reminders'
// week. Star Trek's would open after its launch, so it never counts.
const DATA = 'tests/fixtures/site-data';
const now = new Date('2026-10-16T04:00:00Z');
const facts = JSON.parse(readFileSync(resolve(DATA, 'store_facts.json'), 'utf8'));
const early = (appid: number, starts_at: string, editions: string[]) => { facts.games[String(appid)].advance_access = { starts_at, editions }; };
early(2315050, '2026-10-15T12:55:21Z', ['我們曾到此：明日 豪華版']);
early(2223980, '2026-10-17T15:00:00Z', ['Nomad Drive Deluxe Edition']);
early(3669620, '2026-11-07T09:51:02Z', ['Warhammer Survivors - Deluxe Edition']);
early(3469910, '2026-10-22T16:00:00Z', ['Star Trek: Outposts Unknown Deluxe Edition']);

async function open(page: Page, path: string, saved: number[] = []) {
  await page.clock.install({ time: now });
  if (saved.length) await page.addInitScript(ids => localStorage.setItem('game-trend-radar:saved:v1', JSON.stringify(ids)), saved);
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await page.goto(path);
}

test('the home page runs the editions opening within a week one at a time, above the carousel', async ({ page }) => {
  await open(page, 'index.html');
  const ticker = page.locator('#earlyPlay');
  await expect(ticker).toBeVisible();
  await expect(page.locator('#earlyPlay + #homeHero')).toHaveCount(1);
  await expect(ticker.locator('.flip-ticker-label')).toHaveText('提前玩');
  const shown = ticker.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])');
  await expect(shown).toHaveAttribute('aria-label', '我們曾到此：明日 豪華版 已開放（10/15 20:55 起，10/20 上市）');
  await expect(shown.locator('.flip-ticker-when')).toHaveText('已開放');
  await expect(shown).toHaveAttribute('href', './game.html?appid=2315050');
  await expect(ticker.locator('.flip-ticker-pause')).toHaveAttribute('aria-label', '暫停提前玩');
  // It flips to the next one by itself.
  await page.clock.runFor(5_000);
  await expect(shown).toHaveAttribute('aria-label', 'Nomad Drive Deluxe Edition 10/17 23:00 起（10/20 上市）');
  await expect(shown.locator('.flip-ticker-when')).toHaveText('10/17 23:00 起');
  await expect(shown.locator('.flip-ticker-edition')).toHaveText('Deluxe Edition');
  await expect(shown.locator('.flip-ticker-meta')).toHaveText('10/20 上市');
  // Paused, it stays.
  await ticker.locator('.flip-ticker-pause').click();
  await expect(ticker.locator('.flip-ticker-pause')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(5, 5);
  await page.clock.runFor(10_000);
  await expect(shown).toHaveAttribute('aria-label', 'Nomad Drive Deluxe Edition 10/17 23:00 起（10/20 上市）');
  // 全部 2 款 lists them all, with the note.
  await ticker.locator('.flip-ticker-more').click();
  const dialog = ticker.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('h2')).toHaveText('7 天內可以提前玩');
  expect(await dialog.locator('li .flip-ticker-item').evaluateAll(items => items.map(item => [item.getAttribute('aria-label'), item.getAttribute('href')])))
    .toEqual([['我們曾到此：明日 豪華版 已開放（10/15 20:55 起，10/20 上市）', './game.html?appid=2315050'],
      ['Nomad Drive Deluxe Edition 10/17 23:00 起（10/20 上市）', './game.html?appid=2223980']]);
  await expect(dialog.locator('.flip-ticker-note')).toHaveText('買指定的 Steam 版本，正式上市前就能先玩（Steam 商店的「提前玩」）；主機版沒有這項。');
  await dialog.getByRole('button', { name: '關閉提前玩清單' }).click();
  await expect(dialog).toBeHidden();
});

test('game cards carry the edition that plays early, and its hours in the title', async ({ page }) => {
  await open(page, 'upcoming.html');
  const chip = (appid: number) => page.locator(`#gamesGrid .game-card[data-appid="${appid}"] .card-early`);
  await expect(chip(2223980)).toHaveText('提前玩 10/17');
  await expect(chip(2223980)).toHaveAttribute('title', '買 Steam Deluxe Edition，10/17 23:00 起可以提前玩，比正式上市早 3 天；主機版沒有這項');
  await expect(chip(2315050)).toHaveText('提前玩已開放');
  await expect(chip(2315050)).toHaveClass(/is-open/);
  // Beyond the week the card still says it.
  await expect(chip(3669620)).toHaveText('提前玩 11/07');
  await expect(chip(3469910)).toHaveCount(0);
  await expect(page.locator('#gamesGrid .card-early')).toHaveCount(3);
  // A Steam-only game: its one platform is the card's day, so it is filled.
  await expect(page.locator('#gamesGrid .game-card[data-appid="2223980"] .platform-chip.is-released')).toHaveText(['Steam']);
  // Only the home page and 我的收藏 have the reminder.
  await expect(page.locator('#earlyPlay')).toHaveCount(0);
});

test('月曆, 每日發售 and 近期新作 put the Steam version on the day its edition opens', async ({ page }) => {
  await open(page, 'index.html');
  const cell = (day: string) => page.locator('.calendar-day').filter({ has: page.locator(`a.date-link[href="./date.html?date=${day}"]`) });
  const entry = cell('2026-10-17').locator('.day-game').filter({ hasText: 'Nomad Drive' });
  await expect(entry.locator('.day-platform')).toHaveText('提前玩');
  await expect(entry.locator('.day-platform')).toHaveClass(/is-early/);
  await expect(entry.locator('.day-flag')).toHaveCount(0);
  await expect(entry.locator('.day-platform')).toHaveAttribute('title',
    /^本日開放提前玩：Steam（買 Steam Deluxe Edition，10\/17 23:00 起可以提前玩，比 10\/20 正式上市早 3 天；主機版沒有這項）。/);
  await expect(cell('2026-10-20').locator('.day-game').filter({ hasText: 'Nomad Drive' })).toHaveCount(0);
  const band = page.locator('#homeReleases .release-day[data-date="2026-10-17"] .release-card').filter({ hasText: 'Nomad Drive' });
  await expect(band.locator('.release-card-platform')).toHaveText('Steam・提前玩');
  await expect(page.locator('#homeReleases .release-day[data-date="2026-10-20"] .release-card').filter({ hasText: 'Nomad Drive' })).toHaveCount(0);

  await page.goto('date.html?date=2026-10-17');
  const card = page.locator('#gamesGrid .game-card[data-appid="2223980"]');
  await expect(card.locator('time')).toHaveText('2026/10/17 23:00');
  await expect(card.locator('.countdown')).toHaveText('1 天後提前玩');
  await expect(card.locator('.card-early')).toHaveText('提前玩・10/20 上市');
  await expect(card.locator('.card-names')).toHaveAttribute('href', './game.html?appid=2223980');
  // Both Steam games of 10/20 open early, so their launch day is empty now.
  await page.goto('date.html?date=2026-10-20');
  await expect(page.locator('#gamesGrid')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(0);
  await expect(page.locator('#gamesGrid .empty-state')).toBeVisible();
});

test('我的收藏 lists only the saved games, and follows the hearts', async ({ page }) => {
  await open(page, 'saved.html', [2223980, 3669620]);
  const reminder = page.locator('#earlyPlay');
  await expect(reminder.locator('.flip-ticker-label')).toHaveText('提前玩');
  await expect(reminder.locator('dialog h2')).toHaveText('你收藏的遊戲 7 天內可以提前玩');
  await expect(reminder.locator('.flip-ticker-track .flip-ticker-item')).toHaveAttribute('aria-label', 'Nomad Drive Deluxe Edition 10/17 23:00 起（10/20 上市）');
  // One entry: nothing to flip or pause.
  await expect(reminder.locator('.flip-ticker-pause')).toBeHidden();
  await expect(reminder.locator('.flip-ticker-more')).toHaveText('全部 1 款 ↗');
  await page.locator('#gamesGrid .game-card[data-appid="2223980"] .save-button').click();
  await expect(reminder).toBeHidden();
});

test('the game page says it under the release day', async ({ page }) => {
  await open(page, 'game.html?appid=2223980');
  await expect(page.locator('#gameHeroEarly')).toHaveText('Deluxe Edition 10/17 23:00 起可提前玩（早 3 天）');
  await page.goto('game.html?appid=2315050');
  await expect(page.locator('#gameHeroEarly')).toHaveText('豪華版 已開放提前玩（10/15 20:55 起，早 5 天）');
  await page.goto('game.html?appid=3469910');
  await expect(page.locator('#gameTitle')).toHaveText('Star Trek: 未知前哨站');
  await expect(page.locator('#gameHeroEarly')).toBeHidden();
});

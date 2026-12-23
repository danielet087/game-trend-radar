import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Steam Advance Access on the catalog pages and the game page (2026-11-30,
// the owner's ask). The fixture's Steam games release in October; at 10/16
// 12:00 Taiwan time 我們曾到此：明日's edition is open already, Nomad Drive's
// opens tomorrow evening and 戰錘倖存者's on 11/07. 阿瑪塔斯 is a console game
// whose Steam version opens on 2027/01/06. Star Trek's would open after its
// launch, so it never counts.
const DATA = 'tests/fixtures/site-data';
const now = new Date('2026-10-16T04:00:00Z');
const facts = JSON.parse(readFileSync(resolve(DATA, 'store_facts.json'), 'utf8'));
const early = (appid: number, starts_at: string, editions: string[]) => { facts.games[String(appid)].advance_access = { starts_at, editions }; };
early(2315050, '2026-10-15T12:55:21Z', ['我們曾到此：明日 豪華版']);
early(2223980, '2026-10-17T15:00:00Z', ['Nomad Drive Deluxe Edition']);
early(3669620, '2026-11-07T09:51:02Z', ['Warhammer Survivors - Deluxe Edition']);
early(3469910, '2026-10-22T16:00:00Z', ['Star Trek: Outposts Unknown Deluxe Edition']);
facts.games['3660710'] = { checked_at: '2026-10-16T00:00:00Z', advance_access: { starts_at: '2027-01-05T16:00:00Z', editions: ['阿瑪塔斯 數位豪華版'] },
  release: { at: '2027-01-07T16:00:00Z', display: 'date_full' } };

async function open(page: Page, path: string, saved: number[] = []) {
  await page.clock.install({ time: now });
  if (saved.length) await page.addInitScript(ids => localStorage.setItem('game-trend-radar:saved:v1', JSON.stringify(ids)), saved);
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.fallback() : route.abort());
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await page.goto(path);
}

test('the home page runs every edition a visitor can still use, one date a line, above the carousel', async ({ page }) => {
  await open(page, 'index.html');
  const ticker = page.locator('#earlyPlay');
  await expect(ticker).toBeVisible();
  // Beside 雷達動態 on a desktop, both above the carousel.
  const [news, own, hero] = await Promise.all(['#activityTicker', '#earlyPlay', '#homeHero'].map(async id => (await page.locator(id).boundingBox())!));
  expect(own.y).toBe(news.y);
  expect(own.x).toBeGreaterThan(news.x + news.width);
  expect(hero.y).toBeGreaterThan(own.y + own.height);
  await expect(ticker.locator('.flip-ticker-label')).toHaveText('提前玩');
  const shown = ticker.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])');
  // Open already: no opening time, the launch named instead.
  await expect(shown).toHaveAttribute('aria-label', '我們曾到此：明日：買豪華版，現在就能玩，10/20（二）正式上市');
  await expect(shown.locator('.flip-ticker-when')).toHaveText('現在可以玩');
  await expect(shown.locator('.flip-ticker-meta')).toHaveText('買豪華版・10/20（二）正式上市');
  await expect(shown).toHaveAttribute('href', './game-2315050.html');
  await expect(ticker.locator('.flip-ticker-pause')).toHaveAttribute('aria-label', '暫停提前玩');
  // It flips to the next one by itself: the opening time, and how early.
  await page.clock.runFor(5_000);
  await expect(shown).toHaveAttribute('aria-label', 'Nomad Drive：買 Deluxe Edition，10/17（六）23:00 起可以玩，比正式上市早 3 天');
  await expect(shown.locator('.flip-ticker-when')).toHaveText('10/17 開放', { useInnerText: true }); // Two tickers side by side leave no room for the hour.
  await expect(shown.locator('.flip-ticker-meta')).toHaveText('買 Deluxe Edition・比正式上市早 3 天');
  await expect(shown).not.toContainText('10/20');
  // Paused, it stays.
  await ticker.locator('.flip-ticker-pause').click();
  await expect(ticker.locator('.flip-ticker-pause')).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(5, 5);
  await page.clock.runFor(10_000);
  await expect(shown).toHaveAttribute('aria-label', 'Nomad Drive：買 Deluxe Edition，10/17（六）23:00 起可以玩，比正式上市早 3 天');
  // 全部 4 款: every one, beyond the week and the console game's Steam version too.
  await expect(ticker.locator('.flip-ticker-more')).toHaveText('全部 4 款 ↗');
  await ticker.locator('.flip-ticker-more').click();
  const dialog = ticker.locator('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.flip-ticker-dialog-head h2')).toHaveText('可以提前玩的遊戲');
  await expect(dialog.locator('.flip-ticker-lead')).toHaveText('4 款・正式上市前就能先玩：買指定的 Steam 或 PS5 版本，或玩免費 Demo（Steam、PS5）');
  await expect(dialog.locator('.early-group-title')).toHaveText(['現在就能玩1 款', '7 天內開放1 款', '之後2 款']);
  await expect(dialog.locator('.early-year')).toHaveText(['2027 年']);
  const rows = dialog.locator('.early-row');
  expect(await rows.evaluateAll(list => list.map(row => [row.querySelector('.early-row-name')?.textContent, row.querySelector('.early-row-name')?.getAttribute('href'),
    row.querySelector('.early-row-buy')?.textContent, [...row.querySelectorAll('.early-pill')].map(pill => pill.textContent).join('|'),
    row.querySelector('.early-line')?.textContent]))).toEqual([
    ['我們曾到此：明日', './game-2315050.html', '要買 豪華版', '現在就能玩', '提前玩 10/15（四）20:55早 5 天正式上市 10/20（二）'],
    ['Nomad Drive', './game-2223980.html', '要買 Deluxe Edition', '明天開放', '提前玩 10/17（六）23:00早 3 天正式上市 10/20（二）'],
    ['戰錘倖存者', './game-3669620.html', '要買 Deluxe Edition', '', '提前玩 11/07（六）17:51早 3 天正式上市 11/10（二）'],
    ['阿瑪塔斯', './game-igdb-378225.html?date=2027-01-07', '要買 數位豪華版', '', '提前玩 01/06（三）00:00早 2 天正式上市 01/08（五）']]);
  await expect(rows.first()).toHaveClass(/is-open/);
  await expect(dialog.locator('.flip-ticker-note')).toHaveText('時間都是台灣時間。點名稱開遊戲頁。');
  await dialog.getByRole('button', { name: '關閉提前玩清單' }).click();
  await expect(dialog).toBeHidden();
});

test('on a phone both tickers give their room to the name', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const name = 'Wo Long 2: Wings of Ember';
  await page.route('**/data/activity.json', route => route.fulfill({ json: { version: 1, events: [
    { source: 'steam', appid: 2223980, name, type: 'added', date: '2026-10-20', at: '2026-10-14T07:30:00Z', update_reason: 'steam_daily_search' }] } }));
  await open(page, 'index.html');
  const news = page.locator('#activityTicker'), early = page.locator('#earlyPlay');
  // The label's words are for screen readers: its mark alone is on the screen.
  for (const [ticker, words, label] of [[news, '.activity-label-text', '雷達動態'], [early, '.flip-ticker-label > span', '提前玩']] as const) {
    await expect(ticker.locator(words)).toHaveText(label);
    expect((await ticker.locator(words).boundingBox())!.width).toBe(1);
    expect((await ticker.boundingBox())!.height).toBeLessThan(56);
  }
  // The day without its year (the list has it), then the whole name, on two lines when it is long.
  await expect(news.locator('.activity-added-at')).toHaveText('10/14', { useInnerText: true });
  await expect(news.locator('.activity-name')).toHaveText(name);
  const room = await news.locator('.activity-name').evaluate(element => [element.scrollWidth - element.clientWidth, element.scrollHeight - element.clientHeight, element.clientHeight]);
  expect(room.slice(0, 2)).toEqual([0, 0]);
  expect(room[2]).toBeGreaterThan(24);
  // An edition that opens next year: no year either.
  const shown = early.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])');
  await expect(async () => {
    await page.clock.runFor(4_600);
    await expect(shown).toHaveAttribute('aria-label', /^阿瑪塔斯：.*2027\/01\/06/, { timeout: 600 });
  }).toPass();
  await expect(shown.locator('.flip-ticker-when')).toHaveText('01/06 提前玩', { useInnerText: true });
});

test('on a phone the ticker keeps the day and the name, and the list stands its line up', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'index.html');
  const ticker = page.locator('#earlyPlay');
  const shown = ticker.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])');
  await expect(shown.locator('.flip-ticker-when')).toHaveText('現在可以玩');
  await page.clock.runFor(5_000);
  // The day says 提前玩 itself: of the label only its mark shows.
  await expect(shown.locator('.flip-ticker-when')).toHaveText('10/17 提前玩', { useInnerText: true });
  await expect(shown.locator('.flip-ticker-meta')).toBeHidden();
  expect(await ticker.evaluate(element => element.getBoundingClientRect().height)).toBeLessThan(56);
  await ticker.locator('.flip-ticker-more').click();
  // A long heading does not squeeze the close button into an oval.
  expect((await ticker.locator('.flip-ticker-close').boundingBox())!.width).toBe(44);
  const line = ticker.locator('dialog .early-row').nth(1).locator('.early-line');
  const boxes = await line.locator('.early-line-start, .early-line-gap, .early-line-launch').evaluateAll(list => list.map(item => item.getBoundingClientRect().top));
  expect(boxes[0]).toBeLessThan(boxes[1]);
  expect(boxes[1]).toBeLessThan(boxes[2]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
});

test('game cards hold one date, their own: how early, and the hours in the title', async ({ page }) => {
  // The owner, 12-01: a second date on a card is read as the card's.
  await open(page, 'upcoming.html');
  const chip = (appid: number) => page.locator(`#gamesGrid .game-card[data-appid="${appid}"] .card-early`);
  await expect(chip(2223980)).toHaveText('可提前 3 天玩');
  await expect(chip(2223980)).toHaveAttribute('title', '買 Steam Deluxe Edition，10/17（六）23:00 起就能玩');
  await expect(chip(2315050)).toHaveText('提前玩中');
  await expect(chip(2315050)).toHaveClass(/is-open/);
  await expect(chip(2315050)).toHaveAttribute('title', '買 Steam 豪華版，現在就能玩（10/15（四）20:55 起）');
  // Beyond the week the card still says it.
  await expect(chip(3669620)).toHaveText('可提前 3 天玩');
  await expect(chip(3469910)).toHaveCount(0);
  await expect(page.locator('#gamesGrid .card-early')).toHaveCount(3);
  await expect(page.locator('#gamesGrid .game-card[data-appid="2223980"] .card-meta')).not.toContainText('10/17');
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
  await expect(entry).not.toHaveClass(/is-new-platform/);
  await expect(entry.locator('.day-platform')).toHaveAttribute('title',
    /^本日開放提前玩：Steam（買 Steam Deluxe Edition，這天 23:00 起就能玩，比正式上市早 3 天）。/);
  await expect(cell('2026-10-20').locator('.day-game').filter({ hasText: 'Nomad Drive' })).toHaveCount(0);
  const band = page.locator('#homeReleases .release-day[data-date="2026-10-17"] .release-card').filter({ hasText: 'Nomad Drive' });
  await expect(band.locator('.release-card-platform')).toHaveText('Steam・提前玩');
  await expect(page.locator('#homeReleases .release-day[data-date="2026-10-20"] .release-card').filter({ hasText: 'Nomad Drive' })).toHaveCount(0);

  // The home list has the day above: the card keeps only 提前玩 and how early.
  await page.goto('index.html?view=list&month=2026-10');
  const row = page.locator('#gamesGrid.schedule-list .game-card[data-appid="2223980"]');
  await expect(row.locator('.card-early-tag')).toBeVisible();
  await expect(row.locator('time')).toBeHidden();
  await expect(row.locator('.card-early-lead')).toHaveText('比正式上市早 3 天');

  await page.goto('date.html?date=2026-10-17');
  const card = page.locator('#gamesGrid .game-card[data-appid="2223980"]');
  // One date, the card's: 提前玩 before it, how early under it, the launch day nowhere.
  await expect(card.locator('.card-release-date .card-early-tag')).toHaveText('提前玩');
  await expect(card.locator('time')).toHaveText('23:00');
  await expect(card.locator('.countdown')).toHaveText('1 天後提前玩');
  await expect(card.locator('.card-early-lead')).toHaveText('比正式上市早 3 天');
  await expect(card.locator('.card-early-lead')).toHaveAttribute('title', '買 Steam Deluxe Edition，這天 23:00 起就能玩，比正式上市早 3 天');
  await expect(card.locator('.card-early')).toHaveCount(0);
  await expect(card.locator('.card-meta')).not.toContainText('10/20');
  await expect(card.locator('.card-names')).toHaveAttribute('href', './game-2223980.html');
  // Both Steam games of 10/20 open early, so their launch day is empty now.
  await page.goto('date.html?date=2026-10-20');
  await expect(page.locator('#gamesGrid')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(0);
  await expect(page.locator('#gamesGrid .empty-state')).toBeVisible();
});

test('a card on a console day says only that the Steam version plays early', async ({ page }) => {
  // 阿瑪塔斯's console day is 2027/01/07; its Steam version opens 01/06 00:00, a year
  // after today, so the title carries the year.
  await open(page, 'date.html?date=2027-01-07');
  const card = page.locator('#gamesGrid .game-card').filter({ hasText: '阿瑪塔斯' });
  // The page's title is the day, and this version has no hour to add.
  await expect(card.locator('time')).toHaveCount(0);
  await expect(card.locator('.card-early')).toHaveText('Steam 可提前玩');
  await expect(card.locator('.card-early')).toHaveAttribute('title', 'Steam 版買數位豪華版，2027/01/06（三）00:00 起就能玩');
  await expect(card.locator('.card-early')).not.toHaveClass(/is-open/);
});

test('on a phone the moved card reads 提前玩 1 天後, its hour on the same line, then how early', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, 'date.html?date=2026-10-17');
  const card = page.locator('#gamesGrid .game-card[data-appid="2223980"]');
  const parts = card.locator('.card-release-date > .card-early-tag, .card-release-date > .card-countdown, .card-release-date > time, .card-early-lead');
  await expect(parts).toHaveText(['提前玩', '23:00', '1 天後', '比正式上市早 3 天']);
  const [tag, time, countdown, lead] = await parts.evaluateAll(list => list.map(item => Math.round(item.getBoundingClientRect().top)));
  for (const top of [time, countdown]) expect(Math.abs(tag - top)).toBeLessThanOrEqual(4);
  expect(lead).toBeGreaterThan(time + 4);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
});

test('我的收藏 lists only the saved games, and follows the hearts', async ({ page }) => {
  await open(page, 'saved.html', [2223980, 3669620]);
  const reminder = page.locator('#earlyPlay');
  await expect(reminder.locator('.flip-ticker-label')).toHaveText('提前玩');
  await expect(reminder.locator('.flip-ticker-dialog-head h2')).toHaveText('你收藏的遊戲可以提前玩');
  await expect(reminder.locator('.flip-ticker-track .flip-ticker-item')).toHaveAttribute('aria-label', 'Nomad Drive：買 Deluxe Edition，10/17（六）23:00 起可以玩，比正式上市早 3 天');
  await expect(reminder.locator('.flip-ticker-track .flip-ticker-when')).toHaveText('10/17（六）23:00 開放', { useInnerText: true }); // The whole width is its own.
  await expect(reminder.locator('.flip-ticker-more')).toHaveText('全部 2 款 ↗');
  await page.locator('#gamesGrid .game-card[data-appid="2223980"] .save-button').click();
  await expect(reminder.locator('.flip-ticker-track .flip-ticker-item')).toHaveAttribute('aria-label', '戰錘倖存者：買 Deluxe Edition，11/07（六）17:51 起可以玩，比正式上市早 3 天');
  // One entry: nothing to flip or pause.
  await expect(reminder.locator('.flip-ticker-pause')).toBeHidden();
  await expect(reminder.locator('.flip-ticker-more')).toHaveText('全部 1 款 ↗');
  await page.locator('#gamesGrid .game-card[data-appid="3669620"] .save-button').click();
  await expect(reminder).toBeHidden();
});

// 2026-12-06 (交接單 標題卡豪華版先玩, 提醒條定案): a tag on the title card, a gold bar
// under the Steam row of 平台版本.
test('the game page shows 豪華版提前玩 as a tag and a gold bar under the Steam version', async ({ page }) => {
  await open(page, 'game.html?appid=2223980');
  await expect(page.locator('#gameHeroEarly .game-hero-offer-label')).toHaveText('豪華版提前玩');
  await expect(page.locator('#gameHeroEarly .game-hero-early-tag')).toHaveText('Steam 還有 1 天 11 小時');
  const bar = page.locator('#gameVersionRows tr.game-version-promo-line .game-version-promo');
  await expect(bar.locator('.game-version-promo-title')).toHaveText('Steam 豪華版 10/17（六）23:00提前玩 3 天');
  await expect(bar.locator('.game-version-promo-sub')).toHaveText('適用：Nomad Drive Deluxe Edition');
  await expect(bar.locator('.game-version-promo-count')).toHaveText('還有 1 天 11 小時開放');
  await expect(bar.locator('.game-version-promo-shop')).toHaveAttribute('href', 'https://store.steampowered.com/app/2223980/');
  // The row's tag counts to its own day; the edition does not color it (2026-12-06 21:43).
  await expect(page.locator('#gameVersionRows tr[data-platform="Steam"] .game-version-tag')).toHaveText('台灣時間 還有 4 天');
  await page.goto('game.html?appid=2315050');
  await expect(page.locator('#gameHeroEarly .game-hero-early-tag')).toHaveText('Steam 開放中・剩 4 天');
  await expect(bar.locator('.game-version-promo-title')).toHaveText('Steam 豪華版提前玩開放中');
  await expect(bar.locator('.game-version-promo-count')).toHaveText('提前玩剩 4 天');
  await expect(page.locator('#gameVersionRows tr[data-platform="Steam"] .game-version-tag')).toHaveText('台灣時間 還有 4 天');
  await page.goto('game.html?appid=3469910');
  await expect(page.locator('#gameTitle')).toHaveText('Star Trek: 未知前哨站');
  await expect(page.locator('#gameHeroEarly')).toBeHidden();
});

// 2026-12-22, the owner's pick A: the same offers stand still there, with the same list.
test('排程觀測 shows the home page\'s 提前玩 as two lines and the same list', async ({ page }) => {
  await open(page, 'index.html');
  await expect(page.locator('#earlyPlay')).toBeVisible();
  await expect(page.locator('#earlyPlay .flip-ticker-more')).toContainText(/\d/);
  const count = (await page.locator('#earlyPlay .flip-ticker-more').textContent())!.match(/\d+/)![0];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('scheduler.html');
  await expect(page.locator('#earlyPlayTitle')).toHaveText(`提前玩 ${count} 款`);
  await expect(page.locator('#earlySoonest')).toContainText('現在可以玩');
  await page.locator('#earlyMore').click();
  await expect(page.locator('#earlyDialog')).toBeVisible();
  await expect(page.locator('#earlyBody .early-row')).toHaveCount(Number(count));
  await page.locator('#earlyClose').click();
  await expect(page.locator('#earlyMore')).toBeFocused();
  expect(errors).toEqual([]);
});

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
  await expect(entry).toHaveAttribute('href', './game-2223980.html');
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
  await expect(row.locator('.card-demos')).toHaveCount(0);

  await page.goto('date.html?date=2026-10-11');
  const card = page.locator('#gamesGrid .game-card[data-appid="2223980"]');
  await expect(card).toHaveCount(1);
  // The page's title is the day: the card keeps the hour it went up, Demo before it; the launch day nowhere.
  await expect(card.locator('.card-release-date .card-demo-tag')).toHaveText('Demo');
  await expect(card.locator('time')).toHaveText('09:00');
  await expect(card.locator('time')).toHaveAttribute('title', 'Steam 免費 Demo 上架（台灣時間 09:00）');
  await expect(card.locator('.countdown')).toHaveText('可以試玩');
  await expect(card.locator('.card-demo-lead')).toHaveText('Steam 免費試玩版');
  await expect(card.locator('.card-early')).toHaveCount(0);
  await expect(card.locator('.card-meta')).not.toContainText('10/20');
  await expect(page.locator('#resultCount')).toHaveText('0 款・1 個 Demo');
});

// 2026-12-25, the owner: 「不同平台 也希望在月曆這邊顯示有試玩可以玩 就不用每個遊戲頁點進去查看」.
for (const width of [1280, 390]) test(`月曆's list and 每日發售 name the platforms whose demo can be played, at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await open(page, 'index.html?view=list&month=2026-10');
  const launch = page.locator('#gamesGrid.schedule-list .game-card[data-appid="2223980"]').filter({ hasNot: page.locator('.card-demo-tag') });
  await expect(launch.locator('.card-demos')).toBeVisible();
  await expect(launch.locator('.card-demos')).toHaveText('Demo 試玩Steam');
  await expect(launch.locator('.card-demos')).toHaveAttribute('title', 'Steam 有免費 Demo，現在就能試玩。其他平台有沒有 Demo 還查不到');
  // A game without a known demo says nothing, not 「沒有」.
  await expect(page.locator('#gamesGrid .game-card').filter({ hasNot: page.locator('.card-demos') }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.goto('date.html?date=2026-10-20');
  const cards = page.locator('#gamesGrid .game-card');
  await expect(cards.filter({ hasText: 'Nomad Drive' }).locator('.card-demos b')).toHaveText(['Steam']);
  // The other lists stay as they were.
  await page.goto('upcoming.html');
  await expect(page.locator('#gamesGrid .game-card').first()).toBeVisible();
  await expect(page.locator('.card-demos')).toHaveCount(0);
});

// 2026-12-06, the owner: one line under the title, 「Demo 試玩」 and its platforms
// as tags that link nowhere (「改成TAG就好 沒有點擊效果」); 「Demo試玩 ↗」 in the Steam row.
test('the game page says a demo can be played, and links to it', async ({ page }) => {
  await open(page, 'game.html?appid=2223980');
  const line = page.locator('#gameHeroDemo');
  await expect(line.locator('.game-hero-offer-label')).toHaveText('Demo 試玩');
  await expect(line.locator('.game-hero-demo-tag')).toHaveText(['Steam']);
  await expect(line.locator('a')).toHaveCount(0);
  // One line, no frame: the label and the tag share a row, the line has no border or fill.
  const [label, tag] = await Promise.all([line.locator('.game-hero-offer-label').boundingBox(), line.locator('.game-hero-demo-tag').boundingBox()]);
  expect(Math.abs((label!.y + label!.height / 2) - (tag!.y + tag!.height / 2))).toBeLessThan(3);
  expect(await line.evaluate(el => [getComputedStyle(el).borderTopWidth, getComputedStyle(el).backgroundColor])).toEqual(['0px', 'rgba(0, 0, 0, 0)']);
  expect(await line.locator('.game-hero-demo-tag').evaluate(el => [getComputedStyle(el).borderTopLeftRadius, getComputedStyle(el).cursor]))
    .toEqual(['6px', 'auto']);
  const row = page.locator('#gameVersionRows tr[data-platform="Steam"] .game-version-early.is-demo');
  await expect(row).toHaveText('Demo試玩 ↗');
  await expect(row.locator('a')).toHaveAttribute('href', 'https://store.steampowered.com/app/4517540/');
  await page.goto('game.html?appid=2315050');
  await expect(page.locator('#gameHeroDemo .game-hero-demo-tag')).toHaveText(['Steam']);
  await page.goto('game.html?appid=3469910');
  await expect(page.locator('#gameTitle')).toHaveText('Star Trek: 未知前哨站');
  await expect(page.locator('#gameHeroDemo')).toBeHidden();
});

test('the 提前玩 ticker runs every free demo out before its launch, after the editions', async ({ page }) => {
  // The owner, 2026-12-04 16:38: 「跑馬燈 多資訊通知有demo版可以玩」.
  await open(page, 'index.html');
  const ticker = page.locator('#earlyPlay');
  await expect(ticker).toBeVisible();
  const shown = ticker.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])');
  // The soonest launch first: We Were Here Tomorrow at 20:55, Nomad Drive at 23:00, then 戰錘倖存者.
  await expect(shown).toHaveAttribute('aria-label', '我們曾到此：明日：有免費 Demo，現在就能玩，10/20（二）正式上市');
  await expect(shown.locator('.flip-ticker-when')).toHaveText('Demo 可以玩');
  await expect(shown.locator('.flip-ticker-when')).toHaveClass(/is-demo/);
  await expect(shown.locator('.flip-ticker-meta')).toHaveText('免費・10/20（二）正式上市');
  await expect(shown).toHaveAttribute('href', './game-2315050.html');
  await expect(ticker.locator('.flip-ticker-more')).toHaveText('全部 3 款 ↗');
  await ticker.locator('.flip-ticker-more').click();
  const dialog = ticker.locator('dialog');
  await expect(dialog.locator('.flip-ticker-lead')).toHaveText('3 款・正式上市前就能先玩：買指定的 Steam 或 PS5 版本，或玩免費 Demo（Steam、PS5）');
  await expect(dialog.locator('.early-group-title')).toHaveText(['有免費 Demo3 款']);
  expect(await dialog.locator('.early-row').evaluateAll(list => list.map(row => [row.querySelector('.early-row-name')?.textContent,
    row.querySelector('.early-row-buy')?.textContent, [...row.querySelectorAll('.early-pill')].map(pill => pill.textContent).join('|'),
    row.querySelector('.early-line')?.textContent]))).toEqual([
    ['我們曾到此：明日', '免費 Demo', '現在就能玩', 'Demo 2025/08/01（五）上架正式上市 10/20（二）'],
    ['Nomad Drive', '免費 Demo', '現在就能玩', 'Demo 10/11（日）上架正式上市 10/20（二）'],
    ['戰錘倖存者', '免費 Demo', '現在就能玩', 'Demo 10/14（三）上架正式上市 11/10（二）']]);
  await dialog.getByRole('button', { name: '關閉提前玩清單' }).click();
  // 我的收藏: the saved games' only.
  await page.addInitScript(() => localStorage.setItem('game-trend-radar:saved:v1', JSON.stringify([3669620])));
  await page.goto('saved.html');
  await expect(page.locator('#earlyPlay .flip-ticker-track .flip-ticker-item')).toHaveAttribute('aria-label', '戰錘倖存者：有免費 Demo，現在就能玩，11/10（二）正式上市');
  await expect(page.locator('#earlyPlay .flip-ticker-more')).toHaveText('全部 1 款 ↗');
});

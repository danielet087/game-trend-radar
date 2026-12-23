import { test, expect, type Page } from '@playwright/test';

// 語言 and 平台 on the lists, 2026-11-30 13:30 (Taiwan time). 2026-12-23, the owner: 「清單頁可以選平台和語言」, and one
// choice for every list and 開台選題, kept on this device.
const checked = '2026-11-30T05:15:00Z', SETTINGS = 'game-trend-radar:settings:v1';
const steam = (appid: number, name: string, date: string, languages: string[]) => ({ appid, name, display_name: name, followers: 9000, release_start: date,
  language_support: Object.fromEntries(languages.map(code => [code, true])), tags: ['Horror'] });
const CODES = { PS5: { id: 167, name: 'PlayStation 5' }, NS2: { id: 508, name: 'Nintendo Switch 2' }, NS: { id: 130, name: 'Nintendo Switch' } };
const native = (id: number, name: string, days: [keyof typeof CODES, string][], appid?: number) => ({ id: `igdb:${id}`, igdb_id: id, name_en: name, name_zh_tw: name, hypes: 40, sexual_content_screened: true,
  platform_data_complete: true, platforms: days.map(([code]) => ({ ...CODES[code], code })), known_platforms: [...days.map(([code]) => ({ ...CODES[code], code })), ...(appid ? [{ id: 6, name: 'PC' }] : [])],
  releases: days.map(([platform, date]) => ({ date, platform, precision: 'day', source: 'IGDB', date_basis: 'igdb_calendar_day', time_zone: 'Asia/Taipei', timezone_status: 'date_only', source_date: date,
    region: 'worldwide', source_region: 'worldwide', taiwan_release_confirmed: false })),
  websites: appid ? [{ url: `https://store.steampowered.com/app/${appid}/` }] : [], url: `https://www.igdb.com/games/${id}` });
const files = {
  'catalog.json': { version: 3, generated_at: checked, count: 5, games: [
    steam(77001, '繁中電腦', '2026-12-04', ['tchinese', 'english']), steam(77002, '簡中電腦', '2026-12-10', ['schinese']), steam(77003, '英文電腦', '2026-12-11', ['english']),
    // Out on Steam for ten days; on NS2 next week, on PS5 in January.
    steam(77004, '移植遊戲', '2026-11-20', ['tchinese']), steam(77005, '剛上市', '2026-11-28', ['english'])] },
  'nintendo_upcoming.json': { schema_version: 1, generated_at: checked, games: [native(990004, '移植遊戲', [['NS2', '2026-12-08'], ['PS5', '2027-01-07']], 77004), native(990006, '主機遊戲', [['PS5', '2026-12-08']])] },
};

async function open(page: Page, address: string, { width = 1440, settings = null as object | null } = {}) {
  await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
  await page.clock.setFixedTime(new Date('2026-11-30T13:30:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/*.json', route => { const name = route.request().url().split('/').pop()!.split('?')[0] as keyof typeof files;
    return files[name] ? route.fulfill({ json: files[name] }) : route.fulfill({ status: 404, body: '{}' }); });
  await page.addInitScript(([key, kept]) => { if (kept) localStorage[key!] ??= kept; }, [SETTINGS, settings && JSON.stringify(settings)] as const);
  await go(page, address);
}
async function go(page: Page, address: string) {
  await page.goto(address);
  await expect(page.locator('#gamesGrid')).toHaveAttribute('aria-busy', 'false');
}
const names = (page: Page) => page.locator('#gamesGrid .game-card h3'), count = (page: Page) => page.locator('#resultCount');
const platform = (page: Page, code: string) => page.locator(`#platformFilter [data-platform="${code}"]`), pressed = (page: Page) => page.locator('#platformFilter [aria-pressed="true"]');
const kept = (page: Page) => page.evaluate(key => JSON.parse(localStorage[key] ?? '{}'), SETTINGS);
const spills = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test('a language and platforms picked on one list filter the others, the calendar, a day and 開台選題 too', async ({ page }) => {
  await open(page, 'games.html');
  await expect(count(page)).toHaveText('6 款');
  await platform(page, 'NS2').click();
  await expect(names(page)).toHaveText(['移植遊戲']);
  await expect(count(page)).toHaveText('1 / 6 款');
  await expect(page).toHaveURL(/games\.html\?platform=NS2$/);
  // Any of the platforms will do.
  await platform(page, 'PC').click();
  await expect(names(page)).toHaveCount(5);
  await page.locator('#languageFilter').selectOption({ label: '支援繁體中文' });
  await expect(names(page)).toHaveText(['移植遊戲', '繁中電腦']);
  await expect(page).toHaveURL(/\?language=tchinese&platform=PC&platform=NS2$/);
  expect(await kept(page)).toEqual({ platforms: ['PC', 'NS2'], language: 'tchinese' });

  await go(page, 'upcoming.html');
  await expect(page.locator('#languageFilter')).toHaveValue('tchinese');
  await expect(pressed(page)).toHaveText(['PC', 'NS2']);
  await expect(names(page)).toHaveText(['繁中電腦', '移植遊戲']);
  // It is there for its NS2 version, so the card is that version's.
  const card = page.locator('.game-card').nth(1);
  await expect(card.locator('time')).toHaveText('2026/12/08');
  await expect(card.locator('.countdown')).toHaveText('NS2 版 約 8 天後登場');
  await expect(card.locator('.platform-chip.is-released')).toHaveText(['NS2']);
  // Without a platform it is the game's again, out since November on Steam.
  await platform(page, 'PC').click();
  await expect(names(page)).toHaveText(['移植遊戲']);
  await platform(page, 'NS2').click();
  await expect(names(page)).toHaveText(['移植遊戲', '繁中電腦']);
  await expect(page.locator('.game-card').first().locator('time')).toHaveText('2026/11/20');
  await expect(page.locator('.game-card').first().locator('.platform-chip.is-released')).toHaveText(['Steam']);
  await platform(page, 'NS2').click();

  await go(page, 'index.html?month=2026-12&view=calendar');
  await expect(page.locator('#calendarGrid .day-game-name')).toHaveText(['移植遊戲']);
  await expect(count(page)).toHaveText('本月 1 筆發售 / 5 筆發售');
  await page.locator('#calendarGrid a.date-link[href$="2026-12-08"]').click();
  await expect(names(page)).toHaveText(['移植遊戲']);
  await expect(count(page)).toHaveText('1 / 2 款');
  // What is saved is listed whatever is asked elsewhere.
  await page.evaluate(() => { localStorage['game-trend-radar:saved:v1'] = '[77003]'; });
  await go(page, 'saved.html');
  await expect(names(page)).toHaveText(['英文電腦']);
  await expect(page.locator('#platformFilter')).toHaveCount(0);

  await page.goto('stream-planning.html');
  await expect(page.locator('#planTermsLanguage')).toHaveValue('tchinese');
  await expect(page.locator('#planTerms [data-platform][aria-pressed="true"]')).toHaveText(['NS2']);
  await page.locator('#planTermsClear').click();
  await go(page, 'games.html');
  await expect(names(page)).toHaveCount(6);
  await expect(pressed(page)).toHaveCount(0);
});

test('清除篩選 lets go of them everywhere; an address with its own filters this visit only', async ({ page }) => {
  await open(page, 'explore.html', { settings: { language: 'english', platforms: ['PC'], price: '500' } });
  await expect(names(page)).toHaveText(['繁中電腦', '英文電腦']);
  // 更多條件 is for the TAGs; what filters is in sight.
  await expect(page.locator('#tagConditions')).toBeHidden();
  await expect(page.locator('#languageFilter')).toBeVisible();
  await expect(page.locator('#periodSwitch button b')).toHaveText(['2', '1', '3']);
  await go(page, 'released.html?platform=NS&language=schinese');
  await expect(names(page)).toHaveCount(0);
  await expect(page.locator('.empty-state')).toContainText('清除篩選');
  expect(await kept(page)).toEqual({ language: 'english', platforms: ['PC'], price: '500' });
  await go(page, 'released.html');
  await expect(names(page)).toHaveText(['剛上市']);
  await page.locator('#resetFilters').click();
  await expect(names(page)).toHaveText(['剛上市', '移植遊戲']);
  await expect(page).toHaveURL(/released\.html$/);
  expect(await kept(page)).toEqual({ language: '', platforms: [], price: '500' });
});

test('the site search leads to as many games as it says, and what is kept stays', async ({ page }) => {
  await open(page, 'games.html', { settings: { platforms: ['NS2'] } });
  await expect(names(page)).toHaveCount(1);
  await page.locator('#siteHeader input[type="search"]').first().fill('電腦');
  const all = page.locator('.site-search-all');
  await expect(all).toContainText('全部 3 筆');
  await all.click();
  await expect(count(page)).toHaveText('3 / 6 款');
  await expect(pressed(page)).toHaveCount(0);
  await page.locator('#sortSelect').selectOption('name');
  await expect(names(page)).toHaveCount(3);
  await expect(page).toHaveURL(/platform=any/);
  await go(page, 'games.html');
  await expect(pressed(page)).toHaveText(['NS2']);
});

test('a choice made in another tab, or on the page one comes back from, counts here too', async ({ page }) => {
  await open(page, 'games.html');
  const change = (settings: object, event: string) => page.evaluate(([key, value, type]) => { localStorage[key] = value;
    window.dispatchEvent(type === 'storage' ? new StorageEvent(type, { key }) : new PageTransitionEvent(type, { persisted: true })); }, [SETTINGS, JSON.stringify(settings), event] as const);
  await change({ platforms: ['PS5'] }, 'storage');
  await expect(names(page)).toHaveCount(2);
  await expect(pressed(page)).toHaveText(['PS5']);
  await change({ language: 'schinese' }, 'pageshow');
  await expect(names(page)).toHaveText(['簡中電腦']);
  await expect(page.locator('#languageFilter')).toHaveValue('schinese');
  // The address says what this tab was opened, or set, to.
  await platform(page, 'PC').click();
  await change({ language: 'english', platforms: ['NS'] }, 'storage');
  await expect(names(page)).toHaveText(['簡中電腦']);
  // Nothing is drawn again for what stays as it is: the calendar would fade in once more.
  await go(page, 'index.html?month=2026-12&view=calendar');
  const day = page.locator('#calendarGrid .calendar-day').first();
  await day.evaluate(element => { element.dataset.seen = '1'; });
  await change({ language: 'english', platforms: ['NS'], region: 'zh' }, 'pageshow');
  await expect(day).toHaveAttribute('data-seen', '1');
  await change({ language: '', platforms: [] }, 'pageshow');
  await expect(day).not.toHaveAttribute('data-seen', '1');
});

test('on a phone they are in 篩選, each one a chip to take away', async ({ page }) => {
  await open(page, 'upcoming.html', { width: 390, settings: { platforms: ['PC'] } });
  const chips = page.locator('.applied-filters'), sheet = page.getByRole('dialog', { name: '篩選' }), group = sheet.getByRole('group', { name: '平台' });
  await expect(chips.getByRole('button')).toHaveText(['PC']);
  await expect(page.locator('#platformFilter')).toBeHidden();
  await page.locator('.filter-toggle').click();
  await expect(group.getByText('平台')).toBeVisible();
  await expect(group.getByRole('button', { pressed: true })).toHaveText(['PC']);
  for (const button of await group.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(new Set(await group.getByRole('button').evaluateAll(all => all.map(button => button.getBoundingClientRect().top))).size).toBe(1);
  await group.getByRole('button', { name: 'PS5' }).click();
  await sheet.getByLabel('遊戲語言').selectOption('tchinese');
  await expect(sheet.locator('.filter-sheet-count')).toHaveText('未來 45 天・2 / 5 款');
  await sheet.getByRole('button', { name: '完成' }).click();
  await expect(chips.getByRole('button')).toHaveText(['支援繁體中文', 'PC', 'PS5']);
  await chips.getByRole('button', { name: '移除篩選：PC' }).click();
  await expect(names(page)).toHaveText(['移植遊戲']);
  await go(page, 'games.html');
  await expect(chips.getByRole('button')).toHaveText(['支援繁體中文', 'PS5']);
  await page.locator('.filter-toggle').click();
  await sheet.getByRole('button', { name: '清除' }).click();
  await expect(sheet.locator('.filter-sheet-count')).toHaveText('6 款');
  expect(await kept(page)).toEqual({ platforms: [], language: '' });
});

test("a phone's month still opens at today with what is kept, and its earlier days stay folded", async ({ page }) => {
  await open(page, 'index.html', { width: 390, settings: { platforms: ['PC'] } });
  await expect(page.locator('.schedule-earlier').first()).toHaveText('11/1～11/29 已發售 2 款');
  await expect(names(page)).toHaveText(['繁中電腦', '簡中電腦', '英文電腦']);
  await expect(page.locator('.schedule-next')).toHaveText('看 12 月全部 3 款');
  // Words are looked for in the whole month.
  await page.locator('#searchInput').fill('剛上市');
  await expect(names(page)).toHaveText(['剛上市']);
  await expect(page.locator('.schedule-earlier')).toHaveCount(0);
});

test('no list is wider than the screen with them, and a computer has them in one row', async ({ page }) => {
  await open(page, 'upcoming.html', { settings: { language: 'chinese', platforms: ['PC', 'PS5', 'NS2', 'NS'] } });
  const top = (selector: string) => page.locator(selector).evaluate(element => { const { top, height } = element.getBoundingClientRect(); return Math.round(top + height / 2); });
  for (const address of ['upcoming.html', 'games.html', 'explore.html', 'index.html', 'date.html?date=2026-12-08']) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await go(page, address);
    const middle = await top('#platformFilter');
    for (const other of ['#languageFilter', ...(address === 'games.html' ? ['#releaseFilter'] : ['.search-box', '#followersFilter', '#savedFilter'])]) expect(Math.abs(await top(other) - middle), `${address} ${other}`).toBeLessThanOrEqual(2);
    for (const width of [1280, 1024, 801, 800, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await spills(page), `${address} at ${width}`).toBeLessThanOrEqual(0);
    }
  }
});

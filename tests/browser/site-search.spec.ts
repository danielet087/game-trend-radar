import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The header's site search: a field with a dropdown above 1080px, a button and
// a full-screen sheet below. It reads the frozen fixture catalog.
test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
});

async function smallParts(page: Page, scope: string) {
  return page.evaluate(selector => {
    const root = document.querySelector(selector)!;
    const visible = (element: Element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    const small = [...root.querySelectorAll('*')].filter(element =>
      [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim()) && visible(element) &&
      parseFloat(getComputedStyle(element).fontSize) < 12).map(element => element.className);
    const tiny = [...root.querySelectorAll('a[href], button, input')].filter(element => {
      const box = element.getBoundingClientRect();
      return visible(element) && box.width > 0 && (box.width < 24 || box.height < 24);
    }).map(element => element.className);
    return [...small, ...tiny];
  }, scope);
}

test('desktop: 「/」 opens the header search where the page has none, and ↑↓ Enter open a game', async ({ page }) => {
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput');
  await expect(page.locator('.site-search-kbd')).toBeVisible();
  await page.keyboard.press('/');
  await expect(field).toBeFocused();
  await expect(page.locator('.site-search-panel')).toContainText('常見 TAG');
  await field.fill('kingdom');
  const first = page.locator('#site-search-option-0');
  await expect(first).toContainText('王國保衛戰');
  await expect(field).toHaveAttribute('aria-expanded', 'true');
  expect(await field.getAttribute('aria-activedescendant')).toBeNull();
  expect(await smallParts(page, '.site-search-panel')).toEqual([]);
  await field.press('ArrowDown');
  await expect(field).toHaveAttribute('aria-activedescendant', 'site-search-option-0');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  await field.press('Enter');
  await expect(page).toHaveURL(/\/game-4259190\.html$/);

  await page.goto('growth.html');
  await page.locator('#siteSearchInput').focus();
  await expect(page.locator('.site-search-recent-term')).toHaveText(['kingdom']);
  await page.locator('#siteSearchInput').press('ArrowDown');
  await page.locator('#siteSearchInput').press('Delete');
  await expect(page.locator('.site-search-recent-term')).toHaveCount(0);
});

test('desktop: a recent search chosen before the data arrives stays chosen', async ({ page }) => {
  let arrive = () => {};
  const held = new Promise<void>(resolve => { arrive = resolve; });
  await page.addInitScript(() => localStorage.setItem('game-trend-radar:search:recent:v1', JSON.stringify(['kingdom'])));
  await page.route('**/data/catalog.json*', async route => { await held; await route.continue(); });
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput'), first = page.locator('#site-search-option-0');
  await field.focus();
  await field.press('ArrowDown');
  await expect(first).toHaveAttribute('aria-selected', 'true');
  arrive();
  await expect(page.locator('.site-search-panel')).toContainText('常見 TAG');
  await expect(first).toHaveAttribute('aria-selected', 'true');
});

test('desktop: an exact AppID is chosen first, and Enter opens it', async ({ page }) => {
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput');
  await field.fill('2638890');
  await expect(page.locator('#site-search-option-0')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.site-search-appid')).toContainText('2638890');
  await expect(page.locator('.site-search-all')).toContainText('在全部遊戲搜尋「2638890」');
  await field.press('Enter');
  await expect(page).toHaveURL(/\/game-2638890\.html$/);
});

test('desktop: TAGs open TAG 探索, the count is what 全部遊戲 shows, and Esc or the dimmed page close it', async ({ page }) => {
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput');
  await field.fill('開放');
  await expect(page.locator('.site-search-tag-row').first()).toHaveAttribute('href', './explore.html?tag=Open+World&period=all');
  await expect(page.locator('.site-search-all')).toContainText('在全部遊戲看有這些 TAG 的遊戲');
  await field.press('Escape');
  await expect(page.locator('.site-search-panel')).toHaveCount(0);
  await expect(field).toHaveValue('開放');

  await field.fill('王國');
  const all = page.locator('.site-search-all');
  await expect(all).toContainText(/看全部 \d+ 筆/);
  const count = Number((await all.textContent())!.match(/看全部 (\d+) 筆/)![1]);
  await page.mouse.click(640, 700);
  await expect(page.locator('.site-search-panel')).toHaveCount(0);
  await expect(page).toHaveURL(/growth\.html$/);
  await field.focus();
  await all.click();
  await expect(page).toHaveURL(/games\.html\?q=%E7%8E%8B%E5%9C%8B/);
  await expect(page.locator('#searchInput')).toHaveValue('王國');
  await expect(page.locator('#resultCount')).toHaveText(new RegExp(`^${count} / [\\d,]+ 款$`));
});

test('a TAG opens on as many games as the search says, and its page can keep to those to come or those out', async ({ page }) => {
  await page.clock.install({ time: new Date(JSON.parse(readFileSync(resolve('tests/fixtures/site-data/catalog.json'), 'utf8')).generated_at) });
  const side = (name: string) => page.locator('#periodSwitch button', { hasText: name });
  const number = async (name: string) => Number(await side(name).locator('b').textContent());
  await page.goto('growth.html');
  await page.locator('#siteSearchInput').fill('動作');
  const row = page.locator('.site-search-tag-row').first();
  await expect(row.locator('.site-search-name')).toHaveText('動作');
  const count = parseInt((await row.locator('.site-search-count').textContent())!, 10);
  await row.click();
  await expect(page).toHaveURL(/explore\.html\?tag=Action&period=all$/);
  await expect(page.locator('#resultCount')).toHaveText(new RegExp(`^${count} / \\d+ 款$`));
  await expect(side('全部')).toHaveAttribute('aria-pressed', 'true');
  const [ahead, out] = [await number('還沒上市'), await number('已上市')];
  expect([ahead + out, await number('全部')]).toEqual([count, count]);
  expect(Math.min(ahead, out)).toBeGreaterThan(0);
  // The TAGs' own numbers are of the games the switch lists.
  for (const [name, games, address] of [['已上市', out, /[?&]period=past(&|$)/], ['還沒上市', ahead, /\?tag=Action$/]] as const) {
    await side(name).click();
    await expect(side(name)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#periodSwitch [aria-pressed="true"]')).toHaveCount(1);
    await expect(page.locator('#resultCount')).toHaveText(new RegExp(`^${games} / \\d+ 款$`));
    await expect(page.locator('#tagCatalog [data-tag="Action"] small')).toHaveText(String(games));
    await expect(page).toHaveURL(address);
  }
  // A TAG whose games are all out says so, and leads to them.
  await page.goto('explore.html?tag=Horror');
  await expect(page.locator('.empty-state h3')).toHaveText('符合的都已經上市了');
  const past = await number('已上市');
  await page.getByRole('button', { name: `看已上市的 ${past} 款` }).click();
  await expect(side('已上市')).toBeFocused();
  await expect(page.locator('#resultCount')).toHaveText(new RegExp(`^${past} / \\d+ 款$`));
  // From the menu, and on a phone: what is still to come, with the numbers beside the title.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('explore.html');
  await expect(side('還沒上市')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#resultCount')).toHaveText(`${await number('還沒上市')} 款`);
  const [title, control] = [(await page.locator('#pageTitle').boundingBox())!, (await page.locator('#periodSwitch').boundingBox())!];
  expect(control.y).toBeLessThan(title.y + title.height);
  expect(control.x + control.width).toBeLessThanOrEqual(390);
});

test('desktop: punctuation, spaces and initials do not matter, there and in 全部遊戲', async ({ page }) => {
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput'), first = page.locator('#site-search-option-0');
  await field.fill('gta6');
  await expect(first).toContainText('Grand Theft Auto VI');
  await field.fill('starwars galactic racer');
  await expect(first).toContainText('星際大戰：銀河賽車手');
  await expect(first.locator('mark')).toHaveText('STAR WARS: Galactic Racer');
  // No name or TAG has both words: the games that have each of them, which only 全部遊戲 can show.
  await field.fill('恐怖 合作');
  await expect(page.locator('.site-search-note')).toHaveText('沒有名稱裡有「恐怖 合作」的遊戲。');
  const all = page.locator('.site-search-all');
  await expect(all).toContainText(/看全部 \d+ 筆/);
  const count = Number((await all.textContent())!.match(/看全部 (\d+) 筆/)![1]);
  expect(count).toBeGreaterThan(0);
  expect(await smallParts(page, '.site-search-panel')).toEqual([]);
  await field.press('Enter');
  await expect(page).toHaveURL(/games\.html\?q=/);
  await expect(page.locator('#resultCount')).toHaveText(new RegExp(`^${count} / [\\d,]+ 款$`));
  await page.locator('#searchInput').fill('gta6');
  await expect(page.locator('#resultCount')).toHaveText(/^1 \/ /);
  await expect(page.locator('#gamesGrid')).toContainText('Grand Theft Auto VI');
});

test('desktop: nothing found offers TAG 探索, and Enter searches 全部遊戲', async ({ page }) => {
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput');
  await field.fill('silksong');
  await expect(page.locator('.site-search-empty')).toContainText('找不到「silksong」');
  await expect(page.locator('.site-search-empty a')).toHaveText(['去 TAG 探索', '看全部遊戲']);
  await field.press('Enter');
  await expect(page).toHaveURL(/games\.html\?q=silksong/);
  await expect(page.locator('#searchInput')).toHaveValue('silksong');
});

// 實況追蹤 (2026-12-23, the owner): a game only 開台選題 has. Petit Planet was 值得開 while the search said 找不到.
const PETIT = '2110853464', RUN = { schema_version: 2, date: '2026-12-23', now: 1797985926125 };
async function follow(page: Page) {
  const profile = (id: string, name: string) => ({ twitch_game_id: id, igdb_id: Number(id), name, name_zh_tw: null, cover_image_id: null,
    platforms: [{ id: 6, name: 'PC' }, { id: 508, name: 'Nintendo Switch 2' }], releases: [{ platform_id: 6, date: '2026-12-04', precision: 'day' }],
    steam_appids: [], content_withheld: false });
  await page.route('**/data/twitch_profiles.json', route => route.fulfill({ json: { schema_version: 1,
    games: { [PETIT]: profile(PETIT, 'Petit Planet'), 7: profile('7', 'Planet of Kingdoms') } } }));
  await page.route(/data\/twitch_plan\.json/, route => route.fulfill({ json: { ...RUN, snapshot_generated_at: '2026-12-23T00:11:17Z',
    channel: { start: 11, end: 15, viewers: 60 }, previous: null, games: { [PETIT]: {} }, groups: { [PETIT]: { global: 'hot', zh: 'hot' } } } }));
  await page.route(/data\/twitch_plan_slots\.json/, route => route.fulfill({ json: { ...RUN, previous: null, hours: {},
    today: { codes: [['skip', 'quiet'], ['watch', 'low']], games: { [PETIT]: { global: '0', zh: '1' } } } } }));
}

test('desktop: a game only 開台選題 has is found with today\'s label, and Enter opens it', async ({ page }) => {
  await follow(page);
  await page.goto('growth.html');
  const field = page.locator('#siteSearchInput');
  await field.fill('petit planet');
  const first = page.locator('#site-search-option-0');
  await expect(first).toContainText('Petit Planet');
  await expect(first.locator('.site-search-verdict')).toHaveText('值得開');
  await expect(page.locator('.site-search-panel .site-search-heading')).toHaveText(['實況追蹤 · 1 筆相符']);
  // 全部遊戲 has nothing for these words: no link to it, and Enter opens the game.
  await expect(page.locator('.site-search-all')).toHaveCount(0);
  await expect(first).toHaveAttribute('aria-selected', 'true');
  expect(await smallParts(page, '.site-search-panel')).toEqual([]);
  await field.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/game\\.html\\?twitch=${PETIT}$`));

  // Beside listed games it comes after them, before the TAGs, and Enter still means the full list.
  await page.goto('growth.html');
  await field.fill('kingdom');
  await expect(page.locator('.site-search-panel .site-search-heading').nth(1)).toHaveText('實況追蹤 · 1 筆相符');
  const listed = await page.locator('.site-search-section').first().locator('.site-search-game').count();
  await expect(page.locator(`#site-search-option-${listed}`)).toContainText('Planet of Kingdoms');
  await expect(page.locator(`#site-search-option-${listed} .site-search-verdict`)).toHaveText('已停止記錄');
  await field.press('Enter');
  await expect(page).toHaveURL(/games\.html\?q=kingdom$/);
});

test('phones: that label is for 我的台, and the keyboard\'s search opens the game', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('game-trend-radar:my-channel:v1', JSON.stringify({ viewers: 30, start: 20, end: 24 })));
  await follow(page);
  await page.goto('growth.html');
  await page.getByRole('button', { name: '搜尋遊戲、AppID 或 TAG' }).click();
  const field = page.locator('#siteSearchSheetInput');
  await field.fill('petit planet');
  await expect(page.locator('.site-search-sheet .site-search-verdict')).toHaveText('中文區先觀察');
  expect(await smallParts(page, '.site-search-sheet')).toEqual([]);
  await field.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/game\\.html\\?twitch=${PETIT}$`));
});

test('pages with their own search keep 「/」 for it', async ({ page }) => {
  await page.goto('games.html');
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.site-search-kbd')).toHaveCount(0);
  await page.keyboard.press('/');
  await expect(page.locator('#searchInput')).toBeFocused();
  await expect(page.locator('.site-search-panel')).toHaveCount(0);
});

test('phones: the header button opens a full-screen search over the bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('growth.html');
  await expect(page.locator('#siteSearchInput')).toBeHidden();
  const button = page.getByRole('button', { name: '搜尋遊戲、AppID 或 TAG' });
  await button.click();
  const sheet = page.getByRole('dialog', { name: '搜尋' });
  await expect(sheet).toBeVisible();
  await expect(page.locator('#siteSearchSheetInput')).toBeFocused();
  expect(await page.evaluate(() => !!document.elementFromPoint(195, 820)?.closest('.site-search-sheet'))).toBe(true);
  await expect(sheet).toContainText('常見 TAG');
  expect(await smallParts(page, '.site-search-sheet')).toEqual([]);
  await page.locator('#siteSearchSheetInput').fill('王國');
  await expect(sheet.locator('.site-search-game').first()).toContainText('王國保衛戰');
  expect(await smallParts(page, '.site-search-sheet')).toEqual([]);
  await sheet.getByRole('button', { name: '關閉搜尋' }).click();
  await expect(sheet).toBeHidden();
  await expect(button).toBeFocused();

  await button.click();
  await sheet.locator('.site-search-all').click();
  await expect(page).toHaveURL(/games\.html\?q=/);
  await page.goto('growth.html');
  await button.click();
  await expect(sheet.locator('.site-search-recent-term')).toHaveText(['王國']);
  await sheet.getByRole('button', { name: '從最近搜尋移除 王國' }).click();
  await expect(sheet.locator('.site-search-recent-term')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
});

test('the header keeps every item inside its padding from 801px up', async ({ page }) => {
  for (const width of [801, 900, 1080, 1081, 1101, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('growth.html');
    const layout = await page.evaluate(() => {
      const inner = document.querySelector('.header-inner')!;
      const items = [...inner.children].filter(element => element.getBoundingClientRect().width > 0);
      return {
        scroll: document.documentElement.scrollWidth,
        right: Math.max(...items.map(element => element.getBoundingClientRect().right)),
        limit: inner.getBoundingClientRect().right - parseFloat(getComputedStyle(inner).paddingRight),
        field: document.querySelector('.site-search-field')!.getBoundingClientRect().width,
      };
    });
    expect(layout.scroll, `${width}px`).toBeLessThanOrEqual(width);
    expect(layout.right, `${width}px`).toBeLessThanOrEqual(layout.limit + 0.5);
    if (width > 1080) expect(layout.field, `${width}px`).toBeGreaterThanOrEqual(220);
  }
});

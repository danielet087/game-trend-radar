import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// 我的收藏, 2026-10-16 12:00 (Taiwan time). 2026-12-23, the owner: a card of a game that is out says today's 開台選題
// label in place of 已上市, with the region where the two differ; a game known only from Twitch can be saved too.
const NOW = new Date('2026-10-16T04:00:00Z');
const profile = (twitch: string, igdb: number, name: string, releases: object[]) => ({ twitch_game_id: twitch, igdb_id: igdb, name, name_zh_tw: null, cover_image_id: 'co9pfv',
  platforms: [{ id: 6, name: 'PC (Microsoft Windows)' }, { id: 39, name: 'iOS' }], releases, steam_appids: [], content_withheld: false });
const profiles = { schema_version: 1, games: { 7001: profile('7001', 292809, 'Azur Promilia', [{ platform_id: 6, date: '2026-10-08', precision: 'day' }]),
  7002: profile('7002', 421379, 'Moji Blade', [{ platform_id: 39, date: '2027-12-31', precision: 'year' }]) } };
const followed = (...ids: (number | string)[]) => ({ state: 'hidden', ids });
const plan = { schema_version: 2, date: '2026-10-16', now: NOW.getTime() - 1800000, snapshot_generated_at: '2026-10-16T03:15:00Z', computed_at: '2026-10-16T03:20:00Z',
  channel: { viewers: 60, start: 11, end: 15 }, previous: null,
  // 鬼武者, Valheim and 戰錘倖存者 (out on 11/10); Halloween: The Game (3219630) is not followed any more.
  games: { 11: followed(2638890, 'igdb:1'), 12: followed(892970), 13: followed(3669620), 7001: followed('igdb:292809') },
  groups: { 11: { global: 'hot', zh: 'watch' }, 12: { global: 'skip', zh: 'skip' }, 13: { global: 'pre', zh: 'pre' }, 7001: { global: 'trial', zh: 'trial' } } };

async function open(page: Page, path: string, { saved = [] as (number | string)[], width = 1280, hold = null as Promise<void> | null } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.clock.install({ time: NOW });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/twitch_plan.json', async route => { await hold; await route.fulfill({ json: plan }); });
  await page.route('**/data/twitch_profiles.json', route => route.fulfill({ json: profiles }));
  if (saved.length) await page.addInitScript(ids => { localStorage['game-trend-radar:saved:v1'] ??= JSON.stringify(ids); }, saved);
  await page.goto(path);
}
const card = (page: Page, key: number | string) => page.locator(`#gamesGrid .game-card[data-game-key="${key}"]`);

for (const [size, width, place] of [['a computer', 1280, '.countdown'], ['a phone', 390, '.card-countdown']] as const)
  test(`on ${size} a game that is out says today's label in place of 已上市`, async ({ page }) => {
    await open(page, 'saved.html', { saved: [2638890, 892970, 3219630, 3669620], width });
    const state = (key: number) => card(page, key).locator(place);
    await expect(state(2638890)).toHaveText('全球值得開');
    await expect(state(892970)).toHaveText('先不用排');
    // Not followed any more: as before, and never the last label it had. Not out yet: the countdown.
    await expect(state(3219630)).toHaveText('已上市');
    await expect(state(3669620)).toHaveText(width > 620 ? '25 天後登場' : '25 天後');
    // In that page's colors: 可以開 blue, 先不要 gray.
    const colors = await Promise.all([2638890, 892970].map(key => state(key).evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor])));
    expect(colors[0][0]).toBe('rgb(255, 255, 255)');
    expect(new Set(colors.map(pair => pair[1])).size).toBe(2);
    // And in its shape, a pill.
    expect(await state(2638890).evaluate(el => parseFloat(getComputedStyle(el).borderTopLeftRadius) >= el.offsetHeight / 2)).toBe(true);
    // One line as before, and the row no higher than its neighbour.
    const boxes = await Promise.all([2638890, 3219630].map(async key => (await card(page, key).boundingBox())!.height));
    expect(Math.abs(boxes[0] - boxes[1])).toBeLessThanOrEqual(1);
    // One region chosen on another page, then back to this one.
    await page.evaluate(() => { localStorage['game-trend-radar:settings:v1'] = '{"region":"zh"}'; dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await expect(state(2638890)).toHaveText('中文區先觀察');
    await expect(state(892970)).toHaveText('先不用排');
  });

test('the cards come with their labels: 已上市 never turns into one', async ({ page }) => {
  let release = () => {};
  await open(page, 'saved.html', { saved: [2638890], hold: new Promise<void>(done => { release = done; }) });
  await expect(page.locator('#resultCount')).toHaveText('正在讀取遊戲資料…');
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(0);
  release();
  await expect(card(page, 2638890).locator('.countdown')).toHaveText('全球值得開');
});

test('a game known only from Twitch is saved on its page and listed on 我的收藏', async ({ page }) => {
  await open(page, 'game.html?twitch=7001');
  const save = page.locator('[data-game-save]').first();
  await expect(save).toHaveAccessibleName('收藏 Azur Promilia');
  await save.click();
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await expect(save).toHaveText('已收藏');
  expect(await page.evaluate(() => localStorage['game-trend-radar:saved:v1'])).toBe('["igdb:292809"]');
  await page.evaluate(() => { localStorage['game-trend-radar:saved:v1'] = '["igdb:292809","igdb:421379"]'; });
  await page.goto('saved.html');
  const row = card(page, 'igdb:292809');
  await expect(row.locator('.card-title')).toHaveText('Azur Promilia');
  await expect(row.locator('.countdown')).toHaveText('值得試播');
  await expect(row.locator('.card-release-date time')).toHaveText('2026/10/08');
  await expect(row.locator('.platform-chip')).toHaveText(['PC', '手機']);
  // Without a day: last, IGDB's year in place of one, and no 「有 Demo」.
  await expect(page.locator('#gamesGrid .list-group-heading')).toHaveText('日期未定公布確定日期後就排進上面的日期');
  await expect(card(page, 'igdb:421379').locator('.card-release-date time')).toHaveText('預計 2027 年');
  await expect(card(page, 'igdb:421379').locator('.countdown')).toHaveText('日期未定');
  await expect(card(page, 'igdb:421379').locator('.card-demo-lead')).toHaveCount(0);
  await expect(page.locator('#resultCount')).toHaveText('2 款');
  const steam = Object.keys(JSON.parse(readFileSync('tests/fixtures/site-data/catalog.json', 'utf8')).games).length;
  await expect(page.locator('#coverageText')).toHaveText(new RegExp(`^目前收錄 ${steam} 款 Steam 遊戲`)); // They are none of these.
  // Its heart takes it off, and its card opens its page.
  await card(page, 'igdb:421379').locator('[data-save]').click();
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(1);
  await row.locator('a.card-names').click();
  await expect(page).toHaveURL(/game\.html\?twitch=7001$/);
  await expect(page.locator('#gameTitle')).toHaveText('Azur Promilia');
});

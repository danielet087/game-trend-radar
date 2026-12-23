import { test, expect } from '@playwright/test';
import { publishPlans } from './support/plans';

function fixtures() {
  const hours: Record<string, string> = {}, rows: Record<string, any> = {};
  const last = Date.parse('2026-10-22T07:00:00Z');
  for (let n = 0; n < 168; n++) {
    const hour = new Date(last - n * 3600000).toISOString().replace('.000Z', 'Z');
    const generated = new Date(last - n * 3600000 + 600000).toISOString().replace('.000Z', 'Z');
    if (n === 3) continue;
    hours[hour] = generated;
    if (n === 2) continue;
    rows[hour] = { generated_at: generated, viewer_count: n === 0 ? 0 : 1000 + n, streamer_count: 10 + n,
      filtered_audience: { rule: 'followers_gt_1000_viewers_gte_10_v1', min_followers_exclusive: 1000,
        min_viewers_inclusive: 10, followers_max_age_hours: 24, status: n === 1 ? 'partial' : 'complete',
        median_viewer_count: n === 1 ? null : 20, eligible_streamer_count: 2, eligible_viewer_count: 40,
        excluded_low_viewer_count: 0, excluded_low_follower_count: 0, unknown_follower_count: n === 1 ? 2 : 0 } };
  }
  return {
    index: { schema_version: 1, timezone: 'Asia/Taipei', generated_at: hours['2026-10-22T07:00:00Z'], months: { '2026-10': hours },
      games: { '42': { name: 'Test Game: &', display_name: '測試遊戲', archive_eligible: true, months: ['2026-10'], first_hour: Object.keys(rows).at(-1), last_hour: Object.keys(rows)[0] } } },
    chunk: { schema_version: 1, timezone: 'Asia/Taipei', game_id: '42', month: '2026-10', hours: rows },
  };
}
test.beforeEach(async ({ page }) => {
  const data = fixtures();
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: data.index }));
  await page.route('**/data/twitch_series/42/2026-10.json', route => route.fulfill({ json: data.chunk }));
  await publishPlans(page);
});

test('history ranges, range figures, hourly table, export and return filters work together', async ({ page }) => {
  const failures: string[] = [];
  page.on('pageerror', error => failures.push(error.message));
  // metric and resolution chose the folded section's own chart, removed on 2026-12-02.
  await page.goto('twitch-game.html?region=global&game=42&metric=median&resolution=hourly&back=q%3DTest%26sort%3Dviewers');
  await expect(page.locator('#pageTitle')).toHaveText('測試遊戲');
  await page.locator('#moreHistory > summary').click();
  await expect(page.locator('#historyStatus')).toContainText('168 個小時');
  await expect(page).not.toHaveURL(/metric=|resolution=/);
  await expect(page.locator('#historyBack')).toHaveAttribute('href', './stream-planning.html?q=Test&sort=now');
  await expect(page.locator('#moreHistory svg')).toHaveCount(0);
  await expect(page.locator('#historySummary .tw-history-stat').first()).toContainText('1,167');
  await expect(page.locator('#historySummary .tw-history-stat').nth(3)).toContainText('166 / 168');
  await expect(page.locator('.tw-hourly')).not.toHaveAttribute('open', '');
  await page.getByRole('button', { name: '30 天', exact: true }).click();
  await expect(page.locator('#historyStatus')).toContainText('720 個小時');
  await page.getByRole('button', { name: '24 小時', exact: true }).click();
  await expect(page.locator('#historyStatus')).toContainText('24 個小時');
  await page.locator('.tw-hourly > summary').click();
  const partial = page.locator('#historyTableBody tr').nth(1);
  await expect(partial.getByRole('button')).toHaveCount(0);
  await expect(partial.locator('td').nth(3)).toHaveText('—');
  await expect(partial.locator('td').nth(3)).toHaveAttribute('title', /追隨者數待補/);
  await expect(partial.locator('td').nth(4)).toHaveText('已觀測');
  await page.locator('#historyStart').fill('2026-10-21');
  await page.locator('#historyEnd').fill('2026-10-21');
  await page.getByRole('button', { name: '套用日期' }).click();
  await expect(page.locator('#historyRangeLabel')).toContainText('2026/10/21');
  await expect(page).toHaveURL(/range=custom/);
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '下載此區間 CSV' }).click();
  await expect((await download).suggestedFilename()).toBe('twitch-42-2026-10-21-2026-10-21.csv');
  await page.reload();
  await page.locator('#moreHistory > summary').click();
  await expect(page.locator('#historyStart')).toHaveValue('2026-10-21');
  expect(failures).toEqual([]);
});

// 2026-12-23, the owner: 「詳細分析加上回遊戲頁和到 Twitch 的連結」.
test('leads to the game\'s own page, which leads back, and to its category on Twitch', async ({ page }) => {
  const { index } = fixtures(), record: Record<string, unknown> = index.games['42'], own = page.locator('#gamePageLink');
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: index }));
  // Twitch's address takes the category's name, not ours. No list has the game: the simple page of its Twitch data.
  await page.goto('twitch-game.html?game=42');
  await expect(page.locator('#gameTwitchLink')).toHaveAttribute('href', 'https://www.twitch.tv/directory/game/Test%20Game%3A%20%26');
  await expect(page.locator('#verdictPanel')).toBeVisible();
  await expect(own).toHaveAttribute('href', './game.html?twitch=42');
  const { games } = await (await page.request.get('data/catalog.json')).json(), listed = games.find((game: any) => game.followers >= 5000 && !game.twitch_admission);
  record.steam_appids = [String(listed.appid)];
  await page.goto('twitch-game.html?game=42&region=zh&range=24h');
  await expect(own).toHaveAttribute('href', new RegExp(`^\\./game-${listed.appid}\\.html`));
  await own.click();
  await expect(page).toHaveURL(new RegExp(`/game-${listed.appid}\\.html`));
  await page.getByRole('link', { name: '← 返回詳細分析', exact: true }).click();
  await expect(page).toHaveURL(/twitch-game\.html\?game=42&region=zh&range=24h$/);
  await expect(page.locator('#pageTitle')).toHaveText('測試遊戲');
});

test('mobile history fits the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('twitch-game.html?region=global&game=42&range=24h');
  await page.locator('#moreHistory > summary').click();
  await expect(page.locator('#historyContent')).toBeVisible();
  await page.locator('.tw-hourly > summary').click();
  await expect(page.locator('#historyTableBody tr')).toHaveCount(24);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('the hourly table lists the original hours, newest first unless reversed', async ({ page }) => {
  await page.goto('twitch-game.html?game=42');
  await page.locator('#moreHistory > summary').click();
  await page.locator('.tw-hourly > summary').click();
  const first = page.locator('#historyTableBody tr').first();
  await expect(first.locator('td').first()).toContainText('15:00');
  await expect(first.locator('td').nth(1)).toHaveText('0');
  await page.locator('#historyOrder').selectOption('asc');
  await expect(first.locator('td').first()).toContainText('2026/10/15');
  await expect(page.locator('#historyPagination')).toHaveText('第 1 / 7 頁 · 共 168 個時段');
});

test('failed monthly data can be retried without displaying it as zero', async ({ page }) => {
  await page.route('**/data/twitch_series/42/2026-10.json', route => route.fulfill({ status: 503, body: 'Unavailable' }));
  await page.goto('twitch-game.html?region=global&game=42');
  await page.locator('#moreHistory > summary').click();
  await expect(page.locator('#historyStatus')).toContainText('暫時無法取得');
  await expect(page.locator('#gameStatus')).toContainText('重新載入');
  await expect(page.locator('#historyContent')).toBeHidden();
  await expect(page.locator('#historyExport')).toBeDisabled();
  await page.unroute('**/data/twitch_series/42/2026-10.json');
  await page.route('**/data/twitch_series/42/2026-10.json', route => route.fulfill({ json: fixtures().chunk }));
  await page.getByRole('button', { name: '重新載入' }).click();
  await expect(page.locator('#historyContent')).toBeVisible();
  await expect(page.locator('#historyTableBody tr').first().locator('td').nth(1)).toHaveText('0');
});

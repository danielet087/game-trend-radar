import { test, expect } from '@playwright/test';
import { publishPlans } from './support/plans';

const hour = '2026-10-31T00:00:00Z', generated = '2026-10-31T00:10:00Z';
function audience(viewers: number, channels = 2) {
  return { rule: 'followers_gt_1000_viewers_gte_10_v1', min_followers_exclusive: 1000,
    min_viewers_inclusive: 10, followers_max_age_hours: 24, status: 'complete',
    median_viewer_count: channels ? viewers / channels : null, eligible_streamer_count: channels,
    eligible_viewer_count: viewers, excluded_low_viewer_count: 0, excluded_low_follower_count: 0,
    unknown_follower_count: 0 };
}
const row = (id: string, global: number, chinese: number) => ({ game_id: id, game_name: `遊戲 ${id}`,
  viewer_count: global, streamer_count: 4, filtered_audience: audience(global, 4),
  verification: { status: 'new', observed_at: generated },
  audience_regions: { zh: { viewer_count: chinese, streamer_count: 2,
    median_viewer_count: chinese / 2, filtered_audience: audience(chinese) } } });

test.beforeEach(async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/twitch_live.json', route => route.fulfill({ json: {
    schema_version: 2, generated_at: generated, min_viewers: 7000, coverage: { collection_complete: true },
    candidate_games: [row('1', 20000, 300), row('2', 10000, 800), { ...row('3', 9000, 0), audience_regions: undefined }, row('4', 8000, 2000)],
  } }));
  for (const name of ['twitch_tracking', 'twitch_steam_mapping', 'catalog'])
    await page.route(`**/data/${name}.json`, route => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: {
    schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated,
    months: { '2026-10': { [hour]: generated, '2026-10-30T23:00:00Z': '2026-10-30T23:10:00Z' } },
    games: { '1': { name: '遊戲 1', archive_eligible: true, tracking_status: 'active', months: ['2026-10'],
      first_hour: '2026-10-30T23:00:00Z', last_hour: hour, sample_count: 2, peak_viewer_count: 20000,
      audience_regions: { zh: { sample_count: 1, peak_viewer_count: 300 } } } },
  } }));
  await page.route('**/data/twitch_series/1/2026-10.json', route => route.fulfill({ json: {
    schema_version: 1, timezone: 'Asia/Taipei', game_id: '1', month: '2026-10', hours: {
      [hour]: { ...row('1', 20000, 300), generated_at: generated },
      '2026-10-30T23:00:00Z': { generated_at: '2026-10-30T23:10:00Z', viewer_count: 12000, streamer_count: 4 },
    },
  } }));
});

test('the planning list shows the current hour for its region, sorts by it and carries the region to the game page', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-10-31T00:20:00Z'));
  await publishPlans(page);
  await page.goto('stream-planning.html?sort=now&open=none,unknown');
  // 兩區一起看 at first, with the worldwide hour.
  await expect(page.locator('#audienceRegion')).toHaveValue('both');
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
  const now = (id: string) => page.locator(`.tw-plan-card[data-game="${id}"] .tw-plan-now`);
  const order = () => page.locator('.tw-plan-group[data-group="none"] .tw-plan-card')
    .evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.game));
  await expect(now('1')).toHaveText('現在 20,000 人看');
  // The sort says which number stands under the names; without one of these there is none.
  await page.locator('#gameSort').selectOption('streamers');
  await expect(now('1')).toHaveText('現在 4 台在播');
  await page.locator('#gameSort').selectOption('median');
  await expect(now('1')).toHaveText('每台中位數 5,000 人');
  await page.locator('#gameSort').selectOption('advice');
  await expect(now('1')).toHaveCount(0);
  await page.locator('#gameSort').selectOption('now');
  // The games without hourly records keep the current hour's order.
  await expect.poll(order).toEqual(['2', '3', '4']);
  await page.locator('#audienceRegion').selectOption('zh');
  await expect(page).toHaveURL(/region=zh/);
  await expect(now('1')).toHaveText('現在 300 人看');
  await expect(now('3')).toHaveText('現在：未收集中文區');
  await expect.poll(order).toEqual(['4', '2', '3']);
  await page.locator('.tw-plan-card[data-game="1"]').getByRole('link', { name: /詳細分析/ }).click();
  await expect(page.locator('#pageRegion [data-region="zh"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#moreHistory > summary').click();
  await expect(page.locator('#historyTableBody tr').first().locator('td').nth(1)).toHaveText('300');
  await expect(page.locator('#historyTableBody tr').nth(1).locator('td').nth(1)).toHaveText('—');
  await expect(page.locator('#historyTableBody tr').nth(1).locator('td').nth(1)).toHaveAttribute('title', /未收集中文區/);
  const download = page.waitForEvent('download');
  await page.locator('#historyExport').click();
  expect((await download).suggestedFilename()).toContain('-zh-');
  await page.reload(); await expect(page.locator('#pageRegion [data-region="zh"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#historyBack')).toHaveText('← 開台選題');
  await page.locator('#historyBack').click();
  await expect(page).toHaveURL(/stream-planning\.html/);
  await expect(page.locator('#audienceRegion')).toHaveValue('zh');
  await expect(page.locator('#gameSort')).toHaveValue('now');
  expect(errors).toEqual([]);
});

test('archive preserves its query when changing region and uses regional peaks on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('stream-planning.html?view=archive&q=遊戲');
  await expect(page.locator('#archiveRegion')).toHaveValue('global');
  await expect(page.locator('.tw-archive-card')).toContainText('20,000');
  await page.locator('#archiveRegion').selectOption('zh');
  await expect(page.locator('#archiveSearch')).toHaveValue('遊戲');
  await expect(page).toHaveURL(/q=/);
  await expect(page).toHaveURL(/region=zh/);
  await expect(page.locator('.tw-archive-card')).toContainText('300');
  await page.locator('.tw-archive-card').click();
  await expect(page.locator('#pageRegion [data-region="zh"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#historyBack')).toHaveAttribute('href', /region=zh/);
  await page.locator('#historyBack').click();
  await expect(page.locator('#archiveRegion')).toHaveValue('zh');
  await expect(page.locator('#archiveSearch')).toHaveValue('遊戲');
  await expect(page.locator('.tw-archive-card')).toContainText('300');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

test('the game page has one region switch for every section and keeps missing Chinese data blank', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // An older link that compared the regions per block opens on the worldwide view.
  await page.goto('twitch-game.html?game=1&range=24h&summary_region=compare&history_region=compare');
  await expect(page.locator('#pageRegion [data-region="global"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page).not.toHaveURL(/summary_region|history_region/);
  await expect(page.locator('select:is(#summaryRegion,#audienceRegion,#cooldownRegion,#statisticsRegion,#trialRegion)')).toHaveCount(0);
  for (const id of ['moreHistory', 'moreCooldown', 'moreStatistics']) await page.locator(`#${id} > summary`).click();
  await page.locator('.tw-hourly > summary').click();
  const hours = page.locator('#historyTableBody tr');
  await expect(hours.first().locator('td').nth(1)).toHaveText('20,000');
  await expect(page.locator('#cooldownPanels [data-region="global"]')).toHaveCount(1);
  await expect(page.locator('#statisticsPanels [data-region="global"]')).toHaveCount(1);
  await page.locator('#pageRegion [data-region="zh"]').click();
  await expect(hours.first().locator('td').nth(1)).toHaveText('300');
  await expect(hours.nth(1).locator('td').nth(1)).toHaveText('—');
  await expect(hours.nth(1).locator('td').nth(4)).toHaveText('未收集中文區');
  await expect(page.locator('#cooldownPanels [data-region="zh"]')).toHaveCount(1);
  await expect(page.locator('#statisticsPanels [data-region="zh"]')).toHaveCount(1);
  const download = page.waitForEvent('download'); await page.locator('#historyExport').click();
  expect((await download).suggestedFilename()).toContain('-zh-');
  await page.reload();
  await expect(page.locator('#pageRegion [data-region="zh"]')).toHaveAttribute('aria-pressed', 'true');
  const duplicates = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map(el => el.id);
    return ids.filter((id, i) => ids.indexOf(id) !== i);
  });
  expect(duplicates).toEqual([]);
  expect(errors).toEqual([]);
});

test('the planning list and the archive keep separate region choices', async ({ page }) => {
  await publishPlans(page);
  await page.goto('stream-planning.html?region=zh');
  await expect(page.locator('#audienceRegion')).toHaveValue('zh');
  await page.locator('#archiveTab').click();
  await expect(page.locator('#archiveRegion')).toHaveValue('global');
  await page.locator('#archiveRegion').selectOption('compare');
  await expect(page.locator('.tw-archive-card')).toContainText('20,000');
  await expect(page.locator('.tw-archive-card')).toContainText('300');
  await page.locator('#planCurrentTab').click();
  await expect(page).not.toHaveURL(/view=archive/);
  await expect(page.locator('#audienceRegion')).toHaveValue('zh');
  await page.locator('#archiveTab').click();
  await expect(page.locator('#archiveRegion')).toHaveValue('compare');
  await page.goBack();
  await expect(page.locator('#planCurrent')).toBeVisible();
  await expect(page.locator('#audienceRegion')).toHaveValue('zh');
});

test('the region chosen on the list opens the next visit and 詳細分析; an address that names one comes first', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-10-31T00:20:00Z'));
  await publishPlans(page);
  const region = page.locator('#audienceRegion'), here = page.locator('#pageRegion [aria-pressed="true"]');
  await page.goto('stream-planning.html');
  await expect(region).toHaveValue('both');
  await region.selectOption('zh');
  await page.goto('stream-planning.html');
  await expect(region).toHaveValue('zh');
  // 詳細分析 from a page that names no region. A look at the other one there is for that game, and a reload keeps it.
  await page.goto('twitch-game.html?game=1');
  await expect(here).toHaveText('中文區');
  await page.locator('#pageRegion [data-region="global"]').click();
  await page.reload();
  await expect(here).toHaveText('全球');
  // A link with both regions shows both, there and back, and changes nothing here.
  await page.goto('stream-planning.html?region=both&open=none,unknown');
  await expect(region).toHaveValue('both');
  await page.locator('#gameSort').selectOption('viewers');
  await expect(page).toHaveURL(/region=both/);
  await page.locator('.tw-plan-card[data-game="1"]').getByRole('link', { name: /詳細分析/ }).click();
  await page.locator('#historyBack').click();
  await expect(page).toHaveURL(/stream-planning\.html\?.*region=both/);
  await expect(page.locator('html')).toHaveAttribute('data-content-ready', '1');
  await expect(region).toHaveValue('both');
  await page.goto('stream-planning.html');
  await expect(region).toHaveValue('zh');
  await region.selectOption('both');
  await expect(page).not.toHaveURL(/region=/);
  await page.goto('stream-planning.html');
  await expect(page.locator('html')).toHaveAttribute('data-content-ready', '1');
  await expect(region).toHaveValue('both');
});

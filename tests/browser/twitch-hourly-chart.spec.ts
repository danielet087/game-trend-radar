import { test, expect } from '@playwright/test';
import { publishPlans } from './support/plans';

// Ten whole Taipei days (09/29–10/08) of a game still recorded, busier later in each day.
function fixtures() {
  const start = Date.parse('2026-09-28T16:00:00Z');
  const months: Record<string, Record<string, string>> = {}, chunks: Record<string, any> = {};
  for (let n = 0; n < 240; n++) {
    const at = start + n * 3600000, hour = new Date(at).toISOString().replace('.000Z', 'Z');
    const generated = new Date(at + 600000).toISOString().replace('.000Z', 'Z');
    const month = new Date(at + 8 * 3600000).toISOString().slice(0, 7);
    (months[month] ||= {})[hour] = generated;
    chunks[month] ||= { schema_version: 1, timezone: 'Asia/Taipei', game_id: '42', month, hours: {} };
    chunks[month].hours[hour] = { generated_at: generated, viewer_count: 2000 + (n % 24) * 100, streamer_count: 40 };
  }
  const iso = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z');
  return { chunks, index: { schema_version: 1, timezone: 'Asia/Taipei', generated_at: iso(start + 239 * 3600000 + 600000), months,
    games: { '42': { name: '每小時測試遊戲', archive_eligible: true, tracking_status: 'active',
      release_reference: { date: '2026-09-23', source: 'Steam 台灣商店', precision: 'day' },
      first_hour: iso(start), last_hour: iso(start + 239 * 3600000), months: Object.keys(months) } } } };
}

test('the daily card switches to raw hours: a week by default, a day with dots, 30 days as bars', async ({ page }) => {
  const data = fixtures();
  await page.clock.setFixedTime(new Date('2026-10-09T00:00:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: data.index }));
  for (const [month, chunk] of Object.entries(data.chunks))
    await page.route(`**/data/twitch_series/42/${month}.json`, route => route.fulfill({ json: chunk }));
  await publishPlans(page);
  await page.goto('twitch-game.html?game=42');
  const panel = page.locator('#dailyPanel');
  await expect(panel.locator('.tw-daily-line')).toHaveCount(1);
  await expect(panel.getByRole('button', { name: '每天', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // No sentence under the daily chart either (the owner, 16:08); the latest day is in the tiles.
  await expect(panel.locator('.tw-game-caption')).toHaveCount(0);

  await panel.getByRole('button', { name: '每小時', exact: true }).click();
  await expect(panel.locator('h2')).toHaveText('每小時有多少人在看');
  // The verdict card beside it keeps 我的台's line right under the verdicts, however tall the chart gets.
  const regions = await page.locator('#verdictPanel .tw-verdict-regions').boundingBox();
  const setting = await page.locator('#verdictPanel .tw-fit-setting').boundingBox();
  expect(setting!.y - (regions!.y + regions!.height)).toBeLessThanOrEqual(16);
  await expect(panel.locator('.tw-hourly-chart')).toHaveAttribute('data-span', 'week');
  await expect(panel.locator('.tw-daily-range')).toHaveText('10/02（五）～10/08（四）');
  await expect(panel.getByRole('button', { name: '下一週' })).toBeDisabled();
  // No sentence under the raw hours (the owner: too long); the chart and its hover carry the numbers.
  await expect(panel.locator('.tw-game-caption')).toHaveCount(0);

  await panel.getByRole('button', { name: '1 天', exact: true }).click();
  await expect(panel.locator('.tw-daily-range')).toHaveText('10/08（四）');
  await expect(panel.locator('.tw-hourly-dot')).toHaveCount(24);
  await expect(panel.locator('.tw-daily-slot')).toHaveCount(1);
  await expect(panel.locator('.tw-hourly-chart')).toHaveAttribute('aria-label', '每小時有多少人在看：最多是 10/08（四）23:00 4,300 人');
  await panel.getByRole('button', { name: '前一天' }).click();
  await expect(panel.locator('.tw-daily-range')).toHaveText('10/07（三）');
  await expect(panel.getByRole('button', { name: '前一天' })).toBeFocused();
  const zone = panel.locator('.tw-daily-zone');
  const box = await zone.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await expect(panel.locator('.tw-daily-tip')).toContainText('人在看・40 台在播');

  await panel.getByRole('button', { name: '1 個月', exact: true }).click();
  await expect(panel.locator('.tw-hourly-chart')).toHaveAttribute('data-span', 'month');
  await expect(panel.locator('.tw-daily-range')).toHaveText('09/08～10/07');
  await expect(panel.locator('.tw-daily-band')).toHaveCount(9);
  await expect(panel.getByRole('button', { name: '前一個月' })).toBeDisabled();
  await panel.getByRole('button', { name: '下一個月' }).click();
  await expect(panel.locator('.tw-daily-band')).toHaveCount(10);

  await page.locator('#pageRegion').getByRole('button', { name: '中文區' }).click();
  await expect(panel.locator('h2')).toHaveText('每小時有多少人在看');
  await panel.getByRole('button', { name: '每天', exact: true }).click();
  await expect(panel.locator('.tw-hourly-chart')).toHaveCount(0);
  await expect(panel.locator('.tw-game-caption')).toHaveCount(0);
});

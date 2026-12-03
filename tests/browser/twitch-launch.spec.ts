import { test, expect, type Page } from '@playwright/test';

// Two launches released 2026-11-08 01:00 (Taiwan) and watched until 11-11 12:00:
// a small game that keeps 250 viewers on its third day, and a dark horse whose
// third day doubles its first.
const release = Date.parse('2026-11-08T01:00:00+08:00'), HOUR = 3600000;
const stamp = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z');
const games = {
  '1': { name: '小遊戲', appid: 99001, daily: [400, 300, 250, 240], channels: 6 },
  '2': { name: '黑馬遊戲', appid: 99002, daily: [4000, 6000, 9000, 9500], channels: 40 },
};

async function mockLaunches(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-11T12:00:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const indexHours: Record<string, string> = {}, chunks: Record<string, Record<string, object>> = { '1': {}, '2': {} };
  for (let at = release - 2 * HOUR; at <= Date.parse('2026-11-11T11:00:00+08:00'); at += HOUR) {
    const hour = stamp(at), generated_at = stamp(at + 600000), day = Math.floor((at - release) / (24 * HOUR));
    indexHours[hour] = generated_at;
    for (const [id, game] of Object.entries(games)) {
      if (day < 0) continue;
      chunks[id][hour] = { generated_at, viewer_count: game.daily[day], streamer_count: game.channels + day * 10,
        audience_regions: { zh: { viewer_count: 20, streamer_count: 1 } } };
    }
  }
  const generated = '2026-11-11T03:15:00Z';
  await page.route('**/data/twitch_live.json', route => route.fulfill({ json: {
    schema_version: 2, generated_at: generated, min_viewers: 7000, coverage: { collection_complete: true },
    // The live list only carries games above its 7,000-viewer bar; the hourly series decides the labels.
    candidate_games: Object.entries(games).map(([id, game]) => ({ game_id: id, game_name: game.name,
      viewer_count: 20000 - Number(id), streamer_count: game.channels, verification: { status: 'new', observed_at: generated } })),
  } }));
  for (const name of ['twitch_tracking', 'twitch_steam_mapping'])
    await page.route(`**/data/${name}.json`, route => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/data/catalog.json', route => route.fulfill({ json: {
    version: 3, generated_at: generated, count: 2, games: Object.values(games).map(game => ({ appid: game.appid, name: game.name,
      followers: 1000, release_start: '2026-11-08', release_time_utc: '2026-11-07T17:00:00Z' })),
  } }));
  for (const game of Object.values(games))
    await page.route(`**/data/games/${game.appid}.json`, route => route.fulfill({ json: {
      appid: game.appid, name: game.name, release_start: '2026-11-08', release_time_utc: '2026-11-07T17:00:00Z' } }));
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: {
    schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated, months: { '2026-11': indexHours },
    games: Object.fromEntries(Object.entries(games).map(([id, game]) => [id, { name: game.name, archive_eligible: true,
      tracking_status: 'active', months: ['2026-11'], first_hour: stamp(release), last_hour: '2026-11-11T03:00:00Z',
      sample_count: Object.keys(chunks[id]).length, peak_viewer_count: Math.max(...game.daily),
      release_reference: { date: '2026-11-08', precision: 'day', source: 'Steam 台灣商店', steam_appid: String(game.appid) } }])),
  } }));
  for (const id of Object.keys(games)) {
    await page.route(`**/data/twitch_series/${id}/2026-11-heat.json`, route => route.fulfill({ status: 404, body: '{}' }));
    await page.route(`**/data/twitch_series/${id}/2026-11.json`, route => route.fulfill({ json: {
      schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month: '2026-11', hours: chunks[id] } }));
  }
}

test('the planning list marks a small game worth a trial and a popular dark horse', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockLaunches(page);
  // Only the two Twitch launches; the fixture's Steam games have no hourly records.
  await page.goto('stream-planning.html');
  const small = page.locator('.tw-plan-card[data-game="1"]');
  await expect(small).toHaveAttribute('data-group', 'trial');
  // Twenty Chinese viewers on one channel in its first week: 中文區 says 先觀察 (FIRST_WEEK), so the two regions differ.
  await expect(small).toHaveAttribute('data-split', 'true');
  const global = small.locator('.tw-plan-region[data-region="global"]');
  await expect(global.locator('.tw-verdict-chip')).toHaveText('值得試播');
  // The advice in the chip, the state and why behind it on hover (the owner, 2026-12-01 22:28).
  await expect(small.locator('.tw-plan-region[data-region="zh"] .tw-verdict-chip')).toHaveText('先觀察');
  await expect(small.locator('.tw-plan-region[data-region="zh"] .tw-chip-tip')).toHaveText('有人播但人不多：上市一週內、全球值得試播；最近 24 小時最多 1 台、最高 20 人。');
  // Under six days of records: the busiest hour instead of the three-day trend.
  await expect(small.locator('.tw-plan-tile[data-region="global"] .tw-plan-trend')).toHaveText(/^最高 [\d,]+ 人$/);
  await expect(page.locator('.tw-plan-trend', { hasText: '還不能比較' })).toHaveCount(0);
  // A card gives the conclusion only: no sentences.
  await expect(page.locator('.tw-plan-card p')).toHaveCount(0);
  // A dark horse past 3,000 a day is worth streaming; the label rides along.
  const horse = page.locator('.tw-plan-card[data-game="2"]');
  await expect(horse).toHaveAttribute('data-group', 'hot');
  // Twenty Chinese viewers an hour: the Chinese region is still open.
  await expect(horse.locator('.tw-plan-tag')).toHaveText(['比同期撐得久', '黑馬候選', '中文區還沒什麼人播']);
  await page.locator('#planInfoButton').click();
  await page.locator('#planInfo .tw-info-more summary').click();
  await expect(page.locator('#streamLaunchRule')).toContainText('首 24 小時有 300 人、最近一天有 200 人以上');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});

test('the game page explains the trial advice and the dark-horse label', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockLaunches(page);
  await page.goto('twitch-game.html?game=1');
  const global = page.locator('#verdictPanel .tw-verdict-region[data-region="global"]');
  await expect(global.locator('.tw-verdict-chip')).toHaveText('值得試播');
  await expect(global.locator('strong')).toHaveText('值得試播一場');
  await expect(global.locator('p')).toHaveText('首日過關，到第 3 天觀眾還留著。');
  // 中文區 in the first week: 先觀察, as on the list.
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="zh"] .tw-verdict-chip')).toHaveText('先觀察');
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="zh"] strong')).toHaveText('有人播但人不多');
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="zh"] p')).toHaveText('上市一週內、全球值得試播；最近 24 小時最多 1 台、最高 20 人。');
  await expect(page.locator('#verdictPanel .tw-split-chip')).toHaveText('兩區建議不同');
  await page.locator('#verdictPanel .tw-info').click();
  await page.locator('#verdictInfo .tw-info-more summary').click();
  await expect(page.locator('#verdictInfo .tw-info-more')).toContainText('兩關都過的 24 款');
  await page.goto('twitch-game.html?game=2');
  await expect(page.locator('#nextPanel .tw-next-line')).toHaveText(['黑馬候選：上市第 3 天（48～72 小時）是首日的 2.3 倍，一般遊戲這時只剩約 34%。開台數 40→60。']);
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="global"] .tw-verdict-chip')).toHaveText('值得開');
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="global"] strong')).toHaveText('還很熱');
  expect(errors).toEqual([]);
});

test('the game page forecasts days 7-9 from the first 48 hours; the planning list leaves it there', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockLaunches(page);
  // Forty past launches whose days 7-9 were 1% to 40% of their first hours.
  const ratios = Array.from({ length: 40 }, (_, i) => (i + 1) / 100);
  await page.route('**/data/twitch-launch-curves.json', route => route.fulfill({ json: {
    schema_version: 2, generated_at: '2026-11-11T03:00:00Z', genres: { Action: '動作' }, games: {},
    forecast: { trained_through: '2026-11-10T16:00:00Z', launches: 40, checkpoints: { 24: ratios, 48: ratios },
      backtest: { 48: { launches: 30, median_miss: 2.8, within_range: 0.66, thresholds: {
        100: { reached: 15, likely: 16, likely_reached: 12 }, 1000: { reached: 6, likely: 7, likely_reached: 6 },
        3000: { reached: 3, likely: 2, likely_reached: 2 } } } },
      // Days 13-15: half of days 7-9's ratios.
      later: { from: 288, to: 360, launches: 40, checkpoints: { 24: ratios.map(ratio => ratio / 2), 48: ratios.map(ratio => ratio / 2) },
        backtest: { 48: { launches: 25, median_miss: 3.14, within_range: 0.7, thresholds: {} } } } },
  } }));
  const curveReads: string[] = [];
  page.on('request', request => { if (request.url().includes('twitch-launch-curves')) curveReads.push(request.url()); });
  await page.goto('stream-planning.html');
  await expect(page.locator('.tw-plan-card[data-game="2"]')).toHaveAttribute('data-group', 'hot');
  // The card gives the conclusion; the forecast is in 詳細分析, so the list does not read the model.
  await expect(page.locator('.tw-plan-card').filter({ hasText: '預估' })).toHaveCount(0);
  await expect(page.locator('#planInfoDetail')).toContainText('第 7～9 天預估這些細節在「詳細分析」');
  expect(curveReads).toEqual([]);
  await page.goto('twitch-game.html?game=2');
  // Seen from today (11/11). 全球: its latest whole day (under six days of records), then days 7-9
  // (from 11/14) and 13-15 (from 11/20) against it, the box's only percentage. 中文區: no forecast,
  // and no rising or falling before three days can be set against three.
  const forecast = page.locator('#nextPanel .tw-forecast');
  await expect(forecast).toHaveCount(1);
  await expect(forecast.locator('.tw-forecast-region')).toHaveText(['全球', '中文區']);
  const world = forecast.locator('.tw-forecast-group[data-region="global"]'), chinese = forecast.locator('.tw-forecast-group[data-region="zh"]');
  await expect(world.locator('.tw-forecast-row dt')).toHaveText(['最近一天11/10平常時段', '3 天後11/14～11/16', '9 天後11/20～11/22']);
  await expect(world.locator('.tw-forecast-row strong')).toHaveText(['約 9,000 人', /^比最近一天少 \d+%，約剩 1,000 人$/, /^比最近一天少 \d+%，約剩 510 人$/]);
  await expect(world.locator('.tw-forecast-change')).toHaveText([/^少 \d+%$/, /^少 \d+%$/]);
  await expect(world.locator('.tw-forecast-range')).toHaveText(['八成在 250～1,800 人', '八成在 120～900 人']);
  await expect(chinese.locator('.tw-forecast-row dt')).toHaveText(['最近一晚11/10人多時段']);
  await expect(chinese.locator('.tw-forecast-row strong')).toHaveText(['約 20 人']);
  await expect(chinese.locator('.tw-forecast-before')).toHaveText('還沒有前後各 3 晚可以比');
  // No box title, no backtest sentence (the owner, 2026-12-01 16:46), no probability bars, and no
  // percentage against the first day: the same-period line is in words (17:40).
  await expect(page.locator('#nextPanel .tw-forecast-title')).toHaveCount(0);
  await expect(forecast).not.toContainText('回測');
  await expect(page.locator('#nextPanel .tw-next-peer')).not.toContainText('%');
  await expect(page.locator('#nextPanel .tw-forecast-bar')).toHaveCount(0);
  // The same box whichever region the page shows.
  await page.locator('#pageRegion [data-region="zh"]').click();
  await expect(page.locator('#nextPanel .tw-forecast-region')).toHaveText(['全球', '中文區']);
  await page.locator('#pageRegion [data-region="global"]').click();
  await page.locator('#nextPanel .tw-info').click();
  await page.locator('#nextInfo .tw-info-more summary').click();
  await expect(page.locator('#nextInfo .tw-info-more')).toContainText('落在中間八成範圍內的 66%');
  await expect(page.locator('#nextInfo .tw-info-more')).toContainText('首 48 小時版 30 款');
  await expect(page.locator('#nextInfo .tw-info-more')).not.toContainText('機率');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});

import { test, expect, type Page } from '@playwright/test';

// Seen at 2026-12-02 20:40 (Taiwan), like Hela：鼠鼠奇旅 that evening: game 1
// launched on Steam at 12/01 18:00 after days of 0 (followed before its
// release), so its first 24 hours are over but its first whole Taipei day
// (12/02) is not. Game 2 launches on 12/04; nobody streamed it until 19:00.
// The owner, 2026-12-02 21:26: 滿一天前的過渡期要有資訊判斷熱度趨勢.
const HOUR = 3600000;
const stamp = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z');
const at = (day: string, time: string) => Date.parse(`2026-${day}T${time}:00+08:00`);
type Hour = [viewers: number, channels: number, zhViewers: number, zhChannels: number];
const launch: Hour[] = [
  [22, 2, 0, 0], [142, 11, 0, 0], [1004, 26, 17, 1], [6064, 44, 4233, 4], [5656, 45, 3710, 6], [2716, 43, 160, 5],
  [4928, 55, 228, 6], [4099, 79, 180, 5], [2984, 90, 217, 6], [2404, 111, 337, 2], [2133, 121, 0, 0], [4424, 115, 0, 0],
  [3201, 87, 0, 0], [3622, 57, 0, 0], [2875, 62, 0, 0], [724, 70, 0, 0], [985, 69, 0, 0], [1027, 61, 0, 0], [608, 56, 0, 0],
  [606, 45, 0, 0], [501, 35, 0, 0], [81, 19, 0, 0], [118, 18, 0, 0], [255, 24, 0, 0], [177, 22, 0, 0], [391, 29, 23, 4], [286, 28, 35, 5],
];
const first = at('11-28', '00:00'), launchAt = at('12-01', '18:00'), last = at('12-02', '20:00');
const hours = (id: string, at: number): Hour => {
  if (id === '1') return at >= launchAt ? launch[(at - launchAt) / HOUR] : [0, 0, 0, 0];
  return at === last - HOUR ? [3930, 37, 0, 0] : at === last ? [4472, 37, 0, 0] : [0, 0, 0, 0];
};
const games = {
  '1': { name: '鼠鼠新作', reference: { date: '2026-12-01', precision: 'day', source: 'Steam 台灣商店', steam_appid: '99201' } },
  '2': { name: '重製新作', reference: { date: '2026-12-04', precision: 'day', source: 'IGDB' } },
};

async function mock(page: Page) {
  await page.clock.setFixedTime(new Date('2026-12-02T20:40:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const indexHours: Record<string, Record<string, string>> = { '2026-11': {}, '2026-12': {} };
  const chunks: Record<string, Record<string, Record<string, object>>> = { '1': { '2026-11': {}, '2026-12': {} }, '2': { '2026-11': {}, '2026-12': {} } };
  for (let hour = first; hour <= last; hour += HOUR) {
    const month = new Date(hour + 8 * HOUR).toISOString().slice(0, 7);
    indexHours[month][stamp(hour)] = stamp(hour + 17 * 60000);
    for (const id of Object.keys(games)) {
      const [viewers, channels, zhViewers, zhChannels] = hours(id, hour);
      chunks[id][month][stamp(hour)] = { generated_at: stamp(hour + 17 * 60000), viewer_count: viewers, streamer_count: channels,
        largest_stream_viewer_count: Math.ceil(viewers / 3),
        audience_regions: { zh: { viewer_count: zhViewers, streamer_count: zhChannels, measurement_source: 'helix_language_filter',
          largest_stream_viewer_count: Math.ceil(zhViewers / 2) } } };
    }
  }
  const generated = '2026-12-02T12:17:00Z';
  await page.route('**/data/twitch_live.json', route => route.fulfill({ json: {
    schema_version: 2, generated_at: generated, min_viewers: 7000, coverage: { collection_complete: true },
    candidate_games: Object.entries(games).map(([id, game]) => ({ game_id: id, game_name: game.name,
      viewer_count: 20000 - Number(id), streamer_count: 200, verification: { status: 'new', observed_at: generated } })),
  } }));
  for (const name of ['twitch_tracking', 'twitch_steam_mapping', 'twitch-launch-curves'])
    await page.route(`**/data/${name}.json`, route => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/data/catalog.json', route => route.fulfill({ json: {
    version: 3, generated_at: generated, count: 1, games: [{ appid: 99201, name: '鼠鼠新作', followers: 1000,
      release_start: '2026-12-01', release_time_utc: '2026-12-01T10:00:00Z' }] } }));
  await page.route('**/data/games/99201.json', route => route.fulfill({ json: {
    appid: 99201, name: '鼠鼠新作', release_start: '2026-12-01', release_time_utc: '2026-12-01T10:00:00Z' } }));
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: {
    schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated, months: indexHours,
    games: Object.fromEntries(Object.entries(games).map(([id, game]) => [id, { name: game.name, archive_eligible: true,
      tracking_status: 'active', months: ['2026-11', '2026-12'], first_hour: stamp(first), last_hour: stamp(last),
      sample_count: (last - first) / HOUR + 1, peak_viewer_count: id === '1' ? 6064 : 4472, release_reference: game.reference }])),
  } }));
  for (const id of Object.keys(games)) for (const month of ['2026-11', '2026-12']) {
    await page.route(`**/data/twitch_series/${id}/${month}-heat.json`, route => route.fulfill({ status: 404, body: '{}' }));
    await page.route(`**/data/twitch_series/${id}/${month}.json`, route => route.fulfill({ json: {
      schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month, hours: chunks[id][month] } }));
  }
}

test('after the first 24 hours the card keeps the hours since the launch until its first whole day', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mock(page);
  await page.goto('stream-planning.html');
  const card = page.locator('.tw-plan-card[data-game="1"]');
  await expect(card).toHaveAttribute('data-group', 'trial');
  // Not 每天 0 持平 (the launch day counted its 18 hours before the launch, the days before it were 0).
  const global = card.locator('.tw-plan-tile[data-region="global"]');
  await expect(global.locator('.tw-plan-tile-label')).toHaveText('全球・上市 27 小時');
  await expect(global.locator('strong')).toHaveText('290');
  await expect(global.locator('.tw-plan-trend')).toHaveText('28 台在播');
  // 中文區's launch night (18:00 to 08:00) was whole by morning: its night, not the hours since the launch.
  const chinese = card.locator('.tw-plan-tile[data-region="zh"]');
  await expect(chinese.locator('.tw-plan-tile-label')).toHaveText('中文區・每晚');
  await expect(chinese.locator('strong')).toHaveText('230');
  await expect(chinese.locator('.tw-plan-trend')).toHaveText('最高 4,200 人');
  await expect(card.locator('.tw-spark')).toHaveCount(2);
  // One hot Chinese night alone is 先觀察 (the owner, 2026-12-02 22:34: 這遊戲中文區 為何是推薦?). Its advice differs from
  // the worldwide 值得試播, so the card shows both, each with its reason on hover (the owner, 2026-12-03 13:41: 「分開」;
  // until then one 值得試播 chip stood for both, as they share a group). The worldwide one ends with which way the hours go.
  await expect(card).toHaveAttribute('data-split', 'true');
  await expect(card.locator('.tw-plan-region[data-region="global"] .tw-verdict-chip')).toHaveText('值得試播');
  const chip = card.locator('.tw-plan-region[data-region="zh"] .tw-verdict-chip');
  await expect(chip).toHaveText('先觀察');
  await chip.hover();
  await expect(card.locator('.tw-plan-region[data-region="zh"] .tw-chip-tip')).toBeVisible();
  await expect(card.locator('.tw-plan-region[data-region="global"] .tw-chip-tip')).toHaveText(
    '第 3 天後再確認：首日過了第一關，第 3 天還有人看就值得試播。人數下滑中：上市 27 小時，最近 4 小時 255 → 177 → 391 → 286 人，現在 28 台在播。');
  await expect(card.locator('.tw-plan-region[data-region="zh"] .tw-chip-tip')).toHaveText(
    '只熱了一晚：昨晚 21:00～03:00 有 7 小時過 100 人，最高 4,233 人；今晚到現在還沒有一小時過 100 人（最近一小時 35 人）。今晚到 4 小時過 100 人就值得開。');
  expect(errors).toEqual([]);
});

test('the game page shows the hours since the launch and draws 48 hours until two whole days since it', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mock(page);
  await page.goto('twitch-game.html?game=1');
  const global = page.locator('#verdictPanel .tw-verdict-region[data-region="global"]');
  await expect(global.locator('.tw-verdict-chip')).toHaveText('值得試播');
  await expect(global.locator('strong')).toHaveText('第 3 天後再確認');
  await expect(global.locator('p')).toContainText('人數下滑中：上市 27 小時，最近 4 小時 255 → 177 → 391 → 286 人');
  const tile = page.locator('#verdictPanel .tw-verdict-tile').first();
  await expect(tile.locator('dt')).toHaveText('全球・上市 27 小時');
  await expect(tile.locator('strong')).toHaveText('286 人');
  await expect(tile.locator('dd span')).toHaveText('28 台在播');
  // The days before the launch are not drawn as a row of 0: the last 48 hours, from the first hour anyone streamed.
  await expect(page.locator('#dailyPanel h2')).toHaveText('上市後每小時有多少人在看');
  await expect(page.locator('#dailyPanel .tw-daily-chart')).toHaveAttribute('aria-label', /12\/01 21:00 高峰 6,064 人/);
  const chinese = page.locator('#verdictPanel .tw-verdict-region[data-region="zh"]');
  await expect(chinese.locator('.tw-verdict-chip')).toHaveText('先觀察');
  await expect(chinese.locator('strong')).toHaveText('只熱了一晚');
  await expect(chinese.locator('p')).toHaveText('昨晚 21:00～03:00 有 7 小時過 100 人，最高 4,233 人；今晚到現在還沒有一小時過 100 人（最近一小時 35 人）。今晚到 4 小時過 100 人就值得開。');
  await page.getByRole('button', { name: '中文區', exact: true }).first().click();
  await expect(tile.locator('dt')).toHaveText('昨晚（12/01）中文區');
  await expect(tile.locator('strong')).toHaveText('約 230 人');
  await expect(tile.locator('dd span')).toHaveText('就是目前的高峰');
  expect(errors).toEqual([]);
});

test('before its launch a game streamed only today shows its latest hour, not a day of 0', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mock(page);
  await page.goto('twitch-game.html?game=2');
  // The list's 快上市 conclusion here too: 3,930 and 4,472 viewers on 37 channels.
  const global = page.locator('#verdictPanel .tw-verdict-region[data-region="global"]');
  await expect(global.locator('.tw-verdict-chip')).toHaveText('值得試播');
  await expect(global.locator('strong')).toHaveText('上市前就很多台在播');
  const tile = page.locator('#verdictPanel .tw-verdict-tile').first();
  await expect(tile.locator('dt')).toHaveText('全球・最近一小時');
  await expect(tile.locator('strong')).toHaveText('4,472 人');
  await expect(tile.locator('dd span')).toHaveText('37 台在播');
  await expect(page.locator('#dailyPanel h2')).toHaveText('每小時有多少人在看');
  await expect(page.locator('#dailyPanel .tw-daily-chart')).toHaveAttribute('aria-label', /高峰 4,472 人/);
  // Nobody in the Chinese region: the day as before.
  await page.getByRole('button', { name: '中文區', exact: true }).first().click();
  await expect(tile.locator('dt')).toHaveText('昨晚（12/01）中文區');
  expect(errors).toEqual([]);
});

import { test, expect, type Page } from '@playwright/test';
import { publishPlans } from './support/plans';

// Two launches released 2026-11-08 01:00 (Taiwan) and watched until 11-11 12:00:
// a small game that keeps 250 viewers on its third day, and a dark horse whose
// third day doubles its first.
const release = Date.parse('2026-11-08T01:00:00+08:00'), HOUR = 3600000;
const stamp = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z');
const launches = {
  '1': { name: '小遊戲', appid: 99001, daily: [400, 300, 250, 240], channels: 6 },
  '2': { name: '黑馬遊戲', appid: 99002, daily: [4000, 6000, 9000, 9500], channels: 40 },
};

type Launch = { name: string, appid: number, daily: number[], channels: number };
async function mockLaunches(page: Page, games: Record<string, Launch> = launches) {
  await page.clock.setFixedTime(new Date('2026-11-11T12:00:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const indexHours: Record<string, string> = {}, chunks: Record<string, Record<string, object>> = Object.fromEntries(Object.keys(games).map(id => [id, {}]));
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
    version: 3, generated_at: generated, count: Object.keys(games).length, games: Object.values(games).map(game => ({ appid: game.appid, name: game.name,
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
  await publishPlans(page);
  await page.goto('stream-planning.html');
  const small = page.locator('.tw-plan-card[data-game="1"]');
  await expect(small).toHaveAttribute('data-group', 'trial');
  const global = small.locator('.tw-plan-region[data-region="global"]'), chinese = small.locator('.tw-plan-region[data-region="zh"]');
  await expect(global.locator('.tw-verdict-chip')).toHaveText('值得試播');
  await expect(global.locator('.tw-plan-why')).toHaveText('有人看，但只靠幾台在撐');
  // Twenty Chinese viewers on one channel in its first week: 先觀察.
  await expect(chinese.locator('.tw-verdict-chip')).toHaveText('先觀察');
  await expect(chinese.locator('.tw-plan-why')).toHaveText('剛上市，中文區有人播，但人不多');
  // Fewer than six slots since the launch: nothing to compare with.
  await expect(small.locator('.tw-plan-region[data-region="global"] .tw-plan-trend')).toHaveText('還不能比較');
  // A card gives the conclusion only: no sentences, but for the one a 黑馬 label keeps closed in its ⓘ.
  await expect(page.locator('.tw-plan-card p:visible')).toHaveCount(0);
  // A dark horse on many channels is worth streaming; the label rides along.
  const horse = page.locator('.tw-plan-card[data-game="2"]');
  await expect(horse).toHaveAttribute('data-group', 'hot');
  await expect(horse.locator('.tw-plan-tag')).toHaveText(['黑馬候選']);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});

// 2026-12-23, the owner: a 黑馬 label says why in its ⓘ (「想知道在滑鼠上去hover看」, a tap on a phone),
// also when it took off with another platform. Game 2 comes to PS5 at 11/09 00:00, 23 hours after Steam;
// game 3 is small and on few channels, so 黑馬候選 is its region's own label.
async function mockHorses(page: Page) {
  await mockLaunches(page, { ...launches, '3': { name: '小黑馬', appid: 99003, daily: [400, 600, 900, 950], channels: 6 } });
  await page.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: { schema_version: 1, games: [{ id: 'igdb:99002', igdb_id: 99002,
    websites: [{ url: 'https://store.steampowered.com/app/99002' }],
    releases: [{ date: '2026-11-09', platform: 'PS5', precision: 'day', region: 'taiwan', source: 'official_registry', date_basis: 'taiwan_official_calendar_day',
      source_date: '2026-11-09', source_timestamp: null, source_region: 'taiwan', time_zone: 'Asia/Taipei', timestamp_taipei_date: null,
      timezone_status: 'taiwan_official_date', taiwan_release_confirmed: true, official_source_name: 'PlayStation Store 台灣', official_verified_at: '2026-11-07T16:00:00Z',
      official_source_url: 'https://store.playstation.com/zh-hant-tw/product/JP0106-PPSA25406_00-APP052554D424C45',
      official_product_id: 'JP0106-PPSA25406_00-APP052554D424C45', official_concept_id: null, official_release_time_utc: '2026-11-08T16:00:00Z' }] }] } }));
  await publishPlans(page);
}
const WHY = ['11/09 PS5 也開賣後變多', '第 3 天是首日 2.3 倍，開台 40→60'];

test('a 黑馬 label says why to a mouse over it and to the keyboard, and the game page writes it out', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockHorses(page);
  await page.goto('stream-planning.html');
  const card = page.locator('.tw-plan-card[data-game="2"]'), label = card.getByRole('button', { name: '黑馬候選：為什麼' }), note = card.locator('.tw-plan-horse .tw-info-note');
  await expect(card.locator('.tw-plan-tag')).toHaveText(['黑馬候選']);
  await expect(note).toBeHidden();
  await label.hover();
  await expect(note).toBeVisible();
  await expect(note.locator('p')).toHaveText(WHY);
  // A click changes nothing while the mouse is there, and the note lies over the links without being in their way.
  await label.click();
  await expect(note).toBeVisible();
  const link = card.getByRole('link', { name: /^詳細分析/ }), under = (await link.boundingBox())!, over = (await note.boundingBox())!;
  const x = under.x + under.width / 2, y = under.y + under.height / 2;
  expect([over.x < x, x < over.x + over.width, over.y < y, y < over.y + over.height]).toEqual([true, true, true, true]);
  expect(await link.evaluate((element, point) => element.contains(document.elementFromPoint(point.x, point.y)), { x, y })).toBe(true);
  await page.mouse.move(x, y);
  await expect(note).toBeHidden();
  await label.focus();
  await page.keyboard.press('Enter');
  await expect(label).toHaveAttribute('aria-expanded', 'true');
  await expect(note).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(note).toBeHidden();
  await expect(label).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(note).toBeHidden();
  // The region's own label has the ⓘ, and the name no second one. No other platform: only the numbers.
  const small = page.locator('.tw-plan-card[data-game="3"]'), own = small.locator('.tw-plan-region[data-region="global"] .tw-plan-who');
  await expect(small).toHaveAttribute('data-group', 'horse');
  await expect(small.locator('.tw-plan-tag')).toHaveCount(0);
  await own.getByRole('button', { name: '黑馬候選：為什麼' }).hover();
  await expect(own.locator('.tw-info-note')).toBeVisible();
  await expect(own.locator('p')).toHaveText(['第 3 天是首日 2.3 倍，開台 6→26']);
  await expect(page.locator('.tw-plan-card[data-game="1"] .tw-plan-horse')).toHaveCount(0);
  // Beside 中文區 alone the numbers say they are worldwide.
  await page.locator('#audienceRegion').selectOption('zh');
  await expect(card.locator('.tw-plan-horse p')).toHaveText([WHY[0], `全球${WHY[1]}`]);
  await page.goto('twitch-game.html?game=2');
  await expect(page.locator('#nextPanel .tw-next-line')).toHaveText(['黑馬候選：上市第 3 天（48～72 小時）是首日的 2.3 倍，一般新作這時已經少很多。開台數 40→60。11/09 PS5 也開賣後變多。']);
  expect(errors).toEqual([]);
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  test('a tap on the 黑馬 label opens why, and a tap elsewhere closes it', async ({ page }) => {
    await mockHorses(page);
    await page.goto('stream-planning.html');
    for (const [id, lines] of [['2', WHY], ['3', ['第 3 天是首日 2.3 倍，開台 6→26']]] as const) {
      const card = page.locator(`.tw-plan-card[data-game="${id}"]`), label = card.getByRole('button', { name: '黑馬候選：為什麼' }), note = card.locator('.tw-plan-horse .tw-info-note');
      await label.scrollIntoViewIfNeeded();
      expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(note).toBeHidden();
      await label.tap();
      await expect(note).toBeVisible();
      await expect(note.locator('p')).toHaveText([...lines]);
      const box = (await note.boundingBox())!;
      expect([box.x >= 0, box.x + box.width <= 360]).toEqual([true, true]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await card.locator('h3').tap();
      await expect(note).toBeHidden();
    }
    // One at a time.
    const labels = page.getByRole('button', { name: '黑馬候選：為什麼' });
    await labels.first().tap();
    await labels.last().tap();
    await expect(page.locator('.tw-plan-horse .tw-info-note:visible')).toHaveCount(1);
  });
});

test('the game page explains the trial advice and the dark-horse label', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockLaunches(page);
  await publishPlans(page);
  await page.goto('twitch-game.html?game=1');
  const global = page.locator('#verdictPanel .tw-verdict-region[data-region="global"]');
  await expect(global.locator('.tw-verdict-chip')).toHaveText('值得試播');
  await expect(global.locator('strong')).toHaveText('可以先試一場');
  await expect(global.locator('.tw-fit-checks span')).toHaveText(['約 300 人在看', '你大約排第 1', '只有 16 台在播', '最近 3 天都有人看']);
  // 中文區 in the first week: 先觀察, as on the list.
  const chinese = page.locator('#verdictPanel .tw-verdict-region[data-region="zh"]');
  await expect(chinese.locator('.tw-verdict-chip')).toHaveText('先觀察');
  await expect(chinese.locator('p')).toHaveText('剛上市，中文區有人播，但人不多');
  await page.goto('twitch-game.html?game=2');
  await expect(page.locator('#nextPanel .tw-next-line')).toHaveText(['黑馬候選：上市第 3 天（48～72 小時）是首日的 2.3 倍，一般新作這時已經少很多。開台數 40→60。']);
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="global"] .tw-verdict-chip')).toHaveText('值得開');
  await expect(page.locator('#verdictPanel .tw-verdict-region[data-region="global"] strong')).toHaveText('你的時段適合開');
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
  page.on('request', request => { if (/twitch-launch-curves|twitch_curves/.test(request.url())) curveReads.push(request.url()); });
  await publishPlans(page);
  await page.goto('stream-planning.html');
  await expect(page.locator('.tw-plan-card[data-game="2"]')).toHaveAttribute('data-group', 'hot');
  // The card gives the conclusion; the forecast is in 詳細分析, so the list does not read the model.
  await expect(page.locator('.tw-plan-card').filter({ hasText: '預估' })).toHaveCount(0);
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
  // How the forecast did before, without the rules' numbers (the owner, 2026-12-22: 網頁只寫理由和結果).
  await expect(page.locator('#nextInfo')).toContainText('拿 30 款已經知道結果的新作回頭檢查：實際跟預估差距的中位數是 2.8 倍，66% 落在八成範圍裡。');
  await expect(page.locator('#nextInfo')).not.toContainText('完整判斷方式');
  await expect(page.locator('#nextInfo')).not.toContainText('機率');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});

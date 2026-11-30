import { test, expect, type Page } from '@playwright/test';

// 開台選題's decision aids on 2026-11-30 13:30 (Taiwan): 我的台 and each
// card's place, 比昨天, 上市前就有人在播 with Steam Advance Access, and the
// Chinese tags. Hourly records run from 11-20.
const HOUR = 3600000;
const stamp = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z');
const taipei = (text: string) => Date.parse(`${text}+08:00`);
const START = taipei('2026-11-20T00:00:00'), END = taipei('2026-11-30T13:00:00');
const generated = '2026-11-30T05:15:00Z';
const zhRow = (viewer_count: number, streamer_count: number, extra = {}) => ({ viewer_count, streamer_count, measurement_source: 'helix_language_filter', ...extra });

// Each game's hour, or null before its records start.
const games: Record<string, { name: string, appid: number, release: string, from?: number, row: (at: number) => object }> = {
  // Popular: 6,000 viewers on 300 channels, 3,500 from 11-27 when a big launch came; 60 viewers
  // places eighth worldwide and fifth in Chinese.
  '1': { name: '主力遊戲', appid: 77001, release: '2026-11-20', row: at => ({ viewer_count: at < taipei('2026-11-27T00:00:00') ? 6000 : 3500, streamer_count: 300,
    streamer_counts_above_viewers: [20, 12, 7, 4], audience_regions: { zh: zhRow(4200, 30, { streamer_counts_above_viewers: [9, 6, 4, 2] }) } }) },
  // A small launch: 400 on its first day, 150 on 11-28 and 300 again on 11-29, nobody in Chinese.
  '2': { name: '試播小遊戲', appid: 77002, release: '2026-11-24', from: taipei('2026-11-24T00:00:00'), row: at => ({
    viewer_count: [400, 300, 300, 250, 150][Math.floor((at - taipei('2026-11-24T00:00:00')) / (24 * HOUR))] ?? 300, streamer_count: 10,
    streamer_counts_above_viewers: [3, 2, 1, 0], audience_regions: { zh: zhRow(0, 0, { streamer_counts_above_viewers: [0, 0, 0, 0] }) } }) },
  // 9,000 viewers on 100 channels, 25 of them above 60; in Chinese one channel carried 11-29.
  '3': { name: '一台撐場', appid: 77003, release: '2026-11-10', row: at => {
    const heat = at >= taipei('2026-11-29T18:00:00') && at < taipei('2026-11-30T00:00:00');
    return { viewer_count: 9000, streamer_count: 100, streamer_counts_above_viewers: [40, 30, 25, 15],
      audience_regions: { zh: zhRow(heat ? 120 : 10, heat ? 2 : 1, { largest_stream_viewer_count: heat ? 110 : 9 }) } };
  } },
  // Followed before its 12/03 release: streamed from today, 10,589 viewers on 259 channels at 02:00.
  '10': { name: '上市前大作', appid: 88010, release: '2026-12-03', from: taipei('2026-11-25T02:00:00'), row: at => {
    const live = at >= taipei('2026-11-30T00:00:00'), peak = at === taipei('2026-11-30T02:00:00');
    return { viewer_count: !live ? 0 : peak ? 10589 : 1000, streamer_count: !live ? 0 : peak ? 259 : 50,
      audience_regions: { zh: at === taipei('2026-11-30T03:00:00') ? zhRow(26, 5) : zhRow(0, 0) } };
  } },
  // Followed before its 12/10 release, not streamed yet; its deluxe edition plays from 12/07.
  '11': { name: '高級版先玩', appid: 88011, release: '2026-12-10', from: taipei('2026-11-25T02:00:00'),
    row: () => ({ viewer_count: 0, streamer_count: 0, audience_regions: { zh: zhRow(0, 0) } }) },
};
const upcoming = { '10': '2026-12-03T10:00:00Z', '11': '2026-12-10T01:00:00Z' } as Record<string, string>;

async function mockPlanning(page: Page) {
  await page.clock.setFixedTime(new Date('2026-11-30T13:30:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const index: Record<string, string> = {}, chunks: Record<string, Record<string, object>> = {};
  for (let at = START; at <= END; at += HOUR) {
    index[stamp(at)] = stamp(at + 600000);
    for (const [id, game] of Object.entries(games)) {
      if (at < (game.from ?? START)) continue;
      (chunks[id] ||= {})[stamp(at)] = { generated_at: stamp(at + 600000), ...game.row(at) };
    }
  }
  const candidate = (id: string, viewer_count: number, extra = {}) => ({ game_id: id, game_name: games[id]?.name ?? '新進遊戲', viewer_count,
    streamer_count: 30, verification: { status: 'new', observed_at: generated },
    ...(games[id] ? { steam_matches: [{ steam_appid: games[id].appid, display_name: games[id].name }] } : {}), ...extra });
  await page.route('**/data/twitch_live.json', route => route.fulfill({ json: {
    schema_version: 2, generated_at: generated, min_viewers: 7000, coverage: { collection_complete: true },
    candidate_games: [candidate('1', 8000), candidate('2', 7500), candidate('3', 9000, { largest_stream_viewer_count: 7200 }), candidate('4', 7200)],
    tracked_games: [
      { game_id: '10', game_name: 'Big Before Launch', viewer_count: 1081, streamer_count: 59, largest_stream_viewer_count: 233 },
      { game_id: '11', game_name: 'Deluxe Early', viewer_count: 0, streamer_count: 0 },
    ],
  } }));
  const source = (release_at: string) => ({ status: 'active', first_seen_at: '2026-11-19T10:00:00Z', release_at,
    expires_at: new Date(Date.parse(release_at) + 30 * 24 * HOUR).toISOString().replace('.000Z', 'Z') });
  await page.route('**/data/twitch_tracking.json', route => route.fulfill({ json: { schema_version: 1, updated_at: generated,
    games: Object.fromEntries(Object.entries(upcoming).map(([id, release]) => [id, { status: 'active',
      tracking_sources: { [`steam:${games[id].appid}`]: source(release) },
      steam_matches: [{ steam_appid: String(games[id].appid), display_name: games[id].name }] }])) } }));
  await page.route('**/data/twitch_steam_mapping.json', route => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/data/catalog.json', route => route.fulfill({ json: { version: 3, generated_at: generated,
    count: Object.keys(games).length, games: Object.entries(games).map(([id, game]) => ({ appid: game.appid, name: game.name, followers: 1000,
      release_start: game.release, ...(upcoming[id] ? { release_time_utc: upcoming[id] } : {}) })) } }));
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: { schema_version: 1, checked_at: generated, currency: 'TWD', country: 'TW',
    games: {
      '88010': { checked_at: generated, advance_access: { starts_at: '2026-11-30T16:00:00Z', editions: ['上市前大作 豪華版'] } },
      '88011': { checked_at: generated, advance_access: { starts_at: '2026-12-07T01:00:00Z', editions: ['高級版先玩 數位豪華版 with Pre-purchase Bonus'] } },
    } } }));
  // Yesterday's list as it closed: two games still here and one whose tracking ended.
  const closing = '2026-11-29T15:18:00Z';
  await page.route('**/data/twitch_history_close/2026-11-29.json', route => route.fulfill({ json: {
    schema_version: 1, date: '2026-11-29', timezone: 'Asia/Taipei', hours: { '2026-11-29T15:00:00Z': { generated_at: closing, min_viewers: 7000,
      games: [candidate('1', 8000), candidate('2', 7500), candidate('3', 9000), { ...candidate('5', 7100), game_name: '退場遊戲' }]
        .map(game => ({ ...game, verification: { status: 'new', observed_at: closing } })) } } } }));
  const record = (id: string) => {
    const game = games[id], first = game.from ?? START;
    return { name: game.name, display_name: game.name, archive_eligible: true, tracking_status: 'active', months: ['2026-11'],
      first_hour: stamp(first), last_hour: stamp(END), sample_count: (END - first) / HOUR + 1,
      release_reference: { date: game.release, precision: 'day', source: 'Steam 台灣商店', steam_appid: String(game.appid) },
      ...(id === '10' ? { first_live_hour: '2026-11-29T16:00:00Z' } : {}) };
  };
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json: {
    schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated, months: { '2026-11': index },
    games: { ...Object.fromEntries(Object.keys(games).map(id => [id, record(id)])),
      '5': { name: '退場遊戲', archive_eligible: true, tracking_status: 'ended', months: ['2026-11'], first_hour: stamp(START),
        last_hour: '2026-11-29T10:00:00Z', sample_count: 200 },
      // A launch with a three-million-viewer hour on 11-28, not in today's list.
      '20': { name: '超大作', display_name: '超大作', archive_eligible: true, tracking_status: 'ended', months: [], peak_viewer_count: 3000000,
        release_reference: { date: '2026-11-28', precision: 'day', source: 'Steam 台灣商店' } } },
  } }));
  for (const id of Object.keys(games)) {
    await page.route(`**/data/twitch_series/${id}/2026-11-heat.json`, route => route.fulfill({ json: {
      schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month: '2026-11', projection: 'stream_heat_v2', hours: chunks[id] } }));
    await page.route(`**/data/twitch_series/${id}/2026-11.json`, route => route.fulfill({ json: {
      schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month: '2026-11', hours: chunks[id] } }));
  }
}

test('each card ranks 我的台 in its slot, the list can put the best places first, and the game page shares the setting', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  await expect(page.locator('#streamPlanStatus')).toContainText('趨勢算到 11/29');
  const main = page.locator('.tw-plan-card[data-game="1"]'), small = page.locator('.tw-plan-card[data-game="2"]');
  const big = page.locator('.tw-plan-card[data-game="3"]');
  await expect(page.locator('#planChannelViewers')).toHaveValue('60');
  await expect(main.locator('.tw-plan-rank-lead')).toHaveText('你開的話');
  await expect(main.locator('.tw-plan-rank-chip')).toHaveText(['全球 第 8 名・這段約 6,000 人在看', '中文區 第 5 名・這段約 4,200 人在看']);
  await expect(main.locator('.tw-plan-rank-chip').first()).toHaveAttribute('data-kind', 'seen');
  await expect(small.locator('.tw-plan-rank-chip')).toHaveText(['全球 第 2 名・這段約 300 人在看', '中文區 第 1 名・這段幾乎沒人看']);
  await expect(big.locator('.tw-plan-rank-chip')).toHaveText(['全球 第 26 名・前面 25 台比你多人']);
  // The busier game first by advice; the place first with 我開的話排得前面.
  const hot = page.locator('.tw-plan-group[data-group="hot"] .tw-plan-card');
  await expect(hot).toHaveCount(2);
  await expect(hot.first()).toHaveAttribute('data-game', '3');
  await page.locator('#gameSort').selectOption('mine');
  await expect(page).toHaveURL(/sort=mine/);
  await expect(hot.first()).toHaveAttribute('data-game', '1');
  await expect(page.locator('.tw-plan-group[data-group="hot"] .tw-plan-group-rule')).toHaveText('到過全球每天 3,000 人，還沒退燒・你排得進前 10 名的排前面');
  // Another setting moves every place and stays in this browser.
  await page.locator('#planChannelViewers').selectOption('100');
  await expect(main.locator('.tw-plan-rank-chip').first()).toHaveText('全球 第 5 名・這段約 6,000 人在看');
  await expect(small.locator('.tw-plan-rank-chip').first()).toHaveText('全球 第 1 名・這段約 300 人在看');
  await page.reload();
  await expect(page.locator('#planChannelViewers')).toHaveValue('100');
  await expect(main.locator('.tw-plan-rank-chip').first()).toHaveText('全球 第 5 名・這段約 6,000 人在看');
  // The game page's 什麼時候開 uses it, and its change comes back.
  await main.getByRole('link', { name: '詳細分析（主力遊戲）', exact: true }).click();
  await expect(page.locator('#slotViewers')).toHaveValue('100');
  // The big launch's days are shaded on the daily chart, and its caption says why it fell.
  await expect(page.locator('#dailyPanel .tw-daily-event')).toHaveCount(1);
  await expect(page.locator('#dailyPanel .tw-daily-event-label')).toHaveText('超大作 上市');
  await expect(page.locator('#dailyPanel .tw-game-caption')).toContainText('11/28～11/30 是 超大作 上市那幾天，其他遊戲一般少兩到五成，這段的下滑不一定是退燒。');
  // The name sits over the plot, inside the chart.
  const [band, label, axis] = await Promise.all(['.tw-daily-event', '.tw-daily-event-label', '.tw-daily-axis']
    .map(selector => page.locator(`#dailyPanel ${selector}`).first().boundingBox()));
  expect(label!.y + label!.height).toBeLessThanOrEqual(band!.y + 1);
  expect(label!.x).toBeGreaterThanOrEqual(axis!.x - 1);
  expect(label!.x + label!.width).toBeLessThanOrEqual(axis!.x + axis!.width + 1);
  await page.locator('#slotViewers').selectOption('30');
  await page.locator('#historyBack').click();
  await expect(page.locator('#planChannelViewers')).toHaveValue('30');
  await expect(main.locator('.tw-plan-rank-chip').first()).toHaveText('全球 第 21 名・前面 20 台比你多人');
  // On a phone the setting is one line that opens its fields.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#planChannelSummary')).toHaveText('平常 30 人・11:00～15:00');
  await expect(page.locator('#planChannelStart')).toBeHidden();
  await page.locator('#planChannelToggle').click();
  await page.locator('#planChannelStart').selectOption('20');
  await page.locator('#planChannelEnd').selectOption('2');
  await expect(page.locator('#planChannelSummary')).toHaveText('平常 30 人・20:00～02:00');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  expect(errors).toEqual([]);
});

test('比昨天 lists what moved since yesterday, opens the cards and folds for the day', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  const box = page.locator('#planChanges');
  await expect(box).toBeVisible();
  await expect(page.locator('#planChangesRange')).toHaveText('趨勢算到 11/29，跟昨天看到的（算到 11/28）比');
  const lines = box.locator('.tw-plan-change');
  await expect(lines.locator('.tw-plan-change-badge')).toHaveText(['值得試播 +1', '上市前有人播 +1', '新加入 1 款', '不再列出 1 款']);
  await expect(lines.locator('.tw-plan-change-text')).toHaveText(['試播小遊戲：先不用排 → 值得試播（全球）', '上市前大作：還沒上市，最近 3 天開始有人實況',
    '新進遊戲', '退場遊戲：追蹤滿 30 天，歷史資料庫還查得到']);
  // A name opens its card, wherever its group folds.
  await lines.nth(0).getByRole('button', { name: '看卡片 ↓' }).click();
  await expect(page.locator('.tw-plan-card[data-game="2"]')).toBeFocused();
  await lines.nth(2).getByRole('button', { name: '新進遊戲' }).click();
  await expect(page.locator('.tw-plan-card[data-game="4"]')).toBeFocused();
  // Folded, it stays folded today.
  await page.locator('#planChangesFold').click();
  await expect(page.locator('#planChangesBody')).toBeHidden();
  await expect(page.locator('#planChangesRange')).toHaveText('4 項變化');
  await page.reload();
  await expect(page.locator('#planChangesFold')).toHaveText('展開');
  await expect(page.locator('#planChangesBody')).toBeHidden();
  await page.locator('#planChangesFold').click();
  await expect(lines).toHaveCount(4);
  // On a phone three lines show until 看全部.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(lines.nth(3)).toBeHidden();
  await page.locator('#planChangesMore').click();
  await expect(lines.nth(3)).toBeVisible();
  await lines.nth(3).getByRole('button', { name: '去歷史資料庫' }).click();
  await expect(page.locator('#archiveTab')).toHaveAttribute('aria-selected', 'true');
  await expect(box).toBeHidden();
  // A past date has no 比昨天.
  await page.goto('stream-planning.html?stream_date=2026-11-29');
  await expect(page.locator('#streamPlanStatus')).toContainText('的觀測');
  await expect(box).toBeHidden();
  expect(errors).toEqual([]);
});

test('上市前就有人在播 lists the games streamed before their release, with the editions that play early', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  const group = page.locator('.tw-plan-group[data-group="pre"]');
  await expect(page.locator('.tw-plan-group').first()).toHaveAttribute('data-group', 'pre');
  await expect(group.locator('.tw-plan-group-rule')).toHaveText('還沒上市，最近 3 天已經有人實況：試玩版、搶先體驗、高級版提前玩或媒體試玩');
  const card = group.locator('.tw-plan-card');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('data-game', '10');
  await expect(card.locator('h3')).toHaveText('上市前大作');
  await expect(card.locator('.tw-plan-meta')).toHaveText('12/03 上市・還有 3 天・11/30 起有人播');
  await expect(card.locator('.tw-plan-early')).toHaveText('買豪華版：12/01 00:00 起可以先玩');
  await expect(card.locator('.tw-plan-now')).toHaveText('現在 1,081 人看・59 台在播・每台中位數 —（待新條件收集）');
  await expect(card.locator('.tw-plan-tag')).toHaveText(['很多台在播']);
  await expect(card.locator('.tw-plan-tile[data-region="global"]')).toContainText('全球・最近 3 天最高1.1 萬那小時 259 台在播');
  await expect(card.locator('.tw-plan-tile[data-region="zh"]')).toContainText('中文區・最近 3 天最高26最多 5 台');
  // Nobody streams the other game yet; its edition that plays early is in the group's note.
  await expect(page.locator('.tw-plan-card[data-game="11"]')).toHaveCount(0);
  await expect(group.locator('.tw-plan-group-note')).toHaveText('還沒人播、但買高級版能先玩：高級版先玩 數位豪華版 12/07 09:00 起（12/10 上市）。資料來自 Steam 商店的「提前玩」（Advance Access），主機版沒有這項。');
  // 全部追蹤 and the chip count it; Steam 近期上市 does not hold it before the release.
  await expect(page.locator('#verdictFilters [data-group="pre"] .tw-plan-chip-count')).toHaveText('1');
  await expect(page.locator('#planSources [data-source="signals"] .tw-plan-source-count')).toHaveText('5');
  await page.locator('#planSources [data-source="steam_recent"]').click();
  await expect(group).toHaveCount(0);
  await page.locator('#planSources [data-source="signals"]').click();
  await page.locator('#verdictFilters [data-group="pre"]').click();
  await expect(page).toHaveURL(/group=pre/);
  await expect(page.locator('.tw-plan-group')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('the Chinese tags and the share of the biggest channel', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  // Worth a trial worldwide, nobody in Chinese for three days.
  const small = page.locator('.tw-plan-card[data-game="2"] .tw-plan-tag');
  // Out for four days when the big launch came, and falling: that launch is named too.
  await expect(small).toHaveText(['比同齡撐得久', '中文區還沒什麼人播', '超大作 上市那幾天']);
  await expect(small.nth(1)).toHaveAttribute('data-tone', 'open');
  // Chinese heat on 11-29, nine in ten of its viewers on one channel.
  const big = page.locator('.tw-plan-card[data-game="3"]');
  await expect(big.locator('.tw-plan-tag')).toHaveText(['中文區多半是一台在播']);
  await expect(big.locator('.tw-plan-tag')).toHaveAttribute('data-tone', 'warn');
  await expect(big.locator('.tw-plan-now')).toHaveText(/・最大一台占 80%$/);
  await expect(page.locator('.tw-plan-card[data-game="1"] .tw-plan-now')).not.toContainText('最大一台');
  // A fall over the last three days, which include a big launch's.
  const main = page.locator('.tw-plan-card[data-game="1"]');
  await expect(main.locator('.tw-plan-tag')).toHaveText(['比同齡撐得久', '超大作 上市那幾天']);
  await expect(main.locator('.tw-plan-tag').last()).toHaveAttribute('data-tone', 'event');
  await expect(main.locator('.tw-plan-tile[data-region="global"] .tw-plan-trend')).toHaveText('↓ 比前 3 天少 42%・多半是被 超大作 拉走');
  await page.locator('#planInfoButton').click();
  await expect(page.locator('#planInfoTags')).toContainText('最近 3 天中文台沒有一個小時到 50 人');
  await expect(page.locator('#planInfoChannel')).toContainText('遊戲頁「什麼時候開」也用同一組');
  expect(errors).toEqual([]);
});

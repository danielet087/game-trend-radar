import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { publishPlans, published } from './support/plans';

// 開台選題's decision aids on 2026-11-30 13:30 (Taiwan): 我的台 and each
// card's place, the marks since yesterday's list, 提前試玩 with Steam Advance
// Access, the Chinese tags and the list the hourly deploy publishes. Hourly
// records run from 11-20.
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
  '11': { name: '豪華版遊戲', appid: 88011, release: '2026-12-10', from: taipei('2026-11-25T02:00:00'),
    row: () => ({ viewer_count: 0, streamer_count: 0, audience_regions: { zh: zhRow(0, 0) } }) },
};
const upcoming = { '10': '2026-12-03T10:00:00Z', '11': '2026-12-10T01:00:00Z' } as Record<string, string>;

// The data files of the list (paths under data/), for the routes and for the
// hourly deploy's published list (scripts/build_twitch_plan.mjs).
function planningFiles(): Record<string, unknown> {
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
  const source = (release_at: string) => ({ status: 'active', first_seen_at: '2026-11-19T10:00:00Z', release_at,
    expires_at: new Date(Date.parse(release_at) + 30 * 24 * HOUR).toISOString().replace('.000Z', 'Z') });
  // Yesterday's list as it closed: two games still here and one whose tracking ended.
  const closing = '2026-11-29T15:18:00Z';
  const record = (id: string) => {
    const game = games[id], first = game.from ?? START;
    return { name: game.name, display_name: game.name, archive_eligible: true, tracking_status: 'active', months: ['2026-11'],
      first_hour: stamp(first), last_hour: stamp(END), sample_count: (END - first) / HOUR + 1,
      release_reference: { date: game.release, precision: 'day', source: 'Steam 台灣商店', steam_appid: String(game.appid) },
      ...(id === '10' ? { first_live_hour: '2026-11-29T16:00:00Z' } : {}) };
  };
  const files: Record<string, unknown> = {
    'twitch_live.json': {
      schema_version: 2, generated_at: generated, min_viewers: 7000, coverage: { collection_complete: true },
      candidate_games: [candidate('1', 8000), candidate('2', 7500), candidate('3', 9000, { largest_stream_viewer_count: 7200 }), candidate('4', 7200)],
      tracked_games: [
        { game_id: '10', game_name: 'Big Before Launch', viewer_count: 1081, streamer_count: 59, largest_stream_viewer_count: 233 },
        { game_id: '11', game_name: 'Deluxe Early', viewer_count: 0, streamer_count: 0 },
      ],
    },
    'twitch_tracking.json': { schema_version: 1, updated_at: generated,
      games: Object.fromEntries(Object.entries(upcoming).map(([id, release]) => [id, { status: 'active',
        tracking_sources: { [`steam:${games[id].appid}`]: source(release) },
        steam_matches: [{ steam_appid: String(games[id].appid), display_name: games[id].name }] }])) },
    'catalog.json': { version: 3, generated_at: generated,
      count: Object.keys(games).length, games: Object.entries(games).map(([id, game]) => ({ appid: game.appid, name: game.name, followers: 1000,
        release_start: game.release, ...(upcoming[id] ? { release_time_utc: upcoming[id] } : {}) })) },
    'store_facts.json': { schema_version: 1, checked_at: generated, currency: 'TWD', country: 'TW',
      games: {
        '88010': { checked_at: generated, advance_access: { starts_at: '2026-11-30T16:00:00Z', editions: ['上市前大作 豪華版'] } },
        '88011': { checked_at: generated, advance_access: { starts_at: '2026-12-07T01:00:00Z', editions: ['豪華版遊戲 數位豪華版 with Pre-purchase Bonus'] } },
      } },
    'twitch_history_close/2026-11-29.json': {
      schema_version: 1, date: '2026-11-29', timezone: 'Asia/Taipei', hours: { '2026-11-29T15:00:00Z': { generated_at: closing, min_viewers: 7000,
        games: [candidate('1', 8000), candidate('2', 7500), candidate('3', 9000), { ...candidate('5', 7100), game_name: '退場遊戲' }]
          .map(game => ({ ...game, verification: { status: 'new', observed_at: closing } })) } } },
    'twitch_series/index.json': {
      schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated, months: { '2026-11': index },
      games: { ...Object.fromEntries(Object.keys(games).map(id => [id, record(id)])),
        '5': { name: '退場遊戲', archive_eligible: true, tracking_status: 'ended', months: ['2026-11'], first_hour: stamp(START),
          last_hour: '2026-11-29T10:00:00Z', sample_count: 200 } },
    },
  };
  for (const id of Object.keys(games)) {
    files[`twitch_series/${id}/2026-11-heat.json`] = { schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month: '2026-11',
      projection: 'stream_heat_v2', hours: chunks[id] };
    files[`twitch_series/${id}/2026-11.json`] = { schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month: '2026-11', hours: chunks[id] };
  }
  return files;
}

// The list and its labels for every other 我的台, as the hourly deploy publishes them at the page's 13:30.
const publishedPlan = (files = planningFiles()) => published(files, '2026-11-30T13:30:00+08:00', dir => {
  const read = (name: string) => JSON.parse(readFileSync(join(dir, name), 'utf8'));
  return { plan: read('twitch_plan.json'), slots: read('twitch_plan_slots.json') };
});

// Without a list of its own (plan), a test gets what the deploy publishes for its files.
async function mockPlanning(page: Page, { plan = null, slots = null, files = planningFiles() }: { plan?: unknown, slots?: unknown, files?: Record<string, unknown> } = {}) {
  await page.clock.setFixedTime(new Date('2026-11-30T13:30:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/twitch_steam_mapping.json', route => route.fulfill({ status: 404, body: '{}' }));
  for (const [name, json] of Object.entries(files)) await page.route(`**/data/${name}`, route => route.fulfill({ json }));
  await publishPlans(page);
  if (!plan) return;
  await page.route('**/data/twitch_plan.json', route => route.fulfill({ json: plan }));
  await page.route(/twitch_plan_slots\.json/, route => slots ? route.fulfill({ json: slots }) : route.fulfill({ status: 404, body: '{}' }));
}

test('each card is judged for 我的台, the list can put the best places first, and the game page shares the setting', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  await expect(page.locator('#streamPlanStatus')).toHaveText('11/30 13:15 更新');
  const main = page.locator('.tw-plan-card[data-game="1"]'), small = page.locator('.tw-plan-card[data-game="2"]');
  const big = page.locator('.tw-plan-card[data-game="3"]');
  await expect(page.locator('#planChannelViewers')).toHaveValue('60');
  await expect(page.locator('#planChannelAsk')).toBeVisible();
  const why = (card: typeof main, region = 'global') => card.locator(`.tw-plan-region[data-region="${region}"] .tw-plan-why`);
  await expect(main).toHaveAttribute('data-group', 'hot');
  await expect(main.locator('.tw-plan-why')).toHaveText(['有人看，你大約排第 8', '有人看，你大約排第 5']);
  // Only the viewers and the pictures; the hour's numbers are for the sorts that go by them.
  await expect(main.locator('.tw-plan-now')).toHaveCount(0);
  await expect(small).toHaveAttribute('data-group', 'trial');
  await expect(small.locator('.tw-plan-why')).toHaveText(['有人看，但只靠幾台在撐', '剛上市，中文區還沒人播']);
  // Busy, but 25 channels are ahead; its Chinese night leads the card.
  await expect(big).toHaveAttribute('data-group', 'watch');
  await expect(big.locator('.tw-plan-region .tw-verdict-chip')).toHaveText(['太擠', '先觀察']);
  await expect(big.locator('.tw-plan-why')).toHaveText(['很多人看，但你大約排第 26', '只熱了一晚，再看今晚']);
  await page.locator('#gameSort').selectOption('mine');
  await expect(page).toHaveURL(/sort=mine/);
  // Another setting judges every card again and stays in this browser.
  await page.locator('#planChannelViewers').selectOption('100');
  await expect(why(main)).toHaveText('有人看，你大約排第 5');
  await expect(page.locator('#planChannelAsk')).toBeHidden();
  await page.reload();
  await expect(page.locator('#planChannelViewers')).toHaveValue('100');
  await expect(why(main)).toHaveText('有人看，你大約排第 5');
  // The game page's 什麼時候開 uses it, and its change comes back.
  await main.getByRole('link', { name: '詳細分析（主力遊戲）', exact: true }).click();
  await expect(page.locator('#slotViewers')).toHaveValue('100');
  // No big launch is marked on the daily chart (removed on 2026-12-01).
  await expect(page.locator('#dailyPanel .tw-daily-chart')).toHaveCount(1);
  await expect(page.locator('#dailyPanel')).not.toContainText('上市那幾天');
  await page.locator('#slotViewers').selectOption('30');
  await page.locator('#historyBack').click();
  await expect(page.locator('#planChannelViewers')).toHaveValue('30');
  await expect(why(main)).toHaveText('很多人看，但你大約排第 21');
  await expect(main.locator('.tw-plan-region[data-region="global"] .tw-verdict-chip')).toHaveText('太擠');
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

test('cards mark what changed since the list at the end of yesterday, and those cards go first', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  await expect(page.locator('#streamPlanStatus')).toHaveText('11/30 13:15 更新');
  // No 比昨天 box: the list is the page.
  await expect(page.locator('#planChanges')).toHaveCount(0);
  // The small game was not worth a trial at the end of yesterday and is today.
  const small = page.locator('.tw-plan-card[data-game="2"]');
  await expect(small).toHaveAttribute('data-mark', 'new');
  await expect(small.locator('.tw-plan-mark')).toHaveText('今天新進');
  await expect(small.locator('.tw-plan-mark')).toHaveAttribute('data-kind', 'new');
  await expect(page.locator('.tw-plan-group[data-group="trial"] .tw-plan-card').first()).toHaveAttribute('data-game', '2');
  // The games worth streaming yesterday and today carry nothing.
  await expect(page.locator('.tw-plan-card[data-game="1"] .tw-plan-mark')).toHaveCount(0);
  await expect(page.locator('.tw-plan-card[data-game="3"] .tw-plan-mark')).toHaveCount(0);
  await expect(page.locator('.tw-plan-mark')).toHaveCount(1);
  // The mark leads the line under the name (the owner, 2026-12-03 13:41: the name line says only the key point).
  await expect(small.locator('.tw-plan-sub .tw-plan-mark + .tw-plan-meta')).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  const [name, mark] = await Promise.all([small.locator('h3').boundingBox(), small.locator('.tw-plan-mark').boundingBox()]);
  expect(mark!.x + mark!.width).toBeLessThanOrEqual(390);
  expect(mark!.y).toBeGreaterThanOrEqual(name!.y + name!.height - 1);
  // A past date is not compared with the day before.
  await page.goto('stream-planning.html?stream_date=2026-11-29');
  await expect(page.locator('#streamPlanStatus')).toContainText('的觀測');
  await expect(page.locator('.tw-plan-mark')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a card says how its game plays after the launch: beside it, or both TAGs on the next line', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The owner, 2026-12-23: 「名字下面多寫兩個玩法 TAG」. Game 3 has none on Steam and no profile.
  const files = planningFiles(), labels = { Indie: '獨立', FPS: '第一人稱射擊', PvP: '玩家對戰', 'Creature Collector': '生物收集', 'Turn-Based Combat': '回合制戰鬥',
    'Action RPG': '動作角色扮演', 'Open World': '開放世界' };
  const tags: Record<number, string[]> = { 77001: ['PvP', 'Indie', 'FPS'], 77002: ['Creature Collector', 'Indie', 'Turn-Based Combat'], 88010: ['Action RPG', 'Open World'] };
  for (const game of (files['catalog.json'] as { games: Record<string, unknown>[] }).games) Object.assign(game, { tags: tags[game.appid as number] ?? [], tag_labels_zh_tw: labels });
  await mockPlanning(page, { files });
  await page.goto('stream-planning.html');
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
  const line = (id: string) => page.locator(`.tw-plan-card[data-game="${id}"] .tw-plan-sub`);
  await expect(line('1')).toHaveText('上市第 11 天第一人稱射擊・玩家對戰');
  await expect(line('2').locator('.tw-plan-play')).toHaveText('生物收集・回合制戰鬥');
  await expect(line('10').locator('.tw-plan-play')).toHaveText('動作角色扮演・開放世界');
  await expect(line('3')).toHaveText('上市第 21 天');
  // Where each part stands, and whether the dot between them is in sight.
  const places = (id: string) => line(id).evaluate(row => {
    const [box, play, before] = [row, row.querySelector('.tw-plan-play')!, row.querySelector('.tw-plan-meta')!].map(part => part.getBoundingClientRect());
    return { beside: Math.abs(play.bottom - before.bottom) < 4, fromLeft: Math.round(play.left - box.left), gap: Math.round(play.left - before.right), inside: play.right <= box.right + .5, lines: Math.round(play.height / 18) };
  });
  expect(await places('1')).toEqual({ beside: true, fromLeft: expect.any(Number), gap: 12, inside: true, lines: 1 });
  expect(await line('1').locator('.tw-plan-play').evaluate(play => getComputedStyle(play, '::before').content)).toBe('"・"');
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await places('1')).toMatchObject({ beside: true, inside: true, lines: 1 });
  // Without room for both beside 今天新進 they start the next line, and nothing is left hanging at the end of the first.
  // The row is set from its own text, because how wide that is depends on the machine's Chinese font.
  const room = (spare: number) => line('2').evaluate((row, spare) => {
    const [play, before] = [row.querySelector('.tw-plan-play')!, row.querySelector('.tw-plan-meta')!].map(part => part.getBoundingClientRect());
    (row as HTMLElement).style.width = `${before.right - row.getBoundingClientRect().left + 12 + play.width + spare}px`;
  }, spare);
  await room(1);
  expect(await places('2')).toMatchObject({ beside: true, inside: true, lines: 1 });
  await room(-1);
  expect(await places('2')).toMatchObject({ beside: false, fromLeft: 0, inside: true, lines: 1 });
  expect(await line('2').evaluate(row => getComputedStyle(row).overflow)).toBe('hidden');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // A past day has them too.
  await page.goto('stream-planning.html?stream_date=2026-11-29');
  await expect(line('1').locator('.tw-plan-play')).toHaveText('第一人稱射擊・玩家對戰');
  expect(errors).toEqual([]);
});

test('on a phone a long name keeps to one line, cut short with the full name on hover, and both regions stay inside the card', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // Re:Burn The Bonfire of Taiwan's card at 375 wide (2026-12-03): the name wrapped and pushed its chip 19px out of the card.
  const long: Record<string, string> = { '1': 'Re:Burn The Bonfire of Taiwan Definitive Edition with the Original Soundtrack', '2': '勇者鬥惡龍怪物仙境4 枯木國的碧安卡與芙蘿拉 數位豪華完全版' };
  const files = planningFiles();
  const live = files['twitch_live.json'] as { candidate_games: { game_id: string, game_name: string, steam_matches?: { display_name: string }[] }[] };
  for (const game of live.candidate_games.filter(item => long[item.game_id])) {
    game.game_name = long[game.game_id];
    for (const match of game.steam_matches ?? []) match.display_name = long[game.game_id];
  }
  const index = files['twitch_series/index.json'] as { games: Record<string, object> };
  for (const [id, name] of Object.entries(long)) Object.assign(index.games[id], { name, display_name: name });
  await page.setViewportSize({ width: 375, height: 812 });
  await mockPlanning(page, { files });
  await page.goto('stream-planning.html');
  // Game 2 has 今天新進, which goes under the name.
  for (const id of ['1', '2']) {
    const card = page.locator(`.tw-plan-card[data-game="${id}"]`), name = card.locator('.tw-plan-title-row h3');
    await expect(name).toHaveText(long[id]);
    await expect(name).toHaveAttribute('title', long[id]);
    const [box, title] = await Promise.all([card.boundingBox(), name.boundingBox()]);
    expect(await name.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
    expect(title!.height).toBeLessThan(30);
    expect(title!.x + title!.width).toBeLessThanOrEqual(box!.x + box!.width - 10);
    for (const row of await card.locator('.tw-plan-region').all()) {
      const line = await row.boundingBox();
      expect(line!.x + line!.width).toBeLessThanOrEqual(box!.x + box!.width);
    }
  }
  await expect(page.locator('.tw-plan-card[data-game="2"] .tw-plan-sub .tw-plan-mark')).toHaveText('今天新進');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('the page only shows what the deploy worked out: no hourly files, and 我的台 and past dates from their own files', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const { plan, slots } = publishedPlan();
  await mockPlanning(page, { plan, slots });
  const past = published(planningFiles(), '2026-11-30T13:30:00+08:00', dir => Object.fromEntries(['2026-11-29.json.gz', '2026-11-29-slots.json.gz']
    .map(name => [name, readFileSync(join(dir, 'twitch_plans', name))])));
  await page.route('**/data/twitch_plans/**', route => route.fulfill({ body: past[new URL(route.request().url()).pathname.split('/').pop()!], contentType: 'application/gzip' }));
  const hourly: string[] = [];
  page.on('request', request => { if (/twitch_series\/\d+\/2026-11/.test(request.url())) hourly.push(request.url()); });
  await page.goto('stream-planning.html');
  const status = page.locator('#streamPlanStatus'), main = page.locator('.tw-plan-card[data-game="1"] .tw-plan-region[data-region="global"] .tw-plan-why');
  await expect(status).toHaveText('11/30 13:15 更新');
  await expect(main).toHaveText('有人看，你大約排第 8');
  await page.locator('#planChannelViewers').selectOption('100');
  await expect(main).toHaveText('有人看，你大約排第 5');
  // A past date, with the 我的台 now set and then the list's own.
  await page.locator('#streamDate').fill('2026-11-29');
  await expect(status).toHaveText('11/29 23:18 的觀測');
  await expect(main).toHaveText('有人看，你大約排第 5');
  await page.locator('#planChannelViewers').selectOption('60');
  await expect(main).toHaveText('有人看，你大約排第 8');
  expect(hourly).toEqual([]);
  expect(errors).toEqual([]);
});

test('a list the deploy kept from before says when it was worked out, and a missing file of other 我的台 keeps the cards', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const { plan } = publishedPlan();
  // Kept from 11:31, before game 2 came in.
  Object.assign(plan, { snapshot_generated_at: '2026-11-30T03:15:00Z', computed_at: '2026-11-30T03:31:00Z' });
  delete plan.games['2'];
  // A 黑馬 label from before 2026-12-23, without its reasons.
  plan.games['1'].plan.horse = '黑馬候選';
  await mockPlanning(page, { plan });
  await page.goto('stream-planning.html?open=none');
  await expect(page.locator('#streamRefresh')).toBeHidden();
  const status = page.locator('#streamPlanStatus'), main = page.locator('.tw-plan-card[data-game="1"] .tw-plan-region[data-region="global"] .tw-plan-why');
  await expect(status).toHaveText('11/30 13:15 更新・判斷是 11/30 11:31 算的');
  await expect(page.locator('.tw-plan-group[data-group="none"] [data-game="2"] .tw-plan-meta')).toHaveText('下次更新時判斷');
  const horse = page.locator('.tw-plan-card[data-game="1"] .tw-plan-tags');
  await expect(horse).toHaveText('黑馬候選');
  await expect(horse.locator('button, svg')).toHaveCount(0);
  await expect(main).toHaveText('有人看，你大約排第 8');
  // Set to another 我的台 whose file cannot be read: the cards stay as they are, and the page says so.
  await page.locator('#planChannelViewers').selectOption('100');
  await expect(status).toContainText('暫時讀不到你設定的判斷，先照平常 60 人、11:00～15:00 顯示');
  await expect(page.locator('#streamRefresh')).toBeVisible();
  await expect(main).toHaveText('有人看，你大約排第 8');
  await page.reload();
  await expect(status).toContainText('暫時讀不到你設定的判斷，先照平常 60 人、11:00～15:00 顯示');
  await page.locator('#planChannelViewers').selectOption('60');
  await expect(status).not.toContainText('暫時讀不到');
  await expect(page.locator('#streamRefresh')).toBeHidden();
  // No list at all: the page says so instead of judging.
  await page.route(/twitch_plan\.json/, route => route.fulfill({ status: 404, body: '{}' }));
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(status).toHaveText('觀測資料暫時無法讀取。請按重新讀取。');
  await expect(page.locator('#streamRefresh')).toBeVisible();
  expect(errors).toEqual([]);
});

test('a card that left the groups worth streaming says so, first in its group', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The deploy's list where the main game cooled since yesterday.
  const { plan } = publishedPlan();
  plan.games['1'].fit = { global: ['cooled', 'quiet'], zh: ['cooled', 'cooled'] };
  await mockPlanning(page, { plan });
  await page.goto('stream-planning.html?open=cooled');
  const card = page.locator('.tw-plan-group[data-group="cooled"] .tw-plan-card').first();
  await expect(card).toHaveAttribute('data-game', '1');
  await expect(card).toHaveAttribute('data-mark', 'left');
  await expect(card.locator('.tw-plan-mark')).toHaveText('昨天還值得開');
  // Another sort keeps its own order and the marks.
  await page.locator('#gameSort').selectOption('now');
  await expect(card.locator('.tw-plan-mark')).toHaveText('昨天還值得開');
  expect(errors).toEqual([]);
});

test('提前試玩 lists the games streamed before their release with one conclusion each, after the groups worth streaming', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  const group = page.locator('.tw-plan-group[data-group="pre"]');
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
  expect(await page.locator('.tw-plan-group').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-group')))).toEqual(['hot', 'trial', 'watch', 'pre', 'none']);
  await expect(group.locator('.tw-plan-group-head h2')).toHaveText('提前試玩');
  await expect(group.locator('.tw-plan-group-rule')).toHaveText('還沒正式上市，已經有人在播');
  await expect(page.locator('#verdictFilters [data-group]')).toHaveText([/^全部/, /^值得開/, /^值得試播/, /^黑馬候選/, /^先觀察/, /^換時段/, /^提前試玩/, /^太擠/, /^已退燒/, /^先不用排/]);
  // Labels no game has now are left out, and a family without any with them.
  await expect(page.locator('#verdictFilters [data-group]:visible')).toHaveText(['全部5', '值得開1', '值得試播1', '先觀察1', '提前試玩1']);
  await expect(page.locator('#verdictFilters .tw-plan-family:visible')).toHaveCount(3);
  const card = group.locator('.tw-plan-card');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('data-game', '10');
  await expect(card).toHaveAttribute('data-call', 'plan');
  await expect(card.locator('h3')).toHaveText('上市前大作');
  // 10,589 viewers on 259 channels: plan the launch day; no heat verdict beside it.
  await expect(card.locator('.tw-plan-title-row .tw-verdict-chip')).toHaveText(['首日值得排']);
  await expect(card.locator('.tw-plan-title-row .tw-verdict-chip')).toHaveAttribute('data-group', 'trial');
  await card.locator('.tw-plan-title-row .tw-verdict-chip').hover();
  await expect(card.locator('.tw-plan-title-row .tw-chip-tip')).toBeVisible();
  await expect(card.locator('.tw-plan-title-row .tw-chip-tip')).toHaveText(/^上市前就很多台在播：/);
  // No store lists a demo: the mark says so, and the one date is the edition's opening.
  await expect(card.locator('.tw-plan-door')).toHaveText('查不到公開試玩');
  await expect(card.locator('.door-mark')).toHaveAttribute('data-kind', 'closed');
  await expect(card.locator('.tw-plan-meta')).toHaveText('豪華版 12/01 00:00 起可以播・比上市早 2 天');
  await expect(card.locator('.tw-plan-meta')).toHaveAttribute('title', 'Steam：買豪華版');
  await expect(card.locator('.tw-plan-early')).toHaveCount(0);
  await expect(card.locator('.tw-plan-now')).toHaveCount(0);
  await expect(card.locator('.tw-plan-tag')).toHaveText(['很多台在播']);
  await expect(card.locator('.tw-plan-region[data-region="global"]')).toContainText('全球很多台在播最近 3 天最高1.1 萬人那小時 259 台在播');
  await expect(card.locator('.tw-plan-region[data-region="zh"]')).toContainText('中文區最近 3 天最高26人最多 5 台');
  // At the top of its group, in a ticker of its own, soonest first: both editions that
  // play early, the one nobody streams yet marked so.
  await expect(page.locator('.tw-plan-card[data-game="11"]')).toHaveCount(0);
  const early = page.locator('#planEarlyPlay');
  await expect(group.locator('.tw-plan-group-head + #planEarlyPlay + .tw-plan-card')).toHaveCount(1);
  await expect(early.locator('.flip-ticker-label')).toHaveText('提前玩');
  // One date a line: the opening time and how early (whichever runs now; it flips on real time here).
  await expect(early.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])')).toHaveAttribute('aria-label',
    /^(上市前大作：買豪華版，12\/01（二）00:00 起可以播，比正式上市早 2 天|豪華版遊戲：買數位豪華版，12\/07（一）09:00 起可以播，比正式上市早 3 天・還沒人播)$/);
  await early.locator('.flip-ticker-more').click();
  await expect(early.locator('.flip-ticker-dialog-head h2')).toHaveText('提前玩：買豪華版提前玩，或播免費 Demo');
  await expect(early.locator('.flip-ticker-lead')).toHaveText('2 款・資料來自 Steam 商店的「提前玩」（Advance Access）和免費 Demo，主機版不算');
  expect(await early.locator('dialog .early-row').evaluateAll(rows => rows.map(row => [row.querySelector('.early-row-name')?.textContent,
    row.querySelector('.early-row-buy')?.textContent, [...row.querySelectorAll('.early-pill')].map(pill => pill.textContent).join('|'),
    row.querySelector('.early-line')?.textContent]))).toEqual([
    ['上市前大作', '要買 豪華版', '明天開放', '提前玩 12/01（二）00:00早 2 天正式上市 12/03（四）'],
    ['豪華版遊戲', '要買 數位豪華版', '7 天後開放|還沒人播', '提前玩 12/07（一）09:00早 3 天正式上市 12/10（四）']]);
  await expect(early.locator('.flip-ticker-note')).toHaveText('時間都是台灣時間。');
  await early.getByRole('button', { name: '關閉提前玩清單' }).click();
  await expect(page.locator('#verdictFilters [data-group="pre"] .tw-plan-chip-count')).toHaveText('1');
  await page.locator('#verdictFilters [data-group="pre"]').click();
  await expect(page).toHaveURL(/group=pre/);
  await expect(page.locator('.tw-plan-group')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a 提前試玩 card, and its game page, say a Steam demo out before the launch can be streamed', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The owner, 2026-12-04: 有可能是玩DEMO. 上市前大作's demo went up on 11/25 09:00.
  const files = planningFiles();
  (files['store_facts.json'] as { games: Record<string, Record<string, unknown>> }).games['88010'].demo = { appid: 88910, released_at: '2026-11-25T01:00:00Z' };
  for (const plan of [null, publishedPlan(files).plan]) {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await mockPlanning(page, { plan, files });
    await page.goto('stream-planning.html');
    const card = page.locator('.tw-plan-group[data-group="pre"] .tw-plan-card[data-game="10"]');
    await expect(card.locator('.tw-plan-door')).toHaveText('Demo 可以播Steam');
    await expect(card.locator('.door-mark')).toHaveAttribute('title', 'Steam 免費 Demo 11/25 上架');
    await expect(card.locator('.tw-plan-meta')).toHaveText('豪華版 12/01 00:00 起可以播・比上市早 2 天');
    // Many channels and a demo: worth a try today.
    await expect(card.locator('.tw-plan-title-row .tw-verdict-chip')).toHaveText('值得試播');
    await expect(page.locator('.tw-plan-door')).toHaveCount(1);
    // The ticker runs the demo after both editions (the owner: 跑馬燈 多資訊通知有demo版可以玩).
    const early = page.locator('#planEarlyPlay');
    await expect(early.locator('.flip-ticker-more')).toHaveText('全部 3 款 ↗');
    await early.locator('.flip-ticker-more').click();
    await expect(early.locator('.early-group-title')).toHaveText(['7 天內開放2 款', '有免費 Demo1 款']);
    const demo = early.locator('dialog .early-row.is-demo');
    await expect(demo.locator('.early-row-name')).toHaveText('上市前大作');
    await expect(demo.locator('.early-row-buy')).toHaveText('免費 Demo');
    await expect(demo.locator('.early-pill')).toHaveText(['現在就能播']);
    await expect(demo.locator('.early-line')).toHaveText('Demo 11/25（三）上架正式上市 12/03（四）');
    await early.getByRole('button', { name: '關閉提前玩清單' }).click();
  }
  await page.locator('.tw-plan-card[data-game="10"]').getByRole('link', { name: '詳細分析（上市前大作）', exact: true }).click();
  await expect(page.locator('#gameMeta')).toHaveText(/^Demo 可以播 Steam・12\/03 正式上市/);
  expect(errors).toEqual([]);
});

test('a demo on PS5 alone reads the same on the card, the game page and 詳細分析', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const files = planningFiles(), url = 'https://store.playstation.com/zh-hant-tw/product/JP0106-PPSA25406_00-DEMO000000000001';
  const steam = (files['store_facts.json'] as { games: Record<string, Record<string, unknown>> }).games;
  delete steam['88010'].advance_access;
  files['nintendo_upcoming.json'] = { schema_version: 1, games: [{ id: 'igdb:88010', igdb_id: 88010, websites: [{ url: 'https://store.steampowered.com/app/88010' }], releases: [],
    platform_demos: { PS5: { released_at: '2026-11-26T01:00:00Z', url, checked_at: '2026-11-30T01:00:00Z' } } }] };
  // The game page needs a whole catalog row, so one of the frozen catalog stands for the game there.
  (files['twitch_series/index.json'] as { games: Record<string, Record<string, unknown>> }).games['10'].steam_appids = ['2638890'];
  await mockPlanning(page, { files });
  await page.goto('stream-planning.html?group=pre');
  const card = page.locator('.tw-plan-card[data-game="10"]');
  await expect(card.locator('.tw-plan-door')).toHaveText('Demo 可以播PS5');
  await expect(card.locator('.tw-plan-meta')).toHaveText('12/03 正式上市・還有 3 天');
  await expect(card.locator('.tw-plan-title-row .tw-verdict-chip')).toHaveText('值得試播');
  const answered = page.waitForResponse(/twitch_verdicts\/10\.json\.gz/).then(response => response.body());
  await page.goto('twitch-game.html?game=10');
  const result = await answered;
  await expect(page.locator('#gameMeta')).toHaveText(/^Demo 可以播 PS5・12\/03 正式上市/);
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.unroute('**/data/catalog.json');
  // The same result, without the one-game console list only the deploy can use.
  await page.unroute('**/data/nintendo_upcoming.json');
  await page.route('**/data/twitch_verdicts/10.json.gz', route => route.fulfill({ body: result, contentType: 'application/gzip' }));
  await page.goto('game.html?appid=2638890');
  await expect(page.locator('#gameVerdictBody .game-verdict-door')).toHaveText('Demo 可以播PS5・還沒正式上市');
  await expect(page.locator('#gameVerdictBody .game-verdict-region[data-region="global"] .tw-verdict-chip')).toHaveText('值得試播');
  await expect(page.locator('#gameChannel')).toBeHidden(); // Not judged by 我的台.
  expect(errors).toEqual([]);
});

test('once its early play opens, a game leaves 提前試玩 and is judged from the opening, on the list and the game page', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // 上市前大作's deluxe edition opened at 02:00 today, its busiest hour (the owner, 2026-12-02 23:39: 提前開玩的第一天
  // 第一個小時就會有數據，這時候也要開始給使用者建議). Worked out on the page, then from the published list.
  const files = planningFiles();
  (files['store_facts.json'] as { games: Record<string, { advance_access: { starts_at: string } }> }).games['88010'].advance_access.starts_at = '2026-11-29T18:00:00Z';
  for (const plan of [null, publishedPlan(files).plan]) {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await mockPlanning(page, { plan, files });
    await page.goto('stream-planning.html');
    const card = page.locator('.tw-plan-group[data-group="trial"] .tw-plan-card[data-game="10"]');
    await expect(card).toHaveCount(1);
    await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.tw-plan-group')).toHaveCount(5);
    expect(await page.locator('.tw-plan-group').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-group')))).toEqual(['hot', 'trial', 'watch', 'pre', 'none']);
    // Nothing is left in 提前試玩 but the ticker.
    await expect(page.locator('.tw-plan-group[data-group="pre"] .tw-plan-card')).toHaveCount(0);
    await expect(page.locator('.tw-plan-group[data-group="pre"] #planEarlyPlay')).toBeVisible();
    await expect(card.locator('.tw-plan-meta')).toHaveText('提前玩中・12/03 正式上市');
    await expect(card.locator('.tw-plan-early')).toHaveText('豪華版提前玩：買豪華版 已經可以播（11/30 02:00 起）');
    // Twelve hours of a median 1,000 viewers on 50 channels: the launch-day call, by 提前玩 hours; it came from 提前試玩.
    await expect(card.locator('.tw-plan-mark')).toHaveText('今天新進');
    await expect(card.locator('.tw-plan-region .tw-verdict-chip')).toHaveText(['值得試播', '先觀察']);
    await expect(card.locator('.tw-plan-region[data-region="global"] .tw-plan-why')).toHaveText('剛開放提前玩，先試一場');
    await expect(card.locator('.tw-plan-region .tw-plan-per')).toHaveText(['提前玩 12 小時', '提前玩 12 小時']);
    // The ticker keeps it, open now and listed.
    const early = page.locator('#planEarlyPlay');
    await early.locator('.flip-ticker-more').click();
    expect(await early.locator('dialog .early-row').evaluateAll(rows => rows.map(row => [row.querySelector('.early-row-name')?.textContent,
      [...row.querySelectorAll('.early-pill')].map(pill => pill.textContent).join('|')]))).toEqual([
      ['上市前大作', '現在就能播'], ['豪華版遊戲', '7 天後開放|還沒人播']]);
    await early.getByRole('button', { name: '關閉提前玩清單' }).click();
  }
  // The game page says the same.
  await page.locator('.tw-plan-card[data-game="10"]').getByRole('link', { name: '詳細分析（上市前大作）', exact: true }).click();
  await expect(page.locator('#gameMeta')).toHaveText(/^Steam 12\/03 正式上市・提前玩中/);
  await expect(page.locator('#verdictPanel .tw-verdict-tiles dt').first()).toHaveText('全球・提前玩 12 小時');
  expect(errors).toEqual([]);
});

test('中文區 without a Chinese channel, and how much of the viewers the biggest channel has', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  // Nobody in Chinese for three nights: the block says so instead of a 0.
  const silent = page.locator('.tw-plan-card[data-game="2"] .tw-plan-region[data-region="zh"]');
  await expect(silent.locator('strong')).toHaveText('沒有中文台');
  await expect(silent.locator('.tw-plan-number')).toHaveText('沒有中文台');
  await expect(silent.locator('.tw-plan-graphs')).toHaveCount(0);
  // A fall over the last three days says how much.
  const main = page.locator('.tw-plan-card[data-game="1"]');
  await expect(main.locator('.tw-plan-region[data-region="global"] .tw-plan-trend')).toHaveText('↓ 比前 3 天少 42%');
  expect(errors).toEqual([]);
});

// The owner, 2026-12-23, on 「這頁怎麼看」: 「改成示範卡加兩行，數字一起拿掉」.
test('這頁怎麼看 is an example card that names each part and two lines; the rest is folded, without a number', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  for (const [width, height] of [[360, 780], [390, 844], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await page.goto('stream-planning.html');
    await page.locator('#planInfoButton').click();
    const note = page.locator('#planInfo'), more = note.locator('details');
    await expect(note.getByRole('img', { name: '一張卡怎麼看：標籤是結論，大數字是你的時段平常幾個人看，一句話是為什麼，線是最近 7 天，長條是最大一台拿走多少觀眾' })).toBeVisible();
    expect(await note.locator(':scope > p').allTextContents()).toEqual(['照「我的台」算，改了就跟著變。', '全球看所有台，中文區只看中文台。']);
    // Under half a phone's screen (it was 84%), every name beside the card inside the note.
    expect((await note.boundingBox())!.height, `${width}px`).toBeLessThan(height * .4);
    const names = await note.evaluate(element => {
      const box = element.getBoundingClientRect();
      return [...element.querySelectorAll('.tw-plan-demo > div')].flatMap(row => (['::before', '::after'] as const).flatMap(side => {
        const { content, left, right } = getComputedStyle(row, side), own = row.getBoundingClientRect();
        return content === 'none' ? [] : [{ name: content.replace(/["\s]|\\a/g, ''), inside: own.left + parseFloat(left) >= box.left && own.right - parseFloat(right) <= box.right }];
      }));
    });
    expect(names).toEqual(['結論', '你的時段幾人看', '最近7天', '為什麼', '最大一台佔多少'].map(name => ({ name, inside: true })));
    // The rest opens in the note, which stays; no number stands in it.
    await expect(more.locator('p').first()).toBeHidden();
    await more.locator('summary').click();
    await expect(more.locator('p').first()).toBeVisible();
    expect((await more.locator('p').allTextContents()).join('')).not.toMatch(/[\d≥＜]/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(note).toBeHidden();
  }
  expect(errors).toEqual([]);
});

// 2026-12-06 (交接單「再看不跳頂」; the owner: 「開台選題 下面那個展開按鈕 點下去都會直接轉移到網頁上方」):
// 再看 puts the rest of its group where the button was, 展開 opens a group where its line was, and the page
// stays; a re-render while the list has the focus leaves the page and the focus where they are.
test('再看 and 展開 open in place, by mouse or keyboard, and a re-render keeps the page where it is', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // Eight more games: judged like the small one (值得試播 shows six, then 再看 3 款) or without hourly records.
  const more8 = () => {
    const files = planningFiles();
    (files['twitch_live.json'] as { candidate_games: object[] }).candidate_games.push(...Array.from({ length: 8 }, (_, i) => ({
      game_id: String(20 + i), game_name: `新進遊戲 ${i + 1}`, viewer_count: 7100 - i, streamer_count: 30,
      verification: { status: 'new', observed_at: generated } })));
    return files;
  };
  const files = more8(), { plan } = publishedPlan(files);
  for (let id = 20; id < 28; id++) plan.games[id] = plan.games['2'];
  await mockPlanning(page, { files, plan });
  for (const [width, height] of [[1440, 700], [390, 844]]) {
    for (const input of ['mouse', 'keyboard']) {
      await page.setViewportSize({ width, height });
      await page.goto('stream-planning.html');
      await expect(page.locator('#streamPlanStatus')).toHaveText('11/30 13:15 更新');
      const group = page.locator('.tw-plan-group[data-group="trial"]'), more = group.locator('.tw-plan-show');
      await expect(more).toHaveText('再看 3 款值得試播 ↓');
      await expect(group.locator('.tw-plan-card')).toHaveCount(6);
      const before = await group.locator('.tw-plan-card').evaluateAll(cards => cards.map(card => (card as HTMLElement).dataset.game));
      await more.scrollIntoViewIfNeeded();
      const place = (await more.boundingBox())!.y, scrolled = await page.evaluate(() => scrollY);
      expect(scrolled).toBeGreaterThan(300);
      if (input === 'mouse') await more.click();
      else { await more.focus(); await page.keyboard.press('Enter'); }
      await expect(group.locator('.tw-plan-card')).toHaveCount(9);
      await expect(more).toHaveCount(0);
      // The page did not move; the first of the three is where the button was, with the focus.
      expect(await page.evaluate(() => scrollY), `${width}px ${input}`).toBe(scrolled);
      const first = group.locator('.tw-plan-card').nth(6);
      expect(before).not.toContain(await first.getAttribute('data-game'));
      expect(Math.abs((await first.boundingBox())!.y - place)).toBeLessThan(24);
      await expect(first).toBeFocused();
    }
  }
  // 展開: every game of the group at once, its heading where the line was; 收合 folds it again.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await mockPlanning(page, { files: more8() });
  await page.evaluate(() => sessionStorage.clear());
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('stream-planning.html');
  const none = page.locator('.tw-plan-group[data-group="none"]');
  await expect(none).toHaveText('沒有每小時紀錄9 款展開');
  await none.scrollIntoViewIfNeeded();
  const line = (await none.boundingBox())!.y, down = await page.evaluate(() => scrollY);
  await none.getByRole('button').click();
  await expect(none.locator('.tw-plan-card')).toHaveCount(9);
  await expect(none.locator('.tw-plan-show')).toHaveCount(0);
  expect(await page.evaluate(() => scrollY)).toBe(down);
  expect(Math.abs((await none.boundingBox())!.y - line)).toBeLessThan(2);
  const close = none.getByRole('button', { name: '收合沒有每小時紀錄' });
  await expect(close).toBeFocused();
  // Back from a card of another group, it is still open.
  await page.locator('.tw-plan-card[data-game="1"]').getByRole('link', { name: /詳細分析/ }).click();
  await page.locator('#historyBack').click();
  await expect(page).toHaveURL(/open=none/);
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 });
  await expect(none.locator('.tw-plan-card')).toHaveCount(9);
  await close.click();
  await expect(none).toHaveText('沒有每小時紀錄9 款展開');
  await expect(page).not.toHaveURL(/open=/);
  // A search lists what it finds without a click.
  await page.locator('#gameSearch').fill('新進遊戲 3');
  await expect(none.locator('.tw-plan-card')).toHaveCount(1);
  // 我的台 changed in another tab re-renders the list while a card's link has the focus.
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('stream-planning.html?open=none');
  const main = page.locator('.tw-plan-card[data-game="1"] .tw-plan-region[data-region="global"] .tw-plan-why');
  await expect(main).toHaveText('有人看，你大約排第 8');
  // The lowest card with a link: the page is well down.
  const link = page.locator('.tw-plan-card:has(a[href])').last().locator('a[href]').first();
  await link.scrollIntoViewIfNeeded();
  await link.focus();
  const scrolled = await page.evaluate(() => scrollY);
  expect(scrolled).toBeGreaterThan(300);
  await page.evaluate(key => {
    localStorage.setItem(key, JSON.stringify({ viewers: 100, start: 11, end: 15 }));
    window.dispatchEvent(new StorageEvent('storage', { key }));
  }, 'game-trend-radar:my-channel:v1');
  await expect(main).toHaveText('有人看，你大約排第 5');
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  expect(errors).toEqual([]);
});

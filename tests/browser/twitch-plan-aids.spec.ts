import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// 開台選題's decision aids on 2026-11-30 13:30 (Taiwan): 我的台 and each
// card's place, the marks since yesterday's list, 快上市 with Steam Advance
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
  '11': { name: '高級版先玩', appid: 88011, release: '2026-12-10', from: taipei('2026-11-25T02:00:00'),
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
        '88011': { checked_at: generated, advance_access: { starts_at: '2026-12-07T01:00:00Z', editions: ['高級版先玩 數位豪華版 with Pre-purchase Bonus'] } },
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

// The list as the hourly deploy publishes it at the page's 13:30 (the deploy's own script on these files).
function publishedPlan(files = planningFiles()) {
  const dir = mkdtempSync(join(tmpdir(), 'radar-plan-'));
  try {
    for (const [name, json] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), JSON.stringify(json));
    }
    execFileSync(process.execPath, ['scripts/build_twitch_plan.mjs', dir, '--now', '2026-11-30T13:30:00+08:00'], { stdio: 'pipe' });
    return JSON.parse(readFileSync(join(dir, 'twitch_plan.json'), 'utf8'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// Without a published list (plan), the page works today's list out itself.
async function mockPlanning(page: Page, { plan = null, files = planningFiles() }: { plan?: unknown, files?: Record<string, unknown> } = {}) {
  await page.clock.setFixedTime(new Date('2026-11-30T13:30:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/twitch_steam_mapping.json', route => route.fulfill({ status: 404, body: '{}' }));
  await page.route('**/data/twitch_plan.json', route => plan ? route.fulfill({ json: plan }) : route.fulfill({ status: 404, body: '{}' }));
  for (const [name, json] of Object.entries(files)) await page.route(`**/data/${name}`, route => route.fulfill({ json }));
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
  // No big launch is marked on the daily chart (removed on 2026-12-01).
  await expect(page.locator('#dailyPanel .tw-daily-chart')).toHaveCount(1);
  await expect(page.locator('#dailyPanel')).not.toContainText('上市那幾天');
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

test('cards mark what changed since the list at the end of yesterday, and those cards go first', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  await expect(page.locator('#streamPlanStatus')).toContainText('趨勢算到 11/29');
  // No 比昨天 box: the list is the page.
  await expect(page.locator('#planChanges')).toHaveCount(0);
  // The small game was 先不用排 at the end of yesterday and is 值得試播 today.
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

test('on a phone a long name keeps to one line, cut short with the full name on hover, and the chip beside it stays whole', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // Re:Burn The Bonfire of Taiwan's card at 375 wide (2026-12-03): the name wrapped and pushed its chip 19px out of the card.
  const long: Record<string, string> = { '1': 'Re:Burn The Bonfire of Taiwan Definitive Edition', '2': '勇者鬥惡龍怪物仙境4 枯木國的碧安卡與芙蘿拉' };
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
  // Game 1 has one chip for both regions; game 2 has 兩區不同 and 今天新進, which goes under the name.
  for (const id of ['1', '2']) {
    const card = page.locator(`.tw-plan-card[data-game="${id}"]`), name = card.locator('.tw-plan-title-row h3');
    await expect(name).toHaveText(long[id]);
    await expect(name).toHaveAttribute('title', long[id]);
    const [box, title, chip] = await Promise.all([card.boundingBox(), name.boundingBox(), card.locator('.tw-plan-title-row > :last-child').boundingBox()]);
    expect(await name.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
    expect(title!.height).toBeLessThan(30);
    expect(chip!.x + chip!.width).toBeLessThanOrEqual(box!.x + box!.width - 10);
    expect(chip!.x).toBeGreaterThanOrEqual(title!.x + title!.width);
  }
  await expect(page.locator('.tw-plan-card[data-game="1"] .tw-plan-title-row .tw-chip-inline')).toHaveText('值得開');
  await expect(page.locator('.tw-plan-card[data-game="2"] .tw-plan-title-row .tw-split-chip')).toHaveText('兩區不同');
  await expect(page.locator('.tw-plan-card[data-game="2"] .tw-plan-sub .tw-plan-mark')).toHaveText('今天新進');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(errors).toEqual([]);
});

test('today\'s list comes from the deploy: no hourly files, the same cards, and the places of another 我的台 later', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // Worked out on the page first, for the cards to compare.
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  await expect(page.locator('#streamPlanStatus')).toContainText('趨勢算到 11/29');
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
  const own = await page.locator('#streamTrendResults').innerHTML();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  const plan = publishedPlan();
  expect(plan.previous.source).toBe('recomputed');
  await mockPlanning(page, { plan });
  const hourly: string[] = [];
  page.on('request', request => { if (/twitch_series\/\d+\/2026-11/.test(request.url())) hourly.push(request.url()); });
  // Nothing read a minute ago is reused (storage.ts keeps files for 60 seconds).
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator('#streamPlanStatus')).toContainText('趨勢算到 11/29');
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
  expect(await page.locator('#streamTrendResults').innerHTML()).toBe(own);
  expect(hourly).toEqual([]);
  // Another 我的台 reads the hourly files in the background and fills the places in.
  await page.locator('#planChannelViewers').selectOption('100');
  await expect(page.locator('.tw-plan-card[data-game="1"] .tw-plan-rank-chip').first()).toHaveText('全球 第 5 名・這段約 6,000 人在看');
  expect(hourly.length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('a card that left the groups worth streaming says so, first in its group', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The deploy's list where the busy game cooled since yesterday.
  const plan = publishedPlan();
  const cooled = { group: 'cooled', label: '已退燒', headline: '已退燒', reason: '連續 3 天低於每天 3,000 人。' };
  plan.games['3'].plan.verdicts = { global: cooled, zh: plan.games['3'].plan.verdicts.zh };
  plan.groups['3'] = { global: 'cooled', zh: plan.groups['3'].zh };
  await mockPlanning(page, { plan });
  await page.goto('stream-planning.html');
  const card = page.locator('.tw-plan-group[data-group="cooled"] .tw-plan-card').first();
  await expect(card).toHaveAttribute('data-game', '3');
  await expect(card).toHaveAttribute('data-mark', 'left');
  await expect(card.locator('.tw-plan-mark')).toHaveText('昨天還值得開');
  // Another sort keeps its own order and the marks.
  await page.locator('#gameSort').selectOption('now');
  await expect(card.locator('.tw-plan-mark')).toHaveText('昨天還值得開');
  expect(errors).toEqual([]);
});

test('快上市 lists the games streamed before their release with one conclusion each, after the groups worth streaming', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  const group = page.locator('.tw-plan-group[data-group="pre"]');
  await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
  expect(await page.locator('.tw-plan-group').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-group')))).toEqual(['hot', 'trial', 'pre', 'none']);
  await expect(group.locator('.tw-plan-group-head h2')).toHaveText('快上市');
  await expect(group.locator('.tw-plan-group-rule')).toHaveText('還沒上市、最近 3 天已經有人播：上市當天要不要排，看上市前有多少台在播');
  await expect(page.locator('#verdictFilters [data-group]')).toHaveText([/^全部/, /^值得開/, /^值得試播/, /^黑馬候選/, /^快上市/, /^已退燒/, /^先不用排/]);
  const card = group.locator('.tw-plan-card');
  await expect(card).toHaveCount(1);
  await expect(card).toHaveAttribute('data-game', '10');
  await expect(card).toHaveAttribute('data-call', 'plan');
  await expect(card.locator('h3')).toHaveText('上市前大作');
  // 10,589 viewers on 259 channels: plan the launch day; no heat verdict beside it.
  await expect(card.locator('.tw-plan-advice .tw-verdict-chip')).toHaveText(['值得試播']);
  await expect(card.locator('.tw-plan-advice .tw-verdict-chip')).toHaveAttribute('data-group', 'trial');
  await card.locator('.tw-plan-advice .tw-verdict-chip').hover();
  await expect(card.locator('.tw-plan-advice .tw-chip-tip')).toBeVisible();
  await expect(card.locator('.tw-plan-advice .tw-chip-tip')).toHaveText(/^上市前就很多台在播：/);
  await expect(card.locator('.tw-plan-meta')).toHaveText('12/03 上市・還有 3 天・11/30 起有人播');
  await expect(card.locator('.tw-plan-early')).toHaveText('想搶先：買豪華版，12/01 00:00 起可以播');
  await expect(card.locator('.tw-plan-now')).toHaveText('現在 1,081 人看・59 台在播・每台中位數 —（待新條件收集）');
  await expect(card.locator('.tw-plan-tag')).toHaveText(['很多台在播']);
  await expect(card.locator('.tw-plan-tile[data-region="global"]')).toContainText('全球・最近 3 天最高1.1 萬那小時 259 台在播');
  await expect(card.locator('.tw-plan-tile[data-region="zh"]')).toContainText('中文區・最近 3 天最高26最多 5 台');
  // Above the list, in a ticker of its own, soonest first: both editions that
  // play early, the one nobody streams yet marked so.
  await expect(page.locator('.tw-plan-card[data-game="11"]')).toHaveCount(0);
  await expect(group.locator('.flip-ticker')).toHaveCount(0);
  const early = page.locator('#planEarlyPlay');
  await expect(page.locator('#planEarlyPlay + #streamTrendResults')).toHaveCount(1);
  await expect(early.locator('.flip-ticker-label-long')).toHaveText('想搶先開播');
  await expect(early.locator('.flip-ticker-label-short')).toBeHidden();
  // One date a line: the opening time and how early (whichever runs now; it flips on real time here).
  await expect(early.locator('.flip-ticker-track > .flip-ticker-item:not([aria-hidden])')).toHaveAttribute('aria-label',
    /^(上市前大作：買豪華版，12\/01（二）00:00 起可以播，比正式上市早 2 天|高級版先玩：買數位豪華版，12\/07（一）09:00 起可以播，比正式上市早 3 天・還沒人播)$/);
  await early.locator('.flip-ticker-more').click();
  await expect(early.locator('.flip-ticker-dialog-head h2')).toHaveText('想搶先開播：買高級版提前玩，或播免費 Demo');
  await expect(early.locator('.flip-ticker-lead')).toHaveText('2 款・資料來自 Steam 商店的「提前玩」（Advance Access）和免費 Demo，主機版不算');
  expect(await early.locator('dialog .early-row').evaluateAll(rows => rows.map(row => [row.querySelector('.early-row-name')?.textContent,
    row.querySelector('.early-row-buy')?.textContent, [...row.querySelectorAll('.early-pill')].map(pill => pill.textContent).join('|'),
    row.querySelector('.early-line')?.textContent]))).toEqual([
    ['上市前大作', '要買 豪華版', '明天開放', '提前玩 12/01（二）00:00早 2 天正式上市 12/03（四）'],
    ['高級版先玩', '要買 數位豪華版', '7 天後開放|還沒人播', '提前玩 12/07（一）09:00早 3 天正式上市 12/10（四）']]);
  await expect(early.locator('.flip-ticker-note')).toHaveText('時間都是台灣時間。');
  await early.getByRole('button', { name: '關閉想搶先開播清單' }).click();
  await expect(page.locator('#verdictFilters [data-group="pre"] .tw-plan-chip-count')).toHaveText('1');
  await page.locator('#verdictFilters [data-group="pre"]').click();
  await expect(page).toHaveURL(/group=pre/);
  await expect(page.locator('.tw-plan-group')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('a 快上市 card, and its game page, say the streams may be of a Steam demo out before the launch', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // The owner, 2026-12-04: 有可能是玩DEMO. 上市前大作's demo went up on 11/25 09:00.
  const files = planningFiles();
  (files['store_facts.json'] as { games: Record<string, Record<string, unknown>> }).games['88010'].demo = { appid: 88910, released_at: '2026-11-25T01:00:00Z' };
  for (const plan of [null, publishedPlan(files)]) {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await mockPlanning(page, { plan, files });
    await page.goto('stream-planning.html');
    const card = page.locator('.tw-plan-group[data-group="pre"] .tw-plan-card[data-game="10"]');
    await expect(card.locator('.tw-plan-early')).toHaveText('想搶先：買豪華版，12/01 00:00 起可以播');
    await expect(card.locator('.tw-plan-demo')).toHaveText('可能是在玩 Demo（11/25 上架）');
    await expect(page.locator('.tw-plan-demo')).toHaveCount(1);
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
    await early.getByRole('button', { name: '關閉想搶先開播清單' }).click();
  }
  await page.locator('.tw-plan-card[data-game="10"]').getByRole('link', { name: '詳細分析（上市前大作）', exact: true }).click();
  await expect(page.locator('#gameMeta')).toContainText('・可能是在玩 Demo（11/25 上架）');
  expect(errors).toEqual([]);
});

test('once its early play opens, a game leaves 快上市 and is judged from the opening, on the list and the game page', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  // 上市前大作's deluxe edition opened at 02:00 today, its busiest hour (the owner, 2026-12-02 23:39: 提前開玩的第一天
  // 第一個小時就會有數據，這時候也要開始給使用者建議). Worked out on the page, then from the published list.
  const files = planningFiles();
  (files['store_facts.json'] as { games: Record<string, { advance_access: { starts_at: string } }> }).games['88010'].advance_access.starts_at = '2026-11-29T18:00:00Z';
  for (const plan of [null, publishedPlan(files)]) {
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await mockPlanning(page, { plan, files });
    await page.goto('stream-planning.html');
    const card = page.locator('.tw-plan-group[data-group="trial"] .tw-plan-card[data-game="10"]');
    await expect(card).toHaveCount(1);
    await expect(page.locator('#streamTrendResults')).toHaveAttribute('aria-busy', 'false');
    await expect(page.locator('.tw-plan-group')).toHaveCount(3);
    expect(await page.locator('.tw-plan-group').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-group')))).toEqual(['hot', 'trial', 'none']);
    await expect(card.locator('.tw-plan-meta')).toHaveText('提前玩中・12/03 上市');
    await expect(card.locator('.tw-plan-early')).toHaveText('想搶先：買豪華版 已經可以播（11/30 02:00 起）');
    // Twelve hours of a median 1,000 viewers on 50 channels: the launch-day call, by 提前玩 hours; it came from 快上市.
    await expect(card.locator('.tw-plan-mark')).toHaveText('今天新進');
    const global = card.locator('.tw-plan-region[data-region="global"] .tw-verdict-chip');
    await expect(global).toHaveText('值得試播');
    await expect(card.locator('.tw-plan-region[data-region="zh"] .tw-verdict-chip')).toHaveText('先觀察');
    await global.hover();
    await expect(card.locator('.tw-plan-region[data-region="global"] .tw-chip-tip')).toHaveText(/^首日大概過關：提前玩一開放就有一定人氣/);
    await expect(card.locator('.tw-plan-tile .tw-plan-tile-label')).toHaveText(['全球・提前玩 12 小時', '中文區・提前玩 12 小時']);
    // The ticker keeps it, open now and listed.
    const early = page.locator('#planEarlyPlay');
    await early.locator('.flip-ticker-more').click();
    expect(await early.locator('dialog .early-row').evaluateAll(rows => rows.map(row => [row.querySelector('.early-row-name')?.textContent,
      [...row.querySelectorAll('.early-pill')].map(pill => pill.textContent).join('|')]))).toEqual([
      ['上市前大作', '現在就能播'], ['高級版先玩', '7 天後開放|還沒人播']]);
    await early.getByRole('button', { name: '關閉想搶先開播清單' }).click();
  }
  // The game page says the same.
  await page.locator('.tw-plan-card[data-game="10"]').getByRole('link', { name: '詳細分析（上市前大作）', exact: true }).click();
  await expect(page.locator('#gameMeta')).toHaveText(/^Steam 12\/03 上市・提前玩中/);
  await expect(page.locator('#verdictPanel .tw-verdict-tiles dt').first()).toHaveText('全球・提前玩 12 小時');
  expect(errors).toEqual([]);
});

test('the Chinese tags and the share of the biggest channel', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mockPlanning(page);
  await page.goto('stream-planning.html');
  // Worth a trial worldwide, nobody in Chinese for three days.
  const small = page.locator('.tw-plan-card[data-game="2"] .tw-plan-tag');
  await expect(small).toHaveText(['比同期撐得久', '中文區還沒什麼人播']);
  await expect(small.nth(1)).toHaveAttribute('data-tone', 'open');
  // Chinese heat on 11-29, nine in ten of its viewers on one channel.
  const big = page.locator('.tw-plan-card[data-game="3"]');
  await expect(big.locator('.tw-plan-tag')).toHaveText(['中文區多半是一台在播']);
  await expect(big.locator('.tw-plan-tag')).toHaveAttribute('data-tone', 'warn');
  await expect(big.locator('.tw-plan-now')).toHaveText(/・最大一台占 80%$/);
  await expect(page.locator('.tw-plan-card[data-game="1"] .tw-plan-now')).not.toContainText('最大一台');
  // A fall over the last three days says how much, and nothing about other launches.
  const main = page.locator('.tw-plan-card[data-game="1"]');
  await expect(main.locator('.tw-plan-tag')).toHaveText(['比同期撐得久']);
  await expect(main.locator('.tw-plan-tile[data-region="global"] .tw-plan-trend')).toHaveText('↓ 比前 3 天少 42%');
  await page.locator('#planInfoButton').click();
  await expect(page.locator('#planInfoTags')).toContainText('最近 3 天中文台沒有一個小時到 50 人');
  await expect(page.locator('#planInfoChannel')).toContainText('遊戲頁「什麼時候開」也用同一組');
  expect(errors).toEqual([]);
});

// 2026-12-06 (交接單「再看不跳頂」; the owner: 「開台選題 下面那個展開按鈕 點下去都會直接轉移到網頁上方」):
// 再看 puts the rest of its group where the button was and the page stays; a
// re-render while the list has the focus leaves the page and the focus where they are.
test('再看 opens the rest of its group in place, by mouse or keyboard, and a re-render keeps the page where it is', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const files = planningFiles();
  // Eight more games without hourly records: 沒有每小時紀錄 shows six, then 再看 3 款.
  (files['twitch_live.json'] as { candidate_games: object[] }).candidate_games.push(...Array.from({ length: 8 }, (_, i) => ({
    game_id: String(20 + i), game_name: `新進遊戲 ${i + 1}`, viewer_count: 7100 - i, streamer_count: 30,
    verification: { status: 'new', observed_at: generated } })));
  await mockPlanning(page, { files });
  for (const [width, height] of [[1440, 700], [390, 844]]) {
    for (const input of ['mouse', 'keyboard']) {
      await page.setViewportSize({ width, height });
      await page.goto('stream-planning.html');
      await expect(page.locator('#streamPlanStatus')).toContainText('趨勢算到 11/29');
      const group = page.locator('.tw-plan-group[data-group="none"]'), more = group.locator('.tw-plan-show');
      await expect(more).toHaveText('再看 3 款沒有每小時紀錄 ↓');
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
  // 我的台 changed in another tab re-renders the list while a card's link has the focus.
  await page.setViewportSize({ width: 1440, height: 700 });
  await page.goto('stream-planning.html');
  const small = page.locator('.tw-plan-card[data-game="2"]');
  await expect(small.locator('.tw-plan-rank-chip').first()).toHaveText('全球 第 2 名・這段約 300 人在看');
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
  await expect(small.locator('.tw-plan-rank-chip').first()).toHaveText('全球 第 1 名・這段約 300 人在看');
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  expect(errors).toEqual([]);
});

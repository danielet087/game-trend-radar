import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

// The deploy writes each page's first screen into its HTML (scripts/first_screens.mjs): the page
// opens with its content, and the scripts take it over without a visible change (2026-12-22, the
// owner: 「剛進網頁…畫面會突然變動很大」). The same step runs here on the built site and the fixed data.
const NOW = Date.parse('2026-10-16T04:00:00Z'), GAME = 'game-2315050.html';
let site = '';

/** 開台選題's files: two weeks of hours of a game watched all day (the one of GAME) and of one watched only from 20:00 to 24:00 in Taiwan. */
function planningFiles() {
  const HOUR = 3600000, end = Date.parse('2026-10-16T03:00:00Z'), start = end - 14 * 24 * HOUR, generated = '2026-10-16T03:12:00Z';
  const stamp = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z'), hours: Record<string, string> = {};
  const games = [['1', '整天有人看', () => true], ['2', '晚上才有人看', (at: number) => new Date(at).getUTCHours() >= 12 && new Date(at).getUTCHours() < 16]] as const;
  const rows: Record<string, Record<string, object>> = { 1: {}, 2: {} };
  for (let at = start; at <= end; at += HOUR) {
    hours[stamp(at)] = stamp(at + 720000);
    for (const [id, , watched] of games) rows[id][stamp(at)] = { generated_at: stamp(at + 720000), viewer_count: watched(at) ? 6000 : 20, streamer_count: watched(at) ? 200 : 4,
      largest_stream_viewer_count: watched(at) ? 600 : 9, streamer_counts_above_viewers: watched(at) ? [20, 12, 7, 4] : [0, 0, 0, 0],
      audience_regions: { zh: { viewer_count: 0, streamer_count: 0, measurement_source: 'helix_language_filter', streamer_counts_above_viewers: [0, 0, 0, 0] } } };
  }
  return {
    'twitch_live.json': { schema_version: 2, generated_at: generated, min_viewers: 5000, coverage: { collection_complete: true }, tracked_games: [],
      candidate_games: games.map(([id, name]) => ({ game_id: id, game_name: name, viewer_count: 6000, streamer_count: 200, verification: { status: 'new', observed_at: generated } })) },
    'twitch_series/index.json': { schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated, months: { '2026-10': hours },
      games: Object.fromEntries(games.map(([id, name]) => [id, { name, display_name: name, archive_eligible: true, tracking_status: 'active', months: ['2026-10'],
        first_hour: stamp(start), last_hour: stamp(end), sample_count: 14 * 24 + 1, release_reference: { date: '2026-10-01', precision: 'day', source: 'Steam 台灣商店' },
        steam_appids: id === '1' ? [GAME.match(/\d+/)![0]] : [] }])) },
    ...Object.fromEntries(games.flatMap(([id]) => ['', '-heat'].map(kind => [`twitch_series/${id}/2026-10${kind}.json`, { schema_version: 1, timezone: 'Asia/Taipei',
      game_id: id, month: '2026-10', ...(kind && { projection: 'stream_heat_v2' }), hours: rows[id] }]))),
  };
}

test.beforeAll(async () => {
  test.setTimeout(90_000);
  site = mkdtempSync(join(tmpdir(), 'radar-site-'));
  cpSync(resolve('dist'), site, { recursive: true });
  cpSync(join(site, 'game.html'), join(site, GAME)); // As scripts/seo_pages.py does for each listed game.
  for (const [name, json] of Object.entries(planningFiles())) {
    mkdirSync(dirname(join(site, 'data', name)), { recursive: true });
    writeFileSync(join(site, 'data', name), JSON.stringify(json));
  }
  for (const script of ['build_twitch_plan', 'build_twitch_verdicts'])
    execFileSync(process.execPath, [`scripts/${script}.mjs`, join(site, 'data'), '--now', new Date(NOW).toISOString()], { stdio: 'pipe' });
  const clock = `{ const Real = Date; globalThis.Date = class extends Real {
    constructor(...args) { super(...(args.length ? args : [${NOW}])); } static now() { return ${NOW}; } }; }`;
  const { written, failed } = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { firstScreens } from './scripts/first_screens.mjs';
    console.log(JSON.stringify(await firstScreens(${JSON.stringify(site)}, { init: ${JSON.stringify(clock)} })));`],
  { encoding: 'utf8', env: { ...process.env, CHROME_PATH: process.env.CHROME_PATH || process.env.RADAR_CHROMIUM_PATH || '' } }));
  expect(failed).toEqual([]);
  expect(written).toContain(GAME);
});
test.afterAll(() => rmSync(site, { recursive: true, force: true }));

/** Opens a page of that site with its data files held back; the returned function lets them in. What `without` names never comes. */
async function open(page: Page, address: string, without = /^$/) {
  let release = () => {};
  const held = new Promise<void>(done => { release = done; });
  // A page left with its data held back asks for it once more on its way out; between two pages, that is none of the next one's.
  if (page.url() !== 'about:blank') await page.goto('about:blank');
  await page.clock.setFixedTime(NOW);
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver(list => { for (const entry of list.getEntries()) shifts.push((entry as unknown as { value: number }).value); })
      .observe({ type: 'layout-shift', buffered: true });
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' || without.test(url.pathname)) return route.abort();
    const file = join(site, url.pathname.replace('/game-trend-radar/', ''));
    if (url.pathname.includes('/data/')) await held;
    return (existsSync(file) ? route.fulfill({ path: file }) : route.fulfill({ status: 404, body: '' })).catch(() => {});
  });
  await page.goto(address);
  return async () => {
    release();
    await expect(page.locator('html')).toHaveAttribute('data-content-ready', '1');
    await page.waitForLoadState('networkidle');
  };
}
const score = (page: Page) => page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0));
/** The words on the first screen and where they stand. */
const firstScreen = (page: Page) => page.evaluate(() => {
  document.querySelector('main')!.normalize(); // Written in, texts side by side are one.
  const walker = document.createTreeWalker(document.querySelector('main')!, NodeFilter.SHOW_TEXT), seen: string[] = [], range = document.createRange();
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    range.selectNodeContents(text);
    const box = range.getBoundingClientRect();
    if (text.textContent!.trim() && box.height && box.top < innerHeight && box.right > 0 && box.left < innerWidth && (text.parentElement as HTMLElement).checkVisibility({ visibilityProperty: true }))
      seen.push(`${Math.round(box.left)},${Math.round(box.top)} ${text.textContent!.trim()}`);
  }
  return seen;
});

for (const [address, content] of [['index.html', '.home-hero-title'], ['games.html', '.game-card'], ['upcoming.html', '.game-card'], ['growth.html', '.growth-row'], ['stream-planning.html', '.tw-plan-card'],
  [GAME, '#gameTitle']] as const) {
  test(`${address} opens with its content, and the live content changes nothing`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const release = await open(page, address);
    await expect(page.locator(content).first()).toBeVisible();
    await expect(page.locator('.site-header')).toBeVisible();
    const before = await firstScreen(page);
    expect(before.length).toBeGreaterThan(10);
    await release();
    await expect(page.locator('html')).toHaveAttribute('data-first-screen', '0');
    expect(await firstScreen(page)).toEqual(before);
    expect(await score(page)).toBeLessThan(0.02);
  });
}

test('a phone opens with the month\'s name and its buttons', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const release = await open(page, 'index.html');
  await expect(page.locator('#monthLabel')).toHaveText('2026.10');
  await expect(page.locator('#monthTabs .month-tab')).toHaveCount(8);
  await expect(page.locator('#homeReleases')).toBeHidden();
  const before = await firstScreen(page);
  await release();
  expect(await firstScreen(page)).toEqual(before);
  expect(await score(page)).toBeLessThan(0.02);
});

test('a card in the first screen opens the game at once, before any data is in', async ({ page }) => {
  await open(page, 'upcoming.html');
  await page.locator('#gamesGrid a[href="./game-2315050.html"]').first().click();
  await expect(page).toHaveURL(/\/game-2315050\.html$/);
  await expect(page.locator('#gameTitle')).toBeVisible();
});

test('an address with a search does not show the whole list first', async ({ page }) => {
  const release = await open(page, 'games.html?q=Nomad');
  await expect(page.locator('#gamesGrid .game-card').first()).toBeHidden();
  await release();
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(1);
  await expect(page.locator('#gamesGrid .game-card').first()).toBeVisible();
});

test('我的收藏 opens empty for a first visitor, and holds the place of saved games', async ({ page }) => {
  await open(page, 'saved.html');
  await expect(page.locator('#gamesGrid .empty-state')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('game-trend-radar:saved:v1', '[2315050]'));
  await page.reload();
  await expect(page.locator('#gamesGrid .empty-state')).toBeHidden();
  expect((await page.locator('#gamesGrid').boundingBox())!.height).toBeGreaterThan(300);
});

test('a date without data keeps none of today\'s numbers from the first screen', async ({ page }) => {
  await (await open(page, 'stream-planning.html?stream_date=2026-09-01'))();
  await expect(page.locator('#streamPlanStatus')).toHaveText('09/01 沒有已發布的觀測快照。');
  await expect(page.locator('#planCurrentCount')).toBeEmpty();
  for (const count of await page.locator('#verdictFilters .tw-plan-chip-count').all()) await expect(count).toBeEmpty();
  await expect(page.locator('#streamTrendResults')).toBeEmpty();
});

test('開台選題 with a 我的台 of their own waits for that list, not showing the default one first', async ({ page }) => {
  await (await open(page, 'stream-planning.html'))();
  const whose = page.locator('.tw-plan-slot'), viewers = page.locator('.tw-plan-card[data-game="1"] .tw-plan-number').first(), line = page.locator('.tw-plan-fold');
  const ask = page.locator('#planChannelAsk');
  await expect(whose).toHaveText('人數是你的時段 11:00～15:00');
  await expect(line).toBeVisible();
  await expect(ask).toBeVisible();
  await page.evaluate(() => localStorage.setItem('game-trend-radar:my-channel:v1', '{"viewers":60,"start":20,"end":24}'));
  const release = await open(page, 'stream-planning.html');
  await expect(page.locator('#streamPlanStatus')).toHaveText(/ 更新$/);
  for (const part of [whose, viewers, line, ask]) await expect(part).toBeHidden();
  await release();
  await expect(viewers).toBeVisible();
  await expect(whose).toHaveText('人數是你的時段 20:00～24:00');
  await expect(page.locator('#planChannelStart')).toHaveValue('20');
  await expect(ask).toBeHidden();
  // From the first paint: the page's own scripts have not run here, only the one before it.
  await open(page, 'stream-planning.html', /\/app\/(?!first-)[^/]+\.js$/);
  for (const part of [viewers, ask]) await expect(part).toBeHidden();
});

test('開台選題 asks a first visitor for 我的台 until they set it or keep the default one', async ({ page }) => {
  await (await open(page, 'stream-planning.html'))();
  const ask = page.locator('#planChannelAsk'), card = page.locator('.tw-plan-card').first();
  await expect(ask).toHaveText('這是預設的，先改成你的台，結果才準就用這個');
  await page.getByRole('button', { name: '就用這個' }).click();
  await expect(ask).toBeHidden();
  await expect(page.locator('#planChannelViewers')).toBeFocused();
  // Kept: the list written in is theirs, so it stands at once and nothing asks again.
  const release = await open(page, 'stream-planning.html');
  await expect(card.locator('.tw-plan-number').first()).toBeVisible();
  await expect(ask).toBeHidden();
  await release();
  await expect(ask).toBeHidden();
  expect(await score(page)).toBeLessThan(0.02);
});

test('開台選題 opens on the region kept on this device, not showing both first', async ({ page }) => {
  await open(page, 'games.html');
  await page.evaluate(() => localStorage.setItem('game-trend-radar:settings:v1', '{"region":"zh"}'));
  const release = await open(page, 'stream-planning.html'), worldwide = page.locator('.tw-plan-region[data-region="global"]'), region = page.locator('#audienceRegion');
  await expect(page.locator('#streamPlanStatus')).toHaveText(/ 更新$/);
  for (const part of [worldwide.first(), region]) await expect(part).toBeHidden();
  // 我的台 is not set: its default fields stand, and the page asks for it.
  await expect(page.locator('#planChannelStart')).toBeVisible();
  await expect(page.locator('#planChannelAsk')).toBeVisible();
  await release();
  await expect(region).toBeVisible();
  await expect(region).toHaveValue('zh');
  await expect(worldwide).toHaveCount(0);
  await expect(page.locator('.tw-plan-fold').first()).toBeVisible();
});

for (const [size, width] of [['a computer', 1440], ['a small computer', 1024], ['a phone', 390]] as const)
  test(`開台選題 on ${size} waits for the list of 我的條件 kept on this device, and moves nothing`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, 'games.html');
    // GAME is in the fixed catalog, in Chinese. Nobody lists the languages of the other game, watched at night only.
    await page.evaluate(() => { localStorage.setItem('game-trend-radar:settings:v1', '{"language":"tchinese"}'); localStorage.setItem('game-trend-radar:my-channel:v1', '{"viewers":60,"start":11,"end":15}'); });
    const release = await open(page, 'stream-planning.html'), names = page.locator('.tw-plan-card h3'), field = page.locator(width < 900 ? '#planTermsSummary' : '#planTermsLanguage');
    await expect(page.locator('#streamPlanStatus')).toHaveText(/ 更新$/);
    await expect(page.locator('.tw-plan-card')).toHaveCount(1);
    for (const part of [names.first(), page.locator('.tw-plan-fold').first(), field]) await expect(part).toBeHidden();
    await release();
    await expect(names).toHaveText(['整天有人看']);
    await expect(field).toBeVisible();
    await expect(page.locator('.tw-plan-fold')).toHaveCount(0);
    await expect(page.locator('#planTermsUnsure')).toHaveText('另有 1 款查不到語言也列出來');
    expect(await score(page)).toBeLessThan(0.02);
  });

for (const [size, width] of [['a computer', 1440], ['a phone', 390]] as const)
  test(`a list on ${size} never shows the games that a language kept on this device leaves out`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, 'games.html');
    await page.evaluate(() => localStorage.setItem('game-trend-radar:settings:v1', '{"language":"tchinese"}'));
    const cards = page.locator('#gamesGrid .game-card'), field = page.locator('#languageFilter'), platform = page.locator('#platformFilter button').first();
    // From the first paint: the page's own scripts have not run here, only the one before it.
    await open(page, 'upcoming.html', /\/app\/(?!first-)[^/]+\.js$/);
    await expect(cards).not.toHaveCount(0);
    for (const part of [cards.first(), page.locator('#resultCount'), field, platform]) await expect(part).toBeHidden();
    const release = await open(page, 'upcoming.html');
    await expect(cards.first()).toBeHidden();
    if (width > 800) for (const part of [field, platform]) await expect(part).toBeVisible();
    await expect(field).toHaveValue('tchinese');
    await release();
    await expect(cards).toHaveCount(8);
    await expect(cards.first()).toBeVisible();
    await expect(cards.locator('.card-language')).toHaveText(Array(8).fill('繁中'));
    expect(await score(page)).toBeLessThan(0.02);
  });

test("a game page says whose 我的台 its conclusions are for, and keeps the default one's from a visitor with their own", async ({ page }) => {
  await (await open(page, GAME))();
  const whose = page.locator('#gameChannelText'), why = page.locator('#gameVerdict .game-verdict-why').first();
  await expect(whose).toHaveText('還沒設定「我的台」，先照平常 60 人・11:00～15:00算');
  await expect(why).toBeVisible();
  await page.evaluate(() => localStorage.setItem('game-trend-radar:my-channel:v1', '{"viewers":30,"start":20,"end":24}'));
  const release = await open(page, GAME);
  await expect(page.locator('#gameTitle')).toBeVisible();
  for (const part of [whose, why]) await expect(part).toBeHidden();
  // Nor is theirs named before the file is in: a game of 提前試玩 has no such line.
  await expect(whose).toHaveText('還沒設定「我的台」，先照平常 60 人・11:00～15:00算');
  await release();
  await expect(whose).toHaveText('照「我的台」算：平常 30 人・20:00～24:00');
  await expect(why).toBeVisible();
  expect(await score(page)).toBeLessThan(0.02);
});

test('a page whose first screen was not written in works as before', async ({ page }) => {
  await page.clock.setFixedTime(NOW);
  await page.goto('games.html');
  await expect(page.locator('#gamesGrid .game-card').first()).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-first-screen', /./);
});

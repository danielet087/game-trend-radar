import { test, expect, type Page } from '@playwright/test';
import { publishPlans } from './support/plans';

// 我的條件 and ♡ 只看收藏 on 開台選題, 2026-11-30 13:30 (Taiwan time). 2026-12-23, the owner: 「選一次條件，開台選題和
// 清單都照著篩」, 「卡片不加字，只是少幾張」. The deploy's own scripts work out the list, and what is asked of each game.
const HOUR = 3600000, stamp = (at: number) => new Date(at).toISOString().replace('.000Z', 'Z');
const START = Date.parse('2026-11-20T00:00:00+08:00'), END = Date.parse('2026-11-30T13:00:00+08:00'), generated = '2026-11-30T05:15:00Z';
const busy = { viewer_count: 6000, streamer_count: 200, streamer_counts_above_viewers: [20, 12, 7, 4] }, quiet = { viewer_count: 20, streamer_count: 4, streamer_counts_above_viewers: [0, 0, 0, 0] };
const zh = { viewer_count: 0, streamer_count: 0, measurement_source: 'helix_language_filter', streamer_counts_above_viewers: [0, 0, 0, 0] };
type Game = { name: string, appid?: number, igdb?: number, languages?: string[], price?: number, row?: object, launch?: string };
const games: Record<string, Game> = {
  1: { name: '繁中遊戲', appid: 77001, languages: ['tchinese', 'english'], price: 448 },
  2: { name: '簡中免費', appid: 77002, languages: ['schinese'], price: 0 },
  3: { name: '英文遊戲', appid: 77003, languages: ['english'], price: 1490 },
  // On none of the lists: nobody says its languages, price or platforms.
  4: { name: '沒有資料' },
  // Nobody watches it: folded under 先不用排.
  5: { name: '冷門繁中', appid: 77005, languages: ['tchinese'], price: 90, row: quiet },
  // On PS5 for IGDB, its languages and price unknown.
  6: { name: '主機遊戲', igdb: 990006 },
  // Not out yet: its deluxe edition plays from 12/07, and nobody streams it.
  7: { name: '還沒上市', appid: 77007, languages: ['tchinese'], row: { viewer_count: 0, streamer_count: 0 }, launch: '2026-12-10T01:00:00Z' },
};
const from = <T>(entry: (id: string, game: Game) => [string, T][]) => Object.fromEntries(Object.entries(games).flatMap(([id, game]) => entry(id, game))) as Record<string, T>;
const listed = (id: string, { name, appid }: Game) => ({ game_id: id, game_name: name, viewer_count: 6000, streamer_count: 200,
  verification: { status: 'new', observed_at: generated }, ...(appid && { steam_matches: [{ steam_appid: String(appid), display_name: name }] }) });
const hours = [...Array((END - START) / HOUR + 1).keys()].map(hour => START + hour * HOUR);
const files: Record<string, unknown> = {
  'twitch_live.json': { schema_version: 2, generated_at: generated, min_viewers: 5000, coverage: { collection_complete: true },
    candidate_games: Object.entries(games).filter(([, game]) => !game.launch).map(([id, game]) => listed(id, game)),
    tracked_games: Object.entries(games).filter(([, game]) => game.launch).map(([id, game]) => listed(id, game)) },
  'twitch_tracking.json': { schema_version: 1, updated_at: generated, games: from((id, { name, appid, launch }) => launch ? [[id, { status: 'active', steam_matches: [{ steam_appid: String(appid), display_name: name }],
    tracking_sources: { [`steam:${appid}`]: { status: 'active', first_seen_at: '2026-11-19T10:00:00Z', release_at: launch, expires_at: '2027-01-09T01:00:00Z' } } }]] : []) },
  'catalog.json': { version: 3, generated_at: generated, count: 5, games: Object.values(games).filter(game => game.appid).map(({ name, appid, languages, launch }) => ({ appid, name, followers: 9000,
    release_start: launch?.slice(0, 10) ?? '2026-11-20', ...(launch && { release_time_utc: launch }), language_support: Object.fromEntries(languages!.map(code => [code, true])) })) },
  'store_facts.json': { schema_version: 1, checked_at: generated, currency: 'TWD', country: 'TW', games: from((_, { appid, price, launch }) => !appid ? [] : [[String(appid), { checked_at: generated,
    ...(price !== undefined && { price: price ? { free: false, final_cents: price * 100 } : { free: true } }), ...(launch && { advance_access: { starts_at: '2026-12-07T01:00:00Z', editions: ['還沒上市 豪華版'] } }) }]]) },
  'twitch_profiles.json': { schema_version: 1, games: from((id, { name, igdb }) => igdb ? [[id, { twitch_game_id: id, igdb_id: igdb, name, platforms: [{ id: 167, name: 'PlayStation 5' }], releases: [], steam_appids: [] }]] : []) },
  'twitch_series/index.json': { schema_version: 1, timezone: 'Asia/Taipei', generated_at: generated, months: { '2026-11': Object.fromEntries(hours.map(at => [stamp(at), stamp(at + 600000)])) },
    games: from((id, { name, appid, launch }) => [[id, { name, display_name: name, archive_eligible: true, tracking_status: 'active', months: ['2026-11'], first_hour: stamp(START), last_hour: stamp(END), sample_count: hours.length,
      release_reference: { date: launch?.slice(0, 10) ?? '2026-11-20', precision: 'day', source: 'Steam 台灣商店', ...(appid && { steam_appid: String(appid) }) } }]]) },
  ...from((id, { row = busy }) => ['', '-heat'].map(kind => [`twitch_series/${id}/2026-11${kind}.json`, { schema_version: 1, timezone: 'Asia/Taipei', game_id: id, month: '2026-11', ...(kind && { projection: 'stream_heat_v2' }),
    hours: Object.fromEntries(hours.map(at => [stamp(at), { generated_at: stamp(at + 600000), ...row, audience_regions: { zh } }])) }])),
};

async function open(page: Page, { address = 'stream-planning.html', width = 1280, saved = null as unknown[] | null, settings = null as object | null } = {}) {
  await page.setViewportSize({ width, height: 900 });
  await page.clock.setFixedTime(new Date('2026-11-30T13:30:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  for (const name of ['twitch_steam_mapping', 'steam_references', 'nintendo_upcoming']) await page.route(`**/data/${name}.json`, route => route.fulfill({ status: 404, body: '{}' }));
  for (const [name, json] of Object.entries(files)) await page.route(`**/data/${name}`, route => route.fulfill({ json }));
  await publishPlans(page);
  await page.addInitScript(([ids, kept]) => {
    if (ids) localStorage['game-trend-radar:saved:v1'] ??= JSON.stringify(ids);
    if (kept) localStorage['game-trend-radar:settings:v1'] ??= JSON.stringify(kept);
  }, [saved, settings] as const);
  await page.goto(address);
  await expect(page.locator('html')).toHaveAttribute('data-content-ready', '1');
}
const names = (page: Page) => page.locator('#streamTrendResults .tw-plan-card h3');
const count = (page: Page, group: string) => page.locator(`#verdictFilters button[data-group="${group}"] .tw-plan-chip-count`);
const unsure = (page: Page) => page.locator('#planTermsUnsure');
const language = (page: Page) => page.locator('#planTermsLanguage'), price = (page: Page) => page.locator('#planTermsPrice');

const terms = (page: Page) => page.locator('#planTerms'), ticker = (page: Page) => page.locator('#planEarlyPlay');

test('我的條件 keeps the games that fit on the list, and says how many nobody can tell of', async ({ page }) => {
  await open(page);
  const all = ['繁中遊戲', '簡中免費', '英文遊戲', '沒有資料', '主機遊戲'], clear = terms(page).getByRole('button', { name: '清除' });
  await expect(names(page)).toHaveText(all);
  await expect(count(page, 'skip')).toHaveText('1');
  await expect(ticker(page)).toBeVisible();
  for (const part of [clear, unsure(page)]) await expect(part).toBeHidden();
  const card = page.locator('.tw-plan-card[data-game="1"]'), words = await card.innerText();
  await language(page).selectOption({ label: '有繁中' });
  await expect(names(page)).toHaveText(['繁中遊戲']);
  await expect(count(page, 'all')).toHaveText('2');
  await expect(count(page, 'hot')).toHaveText('1');
  await expect(page.locator('#planCurrentCount')).toHaveText('2');
  await expect(unsure(page)).toHaveText('另有 2 款查不到語言也列出來');
  // The cards say nothing more, there are only fewer of them.
  expect(await card.innerText()).toBe(words);
  await unsure(page).getByRole('button').click();
  await expect(names(page)).toHaveText(['繁中遊戲', '沒有資料', '主機遊戲']);
  await expect(count(page, 'all')).toHaveText('4');
  await expect(unsure(page)).toHaveText('含 2 款查不到語言不要列');
  await unsure(page).getByRole('button').click();
  await expect(names(page)).toHaveText(['繁中遊戲']);
  // Two at once: only 冷門繁中, folded as before. The game that is not out has no price yet, so the 提前玩 line goes too.
  await expect(ticker(page)).toBeVisible();
  await price(page).selectOption({ label: 'NT$200 以內' });
  await expect(names(page)).toHaveCount(0);
  await expect(page.locator('.tw-plan-folded')).toHaveText(/先不用排\s*1 款/);
  await expect(unsure(page)).toHaveText('另有 2 款查不到語言或價格也列出來');
  await expect(ticker(page)).toBeHidden();
  // Kept on this device, and not in the address: a shared link shows everyone their own.
  expect(new URL(page.url()).search).toBe('');
  await page.reload();
  await expect(page.locator('.tw-plan-folded')).toHaveText(/先不用排\s*1 款/);
  await expect(language(page)).toHaveValue('tchinese');
  await expect(price(page)).toHaveValue('200');
  await clear.click();
  await expect(names(page)).toHaveText(all);
  await expect(language(page)).toBeFocused();
  for (const part of [clear, unsure(page)]) await expect(part).toBeHidden();
  await price(page).selectOption({ label: '免費' });
  await expect(names(page)).toHaveText(['簡中免費']);
  await price(page).selectOption({ label: 'NT$1,000 以內' });
  await expect(names(page)).toHaveText(['繁中遊戲', '簡中免費']);
});

test('on a phone one button says what is asked for and opens the choices', async ({ page }) => {
  await open(page, { width: 390 });
  const toggle = page.locator('#planTermsToggle'), summary = page.locator('#planTermsSummary'), platform = (name: string) => terms(page).getByRole('button', { name, exact: true });
  await expect(toggle).toHaveText('我的條件語言、價格、平台選 ›');
  await expect(platform('PS5')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await platform('PS5').click();
  await expect(platform('PS5')).toHaveAttribute('aria-pressed', 'true');
  await expect(names(page)).toHaveText(['主機遊戲']);
  await expect(unsure(page)).toHaveText('另有 1 款查不到平台也列出來');
  await platform('PC').click();
  await expect(names(page)).toHaveText(['繁中遊戲', '簡中免費', '英文遊戲', '主機遊戲']);
  await expect(summary).toHaveText('PC、PS5');
  await platform('PS5').click();
  await expect(names(page)).toHaveText(['繁中遊戲', '簡中免費', '英文遊戲']);
  // Everything at once on the smallest phone: the button grows, its name stays on one line and nothing is wider than the screen.
  await page.setViewportSize({ width: 320, height: 700 });
  await language(page).selectOption({ label: '有中文（繁或簡）' });
  await price(page).selectOption({ label: 'NT$1,000 以內' });
  await platform('NS2').click();
  await platform('♡ 只看收藏').click();
  await expect(summary).toHaveText('有中文（繁或簡）・NT$1,000 以內・PC、NS2・只看收藏');
  await expect(names(page)).toHaveCount(0);
  const sizes = await terms(page).evaluate(row => [Math.round(row.querySelector('strong')!.offsetHeight / 18), document.documentElement.scrollWidth - innerWidth,
    ...[...row.querySelectorAll<HTMLElement>('button, select')].filter(part => part.checkVisibility()).map(part => Math.min(part.offsetHeight, part.offsetWidth))]);
  expect(sizes.slice(0, 2)).toEqual([1, 0]);
  expect(Math.min(...sizes.slice(2))).toBeGreaterThanOrEqual(44);
  await toggle.click();
  await expect(platform('PC')).toBeHidden();
  await expect(toggle).toHaveText(/^我的條件.*改 ›$/);
});

test('♡ 只看收藏 lists the saved games of the day without folding, until the next visit', async ({ page }) => {
  await open(page, { saved: [77005, 'igdb:990006', 3219630] });
  const only = terms(page).getByRole('button', { name: '只看收藏' });
  await only.click();
  await expect(names(page)).toHaveText(['主機遊戲', '冷門繁中']);
  await expect(count(page, 'all')).toHaveText('2');
  await expect(ticker(page)).toBeHidden();
  // Off the list from another tab: off this one too.
  const save = (ids: unknown[]) => page.evaluate(value => { localStorage['game-trend-radar:saved:v1'] = value;
    dispatchEvent(new StorageEvent('storage', { key: 'game-trend-radar:saved:v1', newValue: value })); }, JSON.stringify(ids));
  await save([77005, 3219630]);
  await expect(names(page)).toHaveText(['冷門繁中']);
  // It is on in the address, for the way back from 詳細分析, and a visit without it lists everything.
  await expect(page).toHaveURL(/\?saved=1$/);
  await names(page).first().locator('xpath=ancestor::article').getByRole('link', { name: '詳細分析' }).click();
  await page.locator('#historyBack').click();
  await expect(only).toHaveAttribute('aria-pressed', 'true');
  await expect(names(page)).toHaveText(['冷門繁中']);
  await save([3219630]);
  await expect(page.locator('.tw-plan-empty')).toHaveText('這份清單裡沒有你收藏的遊戲。');
  await save([]);
  await expect(page.locator('.tw-plan-empty')).toHaveText('還沒有收藏遊戲，在遊戲頁按 ♡ 就能收藏。');
  await page.goto('stream-planning.html');
  await expect(names(page)).toHaveCount(5);
  await expect(only).toHaveAttribute('aria-pressed', 'false');
});

test('a search says when 我的條件 hides what it finds', async ({ page }) => {
  await open(page, { settings: { language: 'tchinese' } });
  const empty = page.locator('.tw-plan-empty');
  await expect(names(page)).toHaveText(['繁中遊戲']);
  await page.locator('#gameSearch').fill('英文');
  await expect(empty).toHaveText('找到 1 款，被「我的條件」濾掉了。');
  await expect(page.locator('#streamGameMatches a')).toHaveText('英文遊戲查看詳細分析 →');
  await page.locator('#gameSearch').fill('沒有這款');
  await expect(empty).toHaveText('找不到遊戲，試試英文名稱或遊戲 ID。');
});

test('the list follows a choice made on another page: in another tab, or before the browser\'s back', async ({ page }) => {
  await open(page, { settings: { language: 'tchinese', platforms: ['PC'] } });
  await expect(names(page)).toHaveText(['繁中遊戲']);
  const keep = (settings: object, event: string) => page.evaluate(([value, name]) => { localStorage['game-trend-radar:settings:v1'] = value;
    dispatchEvent(name === 'storage' ? new StorageEvent('storage', { key: 'game-trend-radar:settings:v1', newValue: value }) : new PageTransitionEvent('pageshow', { persisted: true })); },
  [JSON.stringify(settings), event] as const);
  await keep({ language: 'schinese', platforms: ['PC'] }, 'storage');
  await expect(names(page)).toHaveText(['簡中免費']);
  await expect(language(page)).toHaveValue('schinese');
  await keep({ language: 'no-such-language', platforms: 'PS5', price: null }, 'pageshow');
  await expect(names(page)).toHaveCount(5);
  await expect(language(page).locator('option:checked')).toHaveText('不限');
  // One choice made here leaves the others as they are kept.
  await page.evaluate(() => { localStorage['game-trend-radar:settings:v1'] = '{"language":"english","region":"both"}'; });
  await price(page).selectOption({ label: 'NT$500 以內' });
  expect(await page.evaluate(() => JSON.parse(localStorage['game-trend-radar:settings:v1']))).toEqual({ language: 'english', region: 'both', price: '500' });
});

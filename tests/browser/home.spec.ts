import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The home page after the Nintendo-style layout: a focus carousel, the 近期新作
// strip around today, the release calendar with month tabs, and on phones the
// calendar as a dated list. The fixture data is frozen, so two clocks are used:
// 2026-10-01 noon in Taiwan has Steam games within two weeks (carousel and
// strip), and the fixture's own time (11/18) has one earlier release this month.
const DATA = 'tests/fixtures/site-data';
const fixtureTime = new Date(JSON.parse(readFileSync(resolve(DATA, 'catalog.json'), 'utf8')).generated_at);
const october = new Date('2026-10-01T04:00:00Z');
const phone = { width: 390, height: 844 };

async function open(page: Page, time: Date, path = 'index.html') {
  await page.clock.install({ time });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.goto(path);
}

/** Stop the clock so the carousel only moves when a test advances time. */
async function holdClock(page: Page) {
  // A busy page can run past that moment before the clock stops: then the next one is taken.
  await expect(async () => page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 100))).toPass();
}

test('the carousel shows the five most-followed Steam games of the next two weeks and never changes by itself', async ({ page }) => {
  await open(page, october);
  const hero = page.locator('#homeHero');
  await expect(hero).toBeVisible();
  const tabs = hero.getByRole('tab');
  await expect(tabs).toHaveCount(5);
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.first()).toContainText(/\d\d\.\d\d（.）/);
  const slide = hero.getByRole('tabpanel');
  await expect(slide).toHaveCount(1);
  // The latest official count (followers.json, 11/14), not the catalog's 396,361 from 10/16.
  await expect(slide.locator('.home-hero-meta')).toHaveText('Steam · 410,124 人關注');
  await expect(slide.locator('.home-hero-when')).toContainText('還有 14 天');
  await expect(hero.locator('.home-hero-count')).toHaveText('1 / 5');
  await expect(hero.getByRole('button', { name: /輪播/ })).toHaveCount(0);

  await holdClock(page);
  await page.clock.runFor(20_000);
  await expect(hero.locator('.home-hero-count')).toHaveText('1 / 5');
});

test('a click or the arrow keys change the slide, and it stays', async ({ page }) => {
  await open(page, october);
  const hero = page.locator('#homeHero');
  const tabs = hero.getByRole('tab');
  await expect(tabs).toHaveCount(5);
  await holdClock(page);

  await tabs.nth(3).click();
  await expect(hero.locator('.home-hero-count')).toHaveText('4 / 5');
  await page.clock.runFor(13_000);
  await expect(hero.locator('.home-hero-count')).toHaveText('4 / 5');

  await tabs.nth(4).click();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('End');
  await expect(tabs.nth(4)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.first()).toHaveAttribute('tabindex', '0');
  await expect(tabs.nth(1)).toHaveAttribute('tabindex', '-1');
});

test.describe('on a phone', () => {
  test.use({ viewport: phone, hasTouch: true, isMobile: true });

  test('a finger turns the carousel sideways, and scrolls the page up and down', async ({ page }) => {
    await open(page, october);
    const hero = page.locator('#homeHero'), count = hero.locator('.home-hero-count'), slides = hero.getByRole('tabpanel');
    await expect(count).toHaveText('1 / 5');
    // As the browser itself reads a finger: it keeps a scroll and hands the page a swipe.
    const browser = await page.context().newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x?: number, y?: number) =>
      browser.send('Input.dispatchTouchEvent', { type, touchPoints: x === undefined ? [] : [{ x, y: y! }] });
    const link = (await slides.locator('.home-hero-link').boundingBox())!, y = link.y + link.height / 2; // Every swipe starts on the link.
    const drag = async (from: number, to: number, down = 0) => {
      await touch('touchStart', from, y);
      for (let step = 1; step <= 5; step++) await touch('touchMove', from + (to - from) * step / 5, y + down * step / 5);
    };
    const swipe = async (from: number, to: number, shows: string) => {
      await drag(from, to);
      await touch('touchEnd');
      await expect(slides).toHaveCount(1);
      await expect(count).toHaveText(shows);
    };

    await drag(300, 120);
    await expect(slides).toHaveCount(2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(phone.width);
    await touch('touchEnd');
    await expect(slides).toHaveCount(1);
    await expect(count).toHaveText('2 / 5');
    await expect(hero.getByRole('tab').nth(1)).toHaveAttribute('aria-selected', 'true');
    await swipe(120, 300, '1 / 5');
    await swipe(120, 300, '5 / 5');
    await swipe(300, 275, '5 / 5'); // Too short to mean the next game.
    await swipe(300, 120, '1 / 5');

    await drag(200, 200, -200);
    await touch('touchEnd');
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(100);
    await expect(count).toHaveText('1 / 5');
    await expect(page).toHaveURL(/index\.html$/);
  });
});

test('a desktop opens on the carousel and the days of 近期新作', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, october);
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
  await expect(page.locator('.release-day-label').first()).toBeVisible();
  await expect(page.locator('.home-hero-title').filter({ visible: true })).toBeVisible();
  expect((await page.locator('.home-hero-stage').boundingBox())!.height).toBe(330);
  const day = (await page.locator('.release-day.is-today .release-day-label').boundingBox())!;
  expect(day.y + day.height).toBeLessThan(900);
  // When the data was read is the page's last line.
  expect(await top('#dataStatus')).toBeGreaterThan(await top('.home-more'));
});

test('a phone reaches the calendar right after the carousel', async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page, october);
  await expect(page.locator('.home-hero-title').filter({ visible: true })).toBeVisible();
  expect((await page.locator('#releaseCalendar').boundingBox())!.y).toBeLessThanOrEqual(780);
});

test('the month says only the marks its days have', async ({ page }) => {
  await open(page, fixtureTime, 'index.html?view=calendar');
  const legend = page.locator('#calendarHelp > [data-legend]').filter({ visible: true });
  for (const month of ['2026-11', '2026-10', '2026-12', '2027-01']) {
    await page.goto(`index.html?view=calendar&month=${month}`);
    await expect(page.locator('html')).toHaveAttribute('data-content-ready', '1');
    const marks = await page.locator('#calendarGrid').evaluate(grid => Object.entries({ 'new-platform': '.day-game.is-new-platform',
      early: '.day-platform.is-early', demo: '.day-platform.is-demo', unconfirmed: '.day-platform.is-unconfirmed' })
      .filter(([, selector]) => grid.querySelector(selector)).map(([name]) => name));
    expect(await legend.evaluateAll(items => items.map(item => (item as HTMLElement).dataset.legend)), month).toEqual(marks);
  }
});

test('near the end of a month a phone\'s list goes on into the next one', async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page, new Date('2026-11-29T04:00:00Z'));
  const list = page.locator('#gamesGrid.schedule-list'), next = list.locator('.schedule-next');
  await expect(page.locator('#homeReleases')).toBeHidden();
  await expect(next).toHaveText(/^看 12 月全部 \d+ 款$/);
  expect(await list.locator('.game-card').count()).toBeGreaterThanOrEqual(5);
  const days = await list.locator('.schedule-date').evaluateAll(items => items.map(item => [(item as HTMLElement).dataset.date!, item.querySelector('.schedule-day')!.textContent]));
  const ahead = days.filter(([date]) => date! >= '2026-12-01');
  expect(ahead.length).toBeGreaterThan(0);
  for (const [date, text] of ahead) expect(text).toBe(`12/${Number(date!.slice(8))}`);
  // A search is about this month only.
  await page.getByRole('searchbox').fill('e');
  await expect(next).toHaveCount(0);
  await expect(list.locator('.schedule-date[data-date^="2026-12"]')).toHaveCount(0);
  await page.getByRole('searchbox').fill('');
  await next.click();
  await expect(page.locator('#monthLabel')).toHaveText('2026.12');
  await expect(next).toHaveCount(0);
  // A wide screen keeps to the month it shows.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('index.html?view=list');
  await expect(page.locator('.release-day').first()).toBeVisible();
  await expect(next).toHaveCount(0);
});

test('the carousel save button follows the shared favorites', async ({ page }) => {
  await open(page, october);
  const save = page.locator('#homeHero').getByRole('tabpanel').locator('.home-hero-save');
  await expect(save).toHaveAttribute('aria-pressed', 'false');
  await save.click();
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await expect(save).toHaveAccessibleName(/^取消收藏 /);
});

test('近期新作 opens on today with the past week to the left, and the week buttons jump', async ({ page }) => {
  await open(page, october);
  const strip = page.locator('#homeReleases');
  const scroller = strip.locator('.releases-scroller');
  await expect(strip.locator('.release-day').first()).toBeVisible();
  // The first day from today sits at the left edge, after a 72px peek of the past.
  const opening = await scroller.evaluate(element => {
    const first = [...element.querySelectorAll<HTMLElement>('.release-day')].find(day => day.dataset.date! >= '2026-10-01')!;
    return { date: first.dataset.date, left: Math.round(first.getBoundingClientRect().left - element.getBoundingClientRect().left), scrolled: element.scrollLeft };
  });
  expect(opening.date).toBe('2026-10-01');
  expect(opening.scrolled).toBeGreaterThan(0);
  expect(Math.abs(opening.left - 72)).toBeLessThanOrEqual(2);
  await expect(strip.locator('.release-day.is-today')).toHaveAttribute('data-date', '2026-10-01');
  await expect(strip.locator('.release-day.is-today .release-day-label')).toContainText('今天');
  await expect(strip.locator('.release-day.is-past').first()).toBeAttached();
  await expect(strip.locator('.release-card-link').first()).toHaveAttribute('href', /^\.\/game-(?:igdb-)?\d+\.html/);

  const week = (label: string) => strip.locator('.releases-weeks').getByRole('button', { name: label });
  await expect(week('本週')).toHaveAttribute('aria-current', 'true');
  await expect(week('上週')).not.toHaveAttribute('aria-current', 'true');
  await week('下週').click();
  await expect(week('下週')).toHaveAttribute('aria-current', 'true');
  await expect(week('本週')).not.toHaveAttribute('aria-current', 'true');
  const next = await scroller.evaluate(element => {
    const box = element.getBoundingClientRect();
    return [...element.querySelectorAll<HTMLElement>('.release-day')]
      .find(day => day.getBoundingClientRect().right > box.left + 73)?.dataset.date;
  });
  expect(next! >= '2026-10-04' && next! <= '2026-10-10').toBe(true);
  await week('上週').click();
  await expect(week('上週')).toHaveAttribute('aria-current', 'true');
  const before = await scroller.evaluate(element => element.scrollLeft);
  await strip.getByRole('button', { name: '往後看' }).click();
  await expect.poll(() => scroller.evaluate(element => element.scrollLeft)).toBeGreaterThan(before);
});

test('each strip day keeps three cards and links the rest to that date', async ({ page }) => {
  await open(page, october);
  const days = page.locator('#homeReleases .release-day');
  await expect(days.first()).toBeVisible();
  const counts = await days.evaluateAll(groups => groups.map(group => ({
    cards: group.querySelectorAll('.release-card').length,
    more: group.querySelector<HTMLAnchorElement>('.release-more a')?.getAttribute('href') || null,
    date: (group as HTMLElement).dataset.date,
  })));
  expect(counts.every(day => day.cards >= 1 && day.cards <= 3)).toBe(true);
  const crowded = counts.find(day => day.more);
  expect(crowded, 'a day with more than three releases').toBeTruthy();
  expect(crowded!.more).toBe(`./date.html?date=${crowded!.date}`);
});

test('month tabs cover eight months from this one and follow the arrows', async ({ page }) => {
  await open(page, fixtureTime);
  const tabs = page.locator('#monthTabs .month-tab');
  await expect(tabs).toHaveCount(8);
  await expect(tabs.first()).toHaveText('11月');
  await expect(tabs.first()).toHaveAttribute('aria-current', 'true');
  await expect(tabs.first()).toHaveAccessibleName('2026 年 11 月（本月）');
  await expect(page.locator('#monthLabel')).toHaveText('2026.11');

  await tabs.nth(2).click();
  await expect(page.locator('#monthLabel')).toHaveText('2027.01');
  await expect(tabs.nth(2)).toHaveAttribute('aria-current', 'true');
  await expect(tabs.first()).not.toHaveAttribute('aria-current', 'true');
  await expect(page).toHaveURL(/month=2027-01/);
  await page.locator('#prevMonth').click();
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'true');
  await expect(page.locator('#monthLabel')).toHaveText('2026.12');
});

test('the old 即將登場 and 新鮮上架 sections are gone; the ticker and the link row stay', async ({ page }) => {
  await open(page, fixtureTime);
  await expect(page.locator('#releaseCalendar')).toBeVisible();
  await expect(page.locator('#spotlightGames, #recentGames, .workspace-heading')).toHaveCount(0);
  await expect(page.locator('.activity-ticker')).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1, name: /發售月曆/ })).toBeVisible();
  const links = page.getByRole('navigation', { name: '更多探索' }).getByRole('link');
  await expect(links).toHaveCount(7);
  await expect(links.first()).toHaveAttribute('href', './games.html');
});

test('the link row has 開台選題, and every card keeps to a name and one line', async ({ page }) => {
  await open(page, fixtureTime);
  const row = page.getByRole('navigation', { name: '更多探索' }), planning = row.getByRole('link', { name: /^開台選題/ });
  await expect(planning).toHaveAttribute('href', './stream-planning.html');
  for (const width of [1440, 1101, 820, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const cards = await row.evaluate(nav => [...nav.querySelectorAll(':scope > a')].map(card => ({
      rows: [...card.children].map(part => { const text = document.createRange(); text.selectNodeContents(part); return text.getClientRects().length; }),
      share: card.getBoundingClientRect().width / nav.getBoundingClientRect().width })));
    expect(cards.map(card => card.rows), `${width} wide`).toEqual(Array(5).fill([1, 1]));
    // One line of five cards and the two small links, or two columns, where the fifth has a line to itself and fills it.
    if (width <= 1100) expect(cards[4]!.share).toBeCloseTo(1, 2);
    else expect(await row.evaluate(nav => new Set([...nav.children].map(cell => cell.getBoundingClientRect().top)).size)).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});

test('phones get the calendar as a dated list with the earlier days folded', async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page, fixtureTime);
  const list = page.locator('#gamesGrid.schedule-list');
  await expect(list).toBeVisible();
  await expect(page.locator('.view-switch').filter({ visible: true })).toHaveCount(0);
  await expect(page.locator('.calendar-day').filter({ visible: true })).toHaveCount(0);
  const earlier = page.locator('.schedule-earlier:not(.schedule-next)');
  await expect(earlier).toHaveText('11/1～11/17 已發售 1 款');
  await expect(earlier).toHaveAttribute('aria-expanded', 'false');
  await expect(list.locator('.schedule-date').first()).toContainText('19');
  await expect(list.locator('.schedule-date').first()).toContainText('（四）');
  const before = await list.locator('.game-card').count();

  await earlier.click();
  await expect(earlier).toHaveAttribute('aria-expanded', 'true');
  await expect(earlier).toHaveText('收起本月較早已發售的 1 款');
  await expect(list.locator('.game-card')).toHaveCount(before + 1);
  await expect(list.locator('.schedule-date').first()).toContainText('10');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.locator('#monthTabs .month-tab').nth(1).click();
  await expect(page.locator('#monthLabel')).toHaveText('2026.12');
  await expect(page.locator('.schedule-earlier')).toHaveCount(0);

  // A wider screen (a phone turned sideways, say) keeps the list but offers the calendar again.
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator('.calendar-toolbar .view-switch')).toBeVisible();
  await page.locator('#calendarView').click();
  await expect(page.locator('.calendar-day').first()).toBeVisible();
  await expect(page).toHaveURL(/view=calendar/);
});

test('a list on desktop folds the same way and a filter shows every day again', async ({ page }) => {
  await open(page, fixtureTime, 'index.html?view=list');
  const earlier = page.locator('.schedule-earlier');
  await expect(earlier).toBeVisible();
  await page.getByRole('searchbox').fill('Warhammer');
  await expect(earlier).toHaveCount(0);
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(1);
});

test('platforms are named in the calendar, on the strip band and under the art in the list', async ({ page }) => {
  await open(page, fixtureTime, 'index.html?view=list');
  // GTA VI comes out on PS5 on 11/19 and IGDB also lists Xbox.
  const band = page.locator('#homeReleases .release-day[data-date="2026-11-19"] .release-card-platform').first();
  await expect(band).toHaveText('PlayStation 5');
  await expect(band.locator('.is-playstation')).toHaveCount(1);
  const card = page.locator('#gamesGrid .game-card').filter({ hasText: 'Grand Theft Auto VI' });
  await expect(card.locator('.platform-chip')).toHaveText(['PS5', 'Xbox']);
  await expect(card.locator('.platform-chip.is-released')).toHaveText(['PS5']);
  // The other platform stays, faded, and says the radar has no day for it.
  await expect(card.locator('.platform-chip.is-elsewhere')).toHaveText(['Xbox']);
  await expect(card.locator('.platform-chip.is-elsewhere')).toHaveAttribute('title', 'Xbox：這個平台的上市日沒有收錄');
  await expect(card.locator('.card-platforms')).toHaveAttribute('aria-label', '平台：PS5、Xbox；本次發售：PS5');
  const art = await card.locator('.cover-link').boundingBox(), chips = await card.locator('.card-platforms').boundingBox();
  expect(chips!.y).toBeGreaterThan(art!.y + art!.height);
  expect(Math.abs(chips!.x - art!.x)).toBeLessThanOrEqual(1);

  await page.locator('#calendarView').click();
  const entry = page.locator('.calendar-day .day-game').filter({ hasText: 'Grand Theft Auto VI' });
  await expect(entry.locator('.day-platform')).toHaveText('PS5');
  await expect(entry).toHaveClass(/day-game-playstation/);
  // IGDB's worldwide day is New York's, whose 00:00 is 13:00 in Taiwan the same day, so it is
  // a Taiwan day with no asterisk (2026-12-09, the owner).
  await expect(entry.locator('.day-platform')).toHaveAttribute('title', /^本日發售：PS5。/);
  await expect(entry.locator('.day-platform')).not.toHaveClass(/is-unconfirmed/);
  await expect(entry).not.toHaveClass(/is-new-platform/);
});

test('a console day IGDB gives only for another region keeps its region and the asterisk', async ({ page }) => {
  const consoles = JSON.parse(readFileSync(resolve(DATA, 'nintendo_upcoming.json'), 'utf8'));
  const gta = consoles.games.find((game: any) => game.id === 'igdb:52189');
  gta.releases = gta.releases.map((row: any) => ({ ...row, region: 'europe', source_region: 'europe' }));
  await page.clock.install({ time: fixtureTime });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: consoles }));
  await page.goto('index.html?view=calendar');
  const entry = page.locator('.calendar-day .day-game').filter({ hasText: 'Grand Theft Auto VI' });
  await expect(entry.locator('.day-platform')).toHaveText('PS5');
  // Only a US or worldwide day converts; Europe's is named as such, never as a Taiwan date.
  await expect(entry.locator('.day-platform')).toHaveAttribute('title', /^本日發售：PS5（IGDB 歐洲日期，台灣上市日待確認）。/);
  await expect(entry.locator('.day-platform')).toHaveClass(/is-unconfirmed/);
});

test('an NS2 game listed by IGDB PopScore shows its rank on the strip, the card and the calendar', async ({ page }) => {
  const consoles = JSON.parse(readFileSync(resolve(DATA, 'nintendo_upcoming.json'), 'utf8'));
  const base = consoles.games.find((game: any) => game.id === 'igdb:408719');
  const release = { date: '2026-11-21', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB',
    date_basis: 'igdb_calendar_day', source_date: '2026-11-21', source_region: 'worldwide', time_zone: 'Asia/Taipei',
    timezone_status: 'date_only', taiwan_release_confirmed: false, official_source_url: null, official_source_name: null,
    official_verified_at: null, official_product_id: null, official_concept_id: null, official_release_time_utc: null };
  const listed = { ...base, id: 'igdb:999001', igdb_id: 999001, display_name: '熱度範例', name_zh_tw: '熱度範例',
    name_en: 'PopScore Example', hypes: 4, popularity_status: 'below_threshold', popularity_basis: 'igdb_popscore',
    popscore: { visits: 0.0001, want_to_play: 0.0002, top_percent: 8 }, releases: [release], websites: [],
    url: 'https://www.igdb.com/games/popscore-example', nintendo_url: null, platform_urls: {} };
  await page.clock.install({ time: fixtureTime });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/nintendo_upcoming.json', route => route.fulfill({ json: { ...consoles, games: [...consoles.games, listed] } }));
  await page.goto('index.html?view=list');
  const strip = page.locator('#homeReleases .release-day[data-date="2026-11-21"] .release-card');
  await expect(strip.locator('.release-card-title')).toHaveText('熱度範例');
  await expect(strip.locator('.release-card-interest')).toHaveText('熱度前 8%');
  const card = page.locator('#gamesGrid .game-card').filter({ hasText: '熱度範例' });
  await expect(card.locator('.card-followers')).toHaveText('熱度前 8%');
  await expect(card).not.toContainText('hypes');
  await page.locator('#calendarView').click();
  const entry = page.locator('.calendar-day .day-game').filter({ hasText: '熱度範例' });
  await expect(entry).toHaveAttribute('title', /IGDB 熱度前 8%/);
});

test("the calendar's search says how many games other months have, and leads to them", async ({ page }) => {
  await open(page, fixtureTime);
  const search = page.locator('#searchInput'), count = page.locator('#resultCount'), others = page.locator('#otherMonths');
  await expect(count).toHaveText(/^本月 \d+ 筆發售/);
  await expect(others).toBeHidden();
  await search.fill('II');
  // From today both ways: the next one first, then those that came, the latest first.
  await expect(others.locator('span').first()).toHaveText('11 月沒有。其他月份有 3 款：');
  await expect(others.getByRole('button')).toHaveText([/^Titan Quest II2027\/01\/19$/, /^Minecraft Dungeons II09\/29$/, /09\/15$/]);
  await expect(others.getByRole('link')).toHaveCount(0);
  await expect(count).toHaveText(/^本月 0 筆發售 \/ \d+ 筆發售$/);
  await others.getByRole('button', { name: 'Titan Quest II' }).click();
  await expect(page.locator('.month-tab[aria-current="true"]')).toHaveText('1月');
  await expect(page.locator('.month-tab[aria-current="true"]')).toBeFocused();
  await expect(page.locator('#calendarGrid .day-game')).toHaveCount(1);
  await expect(page.locator('#calendarGrid .day-game')).toContainText('Titan Quest II');
  // A month that has one says it in a line, and the games' list has them all.
  await expect(others).toHaveText('其他月份還有 2 款在全部遊戲看 →');
  await others.getByRole('link').click();
  await expect(page).toHaveURL(/games\.html\?q=II$/);
  for (const name of ['Titan Quest II', 'Minecraft Dungeons II']) await expect(page.locator('#gamesGrid .game-card').filter({ hasText: name })).toHaveCount(1);
});

test('on a phone, a month before the tabs opens too, and words no month has say so', async ({ page }) => {
  await page.setViewportSize(phone);
  await open(page, fixtureTime);
  const search = page.locator('#searchInput'), others = page.locator('#otherMonths'), empty = page.locator('#gamesGrid .empty-state');
  await search.fill('Halloween');
  await expect(empty.locator('h3')).toHaveText('這個月沒有符合的遊戲');
  const lead = others.getByRole('button', { name: 'Halloween: The Game' });
  expect((await lead.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await lead.click();
  await expect(page.locator('#monthLabel')).toHaveText('2026.09');
  await expect(page.locator('#prevMonth')).toBeFocused();
  await expect(page.locator('#gamesGrid .game-card')).toHaveCount(1);
  await expect(others).toBeHidden();
  await search.fill('zzzz');
  await expect(empty.locator('h3')).toHaveText('每個月都沒有符合的遊戲');
  await expect(page.locator('#resultCount')).toHaveText(/ · 其他月份也沒有$/);
  await expect(others).toBeHidden();
  // 只看收藏 without words: this month has none of the saved games.
  await page.evaluate(() => localStorage.setItem('game-trend-radar:saved:v1', '[3219630]'));
  await page.goto('index.html?saved=1');
  await expect(others.locator('span').first()).toHaveText('11 月沒有。其他月份有 1 款：');
});

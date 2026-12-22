import { test, expect, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// The home page (and 排程觀測) hold every block's place while their data loads
// (2026-12-22, the owner's pick: 佔位淡入＋記住上次內容). Each data file is held
// back here; the layout shift score stays under Google's "good" 0.1 and the
// blocks keep their place and height. 2026-10-16 noon in Taiwan has carousel
// games, releases and early play in the fixed data.
const now = new Date('2026-10-16T04:00:00Z');
const DELAY = 1_200;
const facts = JSON.parse(readFileSync(resolve('tests/fixtures/site-data/store_facts.json'), 'utf8'));
facts.games['2315050'].advance_access = { starts_at: '2026-10-15T12:55:21Z', editions: ['我們曾到此：明日 豪華版'] };
facts.games['2223980'].advance_access = { starts_at: '2026-10-17T15:00:00Z', editions: ['Nomad Drive Deluxe Edition'] };
const events = [{ appid: 2315050, type: 'added', name: '我們曾到此：明日', date: '2026-10-20', at: '2026-10-15T01:00:00Z' },
  { appid: 2223980, type: 'added', name: 'Nomad Drive', date: '2026-10-20', at: '2026-10-14T01:00:00Z' }];
/** The published files, with early play and news of this day. */
const files: Record<string, unknown> = { 'store_facts.json': facts, 'activity.json': { version: 1, events },
  'scheduler_queue_status.json': { schema_version: 1, generated_at: '2026-10-16T03:55:00Z', today_taipei: '2026-10-16',
    summary: { normal_pending: 0, twitch_priority_pending: 0, ready_pending: 0, parked: 0, total_pending: 0 },
    queue: [], parked: [], events: [], cooldown: {} } };
const serve = (route: Route) => {
  const json = files[new URL(route.request().url()).pathname.split('/').pop()!];
  return (json ? route.fulfill({ json }) : route.continue()).catch(() => {});
};
const BLOCKS = ['#activityTicker', '#earlyPlay', '#homeHero', '#homeReleases', '#releaseCalendar'];

async function prepare(page: Page, delay = DELAY) {
  await page.clock.setFixedTime(now);
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver(list => { for (const entry of list.getEntries()) shifts.push((entry as unknown as { value: number }).value); })
      .observe({ type: 'layout-shift', buffered: true });
  });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (url.pathname.includes('/data/')) await new Promise(resolve => setTimeout(resolve, delay));
    return serve(route);
  });
}
const score = (page: Page) => page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, value) => sum + value, 0));
const places = (page: Page) => page.evaluate(selectors => selectors.flatMap(selector => {
  const box = document.querySelector(selector)?.getBoundingClientRect();
  return box ? [[selector, box.top + scrollY, selector === '#releaseCalendar' ? 0 : box.height] as const] : [];
}), BLOCKS);
const early = (page: Page) => page.locator('#earlyPlay .flip-ticker-track > .flip-ticker-item');
const activity = (page: Page) => page.locator('#activityTrack > .activity-item');

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]] as const) {
  test(`排程觀測 on a ${name}: slow data moves nothing`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await prepare(page);
    // Five lines of news, as the live file always has.
    const news = [1, 2, 3, 4, 5].map(n => ({ id: `news-${n}`, type: 'added', appid: 4000 + n, name: `News ${n}`, date: '2026-12-01', at: `2026-10-15T0${n}:04:00Z` }));
    const fresh = { 'activity.json': { version: 1, events: news }, 'site-build.json': { built_at: '2026-10-16T03:33:00Z' }, 'twitch_collection_status.json': { completed_at: '2026-10-16T03:14:00Z' },
      'nintendo_refresh_status.json': { committed_at: '2026-10-16T00:36:00Z', state_persisted: true }, 'description_refresh_status.json': { generated_at: '2026-10-15T23:31:00Z' },
      'growth.json': { games: [], collection: { at: '2026-10-15T23:30:00Z', collection_complete: true } },
      'scheduler_queue_status.json': { ...files['scheduler_queue_status.json'] as object, source: { eligible_screened_at: '2026-10-15T17:13:00Z' }, source_status: { status: 'current_day_prefilter_complete' } } } as Record<string, unknown>;
    await page.route(url => url.pathname.split('/').pop()! in fresh, async route => {
      await new Promise(resolve => setTimeout(resolve, DELAY));
      await route.fulfill({ json: fresh[new URL(route.request().url()).pathname.split('/').pop()!] }).catch(() => {});
    });
    await page.goto('scheduler.html');
    await expect(page.locator('#statusSummary')).toHaveText('一切正常', { timeout: 15_000 });
    await expect(page.locator('#earlyPlayTitle')).toHaveText(/\d+ 款/, { timeout: 15_000 });
    expect(await score(page)).toBeLessThan(0.1);
  });
  for (const path of ['index.html']) {
    test(`${path} on a ${name}: slow data moves nothing`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await prepare(page);
      await page.goto(path);
      await expect(page.locator('#earlyPlay .load-bar')).toBeVisible();
      await expect(page.locator('#activityTicker')).toHaveCSS('display', 'flex');
      // The header's room is there before the script fills it.
      const before = await places(page);
      await expect(activity(page)).toBeVisible();
      await expect(early(page)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('#homeHero [role="tab"]')).toHaveCount(5);
      const after = await places(page);
      expect(after.length).toBe(before.length);
      for (const [index, [selector, top, height]] of after.entries()) {
        expect(Math.abs(top - before[index][1]), `${selector} top`).toBeLessThanOrEqual(2);
        expect(Math.abs(height - before[index][2]), `${selector} height`).toBeLessThanOrEqual(2);
      }
      expect(await score(page)).toBeLessThan(0.1);
    });
  }
}

test('the next visit starts with the last lines, and the same news leaves them alone', async ({ page }) => {
  // Standing still, so a line that changes was replaced, not flipped.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await prepare(page, 0);
  await page.goto('index.html');
  await expect(early(page)).toBeVisible();
  await expect(activity(page)).toBeVisible();
  const line = await early(page).getAttribute('aria-label');
  const more = await page.locator('#earlyPlay .flip-ticker-more').textContent();
  for (const path of ['index.html']) {
    await page.evaluate(() => sessionStorage.clear());
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/data/**', async route => { await held; await serve(route); });
    await page.goto(path);
    await expect(early(page)).toHaveAttribute('aria-label', line!);
    await expect(activity(page)).toBeVisible();
    await expect(page.locator('.load-bar')).toHaveCount(0);
    await expect(page.locator('#earlyPlay .flip-ticker-more')).toHaveText(more!);
    // The full 雷達動態 list waits for the file.
    await expect(page.locator('#activityMore')).toBeDisabled();
    await early(page).evaluate(element => { element.dataset.kept = 'yes'; });
    await activity(page).evaluate(element => { element.dataset.kept = 'yes'; });
    release();
    await expect(page.locator('#activityMore')).toBeEnabled();
    await page.waitForLoadState('networkidle');
    await expect(early(page)).toHaveAttribute('data-kept', 'yes');
    await expect(activity(page)).toHaveAttribute('data-kept', 'yes');
  }
});

test('a remembered game that launched since is not shown', async ({ page }) => {
  await prepare(page, 0);
  await page.goto('index.html');
  await expect(early(page)).toBeVisible();
  const count = await page.evaluate(() => JSON.parse(localStorage.getItem('game-trend-radar:ticker:early-play')!).items.length);
  expect(count).toBeGreaterThan(0);
  await page.clock.setFixedTime(new Date('2028-01-01T04:00:00Z'));
  await page.evaluate(() => sessionStorage.clear());
  await page.route('**/data/**', () => {});
  await page.reload();
  await expect(page.locator('#earlyPlay .load-bar')).toBeVisible();
  await expect(early(page)).toHaveCount(0);
});

test('data that cannot be read closes the held places', async ({ page }) => {
  await prepare(page, 0);
  await page.route('**/data/**', route => route.fulfill({ status: 404, body: '' }));
  await page.goto('index.html');
  await expect(page.locator('#notice')).toBeVisible();
  for (const selector of ['#earlyPlay', '#homeHero', '#homeReleases']) await expect(page.locator(selector)).toBeHidden();
  await expect(page.locator('#activityTrack')).toHaveText('更新動態暫時無法讀取。');
});

test('with motion off nothing fades in', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await prepare(page, 300);
  await page.addInitScript(() => {
    const calls: unknown[] = [];
    Object.assign(window, { fades: calls });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) { calls.push(args[0]); return animate.apply(this, args); };
  });
  await page.goto('index.html');
  await expect(page.locator('#homeHero [role="tab"]')).toHaveCount(5);
  expect(await page.evaluate(() => (window as unknown as { fades: unknown[] }).fades.length)).toBe(0);
});

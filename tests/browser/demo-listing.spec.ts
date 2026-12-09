import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 2026-12-07 14:20, the owner chose approach A: a Twitch game whose free Steam
// demo is out is listed even when Steam gives only a quarter, a year or
// 「即將推出」. The Steam queue's listing rides on its Steam reference row: the
// lists end with it under 「日期未定・有 Demo」 with no countdown, 月曆 has its
// demo's day, and its page says Steam's estimate. Breakout Baby (2027 Q1, its
// demo up 10/05 11:00 Taiwan time in this frozen data) and Skroll (2027, no
// store facts yet), at 10/16 12:00.
const DATA = 'tests/fixtures/site-data';
const now = new Date('2026-10-16T04:00:00Z');
const facts = JSON.parse(readFileSync(resolve(DATA, 'store_facts.json'), 'utf8'));
facts.games['4272560'] = { checked_at: '2026-10-16T00:00:00Z', demo: { appid: 4968480, released_at: '2026-10-05T03:00:00Z' } };
const references = JSON.parse(readFileSync(resolve(DATA, 'steam_references.json'), 'utf8'));
const proof = (appid: number, twitch: string, igdb: number) => ({
  schema_version: 1, method: 'twitch_igdb_external_steam_v1', appid, twitch_game_id: twitch, igdb_id: igdb,
  checked_at: '2026-10-15T05:00:00Z', source_database_revision: 'c'.repeat(64), source_database_generation: 40,
  source_database_namespace: 'danielet087/game-trend-radar@main',
  source_enrollment: { min_viewers: 7000, observed_at: '2026-10-14T12:00:00Z', source: 'igdb_first_release_date', viewer_count: 8120 },
});
const listed = (appid: number, name: string, twitch: string, igdb: number, window: Record<string, unknown>, demo: number) => ({
  appid, name, name_en: name, display_name: name, display_name_source: 'english', steam_type: 'game', followers: null,
  sexual_content_screened: true, language_support: { english: true }, release_start: null, release_precision: null,
  release_coming_soon: true, short_description: `${name} is coming to Steam.`, short_description_language: 'en',
  short_description_source: 'steam_english', tags: ['Indie'], tag_labels_zh_tw: { Indie: '獨立' },
  genres: ['Indie'], genre_labels_zh_tw: { Indie: '獨立' },
  reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [igdb], console_titles: [], twitch_game_ids: [twitch],
    twitch_titles: [name], title_match: 'exact',
    listing: { method: 'steam_demo_without_exact_date_v1', name, ...window, demo_appid: demo,
      verified_at: '2026-10-16T01:00:00Z', twitch_admission: proof(appid, twitch, igdb) } },
  checked_at: '2026-10-16T01:00:00Z',
});
references.games.push(
  listed(4272560, 'Breakout Baby', '250350212', 413175, { release_raw: '2027 第 1 季', release_precision: 'quarter',
    release_start: '2027-01-01', release_end: '2027-03-31', release_display_precision: 'date_quarter' }, 4968480),
  listed(4224290, 'Skroll', '1996317072', 408714, { release_raw: '2027', release_precision: 'year',
    release_start: '2027-01-01', release_end: '2027-12-31', release_display_precision: 'date_year' }, 5361140));

async function open(page: Page, path: string) {
  await page.clock.install({ time: now });
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  await page.route('**/data/store_facts.json', route => route.fulfill({ json: facts }));
  await page.route('**/data/steam_references.json', route => route.fulfill({ json: references }));
  await page.goto(path);
}

test('即將上市 ends with 「日期未定・有 Demo」: Steam\'s estimate, no countdown', async ({ page }) => {
  await open(page, 'upcoming.html');
  const more = page.locator('#loadMore');
  while (await page.locator('#loadMoreWrap').isVisible()) await more.click();
  const heading = page.locator('#gamesGrid .list-group-heading');
  await expect(heading).toHaveCount(1);
  await expect(heading).toContainText('日期未定・有 Demo');
  // The last cards, the earliest estimate first, right under the heading.
  const after = await heading.evaluate(el => {
    const cards = [...el.parentElement!.children].filter(child => child.classList.contains('game-card'));
    const rest = [];
    for (let next = el.nextElementSibling; next; next = next.nextElementSibling) rest.push(next.getAttribute('data-appid'));
    return { rest, last: cards.slice(-2).map(card => card.getAttribute('data-appid')) };
  });
  expect(after).toEqual({ rest: ['4272560', '4224290'], last: ['4272560', '4224290'] });
  const card = page.locator('#gamesGrid .game-card[data-appid="4272560"]');
  await expect(card.locator('.countdown')).toHaveText('日期未定');
  await expect(card.locator('.card-release-date time')).toHaveText('預計 2027 年第一季');
  await expect(card.locator('.card-demo-lead')).toHaveText('有免費 Demo 可以玩');
  await expect(card.locator('.card-title')).toHaveText('Breakout Baby');
  await expect(card.locator('a.card-names')).toHaveAttribute('href', './game.html?appid=4272560');
  await expect(page.locator('#gamesGrid .game-card[data-appid="4224290"] .card-release-date time')).toHaveText('預計 2027 年');
});

test('月曆 has the listed game on its demo\'s day only, tagged Demo', async ({ page }) => {
  await open(page, 'index.html');
  const cell = (day: string) => page.locator('.calendar-day').filter({ has: page.locator(`a.date-link[href="./date.html?date=${day}"]`) });
  const entry = cell('2026-10-05').locator('.day-game').filter({ hasText: 'Breakout Baby' });
  await expect(entry.locator('.day-platform')).toHaveText('Demo');
  await expect(entry).toHaveAttribute('href', './game.html?appid=4272560');
  await expect(page.locator('.calendar-day .day-game').filter({ hasText: /Breakout Baby|Skroll/ })).toHaveCount(1);
});

test('the game page says Steam\'s estimate and has the demo', async ({ page }) => {
  await open(page, 'game.html?appid=4272560');
  await expect(page.locator('#gameTitle')).toHaveText('Breakout Baby');
  await expect(page.locator('#gameHeroLabel')).toHaveText('發售日・Steam');
  await expect(page.locator('#gameHeroDate')).toHaveText('預計 2027 年第一季');
  await expect(page.locator('#gameHeroCountdown')).toHaveText('日期未定');
  await expect(page.locator('#gameHeroNote')).toHaveText('有免費 Demo 可以試玩；Steam 公布確定日期後放上月曆');
  await expect(page.locator('#gameHeroDemo .game-hero-demo-tag')).toHaveText(['Steam']);
  const steam = page.locator('#gameVersionRows .game-version[data-platform="Steam"] .game-version-dates');
  await expect(steam.locator('.game-version-tag')).toHaveText('預計 2027 年第一季');
  await expect(steam.locator('.game-version-early.is-demo a')).toHaveAttribute('href', 'https://store.steampowered.com/app/4968480/');
  // No store facts yet: the listing's own demo.
  await page.goto('game.html?appid=4224290');
  await expect(page.locator('#gameHeroDate')).toHaveText('預計 2027 年');
  await expect(page.locator('#gameHeroDemo .game-hero-demo-tag')).toHaveText(['Steam']);
  await expect(page.locator('#gameVersionRows .game-version[data-platform="Steam"] .game-version-early.is-demo a'))
    .toHaveAttribute('href', 'https://store.steampowered.com/app/5361140/');
});

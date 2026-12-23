import { test, expect } from '@playwright/test';

// A game the radar follows on Twitch with no Steam or console page: the simple
// game page of its IGDB profile and Twitch record.
const ID = '950735571';
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const profile = {
  twitch_game_id:ID, igdb_id:292809, name:'Azur Promilia', name_zh_tw:null,
  igdb_url:'https://www.igdb.com/games/azur-promilia',
  summary:'Azur Promilia is a fantasy world RPG with creature companionship. Step into a fantasy world, utterly different from the world you know, with tales echoing in the starry sky.',
  summary_source:'igdb_summary', cover_image_id:'co9pfv', art_image_id:null,
  platforms:[{ id:6, name:'PC (Microsoft Windows)' }, { id:34, name:'Android' }, { id:39, name:'iOS' }, { id:167, name:'PlayStation 5' }],
  first_release_date:'2026-11-26',
  releases:[
    { platform_id:6, date:'2026-11-26', precision:'day', human:'Nov 26, 2026', region:'japan', status:'Full Release' },
    { platform_id:34, date:'2026-11-26', precision:'day', human:'Nov 26, 2026', region:'korea', status:'Full Release' },
    { platform_id:39, date:'2026-11-26', precision:'day', human:'Nov 26, 2026', region:'korea', status:'Full Release' },
    { platform_id:167, date:null, precision:'unknown', human:'TBD', region:'worldwide', status:null }],
  genres:['Adventure', 'Role-playing (RPG)'], themes:['Action', 'Fantasy'],
  developers:['Shanghai Manjuu'], publishers:['Yostar Games'],
  websites:[{ kind:'official', url:'https://azurpromilia.com/en/' },
    { kind:'google_play', url:'https://play.google.com/store/apps/details?id=com.manjuu.azurpromilia' }],
  content_withheld:false, updated_at:'2026-11-29T08:00:00Z',
};
const record = {
  name:'Azur Promilia', display_name:'Azur Promilia', archive_eligible:true, tracking_status:'active', months:['2026-11'],
  first_hour:'2026-11-26T02:00:00Z', last_hour:'2026-11-29T08:00:00Z', sample_count:79, peak_viewer_count:9200,
  box_art_url:`https://static-cdn.jtvnw.net/ttv-boxart/${ID}_IGDB-{width}x{height}.jpg`,
};

async function mock(page, { profiles = { [ID]:profile }, games = { [ID]:record } } = {}) {
  await page.clock.setFixedTime(new Date('2026-11-29T17:00:00+08:00'));
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  for (const host of ['https://images.igdb.com/**', 'https://static-cdn.jtvnw.net/**'])
    await page.route(host, route => route.fulfill({ contentType:'image/png', body:PIXEL }));
  await page.route('**/data/twitch_profiles.json', route => profiles
    ? route.fulfill({ json:{ schema_version:1, updated_at:'2026-11-29T08:00:00Z', games:profiles } })
    : route.fulfill({ status:404, body:'{}' }));
  await page.route('**/data/twitch_series/index.json', route => route.fulfill({ json:{
    schema_version:1, timezone:'Asia/Taipei', generated_at:'2026-11-29T08:10:00Z', months:{}, games } }));
}

test('the other platforms go newest first, a month or year by its last day, undated last', async ({ page }) => {
  // 2026-12-06, the owner: 「日期排序 由上到下 由新到舊」.
  const releases = [
    { platform_id:6, date:'2026-11-26', precision:'day', region:'japan', status:'Full Release' },
    { platform_id:167, date:null, precision:'unknown', region:'worldwide', status:null },
    { platform_id:34, date:'2027-01-01', precision:'year', region:'korea', status:null },
    { platform_id:39, date:'2027-03-01', precision:'month', region:'korea', status:null },
    { platform_id:508, date:'2027-03-20', precision:'day', region:'worldwide', status:null }];
  const platforms = [...profile.platforms, { id:508, name:'Nintendo Switch 2' }];
  await mock(page, { profiles:{ [ID]:{ ...profile, platforms, releases } } });
  await page.goto(`game.html?twitch=${ID}`);
  await expect(page.locator('#gameHeroDate')).toHaveText('2026.11.26');
  // 2027 (its last day 12/31), 2027/3 (3/31), 2027/3/20, then the one with no date.
  await expect(page.locator('#gameHeroOthers li')).toHaveText(['Android 版2027 年', 'iOS 版2027 年 3 月', 'NS2 版2027.03.20（六）', 'PS5 版日期未定']);
});

test('a Twitch-only game shows IGDB facts, its release, official links and its Twitch record', async ({ page }) => {
  await mock(page);
  await page.goto(`game.html?twitch=${ID}`);
  await expect(page.locator('#gameTitle')).toHaveText('Azur Promilia');
  await expect(page.locator('#gameEnglish')).toHaveText('暫無官方中文名稱');
  await expect(page.locator('#gamePlatforms .game-title-chip')).toHaveText(['PC（Windows）', 'Android', 'iOS', 'PS5']);
  await expect(page.locator('#gameHeroLabel')).toHaveText('PC（Windows）、Android、iOS 版發售・IGDB');
  await expect(page.locator('#gameHeroDate')).toHaveText('2026.11.26');
  await expect(page.locator('#gameHeroCountdown')).toHaveText('已發售 3 天');
  await expect(page.locator('#gameHeroOthers li')).toHaveText(['PS5 版日期未定']);
  await expect(page.locator('#gameDescription')).toContainText('fantasy world RPG');
  await expect(page.locator('#gameDescription')).toHaveAttribute('lang', 'en');
  await expect(page.locator('#descriptionSource')).toContainText('IGDB 英文原文');
  await expect(page.locator('#descriptionSource a')).toHaveAttribute('href', profile.igdb_url);
  await expect(page.locator('#gameSteam')).toHaveAttribute('href', 'https://azurpromilia.com/en/');
  await expect(page.locator('#gameSteam')).toContainText('前往 官方網站');
  await expect(page.locator('#gameCover img')).toHaveAttribute('src', /images\.igdb\.com\/igdb\/image\/upload\/t_cover_big(?:_2x)?\/co9pfv\.jpg$/);
  await expect(page.locator('#gameVerdictBody')).toHaveText('結論暫時讀不到');
  await expect(page.locator('#gameVerdictLink')).toHaveAttribute('href', `./twitch-game.html?game=${ID}`);
  const facts = page.locator('#gameFacts');
  // The names and genres are in the title card.
  await expect(facts.locator('dt', { hasText:/^(原名|中文名稱|類型)$/ })).toHaveCount(0);
  await expect(facts).toContainText('平台PC（Windows）、Android、iOS、PS5');
  await expect(facts).toContainText('開發商Shanghai Manjuu');
  await expect(facts).toContainText('發行商Yostar Games');
  await expect(facts.getByRole('link', { name:'Google Play ↗' })).toHaveAttribute('href', /play\.google\.com/);
  await expect(page.locator('#gameAppId')).toHaveText(`IGDB ID：292809・Twitch 分類 ID：${ID}`);
  // Sections the two sources cannot fill stay out, and so do their links.
  for (const id of ['gameNews', 'gameVersions', 'gameMedia', 'gameHeat', 'gameDiscovery']) await expect(page.locator(`#${id}`)).toBeHidden();
  await expect(page.locator('.followers-intel')).toBeHidden();
  await expect(page.locator('#gameSectionNav a:not([hidden])')).toHaveText(['遊戲簡介', '遊戲資訊']);
  // It is saved by its IGDB number (saved.spec.ts).
  await expect(page.locator('.game-hero [data-game-save]')).toBeVisible();
  await expect(page).toHaveTitle('Azur Promilia 遊戲資訊｜新作發售雷達');
});

test('a Chinese title leads and an adult game keeps no summary or images', async ({ page }) => {
  await mock(page, { profiles:{ [ID]:{ ...profile, name_zh_tw:'蔚藍星原', content_withheld:true, summary:null, summary_source:null,
    cover_image_id:null } } });
  await page.goto(`game.html?twitch=${ID}`);
  await expect(page.locator('#gameTitle')).toHaveText('蔚藍星原');
  await expect(page.locator('#gameEnglish')).toHaveText('Azur Promilia');
  await expect(page.locator('#gameDescription')).toHaveText('這款遊戲的簡介不在本站顯示。');
  await expect(page.locator('#descriptionSource')).toBeHidden();
  // The Twitch box art (also from IGDB) is not used for a withheld game either.
  await expect(page.locator('#gameCover')).toBeHidden();
});

test('a game whose profile is not fetched yet shows its Twitch name and box art', async ({ page }) => {
  await mock(page, { profiles:{} });
  await page.goto(`game.html?twitch=${ID}`);
  await expect(page.locator('#gameTitle')).toHaveText('Azur Promilia');
  await expect(page.locator('#gameDescription')).toContainText('IGDB 的遊戲資料整理中');
  await expect(page.locator('#gameCover img')).toHaveAttribute('src', new RegExp(`ttv-boxart/${ID}_IGDB-(?:285x380|570x760)\\.jpg$`));
  await expect(page.locator('#gameSteam')).toHaveAttribute('href', `./twitch-game.html?game=${ID}`);
  await expect(page.locator('#gameAppId')).toHaveText(`Twitch 分類 ID：${ID}`);
  // Nothing to save it by until then.
  await expect(page.locator('.game-hero [data-game-save]')).toBeHidden();
});

test('an unknown Twitch game or a malformed ID says so instead of an empty page', async ({ page }) => {
  await mock(page, { profiles:{}, games:{} });
  await page.goto('game.html?twitch=123');
  await expect(page.locator('#detailStatusTitle')).toHaveText('這款遊戲目前沒有資料');
  await expect(page.locator('#detailPage')).toBeHidden();
  await page.goto('game.html?twitch=abc');
  await expect(page.locator('#detailStatusTitle')).toHaveText('找不到這款遊戲');
});

test('a Twitch game whose IGDB lists one Steam page moves to that Steam version\'s page', async ({ page }) => {
  // 2026-12-08, the owner's 34 Twitch games: 舊網址 game.html?twitch=… 轉到新頁.
  await mock(page);
  const art = 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/3669200/header.jpg?t=1';
  await page.route('**/data/steam_references.json', route => route.fulfill({ json:{ schema_version:1,
    generated_at:'2026-11-29T08:00:00Z', games:[{ appid:3669200, name:'Azur Promilia', name_en:'Azur Promilia',
      display_name:'Azur Promilia', display_name_source:'english', steam_type:'game', followers:null,
      sexual_content_screened:true, release_start:'2026-11-26', release_precision:'day', release_coming_soon:false,
      release_date_timezone:'Asia/Taipei', header_image:art, main_capsule_image:art,
      language_support:{ english:true }, short_description:'A fantasy world RPG.', short_description_language:'en',
      reference:{ method:'igdb_console_steam_link_v1', igdb_ids:[292809], console_titles:[], twitch_game_ids:[ID],
        twitch_titles:['Azur Promilia'], title_match:'exact' } }] } }));
  await page.goto(`game.html?twitch=${ID}`);
  await expect(page).toHaveURL(/game\.html\?appid=3669200$/);
  await expect(page.locator('#gameTitle')).toHaveText('Azur Promilia');
  await expect(page.locator('#gameInterestCaption')).toHaveText('Steam 版不在雷達的 Steam 清單，沒有量 Followers');
});


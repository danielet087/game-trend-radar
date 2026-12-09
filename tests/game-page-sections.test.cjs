// The game page's media, news, heat and info sections, rendered by the shipped
// detail module against the small test DOM.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const D = require('../src/domain/index.mjs').RadarData;
const R = require('../src/features/discovery/index.js').RadarDiscovery;
const { FakeElement: Element, createDocument, vueGlobals } = require('./support/fake-dom.cjs');
const { bundle } = require('./support/bundle.cjs');
const html = readFileSync(join(__dirname, '..', 'game.html'), 'utf8');
const profile = bundle('src/features/detail/index.js', 'RadarDetail');
const fixture = name => JSON.parse(readFileSync(join(__dirname, 'fixtures', 'site-data', name), 'utf8'));
const point = (at, followers) => ({ at, followers, source: 'steam_community' });

async function display(search, files, options = {}) {
  const elements = new Map([...html.matchAll(/id="([^"]+)"/g)].map(match => {
    const element = new Element(); element.id = match[1]; return [match[1], element];
  }));
  for (const id of ['gameSave', 'gameSaveMobile']) {
    const label = new Element('span'); label.setAttribute('data-save-label', ''); elements.get(id).append(label);
  }
  elements.get('allRelatedTags').dataset.tag = '';
  const requests = [];
  const document = createDocument({
    getElementById: id => elements.get(id) || null,
    querySelectorAll: selector => selector === '[data-game-save]' ? [elements.get('gameSave'), elements.get('gameSaveMobile')]
      : selector === '[data-game-steam]' ? [elements.get('gameSteam'), elements.get('gameSteamMobile')]
      : selector === '.game-tag-panel .tag-option' ? [elements.get('allRelatedTags')]
      : selector === '#gameTags button' ? elements.get('gameTags').querySelectorAll('button') : [],
    dispatchEvent() { return true; },
  });
  const memory = new Map();
  const local = { getItem: key => memory.get(key) || null, setItem: (key, value) => memory.set(key, value) };
  const location = { search, origin: 'https://example.test', href: `https://example.test/game.html${search}` };
  const window = { localStorage: local, sessionStorage: { getItem: () => null, setItem() {} }, location,
    addEventListener() {}, removeEventListener() {} };
  const storage = {
    loadNintendo: async () => files.nintendo || { schema_version: 1, generated_at: '2026-11-18T00:00:00Z', games: [] },
    loadSources: async () => ({ catalog: files.catalog || null, preview: null }),
    loadGame: async () => files.catalog?.games?.[0] || null,
    loadMedia: async appid => { requests.push(`media/${appid}`); return files.media || null; },
    loadStoreFacts: async () => { requests.push('store_facts'); return files.store || null; },
    readJSON: async path => {
      requests.push(path.replace('./data/', ''));
      return { './data/growth.json': files.growth, './data/activity.json': files.activity,
        './data/twitch_series/index.json': files.twitch }[path] ?? null;
    },
  };
  const context = vm.createContext({
    document, window, location, localStorage: local, sessionStorage: window.sessionStorage, URL, URLSearchParams, Intl, Date,
    Number, Set, Map, setTimeout: () => 0, clearTimeout() {}, queueMicrotask, console: { error() {}, warn() {} },
    CustomEvent: class CustomEvent { constructor(type, init = {}) { this.type = type; this.detail = init.detail; } },
    ...vueGlobals,
  });
  vm.runInContext(await profile, context);
  context.RadarDetail.initGameDetail({ document, window, location, data: { ...D, todayInTaipei: () => options.today },
    today: options.today, storage, discovery: R, ...(options.now ? { now: () => Date.parse(options.now) } : {}) });
  for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve));
  return { e: elements, document, requests };
}

const steamFiles = () => {
  const row = { appid: 3926930, name: "Poopy's Playland", followers: 6000, follower_checked_at: '2026-11-15T03:00:00Z',
    release_start: '2026-12-10', release_date_verified_at: '2026-11-01T02:00:00Z' };
  return {
    catalog: { version: 3, generated_at: '2026-11-18T00:00:00Z', games: [row] },
    media: fixture('media/3926930.json'),
    growth: { version: 1, games: [{ appid: 3926930, history: [point('2026-11-01T03:00:00Z', 5800),
      point('2026-11-08T03:00:00Z', 5900), point('2026-11-15T03:00:00Z', 6000)] }] },
    activity: { version: 1, events: [] },
    store: { schema_version: 1, checked_at: '2026-11-18T11:30:00Z', games: { 3926930: {
      price: { free: false, final_cents: 44800, original_cents: 56100, discount_pct: 20, discount_ends_at: '2026-11-30T18:00:00Z' },
      rating: { code: 'C15', label: '輔15級', descriptors: ['暴力', '不當言語'] }, steam_deck: 'verified',
      checked_at: '2026-11-18T11:30:00Z' } } },
    twitch: { schema_version: 1, games: { 123456: { name: 'Poopy', aliases: [], steam_appids: ['3926930'],
      peak_viewer_count: 12345, sample_count: 40, first_hour: '2026-11-10T00:00:00Z', last_hour: '2026-11-15T00:00:00Z',
      tracking_status: 'active' } } },
  };
};

test('a Steam game shows its hero art, media gallery, radar news, heat and the fixed info card', async () => {
  const files = steamFiles();
  const { e, requests, document } = await display('?appid=3926930', files, { today: '2026-11-19' });
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(document.body.dataset.gameHero, 'on');
  assert.ok(requests.includes('media/3926930'));
  // Hero: Steam's library hero, the big release date and its countdown.
  assert.equal(e.get('gameHeroImage').src, files.media.hero_image);
  assert.equal(e.get('gameHeroArt').dataset.kind, 'banner');
  assert.equal(e.get('gameHeroArt').dataset.state, 'loading');
  assert.equal(e.get('gameCover').hidden, true);
  assert.equal(e.get('gameHeroDate').textContent, '2026.12.10');
  assert.equal(e.get('gameHeroWeekday').textContent, '（四）');
  assert.equal(e.get('gameHeroCountdown').textContent, '還有 21 天');
  assert.deepEqual(e.get('gamePlatforms').children.map(chip => chip.textContent), ['即將上市', 'Steam']);
  // Media: the trailer and two screenshots side by side, four more below, the rest behind a button.
  assert.equal(e.get('gameMedia').hidden, false);
  assert.equal(e.get('gameMediaStage').dataset.layout, 'trailer-shots');
  assert.equal(e.get('gameMediaStage').children.length, 2);
  assert.equal(e.get('gameShots').children.length, 4);
  assert.equal(e.get('gameShotsMore').hidden, false);
  assert.equal(e.get('gameShotsMore').textContent, `看全部 ${files.media.screenshots.length} 張截圖`);
  e.get('gameShotsMore').click();
  assert.equal(e.get('gameShots').children.length, files.media.screenshots.length - 2);
  assert.equal(e.get('gameShotsMore').attributes['aria-expanded'], 'true');
  // The gallery pages through the full-size screenshots.
  e.get('gameShots').children[0].children[0].click();
  assert.equal(e.get('artDialog').open, true);
  assert.equal(e.get('artDialog').dataset.mode, 'gallery');
  assert.equal(e.get('artDialogCount').textContent, `截圖 3／${files.media.screenshots.length}`);
  assert.equal(e.get('artDialogImage').src, files.media.screenshots[2].full);
  e.get('artNext').click();
  assert.equal(e.get('artDialogCount').textContent, `截圖 4／${files.media.screenshots.length}`);
  e.get('artPrev').click();
  e.get('artPrev').click();
  assert.equal(e.get('artDialogCount').textContent, `截圖 2／${files.media.screenshots.length}`);
  // News, newest first; the media date comes from the media file itself.
  assert.equal(e.get('gameNews').hidden, false);
  const news = e.get('gameNewsList').children.map(item => item.children[1].textContent);
  assert.deepEqual(news.slice(0, 2), [`Steam 影音更新：主視覺、${files.media.screenshots.length} 張截圖、1 支預告`, '關注數來到 6,000 人，7 天 +100']);
  assert.ok(news.includes('Steam 確認完整發售日：2026 年 12 月 10 日'));
  // Heat: the latest measurement, its change and a chart of the measured days.
  assert.equal(e.get('gameFollowers').textContent, '6,000');
  assert.equal(e.get('gameHeatChanges').hidden, false);
  assert.equal(e.get('gameHeatChanges').textContent, '7 天+100');
  assert.equal(e.get('gameHeatChart').hidden, false);
  assert.match(e.get('gameHeatPlot').attributes['aria-label'], /2026\/11\/01 5,800 人，到 2026\/11\/15 6,000 人；共 3 次量測/);
  // Twitch: the archive matched by Steam AppID.
  assert.equal(e.get('gameTwitchLink').hidden, false);
  assert.equal(e.get('gameTwitchLink').href, './twitch-game.html?game=123456');
  assert.match(e.get('gameTwitchText').textContent, /最高觀看是 12,345 人/);
  assert.equal(e.get('gameTwitchStatus').dataset.state, 'active');
  // The fixed info card names the developer and publisher from the media file.
  const facts = Object.fromEntries(e.get('gameFacts').children.map(row => [row.children[0].textContent, row.children[1].textContent]));
  assert.equal(facts['開發商'], 'EmilJoes Games');
  // Platforms and the price belong to 平台版本, not the info card.
  assert.ok(!('平台' in facts) && !('售價' in facts));
  // The Steam row carries the Taiwan price in two lines (no 「確認」 line, and no sources list: 2026-12-06).
  assert.ok(requests.includes('store_facts'));
  const steam = e.get('gameVersionRows').children.find(row => row.dataset.platform === 'Steam');
  const store = steam.children.find(cell => cell.classList.contains('game-version-store'));
  assert.equal(store.children[0].textContent, 'Steam 商店 ↗');
  assert.equal(store.children[0].href, 'https://store.steampowered.com/app/3926930/');
  const [, price, regular] = store.children;
  assert.equal(price.textContent, 'NT$ 448-20%');
  assert.equal(regular.textContent, '原價 NT$ 561・特價到 12/1 02:00');
  assert.equal(regular.children.at(-1).className, 'game-version-keep');
  assert.equal(store.children.length, 3);
  assert.equal(e.get('gameVersionSourceList'), undefined);
  // Rating and Steam Deck stay game facts.
  assert.equal(facts['分級'], '輔15級（暴力、不當言語）');
  assert.equal(facts['Steam Deck'], '已驗證');
  // One store too: the buy button scrolls to 平台版本 (2026-12-06), whose Steam row opens the store.
  assert.equal(e.get('gameSteam').textContent, '選擇平台購買↓');
  assert.equal(e.get('gameSteam').href, '#gameVersions');
});

test('the trailer waits for a click, then plays the full trailer with sound and controls, or the short one when it cannot', async () => {
  // 2026-12-06, the owner: 「影音 影片的部分 網頁沒辦法決定是否要撥放以及聲音」, 01:43 「B」.
  const files = steamFiles();
  const { e } = await display('?appid=3926930', files, { today: '2026-11-19' });
  const figure = e.get('gameMediaStage').querySelector('.game-trailer');
  assert.equal(figure.querySelector('video'), null);  // Nothing plays by itself.
  const play = figure.querySelector('.game-trailer-play');
  assert.match(play.getAttribute('aria-label'), /^播放預告：.+（有聲）$/);
  assert.equal(figure.querySelector('.game-trailer-caption span').textContent, '完整預告・有聲・按下播放');
  play.click();
  const player = figure.querySelector('video');
  assert.equal(player.controls, true);
  assert.equal(player.muted, undefined);
  assert.match(player.getAttribute('aria-label'), /的完整預告（有聲）$/);
  // No HLS player here (no MediaSource in this DOM): the short trailer plays, silent, with controls.
  for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(player.dataset.short, 'true');
  assert.equal(player.muted, true);
  assert.match(player.getAttribute('aria-label'), /的短預告（無聲）$/);
  assert.deepEqual(player.querySelectorAll('source').map(source => source.type), ['video/webm', 'video/mp4']);
  // A video that plays HLS itself (Safari, newer Chrome) gets the playlist, with sound.
  const safari = await display('?appid=3926930', files, { today: '2026-11-19' });
  const create = safari.document.createElement.bind(safari.document);
  safari.document.createElement = tag => {
    const element = create(tag);
    if (tag === 'video') element.canPlayType = type => type === 'application/vnd.apple.mpegurl' ? 'maybe' : '';
    return element;
  };
  const native = safari.e.get('gameMediaStage').querySelector('.game-trailer');
  native.querySelector('.game-trailer-play').click();
  const video = native.querySelector('video');
  assert.equal(video.src, files.media.trailers[0].hls);
  assert.equal(video.muted, undefined);
  assert.equal(video.dataset.short, undefined);
  assert.match(video.getAttribute('aria-label'), /的完整預告（有聲）$/);
});

test('the info card drops invisible format characters Steam sends as whole name entries', async () => {
  const files = steamFiles();
  files.media = { ...files.media, franchises: ['\u2060', 'Kinda Brave'], developers: ['\u2060', ...files.media.developers] };
  const { e } = await display('?appid=3926930', files, { today: '2026-11-19' });
  const facts = Object.fromEntries(e.get('gameFacts').children.map(row => [row.children[0].textContent, row.children[1].textContent]));
  assert.equal(facts['系列'], 'Kinda Brave');
  assert.equal(facts['開發商'], 'EmilJoes Games');
});

// 2026-12-09, Beetleball: an owner's backfill joined the Steam list after Twitch stopped
// tracking it, so the archive never learned its Steam AppID; its admission names the category.
test('a listed game Twitch admitted keeps its Twitch heat through its admission', async () => {
  const files = steamFiles();
  files.catalog.games[0] = { ...files.catalog.games[0], followers: null, follower_checked_at: null,
    steam_type: 'game', sexual_content_screened: true, release_end: '2026-12-10', release_precision: 'day',
    release_display_precision: 'date_full', release_date_timezone: 'Asia/Taipei', release_time_utc: '2026-12-09T17:00:00Z',
    release_timestamp_taipei_date: '2026-12-10', release_date_conflict: false,
    twitch_admission: { schema_version: 1, method: 'twitch_igdb_external_steam_v1', appid: 3926930, twitch_game_id: '958726331',
      igdb_id: '347541', checked_at: '2026-10-02T09:57:54Z', source_frontend_commit: 'a'.repeat(40),
      source_enrollment: { min_viewers: 7000, observed_at: '2026-09-29T00:00:00Z', source: 'igdb_first_release_date', viewer_count: 40682 } } };
  files.twitch = { schema_version: 1, games: { 958726331: { name: 'Poopy', aliases: [], steam_appids: [], peak_viewer_count: 40682,
    sample_count: 120, first_hour: '2026-09-29T00:00:00Z', last_hour: '2026-10-04T00:00:00Z', tracking_status: 'ended' } } };
  const { e } = await display('?appid=3926930', files, { today: '2026-11-19' });
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameTwitchLink').hidden, false);
  assert.equal(e.get('gameTwitchLink').href, './twitch-game.html?game=958726331');
  assert.match(e.get('gameTwitchText').textContent, /最高觀看是 40,682 人/);
  assert.equal(e.get('gameTwitchStatus').textContent, '目前：已停止記錄');
});

test('without Steam media yet the Store capsule stands in, blurred as the hero and whole in the title card', async () => {
  // 11-20: games admitted at 09:03 had no image of their own until the 13:30 media run.
  const files = { ...steamFiles(), media: null, store: null, twitch: { games: {} } };
  const { e } = await display('?appid=3926930', files, { today: '2026-11-18' });
  const labels = e.get('gameFacts').children.map(row => row.children[0].textContent);
  assert.ok(!labels.includes('售價') && !labels.includes('分級') && !labels.includes('Steam Deck'));
  assert.equal(e.get('detailPage').hidden, false);
  assert.equal(e.get('gameHeroArt').dataset.kind, 'cover');
  assert.equal(e.get('gameHeroArt').dataset.state, 'loading');
  assert.equal(e.get('gameHeroImage').src, 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/3926930/header.jpg');
  assert.equal(e.get('gameCover').hidden, false);
  assert.equal(e.get('gameCover').dataset.shape, 'wide');
  assert.equal(e.get('gameMedia').hidden, true);
  assert.equal(e.get('gameTwitchLink').hidden, true);
  assert.equal(e.get('gameTwitchStatus').textContent, '目前：還沒有紀錄');
  assert.ok(!e.get('gameNewsList').textContent.includes('影音'));
});

test('a console game never requests Steam media and matches Twitch only by an exact name', async () => {
  const nintendo = { schema_version: 1, generated_at: '2026-11-18T00:00:00Z', games: [{ id: 'igdb:366896', igdb_id: 366896,
    name_en: "Fire Emblem: Fortune's Weave", hypes: 45, platforms: [{ id: 508, name: 'Nintendo Switch 2', code: 'NS2' }],
    known_platforms: [{ id: 508, name: 'Nintendo Switch 2', code: 'NS2' }], platform_data_complete: true,
    exclusivity: { status: 'confirmed', platform: 'NS2', source: 'Nintendo', url: 'https://www.nintendo.com/us/store/products/fire-emblem-fortunes-weave-switch-2/' },
    releases: [{ date: '2027-01-15', platform: 'NS2', precision: 'day', region: 'worldwide', source: 'IGDB' }],
    url: 'https://www.igdb.com/games/fire-emblem-fortunes-weave', sexual_content_screened: true, checked_at: '2026-10-03T15:56:37Z' }] };
  const twitch = { games: { 77: { name: "fire emblem: fortune's weave", aliases: [], steam_appids: [], peak_viewer_count: 9000,
    sample_count: 3, first_hour: '2026-11-01T00:00:00Z', last_hour: '2026-11-02T00:00:00Z', tracking_status: 'active' } } };
  const { e, requests } = await display('?igdb=366896&date=2027-01-15', { nintendo, twitch, activity: { events: [] } }, { today: '2026-11-18' });
  assert.equal(e.get('detailPage').hidden, false);
  assert.ok(!requests.some(request => request.startsWith('media/') || request === 'store_facts'));
  assert.equal(e.get('gameMedia').hidden, true);
  assert.equal(e.get('gameHeroArt').dataset.state, 'empty');
  assert.equal(e.get('gameHeatChart').hidden, true);
  assert.equal(e.get('gameGrowthLink').hidden, true);
  assert.equal(e.get('gameTwitchLink').href, './twitch-game.html?game=77');
  assert.deepEqual(e.get('gamePlatforms').children.map(chip => chip.textContent), ['即將上市', 'NS2 獨佔']);
  assert.equal(e.get('gameHeroDate').textContent, '2027.01.15');
});

// 2026-12-06 (交接單 平台版本拿掉底色-全部改標籤, 提醒條定案, 標題卡豪華版先玩): each version's
// row ends its date with a tag in its leaf color, and a Steam edition that plays early
// is a gold bar under the Steam row, and one tag on the title card.
const versionLines = e => e.get('gameVersionRows').children;
const steamRow = e => versionLines(e).find(row => row.dataset.platform === 'Steam');
const rowTag = row => {
  const dates = row.children.find(cell => cell.classList.contains('game-version-dates'));
  const tag = dates.children[0].children.find(part => part.classList.contains('game-version-tag'));
  return tag && [tag.className.replace('game-version-tag is-', ''), tag.textContent];
};
const tagAt = async (release, today, now) => {
  const files = steamFiles();
  files.catalog.games[0].release_start = release;
  delete files.store;
  return rowTag(steamRow((await display('?appid=3926930', files, { today, now })).e));
};

test('each version row ends its date with a tag colored by how far it is from its launch', async () => {
  for (const [release, tag] of [['2026-12-20', ['sprout', '台灣時間 還有 14 天']], ['2026-12-10', ['sprout', '台灣時間 還有 4 天']],
    ['2026-12-09', ['bud', '台灣時間 還有 56 小時']], ['2026-12-07', ['bud', '台灣時間 還有 8 小時']], ['2026-12-06', ['new', '今天發售']],
    ['2026-11-29', ['new', '新上市']], ['2026-11-28', ['turning', '已發售']], ['2026-11-06', ['turning', '已發售']],
    ['2026-11-05', ['fallen', '已發售']]])
    assert.deepEqual(await tagAt(release, '2026-12-06', '2026-12-06T08:00:00Z'), tag, release);
});

const deluxe = (files, changes = {}) => {
  files.catalog.games[0].release_time_utc = '2026-12-10T01:00:00Z';
  files.store.games[3926930].advance_access = { starts_at: '2026-12-07T01:00:00Z',
    editions: ["Poopy's Playland 數位豪華版 with Pre-purchase Bonus"],
    price: { free: false, final_cents: 267000, preorder: true }, ...changes };
  return files;
};
const bar = row => row.children[0].children[0];
const parts = promo => {
  const [crown, words, buy] = promo.children;
  const [title, sub] = words.children;
  const [top, price] = buy.children;
  const [count, button] = top.children;
  return { crown: crown.className, title: title.textContent, sub: sub?.textContent, subTitle: sub?.title, count: count.textContent,
    button: button?.textContent, href: button?.href, target: button?.target, price: price?.textContent };
};

test('a Steam edition that plays early shows a gold bar under the Steam row and one tag on the title card', async () => {
  const { e } = await display('?appid=3926930', deluxe(steamFiles()), { today: '2026-12-06', now: '2026-12-06T08:00:00Z' });
  const [row, under] = versionLines(e);
  // The row's tag is its own day's; the edition no longer colors it (21:43).
  assert.deepEqual(rowTag(row), ['sprout', '台灣時間 還有 4 天']);
  assert.equal(under.className, 'game-version-promo-line');
  assert.equal(under.children[0].colSpan, 5);
  const shown = parts(bar(under));
  // The time, then a 提前玩 N 天 tag (2026-12-06 20:53, the owner: 「改成一個小標 "提前玩 2 天"」).
  assert.equal(bar(under).querySelector?.('.game-version-promo-lead')?.textContent ?? bar(under).children[1].children[0].children[0].textContent, '提前玩 3 天');
  assert.deepEqual(shown, { crown: 'game-version-promo-crown', title: 'Steam 豪華版 12/07（一）09:00提前玩 3 天',
    sub: "適用：Poopy's Playland 數位豪華版 with Pre-purchase Bonus", subTitle: "適用：Poopy's Playland 數位豪華版 with Pre-purchase Bonus",
    count: '還有 17 小時開放', button: '看豪華版 ↗', href: 'https://store.steampowered.com/app/3926930/', target: '_blank', price: 'NT$ 2,670' });
  // The date column keeps the date (and a demo) only; a phone's copy of the bar sits at its end.
  const dates = row.children.find(cell => cell.classList.contains('game-version-dates'));
  assert.doesNotMatch(dates.textContent.replace(dates.children.at(-1).textContent, ''), /豪華版|適用/);
  assert.equal(dates.children.at(-1).className, 'game-version-promo is-inline');
  assert.deepEqual(parts(dates.children.at(-1)), shown);
  // Title card: 豪華版先玩 and its countdown as a tag that links nowhere.
  const early = e.get('gameHeroEarly');
  assert.equal(early.hidden, false);
  assert.deepEqual(early.children.map(child => [child.className, child.textContent]),
    [['game-hero-offer-label', '豪華版先玩'], ['game-hero-offer-tags', 'Steam 還有 17 小時']]);
  assert.equal(early.children[1].children[0].tagName.toLowerCase(), 'span');
  assert.equal(e.get('gameHeroDemo').hidden, true);
  // Two days on the edition is open: the bar says how long it stays open, no 預購.
  const { e: open } = await display('?appid=3926930', deluxe(steamFiles()), { today: '2026-12-08', now: '2026-12-08T08:00:00Z' });
  const [openRow, openUnder] = versionLines(open);
  assert.deepEqual(rowTag(openRow), ['bud', '台灣時間 還有 41 小時']);
  assert.deepEqual([parts(bar(openUnder)).title, parts(bar(openUnder)).count, parts(bar(openUnder)).price],
    ['Steam 豪華版提前玩開放中', '提前玩剩 1 天 17 小時', 'NT$ 2,670']);
  assert.equal(open.get('gameHeroEarly').children[1].textContent, 'Steam 開放中・剩 1 天 17 小時');
  // Without editions or a price, neither line; a sale shows its cut beside the price.
  const { e: plain } = await display('?appid=3926930', deluxe(steamFiles(), { editions: [], price: null }), { today: '2026-12-06', now: '2026-12-06T08:00:00Z' });
  assert.deepEqual([parts(bar(versionLines(plain)[1])).sub, parts(bar(versionLines(plain)[1])).price], [undefined, undefined]);
  const { e: sale } = await display('?appid=3926930', deluxe(steamFiles(), { price: { free: false, final_cents: 213600,
    original_cents: 267000, discount_pct: 20, preorder: true } }), { today: '2026-12-06', now: '2026-12-06T08:00:00Z' });
  assert.equal(parts(bar(versionLines(sale)[1])).price, 'NT$ 2,136-20%');
  // Two days ahead it counts in days; under an hour, 快開放了; once out, no bar.
  for (const [now, count] of [['2026-12-04T08:00:00Z', '還有 2 天開放'], ['2026-12-07T00:30:00Z', '快開放了']]) {
    const { e: soon } = await display('?appid=3926930', deluxe(steamFiles()), { today: now.slice(0, 10), now });
    assert.equal(parts(bar(versionLines(soon)[1])).count, count);
  }
  const { e: out } = await display('?appid=3926930', deluxe(steamFiles()), { today: '2026-12-11', now: '2026-12-11T08:00:00Z' });
  assert.deepEqual(versionLines(out).map(line => line.className), ['game-version']);
  assert.equal(out.get('gameHeroEarly').hidden, true);
});

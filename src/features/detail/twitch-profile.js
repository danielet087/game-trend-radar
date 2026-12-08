// The simple game page of a game the radar follows on Twitch but has no Steam
// or console page for (a PC launcher or mobile game, a console version with no
// date yet): IGDB's profile of it (data/twitch_profiles.json, written by the
// Twitch collection) and the radar's Twitch record. Only what these two hold
// is shown; the sections they cannot fill stay hidden.
import { RadarArtwork } from '../../shared/artwork.js';
import { cardPlatformNames, hiddenPlatformIDs } from '../../domain/constants.mjs';
import { consoleProfile, igdbImage } from '../../domain/console-profile.mjs';
import { releaseWindowText } from '../../domain/dates.mjs';
import { renderDescriptionSource } from '../../domain/descriptions.mjs';
import { followerDay } from '../../domain/followers.mjs';
import { waitingText } from '../twitch/launches.js';
import { hasChineseName } from './overview.js';
import { weekday } from './radar.js';
import { platformTone, releaseDayText } from './versions.js';

const CLAMP_CHARS = 180;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRECISIONS = new Set(['day', 'month', 'quarter', 'year']);
const STORE_LABELS = { steam: 'Steam 商店', epic: 'Epic Games Store', gog: 'GOG', playstation: 'PlayStation Store',
  xbox: 'Xbox 商店', nintendo: 'Nintendo 商店', app_store: 'App Store', google_play: 'Google Play', itch: 'itch.io' };
const NATIVE = { 130: 'NS', 508: 'NS2', 167: 'PS5' };
const HIDDEN = ['gameNews', 'gameVersions', 'gameMedia', 'gameDiscovery'];

const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit = 240) => typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : '';
const strings = (value, limit = 8) => Array.isArray(value)
  ? [...new Set(value.map(item => text(item, 120)).filter(Boolean))].slice(0, limit) : [];
export const validProfiles = value => isRecord(value) && value.schema_version === 1 && isRecord(value.games);
const validIndex = value => isRecord(value) && isRecord(value.games);

function https(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port ? url.href : '';
  } catch { return ''; }
}

// Twitch box art comes from IGDB too; it is the cover when the profile has none.
const boxArt = (template, width, height) => typeof template === 'string'
  && /^https:\/\/static-cdn\.jtvnw\.net\/ttv-boxart\/[A-Za-z0-9_.%-]+-\{width\}x\{height\}\.(?:jpg|png)$/.test(template)
  ? template.replace('{width}', width).replace('{height}', height) : '';

const platformLabel = platform => cardPlatformNames[platform.id]?.label || text(platform.name, 60);

/** The release the title card shows: the earliest exact day, else the nearest window. */
function releaseOf(releases, record) {
  const rows = (Array.isArray(releases) ? releases : []).filter(row => isRecord(row) && Number.isSafeInteger(row.platform_id)
    && !hiddenPlatformIDs.has(row.platform_id))
    .map(row => ({ platformId: row.platform_id, date: DAY.test(row.date || '') ? row.date : '',
      precision: PRECISIONS.has(row.precision) && DAY.test(row.date || '') ? row.precision : 'unknown' }));
  const dated = rows.filter(row => row.precision !== 'unknown')
    .sort((a, b) => (a.precision !== 'day') - (b.precision !== 'day') || a.date.localeCompare(b.date));
  if (dated.length) return { ...dated[0], rows };
  const reference = isRecord(record?.release_reference) ? record.release_reference : null;
  if (reference && DAY.test(reference.date || '')) {
    return { platformId: null, date: reference.date, precision: PRECISIONS.has(reference.precision) ? reference.precision : 'day', rows };
  }
  return { platformId: null, date: '', precision: 'unknown', rows };
}

/** One view of the page, from the profile when there is one and the Twitch record. */
export function twitchProfileView(profile, record, twitchId) {
  const has = isRecord(profile) && profile.twitch_game_id === twitchId && Number.isSafeInteger(profile.igdb_id);
  const source = has ? profile : {};
  const english = text(source.name) || text(record?.name) || text(record?.display_name);
  const chinese = hasChineseName(source.name_zh_tw) ? text(source.name_zh_tw) : '';
  const platforms = (Array.isArray(source.platforms) ? source.platforms : [])
    .filter(platform => isRecord(platform) && Number.isSafeInteger(platform.id) && !hiddenPlatformIDs.has(platform.id)
      && platformLabel(platform));
  const withheld = source.content_withheld === true;
  const cover = withheld ? '' : igdbImage(source.cover_image_id, 't_cover_big');
  const box = boxArt(record?.box_art_url, 285, 380), box2x = boxArt(record?.box_art_url, 570, 760);
  // A withheld (adult) game shows no images at all, not even the Twitch box art.
  const art = withheld ? [] : [cover, box].filter(Boolean);
  const profileRaw = consoleProfile({ igdb_genres: strings(source.genres), igdb_themes: strings(source.themes),
    developers: strings(source.developers), publishers: strings(source.publishers) });
  const websites = (Array.isArray(source.websites) ? source.websites : [])
    .filter(site => isRecord(site) && https(site.url) && (site.kind === 'official' || STORE_LABELS[site.kind]))
    .map(site => ({ kind: site.kind, url: https(site.url), label: site.kind === 'official' ? '官方網站' : STORE_LABELS[site.kind] }));
  return {
    twitchId, hasProfile: has, igdbId: has ? profile.igdb_id : null,
    name: chinese || english, nameEn: english,
    description: withheld ? '' : text(source.summary, 4000),
    igdbUrl: https(source.igdb_url) && /(^|\.)igdb\.com$/.test(new URL(source.igdb_url).hostname) ? https(source.igdb_url) : '',
    checkedAt: has ? source.updated_at : '',
    withheld, platforms, release: releaseOf(source.releases, record),
    genres: profileRaw.genres, tags: profileRaw.tags, developers: profileRaw.developers, publishers: profileRaw.publishers,
    websites, art: art[0] || '', artSources: art, artVariants: { ...(cover ? { [cover]: igdbImage(source.cover_image_id, 't_cover_big_2x') } : {}),
      ...(box && box2x ? { [box]: box2x } : {}) },
    hero: withheld ? '' : igdbImage(source.art_image_id, 't_1080p'),
    record: isRecord(record) ? record : null,
  };
}

export function createTwitchProfilePage(ctx, { translation, navigation } = {}) {
  const { $, node, D, R, storage, document, state, number, today } = ctx;
  const releaseDays = date => Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(today + 'T12:00:00Z')) / 86400000);

  function hideUnfilled() {
    for (const id of HIDDEN) if ($(id)) $(id).hidden = true;
    document.querySelector?.('.followers-intel')?.setAttribute('hidden', '');
    if ($('gameGrowthLink')) $('gameGrowthLink').hidden = true;
    // Saving needs a Steam AppID or a console listing.
    document.querySelectorAll('[data-game-save]').forEach(button => { button.hidden = true; });
  }

  function renderCover(view) {
    const art = $('gameCover');
    const prior = art.querySelector('img');
    art.dataset.shape = 'portrait';
    art.disabled = true;
    if (!view.artSources.length) { art.hidden = true; art.replaceChildren(); return; }
    if (prior && prior.dataset.source === view.art) { art.hidden = false; return; }
    art.hidden = false;
    const img = node('img');
    img.alt = `${view.name} 的遊戲封面`;
    img.loading = 'eager';
    img.fetchPriority = 'high';
    img.decoding = 'async';
    img.width = 264;
    img.height = 374;
    img.dataset.source = view.art;
    art.setAttribute('aria-label', `放大 ${view.name} 的遊戲封面`);
    art.replaceChildren(img);
    RadarArtwork.load(img, view, { large: true, onLoad: () => { art.disabled = false; },
      onExhausted: () => { img.remove(); art.hidden = true; } });
  }

  function renderHero(view) {
    const art = $('gameHeroArt'), img = $('gameHeroImage');
    const source = view.hero || view.art;
    art.dataset.kind = view.hero ? 'banner' : 'cover';
    art.dataset.state = source ? 'loading' : 'empty';
    if (!source) { img.hidden = true; img.removeAttribute('src'); return; }
    if (img.getAttribute('src') === source) return;
    img.hidden = true;
    img.alt = '';
    img.decoding = 'async';
    img.removeAttribute('srcset');
    img.onload = () => { img.hidden = false; art.dataset.state = 'ready'; };
    img.onerror = () => { img.hidden = true; art.dataset.state = 'empty'; };
    img.src = source;
  }

  // The last day a row can mean: its day, or the end of its month, quarter or year.
  const periodEnd = row => {
    if (row.precision === 'day') return row.date;
    const [year, month] = row.date.split('-').map(Number);
    const last = row.precision === 'month' ? month : row.precision === 'quarter' ? Math.ceil(month / 3) * 3 : 12;
    return new Date(Date.UTC(year, last, 0)).toISOString().slice(0, 10);
  };

  function renderRelease(view) {
    const { date, precision, rows } = view.release;
    const exact = precision === 'day' && D.validDate(date);
    const days = exact ? releaseDays(date) : null;
    const label = id => platformLabel(view.platforms.find(platform => platform.id === id) || { id });
    // Platforms out that day share the label; the others are listed below it.
    const same = rows.filter(row => row.precision === precision && row.date === date);
    const others = rows.filter(row => !same.includes(row));
    const named = date && same.length && others.length ? `${same.map(row => label(row.platformId)).join('、')} 版` : '';
    $('gameHeroLabel').textContent = !date ? '發售日'
      : `${named ? `${named}發售` : days > 0 ? '預定發售' : days === 0 ? '今天發售' : '發售日'}・IGDB`;
    $('gameHeroDate').textContent = !date ? '未定' : exact ? date.replaceAll('-', '.') : releaseWindowText(date, precision);
    $('gameHeroDate').dateTime = exact ? date : '';
    $('gameHeroWeekday').textContent = exact ? `（${weekday(date)}）` : '';
    $('gameHeroCountdown').textContent = exact ? releaseDayText(days) : date ? '尚未公布確切日期' : '日期待確認';
    $('gameHeroCountdown').dataset.state = days === null ? 'unknown' : days > 0 ? 'upcoming' : days === 0 ? 'today' : 'released';
    $('gameHeroNote').textContent = 'IGDB 的日期，不一定是台灣上市日';
    $('gameHeroNote').hidden = !date;
    // The other platforms: a later day or no date yet; newest first (2026-12-06), 日期未定 last.
    const unknown = row => row.precision === 'unknown';
    const sorted = [...others].sort((a, b) => unknown(a) - unknown(b) || (unknown(a) ? 0 : periodEnd(b).localeCompare(periodEnd(a))));
    $('gameHeroOthers').replaceChildren(...sorted.map(row => {
      const item = node('li', `game-hero-other is-${row.precision === 'unknown' ? 'undated' : 'upcoming'}`);
      item.append(node('strong', '', `${label(row.platformId)} 版`));
      item.append(row.precision === 'unknown' ? node('span', 'game-hero-other-state', '日期未定')
        : node('span', 'game-hero-other-date', row.precision === 'day'
          ? `${row.date.replaceAll('-', '.')}（${weekday(row.date)}）` : releaseWindowText(row.date, row.precision)));
      return item;
    }));
    $('gameHeroOthers').hidden = !others.length;
    return days;
  }

  function renderChips(view, days) {
    const status = !view.release.date ? ['日期未定', 'unknown'] : days === null ? ['即將上市', 'upcoming']
      : days > 0 ? ['即將上市', 'upcoming'] : days === 0 ? ['今天發售', 'today'] : ['已發售', 'released'];
    const chips = [node('span', `game-title-chip is-state is-${status[1]}`, status[0])];
    for (const platform of view.platforms) {
      const code = NATIVE[platform.id];
      const chip = node('span', `game-title-chip is-${code ? platformTone(code) : 'other'}`, platformLabel(platform));
      chip.title = text(platform.name, 120);
      chips.push(chip);
    }
    $('gamePlatforms').replaceChildren(...chips);
    $('gamePlatforms').hidden = false;
  }

  function renderDescription(view) {
    const value = view.description || (view.withheld ? '這款遊戲的簡介不在本站顯示。'
      : view.hasProfile ? '簡介尚未公開。' : 'IGDB 的遊戲資料整理中，下一次 Twitch 收集後補上。');
    const long = value.length > CLAMP_CHARS;
    const description = $('gameDescription');
    description.textContent = value;
    description.hidden = false;
    description.lang = view.description && !hasChineseName(view.description) ? 'en' : 'zh-Hant';
    description.classList.remove('is-pending');
    description.setAttribute('aria-busy', 'false');
    description.classList.toggle('is-clamped', long);
    $('gameDescriptionMore').hidden = !long;
    $('gameDescriptionMore').setAttribute('aria-expanded', 'false');
    $('gameDescriptionMore').textContent = '展開全文';
    const shown = view.description ? { description: view.description, descriptionLanguage: description.lang === 'en' ? 'en' : 'zh-TW',
      descriptionSource: 'igdb_original', descriptionSourceUrl: view.igdbUrl, descriptionCheckedAt: view.checkedAt } : { description: '' };
    renderDescriptionSource($('descriptionSource'), shown, node);
    translation?.render(shown);
  }

  function renderButtons(view) {
    const first = view.websites.find(site => site.kind === 'official') || view.websites[0];
    const target = first || (view.igdbUrl ? { url: view.igdbUrl, label: 'IGDB 遊戲頁' } : null);
    const href = target?.url || `./twitch-game.html?game=${view.twitchId}`;
    const label = target ? `前往 ${target.label}` : '看 Twitch 詳細分析';
    $('gameSteam').replaceChildren(node('span', '', label), node('span', '', '↗'));
    $('gameSteamMobile').textContent = `${target ? target.label : 'Twitch 詳細分析'} ↗`;
    document.querySelectorAll('[data-game-steam]').forEach(link => {
      link.href = href;
      if (target) {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.setAttribute('aria-label', `${label}開啟 ${view.name}（另開分頁）`);
      } else {
        link.removeAttribute('target');
        link.removeAttribute('rel');
        link.setAttribute('aria-label', `看 ${view.name} 的 Twitch 詳細分析`);
      }
    });
  }

  function renderTwitch(view) {
    const record = view.record, link = $('gameTwitchLink'), status = $('gameTwitchStatus');
    link.hidden = false;
    $('gameTwitchText').hidden = false;
    link.href = `./twitch-game.html?game=${view.twitchId}`;
    link.textContent = '看 Twitch 詳細分析 ↗';
    if (!record) {
      $('gameTwitchText').textContent = '雷達有這款遊戲的 Twitch 紀錄。';
      status.textContent = '目前：Twitch 紀錄暫時讀不到';
      status.dataset.state = 'waiting';
      return;
    }
    const peak = Number.isSafeInteger(record.peak_viewer_count) ? number.format(record.peak_viewer_count) : null;
    const first = followerDay(record.first_hour), last = followerDay(record.last_hour);
    $('gameTwitchText').textContent = peak
      ? `雷達記錄到的最高同時觀看是 ${peak} 人${first && last ? `（${first.replaceAll('-', '/')}～${last.replaceAll('-', '/')}，${number.format(record.sample_count || 0)} 個小時）` : ''}。`
      : '雷達有這款遊戲的 Twitch 每小時紀錄。';
    const waiting = record.tracking_status === 'active' ? null : waitingText(record);
    status.textContent = record.tracking_status === 'active' ? '目前：每小時記錄中' : waiting ? `目前：${waiting}` : '目前：已停止記錄';
    status.dataset.state = record.tracking_status === 'active' ? 'active' : waiting ? 'waiting' : 'ended';
  }

  function fact(label, value, lang) {
    const row = node('div', 'game-fact');
    const detail = node('dd', '', typeof value === 'string' ? value : null);
    if (typeof value !== 'string') detail.append(value);
    if (lang) detail.lang = lang;
    row.append(node('dt', '', label), detail);
    return row;
  }

  function renderFacts(view) {
    const latin = value => /^[\x20-\x7e]+$/.test(value) ? 'en' : undefined;
    const rows = [];
    if (hasChineseName(view.name)) rows.push(fact('中文名稱', view.name));
    const original = view.nameEn && view.nameEn !== view.name ? view.nameEn : !hasChineseName(view.name) ? view.name : '';
    if (original) rows.push(fact('原名', original, latin(original)));
    const genres = view.genres.slice(0, 4).map(genre => R.genreLabel(genre));
    if (genres.length) rows.push(fact('類型', genres.join('、')));
    if (view.platforms.length) rows.push(fact('平台', view.platforms.map(platformLabel).join('、')));
    if (view.developers.length) rows.push(fact('開發商', view.developers.join('、'), latin(view.developers.join(''))));
    if (view.publishers.length) rows.push(fact('發行商', view.publishers.join('、'), latin(view.publishers.join(''))));
    if (view.websites.length) {
      const list = node('div', 'game-fact-tags');
      list.append(...view.websites.map(site => {
        const link = node('a', 'game-fact-tag', `${site.label} ↗`);
        link.href = site.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        return link;
      }));
      rows.push(fact('官網與商店', list));
    }
    $('gameFacts').replaceChildren(...rows);
    const checked = Date.parse(view.checkedAt || '');
    $('gameUpdated').textContent = Number.isFinite(checked) ? 'IGDB 資料 · ' + new Intl.DateTimeFormat('zh-TW', {
      timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
    }).format(checked) + '（台灣）' : 'IGDB 資料整理中';
    $('gameAppId').textContent = [view.igdbId ? `IGDB ID：${view.igdbId}` : '', `Twitch 分類 ID：${view.twitchId}`].filter(Boolean).join('・');
    $('gameFootnote').textContent = '這款遊戲不在本站的 Steam 或主機清單，這頁只放 IGDB 與 Twitch 的資料；IGDB 日期不一定是台灣上市日。';
    $('gameFootnote').hidden = false;
  }

  function render(view) {
    state.currentGame = view;
    document.body.dataset.gameSource = 'twitch';
    document.body.dataset.gameHero = 'on';
    hideUnfilled();
    $('gameTitle').textContent = view.name;
    $('gameTitle').lang = hasChineseName(view.name) ? 'zh-Hant' : /^[\x20-\x7e]+$/.test(view.name) ? 'en' : '';
    const subline = !hasChineseName(view.name) ? '暫無官方中文名稱' : view.nameEn && view.nameEn !== view.name ? view.nameEn : '';
    $('gameEnglish').textContent = subline;
    $('gameEnglish').hidden = !subline;
    $('gameEnglish').dataset.kind = hasChineseName(view.name) ? 'original' : 'missing';
    $('gameGenres').replaceChildren(node('small', 'game-genres-label', '遊戲類型'),
      ...view.genres.slice(0, 4).map(genre => node('span', '', R.genreLabel(genre))));
    $('gameGenres').hidden = !view.genres.length;
    renderChips(view, renderRelease(view));
    renderDescription(view);
    renderButtons(view);
    renderCover(view);
    renderHero(view);
    renderTwitch(view);
    renderFacts(view);
    document.title = `${view.name}｜遊戲資訊・Game Trend Radar`;
    $('detailStatus').hidden = true;
    $('detailPage').hidden = false;
    navigation?.update();
  }

  /** Loads both files; returns whether the page was shown. */
  async function load(twitchId, { force = false, active = () => true } = {}) {
    const [profiles, index] = await Promise.all([
      Promise.resolve(storage.readJSON?.('./data/twitch_profiles.json', validProfiles, { force })).catch(() => null),
      Promise.resolve(storage.readJSON?.('./data/twitch_series/index.json', validIndex, { force })).catch(() => null),
    ]);
    if (!active()) return false;
    const key = String(twitchId);
    const profile = validProfiles(profiles) ? profiles.games[key] : null;
    const record = validIndex(index) && isRecord(index.games[key]) ? index.games[key] : null;
    if (!profile && !record) return false;
    render(twitchProfileView(profile, record, key));
    return true;
  }

  return { load, render };
}

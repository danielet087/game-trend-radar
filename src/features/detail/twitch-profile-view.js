// What a game's IGDB profile (data/twitch_profiles.json, written by the Twitch
// collection) and Twitch record say, as one view: for the simple game page
// (twitch-profile.js), the site search's 實況追蹤 rows (shared/search/followed.ts)
// and 我的收藏 (favorites/saved-games.ts).
import { cardPlatformNames, hiddenPlatformIDs } from '../../domain/constants.mjs';
import { consoleProfile, igdbImage } from '../../domain/console-profile.mjs';
import { hasChineseName } from '../../domain/names.mjs';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRECISIONS = new Set(['day', 'month', 'quarter', 'year']);
const STORE_LABELS = { steam: 'Steam 商店', epic: 'Epic Games Store', gog: 'GOG', playstation: 'PlayStation Store',
  xbox: 'Xbox 商店', nintendo: 'Nintendo 商店', app_store: 'App Store', google_play: 'Google Play', itch: 'itch.io' };

export const isRecord = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const text = (value, limit = 240) => typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : '';
const strings = (value, limit = 8) => Array.isArray(value)
  ? [...new Set(value.map(item => text(item, 120)).filter(Boolean))].slice(0, limit) : [];
export const validProfiles = value => isRecord(value) && value.schema_version === 1 && isRecord(value.games);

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

export const platformLabel = platform => cardPlatformNames[platform.id]?.label || text(platform.name, 60);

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
    twitchId, hasProfile: has, igdbId: has ? profile.igdb_id : null, savedAliases: has ? [`igdb:${profile.igdb_id}`] : [],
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

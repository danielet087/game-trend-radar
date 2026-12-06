// A console version's free demo and the edition that plays before the launch,
// from the IGDB backend (2026-12-05, the owner: 進擊的巨人３'s PlayStation Store
// page has a DEMO and a Digital Deluxe Edition that plays 72 hours early).
// The Taiwan PlayStation Store only: platform_demos.PS5 and
// platform_early_access.PS5, each with its product page and its last check.
import { awareTime } from './dates.mjs';
import { playstationProduct } from './storefronts.mjs';
import { consolePrice } from './prices.mjs';

const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit) => typeof value === 'string' && value.trim() && value.trim().length <= limit ? value.trim() : '';
// Only the Taiwan store's own product page.
const productPage = value => {
  const product = playstationProduct(value, 'taiwan');
  return product?.kind === 'product' && product.locale === 'zh-hant-tw' ? product.url : '';
};

/** A PS5 demo: { releasedAt, url, title, source, checkedAt }, or null. */
export function consoleDemo(value, platform) {
  if (platform !== 'PS5' || !record(value)) return null;
  const releasedAt = awareTime(value.released_at), checkedAt = awareTime(value.checked_at), url = productPage(value.url);
  if (releasedAt === null || checkedAt === null || !url) return null;
  return { releasedAt, url, title: text(value.title, 500), source: text(value.source, 40) || 'PlayStation Store 台灣', checkedAt };
}

/**
 * A PS5 edition that opens before the game's own release time:
 * { startsAt, releaseAt, editions, url, title, source, checkedAt, price? }, or null.
 * `editions` has the store's name of it (數位豪華版), as Steam's Advance Access does;
 * `price` is the edition's own on its page, as platform_prices has them (2026-12-06,
 * the owner: 「豪華版價錢也附上」).
 */
export function consoleEarlyAccess(value, platform) {
  if (platform !== 'PS5' || !record(value)) return null;
  const startsAt = awareTime(value.starts_at), releaseAt = awareTime(value.release_time_utc);
  const checkedAt = awareTime(value.checked_at), url = productPage(value.url);
  if (startsAt === null || releaseAt === null || !(startsAt < releaseAt) || checkedAt === null || !url) return null;
  const edition = text(value.edition, 120);
  const price = consolePrice(value.price, 'PS5');
  return { startsAt, releaseAt, editions: edition ? [edition] : [], url, title: text(value.title, 500),
    source: text(value.source, 40) || 'PlayStation Store 台灣', checkedAt, ...(price && !price.free ? { price } : {}) };
}

const byPlatform = (raw, field, platforms, read) => Object.fromEntries(platforms.flatMap(code => {
  const value = read(raw?.[field]?.[code], code);
  return value ? [[code, value]] : [];
}));

export const consoleDemos = (raw, platforms) => byPlatform(raw, 'platform_demos', platforms, consoleDemo);
export const consoleEarlyAccesses = (raw, platforms) => byPlatform(raw, 'platform_early_access', platforms, consoleEarlyAccess);

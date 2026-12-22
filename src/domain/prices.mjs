// Console prices from the IGDB backend (platform_prices): the Taiwan
// PlayStation Store for PS5 (NT$); for NS/NS2 the Taiwan Nintendo eShop (NT$),
// else the Hong Kong one (HK$) for a version Taiwan does not sell (2026-12-22, the
// owner; the shop link stays Hong Kong's). Each carries its last check; the
// backend publishes a price only while that check is at most a week old. A
// Switch product not on sale yet whose price is listed (unreleased) shows that
// price alone (2026-12-06, the owner: 「未發售但已標價 "HK$148" 就好」). A Switch
// version sold in neither Taiwan nor Hong Kong shows the Japan eShop's price in
// yen (2026-12-06, the owner: 「用日圓」).
import { awareTime } from './dates.mjs';
import { platformURL } from './storefronts.mjs';

const CURRENCIES = { PS5: ['TWD'], NS: ['TWD', 'HKD', 'JPY'], NS2: ['TWD', 'HKD', 'JPY'] };
const cents = value => Number.isSafeInteger(value) && value >= 0;

export function consolePrice(value, platform) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !CURRENCIES[platform]?.includes(value.currency)) return null;
  if (!['onsale', 'preorder', 'unreleased'].includes(value.status) || typeof value.free !== 'boolean' || !cents(value.final_cents)) return null;
  const checkedAt = awareTime(value.checked_at);
  const sourceURL = platformURL(value.source_url, platform);
  const source = typeof value.source === 'string' ? value.source.trim().slice(0, 40) : '';
  if (checkedAt === null || !sourceURL || !source) return null;
  const result = { currency: value.currency, free: value.free || value.final_cents === 0, final: value.final_cents,
    preorder: value.status === 'preorder', source, sourceURL, checkedAt };
  if (cents(value.original_cents) && value.original_cents > value.final_cents &&
      Number.isInteger(value.discount_pct) && value.discount_pct > 0 && value.discount_pct < 100) {
    result.original = value.original_cents;
    result.discountPct = value.discount_pct;
    const ends = awareTime(value.discount_ends_at);
    if (ends !== null) result.discountEndsAt = ends;
  }
  return result;
}

// Exchange rates to Taiwan dollars for the Hong Kong dollar and yen prices (the
// console backend's exchange_rates, 2026-12-06, the owner: 「HK$ 398 後面加上小字寫
// 約NT 多少錢 無條件進位到整數」): a believable rate, its day and the check.
const RATE_BOUNDS = { HKD: [1, 10], JPY: [0.05, 1] };
export function exchangeRates(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(RATE_BOUNDS).flatMap(([currency, [low, high]]) => {
    const row = value[currency], checkedAt = awareTime(row?.checked_at);
    if (!row || !Number.isFinite(row.twd) || row.twd < low || row.twd > high || !/^\d{4}-\d{2}-\d{2}$/.test(row.date ?? '') ||
      !Number.isFinite(Date.parse(`${row.date}T00:00:00Z`)) || checkedAt === null) return [];
    return [[currency, { twd: row.twd, date: row.date, checkedAt }]];
  }));
}

export function consolePrices(raw, platforms) {
  return Object.fromEntries(platforms.flatMap(code => {
    const price = consolePrice(raw?.platform_prices?.[code], code);
    return price ? [[code, price]] : [];
  }));
}

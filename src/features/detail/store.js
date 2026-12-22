// Taiwan Steam price, CSRR rating, Steam Deck status, Advance Access and the
// demo for one game. data/store_facts.json is checked four times a day by the
// content backend; each game keeps the time Steam last confirmed its values.

const RATINGS = { G: '普遍級', P6: '保護級', C12: '輔12級', C15: '輔15級', R: '限制級' };
const DECK = { verified: '已驗證', playable: '可遊玩', unsupported: '不支援' };
const TAIPEI = 'Asia/Taipei';

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cents = value => Number.isSafeInteger(value) && value >= 0;
const time = value => {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

function validPrice(price) {
  if (price === null || price === undefined) return null;
  if (!isRecord(price) || typeof price.free !== 'boolean') return null;
  if (price.free) return { free: true };
  if (!cents(price.final_cents)) return null;
  const result = { free: false, final: price.final_cents };
  if (cents(price.original_cents) && price.original_cents > price.final_cents
      && Number.isInteger(price.discount_pct) && price.discount_pct > 0 && price.discount_pct < 100) {
    result.original = price.original_cents;
    result.discountPct = price.discount_pct;
    const ends = time(price.discount_ends_at);
    if (ends !== null) result.discountEndsAt = ends;
  }
  return result;
}

function validRating(rating) {
  if (!isRecord(rating) || !RATINGS[rating.code] || rating.label !== RATINGS[rating.code]) return null;
  const descriptors = Array.isArray(rating.descriptors)
    ? rating.descriptors.filter(name => typeof name === 'string' && name.trim()).slice(0, 9)
    : [];
  return { code: rating.code, label: rating.label, descriptors };
}

// Steam Advance Access: buyers of some editions play before the full release.
// With the edition's price when the backend found it (2026-12-06, the owner:
// 「豪華版價錢也附上」): Taiwan dollars; `preorder` while the game is not out, kept
// though not shown (20:27: 「"預購" 這個字眼拿掉」).
function validAdvanceAccess(access) {
  const startsAt = isRecord(access) ? time(access.starts_at) : null;
  if (startsAt === null) return null;
  const editions = Array.isArray(access.editions)
    ? [...new Set(access.editions.filter(name => typeof name === 'string' && name.trim()).map(name => name.trim()))].slice(0, 6)
    : [];
  const price = validPrice(access.price);
  return { startsAt, editions,
    ...(price && !price.free ? { price: { ...price, currency: 'TWD', preorder: access.price.preorder === true } } : {}) };
}

// A free demo Steam lists with the game (2026-12-04, the owner's ask): its
// AppID and when it went up. Steam lists only demos that are out.
function validDemo(demo) {
  const releasedAt = isRecord(demo) && Number.isSafeInteger(demo.appid) && demo.appid > 0 ? time(demo.released_at) : null;
  return releasedAt === null ? null : { appid: demo.appid, releasedAt };
}

// Steam's display of the release date: the precision it stands for (a month,
// quarter or year is given by its last day).
const DISPLAYS = { date_full: 'day', date_month: 'month', date_quarter: 'quarter', date_year: 'year' };
function validRelease(release) {
  const at = isRecord(release) ? time(release.at) : null;
  return at === null ? null : { at, precision: DISPLAYS[release.display] ?? null };
}

export function storeFacts(document, appid) {
  if (!isRecord(document) || document.schema_version !== 1 || !isRecord(document.games)) return null;
  const entry = document.games[String(appid)];
  if (!isRecord(entry)) return null;
  const checkedAt = time(entry.checked_at);
  if (checkedAt === null) return null;
  const price = validPrice(entry.price);
  const rating = validRating(entry.rating);
  const steamDeck = DECK[entry.steam_deck] ? entry.steam_deck : null;
  const advanceAccess = validAdvanceAccess(entry.advance_access);
  const release = validRelease(entry.release);
  const demo = validDemo(entry.demo);
  if (!price && !rating && !steamDeck && !advanceAccess && !release && !demo) return null;
  return { price, rating, steamDeck, advanceAccess, release, demo, checkedAt };
}

const DAY = 86400000, HOUR = 3600000;

// The Steam release instant: the developer's time on the Taiwan day shown, or
// that day's midnight in Taiwan.
export function steamReleaseAt(game) {
  const row = (Array.isArray(game?.releases) ? game.releases : []).find(release => release?.platform === 'Steam');
  if (!row || typeof row.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return null;
  const clock = time(row.time_utc);
  return clock ?? time(`${row.date}T00:00:00+08:00`);
}

/**
 * How long until an early edition opens, or how long it is open before the
 * launch (2026-12-06: 平台版本's gold bar and the title card): 「3 天」 from two
 * days, then 「1 天 8 小時」 or 「17 小時」; '' under an hour.
 */
export function spanText(ms) {
  if (!(ms >= HOUR)) return '';
  const hours = Math.round(ms / HOUR);
  if (hours >= 48) return `${Math.floor(hours / 24)} 天`;
  return hours >= 24 ? `1 天${hours > 24 ? ` ${hours - 24} 小時` : ''}` : `${hours} 小時`;
}

/**
 * 豪華版先玩's tags on the title card, one for each platform whose edition plays early,
 * the platform first (2026-12-06 19:39, the owner: 「PS5 還有 7 小時 STEAM 還有 16 小時」;
 * 19:42 「PS5 開放中・剩 1 天 14 小時 STEAM 還有XX小時」). Open ones lead, the one that
 * closes first first; then the rest, the first to open first; at the same time in the
 * order given (平台版本's). `plays`: [{ platform, play }] with earlyPlay's play or null.
 */
export function earlyTags(plays, now) {
  const due = ({ play }) => (play.open ? play.releaseAt : play.startsAt);
  return plays.filter(entry => entry.play)
    .sort((a, b) => (b.play.open - a.play.open) || (due(a) - due(b)) || 0)
    .map(entry => {
      const left = spanText(due(entry) - now);
      const when = entry.play.open ? `開放中・剩 ${left || "不到 1 小時"}` : left ? `還有 ${left}` : "快開放了";
      return `${entry.platform} ${when}`;
    });
}

// "3 天" or, under a day, "5 小時".
export function leadText(lead) {
  return lead >= DAY ? `${Math.floor(lead / DAY)} 天` : `${Math.max(1, Math.floor(lead / HOUR))} 小時`;
}

// Steam Advance Access where a visitor can still use it (2026-11-30): a chip on
// the game cards, a line under the game page's release day, and the
// reminders at the top of the home page, 我的收藏 and 開台選題.

const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: TAIPEI, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** "12/01 00:00" in Taiwan time. */
export const taipeiClock = at => clock.format(new Date(at)).replace(/\s+/, ' ');
/** "12/04" in Taiwan time. */
export const taipeiDay = at => taipeiClock(at).slice(0, 5);

/** An edition's name without the game's name in front or Steam's pre-purchase note behind. */
export function editionName(edition, names = []) {
  let text = String(edition).replace(/\s+with\s+pre-?purchase\s+bonus$/i, '').trim();
  for (const name of [...new Set(names.filter(Boolean).map(String))].sort((a, b) => b.length - a.length)) {
    if (text.length > name.length && text.toLocaleLowerCase().startsWith(name.toLocaleLowerCase())) {
      const rest = text.slice(name.length).replace(/^[\s:：\-–—]+/, '');
      if (rest) { text = rest; break; }
    }
  }
  return text;
}

/** The editions that play early without the game's name: 「數位豪華版」, 「A 或 B」; '' when Steam names none. */
export const earlyEditions = (access, names = []) =>
  [...new Set(access.editions.map(edition => editionName(edition, names)).filter(Boolean))].join(' 或 ');

/** The reminders' lists put the windows opening within a week in a group of their own. */
export const EARLY_SOON = 7 * DAY;

/**
 * Steam Advance Access that opens before the launch, whenever it is:
 * { startsAt, releaseAt, lead, edition } or null. The calendar keeps the
 * Steam version on that day after the launch too.
 */
export function earlyWindow(access, releaseAt, names) {
  if (!access || !Number.isFinite(access.startsAt) || !Number.isFinite(releaseAt) || !(access.startsAt < releaseAt)) return null;
  return { startsAt: access.startsAt, releaseAt, lead: leadText(Math.round((releaseAt - access.startsAt) / HOUR) * HOUR), edition: earlyEditions(access, names) };
}

/**
 * Steam Advance Access a visitor can still use: it opens before the launch,
 * and the launch is still ahead. { startsAt, releaseAt, open, lead, edition }
 * or null.
 */
export function earlyPlay(access, releaseAt, names, now) {
  const span = earlyWindow(access, releaseAt, names);
  return span && now < releaseAt ? { ...span, open: now >= span.startsAt } : null;
}

/** Open now or opening within a week. */
export const earlySoon = (play, now) => !!play && (play.open || play.startsAt - now <= EARLY_SOON);

// A game card holds one date, its own (2026-12-01, the owner: a second date on
// a card reads as the card's). A card on the Steam launch day says how early
// the edition plays, one on a console day only that Steam has it, and the
// Steam version moved to the day its edition opens says 提前玩 before that day
// and how early under it. The exact time is in the titles.

/** The store an early edition or a demo is on: Steam, or a console's (`platform: 'PS5'`, 2026-12-05). */
export const storeOf = offer => offer?.platform || 'Steam';

/**
 * A card's chip: 「可提前 3 天玩」, then 「提前玩中」; on a console day 「Steam 可提前玩」, then 「Steam 提前玩中」.
 * A PS5 edition always names its store (「PS5 可提前 3 天玩」): a card can stand for several platforms.
 */
export const earlyChip = (play, consoles = false) => {
  const store = storeOf(play);
  return `${consoles || store !== 'Steam' ? `${store} ` : ''}${play.open ? '提前玩中' : consoles ? '可提前玩' : `可提前 ${play.lead}玩`}`;
};

/**
 * Its title: 「買 Steam 數位豪華版，12/07（一）09:00 起就能玩」, on a console day
 * 「Steam 版買怪物大師版，…」; a day in another year than `year` carries its year.
 * @param {{ startsAt: number, open: boolean, edition?: string }} play
 * @param {boolean} [consoles]
 * @param {string} [year]
 */
export function earlyChipDetail(play, consoles = false, year) {
  const store = storeOf(play);
  const who = consoles ? `${store} 版${buyText(play.edition)}` : `買 ${store} ${play.edition || '高級版'}`;
  const from = `${taipeiDayWeek(play.startsAt, year)}${taipeiHour(play.startsAt)}`;
  return play.open ? `${who}，現在就能玩（${from} 起）` : `${who}，${from} 起就能玩`;
}

/** Under the moved card's 提前玩 and day: 「比正式上市早 3 天」. */
export const earlyDayLead = span => `比正式上市早 ${span.lead}`;

// A version moved to the day its edition opens can stand for several stores
// opening that day (2026-12-05, the owner: 進擊的巨人３ was two cards on 12/07,
// Steam's 09:00 and PS5's 00:00): `stores` lists them, the earliest first.
const storesOf = span => span.stores?.length ? span.stores : [span];
const STORE_ORDER = ['Steam', 'NS', 'NS2', 'PS5'];

/** The stores that open early that day, in the platforms' order: 「Steam」, 「Steam、PS5」. */
export const earlyStoreNames = span => storesOf(span).map(storeOf)
  .sort((a, b) => STORE_ORDER.indexOf(a) - STORE_ORDER.indexOf(b)).join('、');

/**
 * Its title, and the calendar's: 「買 Steam 數位豪華版，這天 09:00 起就能玩，比正式上市早 3 天」 (PS5: 「買 PS5 …」);
 * stores opening the same day, the earliest first, each in its own words.
 */
export const earlyDayDetail = span => storesOf(span).map(store =>
  `買 ${storeOf(store)} ${store.edition || '高級版'}，這天 ${taipeiHour(store.startsAt)} 起就能玩，比正式上市早 ${store.lead}`).join('；');

/** The moved card's date title: 「Steam 提前玩開始（台灣時間 09:00）」, or 「提前玩開始（台灣時間 PS5 00:00、Steam 09:00）」. */
export const earlyStartTitle = (span, basis) => storesOf(span).length > 1
  ? `提前玩開始（台灣時間 ${storesOf(span).map(store => `${storeOf(store)} ${taipeiHour(store.startsAt)}`).join('、')}）`
  : `${storeOf(span)} 提前玩開始（${basis}）`;

// The tickers and their lists (2026-11-30, the owner: two dates in one line
// left readers guessing which one they can play on). Every date says what it
// is, and a line has one date: before the window opens its time, after it
// the launch.

const weekday = new Intl.DateTimeFormat('zh-TW', { timeZone: TAIPEI, weekday: 'narrow' });
const isoDay = new Intl.DateTimeFormat('en-CA', { timeZone: TAIPEI, year: 'numeric', month: '2-digit', day: '2-digit' });
/** "2026-12-02", the Taiwan day. */
export const taipeiDate = at => isoDay.format(new Date(at));
/** "00:00" in Taiwan time. */
export const taipeiHour = at => taipeiClock(at).slice(6);
/** "三" for a Wednesday in Taiwan. */
export const taipeiWeekday = at => weekday.format(new Date(at));
/** 「12/02（三）」, with the year in front when it is not `year`: 「2027/01/20（三）」. */
export function taipeiDayWeek(at, year = taipeiDate(at).slice(0, 4)) {
  const date = taipeiDate(at);
  return `${date.slice(0, 4) === String(year) ? '' : `${date.slice(0, 4)}/`}${taipeiDay(at)}（${taipeiWeekday(at)}）`;
}

/** What to buy: 「買怪物大師版」, 「買 Commander Edition」 (a space only before a Latin name), 「買高級版」. */
export const buyText = edition => edition ? `買${/^[A-Za-z0-9]/.test(edition) ? ' ' : ''}${edition}` : '買高級版';

/** The launch's name: 「正式上市」, or a label of its own (「開始搶先體驗」). */
export const launchWord = (label = '上市') => label === '上市' ? '正式上市' : label;

/** When a window opens, counted in Taiwan days: 「今天開放」, 「明天開放」, 「6 天後開放」. */
export function openingWords(startsAt, now) {
  const days = Math.round((Date.parse(`${taipeiDate(startsAt)}T00:00:00Z`) - Date.parse(`${taipeiDate(now)}T00:00:00Z`)) / DAY);
  return days <= 0 ? '今天開放' : days === 1 ? '明天開放' : `${days} 天後開放`;
}

/** The line under the game page's release day: 「數位豪華版 12/7 09:00 起可提前玩（早 3 天）」. */
export function earlyHeroText(play, prefix = '') {
  const edition = `${prefix}${play.edition || '豪華版'}`;
  return play.open ? `${edition} 已開放提前玩（${taipeiTime(play.startsAt)} 起，早 ${play.lead}）`
    : `${edition} ${taipeiTime(play.startsAt)} 起可提前玩（早 ${play.lead}）`;
}

// 「豪華版可提前 3 天玩（12/2 01:00 起）」 before the release, a past tense after it.
// 平台版本's early line (the owner, 2026-12-06): the day first, written like the
// release day above it — 「2026/12/01（二） 00:00」 — then 「豪華版 提前 2 天開放」,
// before and after the window opens alike; nothing once the version is out.
export function advanceAccessParts(access, releaseAt, now = Date.now()) {
  if (!access || !Number.isFinite(releaseAt) || access.startsAt >= releaseAt || now >= releaseAt) return null;
  const date = taipeiDate(access.startsAt);
  return { when: `${date.replaceAll('-', '/')}（${taipeiWeekday(access.startsAt)}） ${taipeiHour(access.startsAt)}`,
    lead: `提前 ${leadText(Math.round((releaseAt - access.startsAt) / HOUR) * HOUR)}開放` };
}

const parts = (value, options) => Object.fromEntries(
  new Intl.DateTimeFormat('en-US', { timeZone: TAIPEI, hour12: false, ...options })
    .formatToParts(new Date(value)).map(part => [part.type, part.value]));

// "11/19 12:30" in Taiwan time.
export function taipeiTime(value) {
  const at = parts(value, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${at.month}/${at.day} ${at.hour === '24' ? '00' : at.hour}:${at.minute}`;
}

// Steam and PlayStation prices are Taiwan dollars, and the Nintendo eShop's when
// Taiwan sells the version; else Hong Kong dollars, or yen for one only Japan's sells.
const SYMBOLS = { TWD: 'NT$', HKD: 'HK$', JPY: 'JP¥' };

export function money(value, currency = 'TWD') {
  const amount = value / 100;
  return `${SYMBOLS[currency] || 'NT$'} ${amount.toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(amount) ? 0 : 2 })}`;
}

export function priceText(price) {
  if (!price) return '';
  if (price.free) return '免費';
  return money(price.final, price.currency);
}

// About how much a Hong Kong dollar or yen price is in Taiwan dollars, rounded up
// (2026-12-06, the owner: 「約NT 多少錢 無條件進位到整數」), with the rate behind it;
// none for a free price, a Taiwan dollar one, or a rate over a week old.
const RATE_NAMES = { HKD: '港幣', JPY: '日圓' };
export const RATE_DAYS = 7;
export function approxTWD(price, rate) {
  if (!rate || !price || price.free || !RATE_NAMES[price.currency]) return null;
  // Rounded up; a hair of floating-point noise (420.99999999999994) does not add a dollar.
  const amount = Math.ceil(price.final * rate.twd / 100 - 1e-9);
  const digits = rate.twd >= 1 ? 2 : 3;
  return { text: `約 NT$ ${amount.toLocaleString('en-US')}`,
    title: `依 ${rate.date.replaceAll('-', '/')} 匯率 1 ${RATE_NAMES[price.currency]} ≈ ${rate.twd.toFixed(digits)} 新台幣換算，實際金額以付款時為準` };
}

// A sale in two lines (2026-12-06, the owner: 「盡量縮減到兩行」): its cut beside
// the price, then the struck regular price and when the sale ends.
export function saleParts(price) {
  if (!price?.discountPct) return null;
  return { cut: `-${price.discountPct}%`, regular: money(price.original, price.currency),
    ends: price.discountEndsAt ? `特價到 ${taipeiTime(price.discountEndsAt)}` : '' };
}

export function ratingText(rating) {
  if (!rating) return '';
  return rating.descriptors.length ? `${rating.label}（${rating.descriptors.join('、')}）` : rating.label;
}

export const deckText = value => DECK[value] || '';

// Steam demos (2026-12-04, the owner: 「在月曆上標註是TAG上架日期 遊戲頁也會標註
// 有DEMO可以試玩 然後如果圖奇那邊可以提前玩 有可能是玩DEMO」): the calendar marks
// the day one went up, the game page says it can be played, and a stream before
// the launch may be of it.

/** The demo's Steam page (Steam opens the game's page, where the demo is downloaded). */
export const demoURL = demo => `https://store.steampowered.com/app/${demo.appid}/`;

// 「12/01」, or 「2025/10/07」 in another year than `year`.
function demoDay(at, year) {
  const date = taipeiDate(at);
  return `${date.slice(0, 4) === String(year) ? '' : `${date.slice(0, 4)}/`}${taipeiDay(at)}`;
}


/**
 * The calendar's title and the moved card's: 「Steam 免費 Demo 這天 09:00 上架，現在就能試玩」;
 * a PS5 demo can be announced for a later day, and is playable only from it.
 */
export const demoDayDetail = (demo, now = Date.now()) => `${storeOf(demo)} 免費 Demo 這天 ${taipeiHour(demo.releasedAt)} 上架${
  storeOf(demo) === 'Steam' || demo.releasedAt <= now ? '，現在就能試玩' : ''}`;

/**
 * A stream before the launch may be of the demo, when it was out by `now`:
 * 「可能是在玩 Demo（12/01 上架）」; '' otherwise.
 */
export function demoStreamText(demo, now, launchAt = Infinity) {
  if (!demo || !(demo.releasedAt <= now) || !(demo.releasedAt < launchAt)) return '';
  return `可能是在玩 Demo（${demoDay(demo.releasedAt, taipeiDate(now).slice(0, 4))} 上架）`;
}

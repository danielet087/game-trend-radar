// 平台版本: one row per tracked platform (a table on wide screens, cards on
// phones). Every platform-specific fact is said here once — date, Chinese,
// play modes, edition, store and the store's price. The sources stay in the
// data; the page no longer lists them (2026-12-06, the owner: 「刪除 資料來源與說明 區塊」).
import { playModes } from './overview.js';
import { weekday } from './radar.js';
import { RATE_DAYS, approxTWD, demoURL, earlyPlay, priceText, saleParts, spanText, steamReleaseAt,
  taipeiDay, taipeiHour, taipeiWeekday } from './store.js';
import { clockIcon, crownIcon } from './icons.js';
import { hiddenPlatformIDs } from '../../domain/constants.mjs';

const VERSION_NAMES = { Steam: 'Steam 版', NS: 'Nintendo Switch 版', NS2: 'Nintendo Switch 2 版', PS5: 'PlayStation 5 版' };
const PLATFORM_ORDER = ['Steam', 'NS', 'NS2', 'PS5'];
// Known platforms the radar does not follow, by IGDB platform ID.
const OTHER_PLATFORM_NAMES = { 6: 'PC', 14: 'Mac', 3: 'Linux', 49: 'Xbox', 169: 'Xbox', 39: 'iOS', 34: 'Android' };
const PC_PLATFORM_IDS = new Set([6, 14, 3]);
// Prices are shown for all versions together until this many days after the
// latest version's day (2026-12-06, the owner: 「以最新平台一個月後 就刪掉遊戲價格」):
// a new version can be compared with the others around its launch, and nobody
// is shown a price the radar stopped following.
const PRICE_DAYS_AFTER_RELEASE = 30;
// A row's tag counts down in hours within this many days of its day (2026-12-06 21:43, the owner).
const HOURS_DAYS = 3;
// The console backend's name for the Taiwan Nintendo eShop's prices (platform_prices.source).
const TAIWAN_ESHOP = '任天堂 eShop 台灣';
// 新上市 for this many days after the launch day, then 已發售 (21:28).
const NEW_DAYS = 7;
const HOUR = 3600000;

export const versionName = code => VERSION_NAMES[code] || `${code} 版`;
export const platformTone = code => code === 'Steam' ? 'steam' : code === 'PS5' ? 'playstation' : 'nintendo';

/** Platforms the game is known to be on that the radar does not track. */
export function otherPlatforms(game) {
  const tracked = new Set(game?.platforms || []);
  const names = [];
  for (const row of Array.isArray(game?.knownPlatforms) ? game.knownPlatforms : []) {
    if ((row?.code && tracked.has(row.code)) || hiddenPlatformIDs.has(row?.id)) continue;
    // The Windows/Mac/Linux build is the Steam version when Steam is tracked.
    if (tracked.has('Steam') && PC_PLATFORM_IDS.has(row?.id)) continue;
    const name = row?.code || OTHER_PLATFORM_NAMES[row?.id] || (typeof row?.name === 'string' ? row.name.trim().slice(0, 40) : '');
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

/**
 * A coming day's countdown: 還有 N 天, or within 3 days 還有 N 小時 to its time (else the
 * day's 00:00 in Taiwan). An estimated day (estimatedRelease) stays in days: 還有約 N 天.
 */
export function countdownText(left, date, utc, now, estimated = false) {
  if (estimated) return releaseDayText(left, true);
  if (left > HOURS_DAYS) return `還有 ${left} 天`;
  const ms = Date.parse(utc || `${date}T00:00:00+08:00`) - now;
  return ms >= HOUR ? `還有 ${Math.round(ms / HOUR)} 小時` : '還有不到 1 小時';
}

export function releaseDayText(days, estimated = false) {
  return days === null ? '日期待確認' : days > 0 ? `還有${estimated ? '約' : ''} ${days} 天` : days === 0 ? '今天發售' : `已發售 ${-days} 天`;
}

/** The game page's words for a day: a released version is just 已發售 (the owner, 2026-12-05). */
export function versionDayText(days, estimated = false) {
  return days !== null && days < 0 ? '已發售' : releaseDayText(days, estimated);
}

export function createDetailVersions(ctx, policy) {
  const { $, node, D, today } = ctx;
  const { timeBasis, publicSourceURL, detailReleaseRows } = policy;
  const days = date => D.validDate(date) ? Math.round((Date.parse(date + 'T12:00:00Z') -
    Date.parse(today + 'T12:00:00Z')) / 86400000) : null;

  // The store column is narrow: a time stays on one line with the words that go
  // with it ("特價到 1/7 23:59"), so 23:59 is never left alone.
  const keep = text => node('span', 'game-version-keep', text);

  function link(text, url, className = '') {
    const anchor = node('a', className, text);
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    return anchor;
  }

  const tag = (kind, text) => node('span', `game-version-tag is-${kind}`, text);

  // Every row's tag, in the color its row had (2026-12-06 21:36, the owner: 「底色我要拿掉 是把
  // 底色的色號拿去給TAG用」), by the row's own day in Taiwan days: 還有 N 天 淡綠; within 3 days
  // 還有 N 小時 新芽綠, to its time or the day's 00:00 in Taiwan (21:43; an estimated day keeps 還有約 N 天); 今天發售, then 7 days
  // of 新上市, 暖杏 (21:28, 21:33); 已發售 淡麥 for 30 days, then 近白. A coming row's tag
  // starts with whose time it is (policy.timeBasis; no badge of its own) and names its source on hover.
  function dayTag(row) {
    const left = days(row.date);
    if (left === 0) return tag('new', '今天發售');
    if (left < 0) return -left <= NEW_DAYS ? tag('new', '新上市') : tag(-left <= PRICE_DAYS_AFTER_RELEASE ? 'turning' : 'fallen', '已發售');
    const text = countdownText(left, row.date, rowClock(row)?.utc, ctx.now?.() ?? Date.now(), D.estimatedRelease?.(row));
    const span = tag(left > HOURS_DAYS ? 'sprout' : 'bud', `${timeBasis(row)} ${text}`);
    span.title = D.releaseEvidence(row).title;
    return span;
  }

  // A version's early edition while it can still be bought before the launch:
  // Steam Advance Access against the Steam release, a PS5 edition against the PS5's.
  function versionEarly(game, code, store) {
    const now = ctx.now?.() ?? Date.now();
    const access = code === 'Steam' && !game.delayed ? store?.advanceAccess : code === 'PS5' ? game.platformEarlyAccess?.PS5 : null;
    const releaseAt = code === 'Steam' ? steamReleaseAt(game) : access?.releaseAt;
    const play = access ? earlyPlay(access, releaseAt, [], now) : null;
    return play ? { access, play, now } : null;
  }

  // 豪華版提前玩's gold bar (2026-12-06, 交接單「提醒條定案」): under the version's row
  // while its early edition can still be bought before the launch — when it opens
  // and for how long, the editions, a countdown, the edition's page and its price.
  // The date column no longer says it.
  function promoBar(game, code, { access, play, now }, inline = false) {
    const bar = node('div', `game-version-promo${inline ? ' is-inline' : ''}`);
    const crown = node('span', 'game-version-promo-crown');
    crown.append(crownIcon(ctx.document, 20));
    const words = node('div', 'game-version-promo-text');
    // Before it opens: when, then a tag with how early (2026-12-06 20:53, the owner:
    // 「"起可以先玩 2 天" 改成一個小標 "提前玩 2 天"」).
    const title = node('p', 'game-version-promo-title', play.open ? `${code} 豪華版提前玩開放中`
      : `${code} 豪華版 ${taipeiDay(play.startsAt)}（${taipeiWeekday(play.startsAt)}）${taipeiHour(play.startsAt)}`);
    if (!play.open) title.append(node('span', 'game-version-promo-lead', `提前玩 ${play.lead}`));
    words.append(title);
    if (access.editions.length) words.append(appliesLine(`適用：${access.editions.join('、')}`));
    const buy = node('div', 'game-version-promo-buy');
    const top = node('div', 'game-version-promo-row');
    const left = spanText((play.open ? play.releaseAt : play.startsAt) - now);
    const count = node('span', 'game-version-promo-count');
    count.append(clockIcon(ctx.document), play.open ? `提前玩剩 ${left || '不到 1 小時'}` : left ? `還有 ${left}開放` : '快開放了');
    top.append(count);
    const url = code === 'PS5' ? access.url : storeLink(game, 'Steam')?.url;
    if (url) {
      const button = link('看豪華版 ↗', url, 'game-version-promo-shop');
      button.setAttribute('aria-label', `看 ${code} 豪華版（另開分頁）`);
      top.append(button);
    }
    buy.append(top);
    // The edition's price under the button, as a version's under its shop; no 預購
    // (2026-12-06 20:27, the owner: 「"預購" 這個字眼拿掉」).
    if (access.price) {
      const price = node('p', 'game-version-promo-price', priceText(access.price));
      const sale = saleParts(access.price);
      if (sale) price.append(node('span', 'game-version-promo-cut', sale.cut));
      buy.append(price);
    }
    bar.append(crown, words, buy);
    return bar;
  }

  // 「適用：…」 on one line, cut with …; the whole text on hover, or a tap on a
  // phone (the owner, 2026-12-06: FINAL FANTASY VII REVELATION's two editions); in
  // the gold bar under its big line (the owner, 15:59).
  function appliesLine(text) {
    const line = node('p', 'game-version-promo-sub', text);
    line.title = text;
    line.tabIndex = 0;
    const toggle = () => line.classList.toggle('is-open');
    line.addEventListener?.('click', toggle);
    line.addEventListener?.('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault?.(); toggle(); } });
    return line;
  }

  // A free demo under the date, once it is up (2026-12-06, the owner: just
  // 「Demo試玩 ↗」, the whole line the link): the PS5 demo on the Taiwan
  // PlayStation Store, Steam's on its store page.
  function demoLine(demo, shop) {
    if (!demo || demo.releasedAt > (ctx.now?.() ?? Date.now())) return [];
    const line = node('p', 'game-version-early is-demo');
    const anchor = link('Demo試玩 ↗', demo.url);
    anchor.setAttribute('aria-label', `在 ${shop} 試玩 Demo（另開分頁）`);
    line.append(anchor);
    return [line];
  }

  // Steam's free demo: the store facts', else the one a demo listing names (Steam
  // lists only a demo that is out, so it was out when the listing was checked).
  function steamDemo(game, store) {
    if (store?.demo) return { url: demoURL(store.demo), releasedAt: store.demo.releasedAt };
    const listing = game.demoListing;
    return listing ? { url: demoURL({ appid: listing.demoAppid }), releasedAt: Date.parse(listing.verifiedAt) } : null;
  }

  // A gray tag alone on its line: a version without a day.
  function undatedLine(text) {
    const line = node('p', 'game-version-date');
    line.append(tag('unknown', text));
    return line;
  }

  // Steam moved the day: the new window in a gray tag, and the day it replaced.
  function delayedCell(delay) {
    const cell = node('td', 'game-version-dates');
    cell.dataset.label = '發售日（台灣）';
    cell.append(undatedLine(`${D.releaseWindowText(delay.to, delay.precision)}（延期）`),
      node('p', 'game-version-meta', `原定 ${delay.from.replaceAll('-', '/')}`));
    return cell;
  }

  // Listed for its free demo with only Steam's estimate (2026-12-07, the owner's
  // approach A): the estimate in a gray tag, then the demo.
  function estimateCell(listing, demo) {
    const cell = node('td', 'game-version-dates');
    cell.dataset.label = '發售日（台灣）';
    cell.append(undatedLine(listing.end ? `預計 ${D.estimateText(listing)}` : D.estimateText(listing)),
      node('p', 'game-version-meta', 'Steam 公布確定日期後放上月曆'), ...demo);
    return cell;
  }

  // A version's clock time in its own box, as wide on every row of the table that
  // has one (2026-12-06, the owner: 「沒有明確時間的地方 幫我對齊下面有時間的」): a row
  // without one keeps the empty box, so the badges after it line up (desktop).
  const rowClock = row => row.platform !== 'Steam' || days(row.date) >= 0 ? D.releaseClock?.(row) : null;

  function dateCell(rows, listed, early = [], aligned = false) {
    const cell = node('td', 'game-version-dates');
    cell.dataset.label = '發售日（台灣）';
    if (!rows.length) {
      // No release at all for this version is unknown here, not "to be announced".
      const line = undatedLine(listed ? '日期未定' : D.releaseStateText?.unlisted || '日期未收錄');
      if (!listed) line.title = D.unlistedReleaseNote || '';
      cell.append(line);
      return cell;
    }
    for (const row of rows) {
      const line = node('p', 'game-version-date');
      // Steam's planned time is shown until launch; a PS5 store's always.
      const clock = rowClock(row);
      const time = node('time', '', `${row.date.replaceAll('-', '/')}（${weekday(row.date)}）`);
      time.dateTime = clock?.utc || row.date;
      line.append(time);
      // The leading space keeps the text 「2027/01/15（五） 01:00」; the box's start drops it on screen.
      if (clock) line.append(node('span', 'game-version-clock', ` ${clock.time}`));
      else if (aligned) {
        const blank = node('span', 'game-version-clock is-blank');
        blank.setAttribute('aria-hidden', 'true');
        line.append(blank);
      }
      // Every row, the title card's day too (21:36).
      line.append(dayTag(row));
      cell.append(line);
    }
    cell.append(...early);
    return cell;
  }

  function support(game, code) {
    if (code !== 'Steam') return game.platformLanguages?.[code] || D.platformLanguageSupport?.(null, code) || D.nintendoLanguageSupport();
    return { languageBadges: game.languageBadges || [{ label: '語言支援待確認', status: 'unknown' }],
      complete: game.languages?.tchinese === false && game.languages?.schinese === false, steam: true };
  }

  function languageCell(game, code) {
    const cell = node('td', 'game-version-languages');
    cell.dataset.label = '語言';
    const info = support(game, code);
    const chips = node('div', 'game-version-chips');
    // Only Chinese, English and Japanese are named; any other list is 「其他語言」. A
    // version without Chinese says 「英文」／「日文」 or 「其他語言」 whether its list is
    // complete or partial (the owner, 2026-12-06; 日文 added 2026-12-08).
    chips.append(...(info.languageBadges || []).map(badge => {
      const text = badge.status === 'traditional' ? '繁中' : badge.status === 'simplified' ? '簡中'
        : badge.status === 'chinese' ? '中文（繁簡待確認）'
          : badge.status === 'unknown' ? '語言待確認'
            : badge.status === 'english' ? '英文' : badge.status === 'japanese' ? '日文' : '其他語言';
      return node('span', `game-version-lang is-${badge.status}`, text);
    }));
    cell.append(chips);
    return cell;
  }

  function modeCell(game, code) {
    const cell = node('td', 'game-version-modes');
    cell.dataset.label = '遊玩方式';
    const mode = playModes({ ...game, platforms: [code] })[0];
    if (mode) cell.append(node('p', '', mode.text));
    else cell.classList.add('is-empty');
    return cell;
  }

  function storeLink(game, code) {
    if (code === 'Steam') {
      const url = game.steamLink || (game.source !== 'nintendo' ? game.link : '');
      return url ? { code, url, label: 'Steam 商店' } : null;
    }
    const merchant = game.platformLinks?.[code];
    const url = merchant && D.platformURL?.(merchant.url, code);
    if (!url) return null;
    return { code, url, label: D.storeLabel?.(url, code) || (code === 'PS5' ? 'PlayStation 官網' : 'Nintendo 官網') };
  }


  // A price in at most two lines (2026-12-06, the owner: 「盡量縮減到兩行」): the
  // price with its sale's cut, no 預購 (20:27: 「"預購" 這個字眼拿掉」); then the
  // struck regular price and when the sale ends.
  function priceLines(price, rates) {
    const row = node('p', 'game-version-price', priceText(price));
    // The Taiwan eShop's price stands under the Hong Kong eShop's button (2026-12-22): say whose it is.
    if (price.source === TAIWAN_ESHOP) row.title = `${TAIWAN_ESHOP}的價格`;
    const sale = saleParts(price);
    if (sale) row.append(node('span', 'game-version-cut', sale.cut));
    // HK$ and yen: about how much in Taiwan dollars, last on the first line; not
    // from a rate over a week old.
    const rate = rates?.[price.currency];
    const approx = rate && -days(rate.date) <= RATE_DAYS ? approxTWD(price, rate) : null;
    if (approx) {
      const note = node('span', 'game-version-approx', approx.text);
      note.title = approx.title;
      row.append(note);
    }
    if (!sale) return [row];
    const regular = node('p', 'game-version-was');
    regular.append(node('span', 'sr-only', '原價 '), node('s', '', sale.regular));
    if (sale.ends) regular.append('・', keep(sale.ends));
    return [row, regular];
  }

  // Steam's price from its Taiwan store, a console's from its own store (platformPrices).
  const versionPrice = (game, code, store) => (code === 'Steam' ? store?.price : game.platformPrices?.[code]) || null;

  function storeCell(game, code, store, priced, untracked = false) {
    const cell = node('td', 'game-version-store');
    cell.dataset.label = '商店';
    const target = storeLink(game, code);
    if (target) {
      const button = link(`${target.label} ↗`, target.url, 'game-version-shop');
      button.setAttribute('aria-label', `在 ${target.label}開啟 ${game.name}（另開分頁）`);
      cell.append(button);
    } else if (code !== 'Steam') {
      // No store page for this platform (2026-12-06 20:33, the owner: 「沒有遊戲頁 至少要能去
      // IGDB頁查一下資訊」): the game's IGDB page, else an IGDB search; quieter than a
      // store, and not one (no target: 選擇平台購買 does not count it).
      const page = publicSourceURL(game.igdbLink);
      const url = page || `https://www.igdb.com/search?type=1&q=${encodeURIComponent(game.nameEn || game.name)}`;
      const button = link(page ? 'IGDB 遊戲頁 ↗' : 'IGDB 搜尋 ↗', url, 'game-version-shop is-igdb');
      button.setAttribute('aria-label', page ? `在 IGDB 開啟 ${game.name} 的遊戲資料（另開分頁）` : `在 IGDB 搜尋 ${game.name}（另開分頁）`);
      cell.append(button);
    }
    const price = priced && versionPrice(game, code, store);
    if (price) cell.append(...priceLines(price, game.exchangeRates));
    // In the price window without a price (2026-12-06, the owner: 「沒標價格 就幫我標暫無價格」);
    // Steam's only once its store facts are in, so it does not flash before them.
    else if (priced && (code !== 'Steam' || store)) cell.append(node('p', 'game-version-noprice', '暫無價格'));
    // Past the price window (2026-12-06 20:46, the owner: 「上市滿一個月，不再追蹤價格」＋「請點上方
    // 商店查看」): the visitor looks it up; without a store page above, on the store.
    else if (untracked) {
      const note = node('p', 'game-version-pricenote');
      note.append(node('span', '', '上市滿一個月，不再追蹤價格'), node('span', '', target ? '請點上方商店查看' : '請自行到商店查詢'));
      cell.append(note);
    }
    if (!cell.children.length) cell.classList.add('is-empty');
    return { cell, target };
  }

  // The Steam version of a console game carries only its Store title.
  function edition(game, code) {
    const value = game.platformEditions?.[code];
    if (code === 'Steam') return value?.title && /^https:\/\/store\.steampowered\.com\/app\/[1-9]\d*\/$/.test(value.source_url || '') ? value : null;
    return value?.label && value.title && publicSourceURL(value.source_url) ? value : null;
  }

  function platformCell(game, code, badge) {
    const cell = node('th', 'game-version-platform');
    cell.setAttribute('scope', 'row');
    cell.append(node('span', `game-version-chip is-${platformTone(code)}`, badge?.label || code));
    cell.append(node('strong', 'game-version-name', versionName(code)));
    const version = edition(game, code);
    if (version) {
      const box = node('p', 'game-version-edition');
      if (version.label) box.append(node('span', 'game-version-badge is-edition', version.label));
      box.append(node('span', 'game-version-meta', `商店名稱：${version.title}`));
      cell.append(box);
    }
    return cell;
  }

  /** Renders the section and returns the store targets for the page's buy buttons. */
  function render(game, store = null) {
    const platforms = PLATFORM_ORDER.filter(code => game.platforms?.includes(code));
    const rows = detailReleaseRows(game);
    // A version out before the calendar's first day shows that day (earlierReleases, 2026-12-05).
    const earlier = code => (game.earlierReleases || []).filter(row => row?.platform === code &&
      row.precision === 'day' && D.validDate(row.date));
    const rowsByPlatform = new Map(platforms.map(code => {
      const own = rows.filter(row => row.platform === code).sort((a, b) => a.date.localeCompare(b.date));
      return [code, own.length ? own : earlier(code)];
    }));
    const badges = new Map((game.platformBadges || []).map(badge => [badge.label.replace(/\s*獨佔$/, ''), badge]));
    // Prices from a version's coming day until 30 days after the latest one's, all versions together.
    const latest = [...rowsByPlatform.values()].flat().map(row => row.date).sort().at(-1);
    const since = latest ? days(latest) : null;
    const priced = since !== null && since >= -PRICE_DAYS_AFTER_RELEASE;
    const lapsed = since !== null && since < -PRICE_DAYS_AFTER_RELEASE;
    const selected = rows[0];
    const targets = [];
    // Any row with a clock time keeps the time's box on every dated row.
    const aligned = [...rowsByPlatform.values()].flat().some(row => rowClock(row));
    $('gameVersionRows').replaceChildren(...platforms.flatMap(code => {
      const line = node('tr', 'game-version');
      line.dataset.platform = code;
      const dates = rowsByPlatform.get(code);
      if (dates[0]) line.dataset.date = dates[0].date;
      if (selected?.platform === code) line.dataset.selected = 'true';
      // Past the window, a version with its own day says prices are not followed; one
      // without a day (日期未定, 日期未收錄, a delay) is not out.
      const out = !!dates[0] && !(code === 'Steam' && game.delayed) && days(dates[0].date) < 0;
      const { cell, target } = storeCell(game, code, store, priced, lapsed && out);
      if (target) targets.push(target);
      const listed = (game.releases || []).some(row => row?.platform === code) || !!game.undatedPlatforms?.includes(code);
      const early = versionEarly(game, code, store);
      const demo = code === 'Steam' ? demoLine(steamDemo(game, store), 'Steam')
        : code === 'PS5' ? demoLine(game.platformDemos?.PS5, 'PlayStation Store') : [];
      const dateColumn = code === 'Steam' && game.delayed ? delayedCell(game.delayed)
        : code === 'Steam' && game.demoListing && !dates.length ? estimateCell(game.demoListing, demo)
        : dateCell(dates, listed, demo, aligned);
      // On a phone the bar stays in the version's card, under its date (the table row below is a desktop one).
      if (early) dateColumn.append(promoBar(game, code, early, true));
      line.append(platformCell(game, code, badges.get(code)), dateColumn, languageCell(game, code), modeCell(game, code), cell);
      if (!early) return [line];
      const under = node('tr', 'game-version-promo-line');
      const span = node('td');
      span.colSpan = 5;
      span.append(promoBar(game, code, early));
      under.append(span);
      return [line, under];
    }));
    const others = otherPlatforms(game);
    $('gameVersionsAlso').hidden = !others.length;
    $('gameVersionsAlso').textContent = others.length
      ? `也在 ${others.join('、')} 推出；本站沒有追蹤${others.length > 1 ? '這些' : '這個'}平台的日期與語言。` : '';
    $('gameVersions').hidden = !platforms.length;
    return targets;
  }

  return { render, storeLink };
}

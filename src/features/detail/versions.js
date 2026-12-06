// 平台版本: one row per tracked platform (a table on wide screens, cards on
// phones). Every platform-specific fact is said here once — date, Chinese,
// play modes, edition, store and the store's price — and all provenance goes to
// a single collapsed "資料來源與說明" list, each distinct note only once.
import { playModes } from './overview.js';
import { weekday } from './radar.js';
import { advanceAccessParts, advanceAccessText, demoURL, priceText, saleParts, steamReleaseAt, taipeiTime } from './store.js';

const VERSION_NAMES = { Steam: 'Steam 版', NS: 'Nintendo Switch 版', NS2: 'Nintendo Switch 2 版', PS5: 'PlayStation 5 版' };
const PLATFORM_ORDER = ['Steam', 'NS', 'NS2', 'PS5'];
// Known platforms the radar does not follow, by IGDB platform ID.
const OTHER_PLATFORM_NAMES = { 6: 'PC', 14: 'Mac', 3: 'Linux', 48: 'PS4', 49: 'Xbox', 169: 'Xbox', 39: 'iOS', 34: 'Android' };
const PC_PLATFORM_IDS = new Set([6, 14, 3]);
// Prices are shown for all versions together until this many days after the
// latest version's day (2026-12-06, the owner: 「以最新平台一個月後 就刪掉遊戲價格」):
// a new version can be compared with the others around its launch, and nobody
// is shown a price the radar stopped following.
const PRICE_DAYS_AFTER_RELEASE = 30;

export const versionName = code => VERSION_NAMES[code] || `${code} 版`;
export const platformTone = code => code === 'Steam' ? 'steam' : code === 'PS5' ? 'playstation' : 'nintendo';

/** Platforms the game is known to be on that the radar does not track. */
export function otherPlatforms(game) {
  const tracked = new Set(game?.platforms || []);
  const names = [];
  for (const row of Array.isArray(game?.knownPlatforms) ? game.knownPlatforms : []) {
    if (row?.code && tracked.has(row.code)) continue;
    // The Windows/Mac/Linux build is the Steam version when Steam is tracked.
    if (tracked.has('Steam') && PC_PLATFORM_IDS.has(row?.id)) continue;
    const name = row?.code || OTHER_PLATFORM_NAMES[row?.id] || (typeof row?.name === 'string' ? row.name.trim().slice(0, 40) : '');
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function releaseDayText(days) {
  return days === null ? '日期待確認' : days > 0 ? `還有 ${days} 天` : days === 0 ? '今天發售' : `已發售 ${-days} 天`;
}

/** The game page's words for a day: a released version is just 已發售 (the owner, 2026-12-05). */
export function versionDayText(days) {
  return days !== null && days < 0 ? '已發售' : releaseDayText(days);
}

// "11/20 確認": when a source was last checked, in Taiwan time.
const checkedDay = value => {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) return '';
  const day = new Date(time + 8 * 3600000).toISOString().slice(5, 10);
  return `${day.replace('-', '/')} 確認`;
};

export function createDetailVersions(ctx, policy) {
  const { $, node, D, today } = ctx;
  const { nativePlatforms, regionLabel, regionDateLabel, publicSourceURL, officialReleaseClock, unifiedIGDBRelease,
    taiwanOfficialRelease, hongKongOfficialRelease, japanOfficialRelease, nativeOfficialRelease, releaseSourceName,
    releaseDateNote, detailReleaseRows } = policy;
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

  function dateBadge(row) {
    if (row.platform === 'Steam') return '';
    // The same words as the calendar and the cards: whose day it is, and that Taiwan is unconfirmed.
    if (unifiedIGDBRelease(row)) return `${regionDateLabel(row.region)}・台灣待確認`;
    if (taiwanOfficialRelease(row)) return '台灣官方';
    if (hongKongOfficialRelease(row)) return '香港官方';
    if (japanOfficialRelease(row)) return '日本官方・台灣待確認';
    return row.region === 'taiwan' ? '台灣日期待確認' : `${regionDateLabel(row.region)}・台灣待確認`;
  }

  // Steam Advance Access under the Steam date: which editions play early, from when
  // (2026-12-06: 「2026/12/01（二） 00:00 豪華版 提前 2 天開放」, gone once the version is
  // out). A PS5 edition that opens before the PS5 launch is shown the same way.
  function earlyLines(game, access, releaseAt = steamReleaseAt(game)) {
    const parts = advanceAccessParts(access, releaseAt, ctx.now?.() ?? Date.now());
    if (!parts) return [];
    const line = node('p', 'game-version-early');
    line.append(keep(parts.when), ' 豪華版 ', keep(parts.lead));
    return access.editions.length ? [line, appliesLine(`適用：${access.editions.join('、')}`)] : [line];
  }

  // 「適用：…」 on one line, cut with …; the whole text on hover, or a tap on a
  // phone (the owner, 2026-12-06: FINAL FANTASY VII REVELATION's two editions).
  function appliesLine(text) {
    const line = node('p', 'game-version-meta game-version-applies', text);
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

  // Steam moved the day: the new window, and the day it replaced.
  function delayedCell(delay) {
    const cell = node('td', 'game-version-dates');
    cell.dataset.label = '發售日（台灣）';
    cell.append(node('p', 'game-version-date is-unknown', `${D.releaseWindowText(delay.to, delay.precision)}（延期）`),
      node('p', 'game-version-meta', `原定 ${delay.from.replaceAll('-', '/')}`));
    return cell;
  }

  function dateCell(rows, heroDate, listed, early = []) {
    const cell = node('td', 'game-version-dates');
    cell.dataset.label = '發售日（台灣）';
    if (!rows.length) {
      // No release at all for this version is unknown here, not "to be announced".
      const line = node('p', 'game-version-date is-unknown', listed ? '日期未定' : D.releaseStateText?.unlisted || '日期未收錄');
      if (!listed) line.title = D.unlistedReleaseNote || '';
      cell.append(line);
      return cell;
    }
    for (const row of rows) {
      const line = node('p', 'game-version-date');
      // Steam's planned time is shown until launch; an official console time always.
      const clock = row.platform !== 'Steam' ? officialReleaseClock(row) : days(row.date) >= 0 ? D.releaseClock?.(row) : null;
      const time = node('time', '', `${row.date.replaceAll('-', '/')}（${weekday(row.date)}）${clock ? ` ${clock.time}` : ''}`);
      time.dateTime = clock?.utc || row.date;
      line.append(time);
      const badge = dateBadge(row);
      if (badge) line.append(node('span', 'game-version-badge', badge));
      // The title card already counts down to its own date.
      if (row.date !== heroDate) line.append(node('span', 'game-version-countdown', versionDayText(days(row.date))));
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
    // Only Chinese and English are named; any other list is 「其他語言」. A version
    // without Chinese says 「英文」 or 「其他語言」 whether its list is complete or
    // partial (the owner, 2026-12-06); 資料來源與說明 says which.
    chips.append(...(info.languageBadges || []).map(badge => {
      const text = badge.status === 'traditional' ? '繁中' : badge.status === 'simplified' ? '簡中'
        : badge.status === 'chinese' ? '中文（繁簡待確認）'
          : badge.status === 'unknown' ? '語言待確認'
            : badge.status === 'english' ? '英文' : '其他語言';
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
  // price with its sale's cut and 預購; then the struck regular price and when
  // the sale ends. Where and when it was read is in 資料來源與說明.
  function priceLines(price) {
    const row = node('p', 'game-version-price', priceText(price));
    const sale = saleParts(price);
    if (sale) row.append(node('span', 'game-version-cut', sale.cut));
    if (price.preorder) row.append(node('span', 'game-version-note', '預購'));
    if (!sale) return [row];
    const regular = node('p', 'game-version-was');
    regular.append(node('span', 'sr-only', '原價 '), node('s', '', sale.regular));
    if (sale.ends) regular.append('・', keep(sale.ends));
    return [row, regular];
  }

  // Steam's price from its Taiwan store, a console's from its own store (platformPrices).
  function versionPrice(game, code, store) {
    if (code !== 'Steam') return game.platformPrices?.[code] || null;
    return store?.price ? { ...store.price, source: 'Steam 台灣商店', checkedAt: store.checkedAt } : null;
  }

  function storeCell(game, code, store, priced) {
    const cell = node('td', 'game-version-store');
    cell.dataset.label = '商店';
    const target = storeLink(game, code);
    if (target) {
      const button = link(`${target.label} ↗`, target.url, 'game-version-shop');
      button.setAttribute('aria-label', `在 ${target.label}開啟 ${game.name}（另開分頁）`);
      cell.append(button);
    }
    const price = priced && versionPrice(game, code, store);
    if (price) cell.append(...priceLines(price));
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

  // 「本機 1 人、線上最多 4 人」: the most players each way a store lists.
  function playerCounts(players) {
    const count = (label, value) => value ? `${label}${value === 1 ? ' 1 人' : `最多 ${value} 人`}` : '';
    return [count('本機', players.local), count('本地通訊', players.wireless), count('線上', players.online)]
      .filter(Boolean).join('、');
  }

  // Provenance: each distinct sentence once, with the platforms it covers.
  function sourceNotes(game, rowsByPlatform, store = null, priced = false) {
    const notes = new Map();
    const add = (key, platforms, build) => {
      if (!notes.has(key)) notes.set(key, { platforms: [], build });
      for (const code of platforms) if (!notes.get(key).platforms.includes(code)) notes.get(key).platforms.push(code);
    };
    const prefix = (platforms, topic) => `${platforms.map(versionName).join('、')}${topic}：`;
    for (const [code, rows] of rowsByPlatform) {
      if (code === 'Steam') {
        // A planned clock time is the developer's setting on Steam, so it can still move.
        const planned = rows.some(row => days(row.date) >= 0 && D.releaseClock?.(row));
        // The Store page shows the publisher's day; one day off Taiwan's is a time zone.
        const store = rows.find(row => row.store_date);
        const storeNote = store ? `Steam 商店頁標示 ${store.store_date.replaceAll('-', '/')}（發行商公告的日期），` +
          `依 Steam 發售時間換算，台灣是 ${store.date.replaceAll('-', '/')}。` : '';
        if (rows.length) add(`date:steam${planned ? ':clock' : ''}${store ? `:${store.store_date}` : ''}`, [code], platforms => [
          prefix(platforms, '發售日'),
          `來源 Steam 台灣商店。${storeNote}${planned ? '時間是開發商在 Steam 設定的發售時間，換算成台灣時間（UTC+8）；發售前仍可能調整。' : ''}`]);
        continue;
      }
      for (const row of rows) {
        const sourceURL = nativeOfficialRelease(row) || japanOfficialRelease(row)
          ? publicSourceURL(row.official_source_url) : publicSourceURL(row.source);
        const name = releaseSourceName(row), note = releaseDateNote(row);
        add(`date:${name}|${sourceURL}|${note}`, [code], platforms => [prefix(platforms, '發售日'), '來源 ',
          sourceURL ? link(name, sourceURL) : name, `。${note}`]);
      }
    }
    for (const code of rowsByPlatform.keys()) {
      if (code === 'Steam') {
        const both = game.languages?.tchinese === true && game.languages?.schinese === true;
        const text = both ? 'Steam 商店標示同時支援繁中與簡中；介面、字幕與配音的細項請以商店為準。'
          : game.languageStatus === 'traditional' ? 'Steam 商店標示支援繁中；介面、字幕與配音的細項請以商店為準。'
            : game.languageStatus === 'simplified' ? 'Steam 商店標示支援簡中；尚未標示繁中支援。'
              : game.languageStatus === 'english' ? 'Steam 商店未標示支援繁中或簡中，但有支援英文。'
                : game.languageStatus === 'other' ? 'Steam 商店未標示支援繁中、簡中或英文，請至商店查看其他支援語言。'
                  : 'Steam 尚未提供足以確認的語言資訊，請以官方商店語言表為準。';
        add(`lang:steam:${text}`, [code], platforms => [prefix(platforms, '語言'), text]);
        continue;
      }
      const info = support(game, code);
      if (info.status === 'unknown') {
        add('lang:unknown', [code], platforms => [prefix(platforms, '語言'), '尚無可確認的官方語言資料。']);
        continue;
      }
      const facts = [];
      if (info.languages.chinese === true && info.languages.tchinese === null && info.languages.schinese === null)
        facts.push('官方僅標示中文，尚未區分繁體／簡體字體。');
      if (info.complete && info.languages.tchinese === false) facts.push('官方完整語言列表未列繁體中文。');
      if (info.complete && info.languages.schinese === false) facts.push('官方完整語言列表未列簡體中文。');
      if (info.region !== 'taiwan') facts.push('台灣販售版本的語言是否相同仍待確認。');
      const region = info.region === 'worldwide' ? '全球公告' : `${regionLabel(info.region)}版本`;
      const listed = `已公布語言：${info.supported_languages.map(row => row.name).join('、')}。`;
      const checked = checkedDay(info.checked_at);
      add(`lang:${info.source}|${info.source_url}|${region}|${listed}|${facts.join('')}|${checked}`, [code], platforms => [
        prefix(platforms, '語言'), `${region}，來源 `, link(info.source, info.source_url),
        `${checked ? `（${checked}）` : ''}。${listed}${facts.join('')}`]);
    }
    for (const code of rowsByPlatform.keys()) {
      const version = code !== 'Steam' && edition(game, code);
      if (!version) continue;
      const unified = (rowsByPlatform.get(code) || []).some(unifiedIGDBRelease);
      const content = version.type === 'deluxe' ? '此平台發售的是上述 Deluxe 版本。' : '此平台發售的是包含本體與追加內容的版本。';
      const scope = version.region === 'taiwan' ? '版本內容依台灣官方商品頁確認。'
        : '版本內容依此地區商品頁確認；台灣販售版本是否相同仍待確認。';
      add(`edition:${code}`, [code], platforms => [prefix(platforms, '販售版本'),
        `官方商品名稱「${version.title}」，${regionLabel(version.region)}版本，來源 `,
        link(`${code === 'PS5' ? 'PlayStation' : 'Nintendo'} 官方商品頁`, publicSourceURL(version.source_url)),
        `。${content}${unified ? '發售日期採 IGDB 平台資料。' : '發售日期對應上述版本與內容組合。'}${scope}`]);
    }
    if (rowsByPlatform.has('Steam') && advanceAccessText(store?.advanceAccess, steamReleaseAt(game), ctx.now?.() ?? Date.now()))
      add('early', ['Steam'], platforms => [prefix(platforms, '提前玩'),
        '來源 Steam 台灣商店的 Advance Access：買標示的版本可以在正式上市前先玩，開始時間由 Steam 設定，換算成台灣時間（UTC+8）。']);
    const playstation = game.platformEarlyAccess?.PS5;
    if (rowsByPlatform.has('PS5') && playstation)
      add('early-ps5', ['PS5'], platforms => [prefix(platforms, '提前玩'), '來源 ',
        link('PlayStation Store 台灣的商品頁', playstation.url),
        `：${playstation.editions[0] || '這個版本'}的發售時間比本體早，買它可以在正式上市前先玩（台灣時間 ${taipeiTime(playstation.startsAt)} 起，本體 ${taipeiTime(playstation.releaseAt)}）。`]);
    const trial = game.platformDemos?.PS5;
    if (rowsByPlatform.has('PS5') && trial)
      add('demo-ps5', ['PS5'], platforms => [prefix(platforms, '免費 Demo'), '來源 ', link('PlayStation Store 台灣的 Demo 頁', trial.url),
        `：${taipeiTime(trial.releasedAt)}（台灣時間）上架。`]);
    // Each version's play mode names where it comes from: Steam's categories,
    // IGDB's game modes, or its store's player counts (2026-12-05: the PS5
    // version's Taiwan store, a Switch version's Nintendo Japan eShop).
    for (const mode of playModes(game)) {
      const store = Boolean(mode.url && mode.players);
      const name = mode.source === 'Steam' ? 'Steam 遊玩類別'
        : store ? `${mode.source}${/[A-Za-z]$/.test(mode.source) ? ' ' : ''}的商品頁` : 'IGDB 遊戲模式';
      const counts = store ? playerCounts(mode.players) : '';
      add(`modes:${name}|${store ? mode.url : ''}|${counts}`, [mode.platform], platforms => [prefix(platforms, '遊玩方式'),
        '來源 ', store ? link(name, mode.url) : name, counts ? `（${counts}）。` : '。']);
    }
    // Each version's price: its store and when it was read (2026-12-06: 「Steam 版價格：
    // Steam 台灣商店，12/5 17:07 確認。」), only while prices are shown.
    for (const code of priced ? rowsByPlatform.keys() : []) {
      const price = versionPrice(game, code, store);
      if (!price) continue;
      const text = `${price.source}，${taipeiTime(price.checkedAt)} 確認。`;
      add(`price:${text}`, [code], platforms => [prefix(platforms, '價格'), text]);
    }
    if ([...rowsByPlatform.keys()].some(code => nativePlatforms.includes(code)))
      add('policy', [], () => ['各平台、地區版本的語言分開確認；中文名稱不代表遊戲支援中文。']);
    return [...notes.values()].map(({ platforms, build }) => {
      const item = node('li');
      item.append(...build(platforms).map(part => typeof part === 'string' ? ctx.document.createTextNode(part) : part));
      return item;
    });
  }

  /** Renders the section and returns the store targets for the page's buy buttons. */
  function render(game, store = null, heroDate = '') {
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
    const selected = rows[0];
    const targets = [];
    $('gameVersionRows').replaceChildren(...platforms.map(code => {
      const line = node('tr', 'game-version');
      line.dataset.platform = code;
      const dates = rowsByPlatform.get(code);
      if (dates[0]) line.dataset.date = dates[0].date;
      if (selected?.platform === code) line.dataset.selected = 'true';
      const { cell, target } = storeCell(game, code, store, priced);
      if (target) targets.push(target);
      const listed = (game.releases || []).some(row => row?.platform === code);
      const early = code === 'Steam' ? [...earlyLines(game, store?.advanceAccess),
          ...demoLine(store?.demo && { url: demoURL(store.demo), releasedAt: store.demo.releasedAt }, 'Steam')]
        : code === 'PS5' ? [...(game.platformEarlyAccess?.PS5 ? earlyLines(game, game.platformEarlyAccess.PS5, game.platformEarlyAccess.PS5.releaseAt) : []),
          ...demoLine(game.platformDemos?.PS5, 'PlayStation Store')] : [];
      line.append(platformCell(game, code, badges.get(code)),
        code === 'Steam' && game.delayed ? delayedCell(game.delayed) : dateCell(dates, heroDate, listed, early),
        languageCell(game, code), modeCell(game, code), cell);
      return line;
    }));
    const others = otherPlatforms(game);
    $('gameVersionsAlso').hidden = !others.length;
    $('gameVersionsAlso').textContent = others.length
      ? `也在 ${others.join('、')} 推出；本站沒有追蹤${others.length > 1 ? '這些' : '這個'}平台的日期與語言。` : '';
    $('gameVersionSourceList').replaceChildren(...sourceNotes(game, rowsByPlatform, store, priced));
    $('gameVersions').hidden = !platforms.length;
    return targets;
  }

  return { render, storeLink };
}

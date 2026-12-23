import { buyText, earlySoon, launchWord, openingWords, taipeiDate, taipeiDayWeek, taipeiHour, taipeiWeekday } from './store.js';

// Steam early play in the tickers of the home page, 我的收藏 and 開台選題 and
// in their lists (2026-11-30, the owner: "到底是前面日期 還是後面日期").
// Every date says what it is: a ticker line has one date (the window's
// opening time, or once open the launch); the list puts the two side by side
// on a line, 提前玩 first, 早 N 天 between. Free Steam demos out before the
// launch follow the editions (2026-12-04, the owner: 「跑馬燈 多資訊通知有demo版
// 可以玩」): 「Demo 可以玩」, the name, 「免費・12/10（四）正式上市」.

const make = (tag, className = '', text = null) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
};

const yearOf = at => taipeiDate(at).slice(0, 4);

/**
 * The whole entry in words, for its title and for screen readers:
 * 「進擊的巨人３：買數位豪華版，12/07（一）09:00 起可以玩，比正式上市早 3 天」,
 * once open 「…：買數位豪華版，現在就能玩，12/10（四）正式上市」.
 */
export function earlySentence({ name, play, verb = '玩', launch = '上市', extra = '', now = Date.now() }) {
  const buy = buyText(play.edition), word = launchWord(launch);
  const text = play.open ? `${name}：${buy}，現在就能${verb}，${taipeiDayWeek(play.releaseAt, yearOf(now))}${word}`
    : `${name}：${buy}，${taipeiDayWeek(play.startsAt, yearOf(now))}${taipeiHour(play.startsAt)} 起可以${verb}，比${word}早 ${play.lead}`;
  return extra ? `${text}・${extra}` : text;
}

/**
 * One line of a ticker (shared/flip-ticker.js), as a factory item(clone) →
 * element: 「12/02（三）01:00 開放」 (開台選題: 可以播), the name, then
 * 「買怪物大師版・比正式上市早 2 天」; once open 「現在可以玩」 and
 * 「買 Commander Edition・12/04（五）正式上市」. Phones keep the day and the
 * name, 「12/02 提前玩」: the label beside it has only its mark there.
 * `extra` adds a flag such as 還沒人播; `href` makes it a link.
 */
/** The line's last words: what a narrow line leaves to 「全部」 (home.css), then the launch day. */
function meta(aside, day = '') {
  const item = make('span', 'flip-ticker-meta');
  item.append(make('span', 'flip-ticker-aside', aside), day);
  return item;
}

export function earlyTickerItem({ name, play, href = '', verb = '玩', launch = '上市', extra = '', now = Date.now() }) {
  const buy = buyText(play.edition), word = launchWord(launch), year = yearOf(now);
  const sentence = earlySentence({ name, play, verb, launch, extra, now });
  return clone => {
    const item = make(href ? 'a' : 'span', 'flip-ticker-item');
    if (href) item.href = href;
    const when = make('span', `flip-ticker-when${play.open ? ' is-open' : ''}`, play.open ? `現在可以${verb}` : null);
    if (!play.open) {
      const day = taipeiDayWeek(play.startsAt, year).replace(/（.）$/, ''), other = day.slice(0, -5);
      when.append(...(other ? [make('span', 'flip-ticker-year', other)] : []), day.slice(-5),
        make('span', 'flip-ticker-week', `（${taipeiWeekday(play.startsAt)}）`), make('span', 'flip-ticker-time', taipeiHour(play.startsAt)),
        make('span', 'flip-ticker-opens', verb === '播' ? ' 可以播' : ' 開放'), make('span', 'flip-ticker-early', ' 提前玩'));
    }
    item.append(when, make('span', 'flip-ticker-name', name),
      play.open ? meta(`${buy}・`, `${taipeiDayWeek(play.releaseAt, year)}${word}`) : meta(`${buy}・比${word}早 ${play.lead}`),
      ...(extra ? [make('span', 'flip-ticker-flag', extra)] : []));
    item.title = sentence;
    if (!clone) item.setAttribute('aria-label', sentence);
    return item;
  };
}

// A console's demo names its store (「PS5 免費 Demo」, 2026-12-05); Steam's goes without.
const shopOf = demo => demo.platform && demo.platform !== 'Steam' ? `${demo.platform} ` : '';

/**
 * A free Steam demo before the launch, in words: 「進擊的巨人３：有免費 Demo，現在就能玩，
 * 12/10（四）正式上市」. `demo`: { releasedAt, releaseAt, platform? } (PS5: 「有 PS5 免費 Demo」).
 */
export function demoSentence({ name, demo, verb = '玩', launch = '上市', extra = '', now = Date.now() }) {
  const shop = shopOf(demo);
  const text = `${name}：有${shop ? ` ${shop}` : ''}免費 Demo，現在就能${verb}，${taipeiDayWeek(demo.releaseAt, yearOf(now))}${launchWord(launch)}`;
  return extra ? `${text}・${extra}` : text;
}

/** Its ticker line: 「Demo 可以玩」 (開台選題: 可以播), the name, then 「免費・12/10（四）正式上市」. */
export function demoTickerItem({ name, demo, href = '', verb = '玩', launch = '上市', extra = '', now = Date.now() }) {
  const sentence = demoSentence({ name, demo, verb, launch, extra, now });
  return clone => {
    const item = make(href ? 'a' : 'span', 'flip-ticker-item');
    if (href) item.href = href;
    item.append(make('span', 'flip-ticker-when is-demo', `Demo 可以${verb}`), make('span', 'flip-ticker-name', name),
      meta(`${shopOf(demo)}免費・`, `${taipeiDayWeek(demo.releaseAt, yearOf(now))}${launchWord(launch)}`),
      ...(extra ? [make('span', 'flip-ticker-flag', extra)] : []));
    item.title = sentence;
    if (!clone) item.setAttribute('aria-label', sentence);
    return item;
  };
}

const ARROW = 'M0 0l8 5-8 5z';

function arrow() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 8 10');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ARROW);
  svg.append(path);
  return svg;
}

function earlyRow({ name, play, href = '', extra = '', launch = '上市' }, { now, verb }) {
  const row = make('li', `early-row${play.open ? ' is-open' : ''}`);
  const head = make('div', 'early-row-head');
  const title = make('p', 'early-row-title');
  const label = make(href ? 'a' : 'span', 'early-row-name', name);
  if (href) label.href = href;
  const buy = make('span', 'early-row-buy', '要買 ');
  buy.append(make('strong', '', play.edition || '豪華版'));
  title.append(label, buy);
  head.append(title);
  const status = play.open ? `現在就能${verb}` : earlySoon(play, now) ? openingWords(play.startsAt, now) : '';
  if (status || extra) {
    const pills = make('span', 'early-row-pills');
    if (status) pills.append(make('span', `early-pill ${play.open ? 'is-open' : 'is-soon'}`, status));
    if (extra) pills.append(make('span', 'early-pill is-flag', extra));
    head.append(pills);
  }
  // 提前玩 12/02（三）01:00 ── 早 2 天 ──▶ 正式上市 12/04（五）; phones stand it up.
  const year = yearOf(play.startsAt);
  const line = make('p', 'early-line');
  const start = make('span', `early-line-start${play.open ? ' is-open' : ''}`);
  start.append(make('span', 'early-dot'), `提前玩 ${taipeiDayWeek(play.startsAt, year)}${taipeiHour(play.startsAt)}`);
  const gap = make('span', 'early-line-gap');
  gap.append(make('span', 'early-rule'), `早 ${play.lead}`, make('span', 'early-rule'), arrow());
  const end = make('span', 'early-line-launch');
  end.append(make('span', 'early-dot'), `${launchWord(launch)} ${taipeiDayWeek(play.releaseAt, year)}`);
  line.append(start, gap, end);
  row.append(head, line);
  return row;
}

// A demo's row: the name, 「免費 Demo」 and 「現在就能玩」, then
// 「Demo 12/01（二）上架 ──▶ 正式上市 12/10（四）」.
function demoRow({ name, demo, href = '', extra = '', launch = '上市' }, { now, verb }) {
  const row = make('li', 'early-row is-demo');
  const head = make('div', 'early-row-head');
  const title = make('p', 'early-row-title');
  const label = make(href ? 'a' : 'span', 'early-row-name', name);
  if (href) label.href = href;
  const kind = make('span', 'early-row-buy');
  kind.append(make('strong', '', `${shopOf(demo)}免費 Demo`));
  title.append(label, kind);
  const pills = make('span', 'early-row-pills');
  pills.append(make('span', 'early-pill is-demo', `現在就能${verb}`), ...(extra ? [make('span', 'early-pill is-flag', extra)] : []));
  head.append(title, pills);
  const year = yearOf(now);
  const line = make('p', 'early-line');
  const start = make('span', 'early-line-start is-demo');
  start.append(make('span', 'early-dot'), `${shopOf(demo)}Demo ${taipeiDayWeek(demo.releasedAt, year)}上架`);
  const gap = make('span', 'early-line-gap');
  gap.append(make('span', 'early-rule'), arrow());
  const end = make('span', 'early-line-launch');
  end.append(make('span', 'early-dot'), `${launchWord(launch)} ${taipeiDayWeek(demo.releaseAt, year)}`);
  line.append(start, gap, end);
  row.append(head, line);
  return row;
}

const GROUPS = [['open', verb => `現在就能${verb}`], ['soon', () => '7 天內開放'], ['later', () => '之後'], ['demo', () => '有免費 Demo']];

/**
 * The list behind 全部 N 款 (the owner picked A on 2026-11-30): 現在就能玩,
 * 7 天內開放 and 之後, soonest first; a line for each year after the
 * current one, so the days can go without it; then 有免費 Demo, the
 * soonest launch first. `entries`: { name, play, href?, extra?, launch? },
 * or { name, demo, … } for a demo.
 */
export function earlyList(entries, { now = Date.now(), verb = '玩' } = {}) {
  const groups = new Map(GROUPS.map(([key]) => [key, []]));
  for (const entry of entries) groups.get(entry.demo ? 'demo' : entry.play.open ? 'open' : earlySoon(entry.play, now) ? 'soon' : 'later').push(entry);
  return GROUPS.flatMap(([key, title]) => {
    const list = groups.get(key);
    if (!list.length) return [];
    const section = make('section', 'early-group');
    section.dataset.group = key;
    const heading = make('h3', 'early-group-title', title(verb));
    heading.append(make('span', 'early-group-count', `${list.length} 款`));
    section.append(heading);
    let shown = yearOf(now), ol = null;
    for (const entry of list) {
      if (entry.demo) {
        if (!ol) section.append(ol = make('ol', 'early-list'));
        ol.append(demoRow(entry, { now, verb }));
        continue;
      }
      const year = yearOf(entry.play.startsAt);
      if (year !== shown) {
        section.append(make('p', 'early-year', `${year} 年`));
        shown = year;
        ol = null;
      }
      if (!ol) section.append(ol = make('ol', 'early-list'));
      ol.append(earlyRow(entry, { now, verb }));
    }
    return [section];
  });
}

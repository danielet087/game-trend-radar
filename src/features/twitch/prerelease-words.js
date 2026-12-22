import { HOUR } from './metrics.js';
import { gameLaunches } from './launches.js';
import { dateStart } from './series.js';
import { shortDate } from './verdict-words.js';
import { buyText, earlyEditions, earlyPlay, earlyWindow, taipeiDate, taipeiClock, taipeiHour } from '../detail/store.js';

export { editionName, taipeiClock } from '../detail/store.js';

// What a 提前試玩 card says (called 快上市 until 2026-12-23). Which card says what is worked out in plan-prerelease.js, which the deploy runs.

const DAY = 24 * HOUR;
export const PRE_TAGS = Object.freeze({
  broad: '很多台在播', narrow: '多半是一兩台在播', zh: '中文區也有人播',
});
export const PRE_CALLS = Object.freeze({ plan: '值得試播', day: '首日值得排', wait: '先觀察' });

/** The launch a game waits for: { date, label } (上市 or 開始搶先體驗), or null. */
export function upcomingLaunch(record) {
  const launches = gameLaunches(record);
  if (launches?.earlyAccess) return { date: launches.earlyAccess.date, label: '開始搶先體驗' };
  const reference = record?.release_reference;
  return reference?.precision === 'day' && Number.isFinite(dateStart(reference.date)) ? { date: reference.date, label: '上市' } : null;
}

// "12/03", or "2027/01/20" in another year (as verdict-words.js launchMeta).
const dateText = (value, today) => value.slice(0, 4) === today.slice(0, 4) ? shortDate(value) : value.replaceAll('-', '/');

/**
 * What can be streamed before the launch, as the stores list it (the owner,
 * 2026-12-23: 只寫商店查得到的，不猜): the free demos out by `now`, Steam's
 * first, and the first edition that plays early and is not open yet. `offers`
 * is a game's from plan-list.js launchTimes. Worked out in the deploy, once
 * for both the card's lines and its conclusion.
 * { demos: [{ store, at }], early: { store, at, lead, editions } | null }
 */
export function playableNow(offers, launchAt, now) {
  const { steam, ps5 } = offers ?? {}, at = value => Date.parse(value ?? '');
  const demos = [{ store: 'Steam', at: steam?.demo?.releasedAt }, { store: 'PS5', at: at(ps5?.demo_at) }].filter(demo => demo.at <= now);
  const ps5Access = ps5?.early_at ? { startsAt: at(ps5.early_at), editions: [ps5.early_edition].filter(Boolean) } : null;
  const [early = null] = [{ store: 'Steam', access: steam?.advanceAccess, launchAt }, { store: 'PS5', access: ps5Access, launchAt: at(ps5?.early_release_at) }]
    .flatMap(({ store, access, launchAt: release }) => {
      const span = earlyWindow(access, release, []);
      return span && span.startsAt > now ? [{ store, at: span.startsAt, lead: span.lead, editions: access.editions }] : [];
    }).sort((a, b) => a.at - b.at);
  return { demos, early };
}

/** The mark that says what can be played now, on the card, the game page and 詳細分析: { kind, text, stores, detail }. */
export function doorWords({ demos }, today) {
  return demos.length ? { kind: 'demo', text: 'Demo 可以播', stores: demos.map(demo => demo.store).join('、'),
    detail: demos.map(({ store, at }) => `${store} 免費 Demo ${dateText(taipeiDate(at), today)} 上架`).join('；') }
    : { kind: 'closed', text: '查不到公開試玩', stores: '', detail: 'Steam 和 PS5 商店都沒有 Demo，可能是封測、預購測試或只發給部分實況主' };
}

/** doorWords as an element: `make(tag, class, text)`. */
export function doorMark(words, make) {
  const mark = make('b', 'door-mark', words.text);
  mark.dataset.kind = words.kind; mark.title = words.detail;
  return mark;
}

/**
 * The one date of a 提前試玩 card, { text, detail }: "豪華版 12/01 00:00
 * 起可以播・比上市早 3 天" while an edition is still to open (what to buy in
 * `detail`), else "12/03 正式上市・還有 3 天"; null without a date.
 */
export function prereleaseDate(record, date, early = null, names = []) {
  if (early) return { text: `豪華版 ${dateText(taipeiDate(early.at), date)} ${taipeiHour(early.at)} 起可以播・比上市早 ${early.lead}`,
    detail: `${early.store}：${buyText(earlyEditions(early, names))}` };
  const launch = upcomingLaunch(record);
  if (!launch) return null;
  const left = Math.round((dateStart(launch.date) - dateStart(date)) / DAY), label = launch.label === '上市' ? '正式上市' : launch.label;
  return { text: [`${dateText(launch.date, date)} ${label}`, ...(left >= 0 ? [left ? `還有 ${left} 天` : `今天${label}`] : [])].join('・'), detail: '' };
}

/**
 * Steam Advance Access on the card of a game whose early play has opened:
 * "豪華版提前玩：買 Commander Edition 已經可以播（12/01 00:00 起）", or, where a
 * PS5 edition opened first, "豪華版提前玩：買 Commander Edition，12/01 00:00 起可以播".
 * Empty without access before the launch.
 */
export function earlyPlayText(access, names, launchAt, now) {
  const play = earlyPlay(access, launchAt, names, now);
  if (!play) return '';
  const buy = buyText(play.edition);
  return play.open ? `豪華版提前玩：${buy} 已經可以播（${taipeiClock(play.startsAt)} 起）` : `豪華版提前玩：${buy}，${taipeiClock(play.startsAt)} 起可以播`;
}

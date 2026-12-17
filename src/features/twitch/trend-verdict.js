import { formatCount } from './number-format.js';
import { dateStart } from './series.js';
import { count, HOUR } from './metrics.js';
import { quantile } from './statistics-model.js';
import { gameLaunches, launchPeakText } from './launches.js';
import { EARLY_RULES } from './launch-model.js';
import { STREAM_HEAT_DAYS, STREAM_HEAT_FLOORS, dayStartOf } from './stream-heat-model.js';
import { CHINESE_DAILY_HEAT_HITS, CONFIRM_DAYS, cooldownThreshold } from './cooldown-model.js';
import { launchFlagShort, launchPeerShort } from './launch-advice.js';

// One verdict per region for the planning list and the game page: which
// group a game falls in, a short label, one plain sentence why, and the
// game page's headline. A planning card shows only the label; the game page
// adds the reason, in plain words. The numbers are in the tiles (regionTile),
// not repeated in the sentence. Worldwide, games that
// reached 3,000 a day follow the
// cooldown rules and small games the launch rules (on the launch day, the
// hours so far); the Chinese region follows its hourly heat (four hours at 100
// viewers).

const DAY = 24 * HOUR;
export const VERDICT_GROUPS = Object.freeze({
  hot: '值得開', trial: '值得試播', horse: '黑馬候選', cooled: '已退燒', skip: '先不用排',
});
export const GROUP_ORDER = Object.freeze(['hot', 'trial', 'horse', 'cooled', 'skip']);

/**
 * The word a verdict's chip shows on both pages (the owner, 2026-12-01 22:05:
 * 「這個標籤很抽象 到底是推薦要播 還是不推薦」; 22:28 「標籤還是要統一」): its
 * group's advice, the list's own group names, or 先觀察 for a launch day the
 * hours have not called yet (launchPulse).
 */
export function adviceOf(verdict) {
  if (verdict?.pulse) return '先觀察';
  return VERDICT_GROUPS[verdict?.group] ?? (verdict?.group === 'unknown' ? '還不能判斷' : '');
}

/** What stands behind the chip: the verdict's label, or its headline when the label is the chip's word. */
export function verdictState(verdict) {
  const word = adviceOf(verdict);
  return [verdict?.label, verdict?.headline].find(text => text && text !== word) ?? '';
}
export const shortDate = date => typeof date === 'string' ? date.slice(5).replace('-', '/') : '';

/** Two significant figures, in 萬 from 10,000: 57 萬, 3.6 萬, 2,200, 170, 28. */
export function compactCount(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 100) return formatCount(Math.round(value));
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  const rounded = Math.round(value / step) * step;
  return rounded >= 10000 ? `${formatCount(rounded / 10000)} 萬` : formatCount(rounded);
}
// The region's daily number: worldwide the median hour, in the Chinese region
// the night's fourth-busiest hour (the hour behind "four hours at 100 viewers").
export const dailyValue = (day, region) => region === 'zh' ? day?.fourthHighestViewers ?? null : day?.median ?? null;
// "8,400 人" but "1.4 萬人".
const people = value => { const text = compactCount(value); return `${text}${text.endsWith('萬') ? '' : ' '}人`; };

/** Change over the last three days against the three before, as text and a direction. */
export function trendOf(comparison, region) {
  const long = region !== 'zh';
  const absolute = comparison.change === null || (region === 'zh' && comparison.previous < STREAM_HEAT_FLOORS.zh);
  const delta = absolute ? Math.round(comparison.recent - comparison.previous) : Math.round(comparison.change);
  if (absolute ? delta === 0 : Math.abs(delta) < 5) return { text: '持平', direction: 'flat' };
  const amount = absolute ? `${compactCount(Math.abs(delta))} 人` : `${Math.abs(delta)}%`;
  const word = delta > 0 ? '多' : '少';
  return { text: `${delta > 0 ? '↑' : '↓'} ${long ? `比前 ${STREAM_HEAT_DAYS} 天` : ''}${word} ${amount}`, direction: delta > 0 ? 'up' : 'down' };
}

// Against the three days before, in words: more, about the same, or fewer.
function changeWords(comparison) {
  if (comparison?.change === null || comparison?.change === undefined) return '';
  const value = Math.round(comparison.change);
  return Math.abs(value) < 5 ? '，跟前幾天差不多' : value > 0 ? '，而且比前幾天更多' : '，雖然比前幾天少一些';
}

/** Days 1-based from the launch's Taiwan date, counted on Taiwan calendar days. */
export function launchDay(date, launchDate) {
  const at = dateStart(date), from = dateStart(launchDate);
  return Number.isFinite(at) && Number.isFinite(from) ? Math.round((at - from) / DAY) + 1 : null;
}

function dateText(date, today) {
  return date.slice(0, 4) === today.slice(0, 4) ? shortDate(date) : date.replaceAll('-', '/');
}

// While early play is open before the launch (launch-model.js launchAnchor,
// kind 'early_play'), the launch it stands in for: 「12/04 上市」.
function openedEarly(record, date, anchor) {
  if (anchor?.kind !== 'early_play') return null;
  const launches = gameLaunches(record), official = launches ? launches.earlyAccess : record?.release_reference;
  return Number.isFinite(dateStart(official?.date)) ? `${dateText(official.date, date)} ${launches ? '開始搶先體驗' : '上市'}` : null;
}

/** "上市第 7 天・11/19 上市", "搶先體驗中・11/05 開始", "還沒上市・01/20 上市" or, in early play, "提前玩中・12/04 上市". */
export function launchMeta(record, date, anchor = null) {
  const launches = gameLaunches(record), at = dateStart(date), early = openedEarly(record, date, anchor);
  if (early) return `提前玩中・${early}`;
  if (launches) {
    const { earlyAccess, fullRelease } = launches;
    if (fullRelease && at >= dateStart(fullRelease.date))
      return `正式上市第 ${launchDay(date, fullRelease.date)} 天・${dateText(fullRelease.date, date)} 上市`;
    if (at >= dateStart(earlyAccess.date)) return `搶先體驗中・${dateText(earlyAccess.date, date)} 開始`;
    return `還沒上市・${dateText(earlyAccess.date, date)} 開始搶先體驗`;
  }
  const reference = record?.release_reference;
  if (reference?.precision !== 'day' || !Number.isFinite(dateStart(reference.date)) || !Number.isFinite(at)) return '';
  if (at < dateStart(reference.date)) return `還沒上市・${dateText(reference.date, date)} 上市`;
  return `上市第 ${launchDay(date, reference.date)} 天・${dateText(reference.date, date)} 上市`;
}

/** The game page's line under the title: "Steam 11/16 上市・今天第 10 天", in early play "Steam 12/04 上市・提前玩中". */
export function gameMeta(record, date, anchor = null) {
  const store = (record?.release_reference?.source ?? '').split(/\s+/)[0], prefix = store ? `${store} ` : '';
  const launches = gameLaunches(record), at = dateStart(date), early = openedEarly(record, date, anchor);
  if (early) return `${prefix}${early}・提前玩中`;
  if (launches) {
    const { earlyAccess, fullRelease } = launches;
    if (fullRelease && at >= dateStart(fullRelease.date))
      return `${prefix}${dateText(fullRelease.date, date)} 正式上市・今天第 ${launchDay(date, fullRelease.date)} 天`;
    if (at >= dateStart(earlyAccess.date)) return `${prefix}${dateText(earlyAccess.date, date)} 開始搶先體驗・今天第 ${launchDay(date, earlyAccess.date)} 天`;
    return `${prefix}${dateText(earlyAccess.date, date)} 開始搶先體驗`;
  }
  const reference = record?.release_reference;
  if (reference?.precision !== 'day' || !Number.isFinite(dateStart(reference.date)) || !Number.isFinite(at)) return '';
  if (at < dateStart(reference.date)) return `${prefix}${dateText(reference.date, date)} 上市`;
  return `${prefix}${dateText(reference.date, date)} 上市・今天第 ${launchDay(date, reference.date)} 天`;
}

const verdict = (group, label, reason, headline = label) => ({ group, label, reason, headline });
const UNKNOWN = Object.freeze(verdict('unknown', '資料不足', '最近幾天缺資料，等下一個完整的一天再判斷。', '先等有效資料'));

function cooledReason(outlook) {
  return outlook.cooledBy === 'peak' ? '跟最熱的時候比，現在看的人少很多，已經退燒。' : '連續幾天都掉到熱門線以下，已經退燒。';
}

function popularVerdict(day, outlook) {
  const { comparison } = outlook;
  switch (outlook.signal) {
    case 'cooled': return verdict('cooled', '已退燒', cooledReason(outlook), '建議收尾或換題');
    case 'suspected': {
      const latest = outlook.latest, byPeak = latest?.status !== 'suspected' && latest?.peakStatus === 'suspected';
      const below = byPeak ? '這幾天看的人比最熱的時候少很多' : '這幾天掉到熱門線以下';
      return verdict('hot', '開始降溫', `${below}，再這樣幾天就算退燒。`, '先暫緩加開場次');
    }
    case 'rising': return verdict('hot', '回到高檔', '最近幾天又變多，熱度回來了。', '可以繼續播');
    case 'recovered': return verdict('hot', '熱度回升', '退燒後熱度又回來了。', '可以安排回訪');
    case 'hot':
      if (day.prelaunch) return verdict('hot', '有熱度', '還沒正式上市就很多人在看。', '可以繼續播');
      return verdict('hot', '還很熱', `還是很多人在看${changeWords(comparison) || '，在熱門線以上'}。`, '可以繼續播');
    case 'low': return verdict('skip', '熱度偏低', '最近一天掉到熱門線以下。', '先不用排');
    default: return UNKNOWN;
  }
}

/** What the launch rules count from: 上市, or 提前玩 while early play stands in for the launch (launch-model.js launchAnchor). */
export const launchWord = anchor => anchor?.kind === 'early_play' ? '提前玩' : '上市';

/**
 * A region's hours since the launch while they stand in for its days: the
 * launch day's (earlyCall), then until its first whole day (launchTransition),
 * with the `word` their clock goes by (launchWord).
 */
export function launchPath(launch, region) {
  const path = launch?.stage === 'first' ? (region === 'zh' ? launch.zhEarly : launch.early) : launch?.transition?.[region];
  return path ? { ...path, word: launchWord(launch.anchor) } : null;
}

/** 上市 N 小時: the launch day's hours up to its latest record, from its first hour with viewers. */
export function launchHours(early) {
  const last = early?.path?.at(-1);
  return last ? Math.max(1, Math.floor((last.at - (early.since ?? last.at)) / HOUR) + 1) : 0;
}

// An hour's viewers as said in a sentence: exact under 10,000, then in 萬.
const hourCount = value => value >= 10000 ? compactCount(value) : formatCount(value);
// One or two streamers carrying the region: worldwide a crowd on few channels
// (EARLY_RULES.pass), in the Chinese region one channel with most of them.
const carried = (hour, region) => region === 'zh'
  ? hour.viewers >= cooldownThreshold('zh') && Number.isFinite(hour.largest) && hour.largest >= hour.viewers * 0.8
  : hour.viewers >= EARLY_RULES.pass.viewers && hour.channels < EARLY_RULES.pass.channels;

/**
 * The launch day as it goes, before the hours call the first day (the owner,
 * 2026-12-01 21:29: show where the first day stands, to judge whether to
 * follow it now, not 等首日數據). `early` is earlyCall's; the label says which
 * way the latest hour went against the one before (within 20%, or 20
 * viewers, is 持平) and the reason gives the hours. Nothing here changes the
 * call: 首日熱門, 首日大概過關 and 先不用排 still come from EARLY_RULES.
 */
export function launchPulse(early, region = 'global') {
  const path = early?.path ?? [], area = region === 'zh' ? '中文區' : '';
  // Early play's clock says 提前玩 (launchPath).
  const word = early?.word ?? '上市', fresh = word === '上市' ? '剛上市' : '剛開放';
  if (!path.length) return { label: fresh, reason: `${word === '上市' ? '剛上市' : '提前玩剛開放'}，${area}還沒有每小時的紀錄。`, direction: null };
  const last = path.at(-1), hours = launchHours(early);
  if (path.every(hour => hour.viewers < 1)) return { label: '還沒人播', reason: `${word} ${hours} 小時，${area}還沒有人在播。`, direction: null };
  // 「1.1 萬人」, 「4,433 人」.
  const shown = path.slice(-4).map(hour => hourCount(hour.viewers)).join(' → '), unit = shown.endsWith('萬') ? '人' : ' 人';
  const channels = `${formatCount(last.channels)} 台在播`;
  if (path.length === 1) return { label: fresh, reason: `${word} ${hours} 小時，${area}這一小時 ${shown}${unit}、${channels}。`, direction: null };
  const steps = `${word} ${hours} 小時，${area}${path.length > 4 ? '最近 4 小時' : '每小時'} ${shown}${unit}`;
  if (carried(last, region)) {
    return { label: '一兩台在撐', reason: `${steps}，但現在只有 ${channels}，人數大多是一兩台大實況主帶起來的。`, direction: null };
  }
  const before = path.at(-2), delta = last.viewers - before.viewers;
  const direction = Math.abs(delta) < 20 || (before.viewers > 0 && Math.abs(delta) < before.viewers * 0.2) ? 'flat' : delta > 0 ? 'up' : 'down';
  return { label: { up: '人數上升中', flat: '人數持平', down: '人數下滑中' }[direction], reason: `${steps}，現在 ${channels}。`, direction };
}

// The launch day, from the hours so far (EARLY_RULES); the first 24 hours
// decide once they are over. Until the hours call it, where it stands.
function earlyVerdict(early) {
  const opened = early?.word === '提前玩', start = opened ? '提前玩一開放' : '剛上市';
  switch (early?.hours >= EARLY_RULES.minHours ? early.call : null) {
    case 'hot': return verdict('hot', '首日熱門', `${start}就很熱，而且很多台一起在播，不是靠一兩台撐的。`, '值得開');
    case 'pass': return verdict('trial', '首日大概過關', `${start}就有一定人氣，也有不少台在播，第 3 天再決定要不要長播。`, '可以先試播一場');
    case 'fail': return verdict('skip', '先不用排', `${opened ? '提前玩開放' : '上市'}好幾個小時都沒什麼人看，首日大概過不了關。`);
    default: {
      const pulse = launchPulse(early, 'global');
      return { ...verdict('trial', pulse.label, pulse.reason, '先觀察'), pulse: true };
    }
  }
}

function smallVerdict(outlook, launch) {
  const horse = launch?.darkHorse;
  if (horse) {
    const reason = horse.kind === 'burning' ? '上市一週後看的人還比首日多，越燒越旺。'
      : horse.late ? '首日看的人不多，後來衝起來了，第 3 天也沒有比首日少。'
        : '第 3 天看的人沒有比首日少，一般新作這時已經掉很多。';
    return verdict('horse', horse.kind === 'burning' ? '延燒中' : '黑馬候選', reason, '可以趁早試播');
  }
  const { stage, basis, trend } = launch ?? {};
  const cooled = outlook.signal === 'cooled';
  switch (stage) {
    case 'trial': {
      let reason = basis === 'taiwan_day' ? '最近一天還有不少人在看。'
        : basis === 'no_first_day' ? '首日沒有完整紀錄，但最近一天還有不少人在看。'
          : trend === 'holding' ? '首日過關，到第 3 天觀眾還留著。'
            : trend === 'fading' ? '首日過關，但到第 3 天觀眾在退，要播趁早。' : '首日過關，最近一天也還有不少人看。';
      if (cooled && outlook.cooledBy === 'peak') reason += '不過已經比最熱的時候少很多。';
      return trend === 'fading' ? verdict('trial', '值得試播，趁早', reason, '值得試播一場，要播趁早')
        : verdict('trial', '值得試播', reason, '值得試播一場');
    }
    case 'skip':
      if (cooled) return verdict('cooled', '已退燒', cooledReason(outlook), '建議收尾或換題');
      if (basis === 'first_day') return verdict('skip', '先不用排', '首日看的人不多，沒過第一關。');
      if (launch.oneStream) return verdict('skip', '先不用排', `最大一台占 ${Math.round(launch.oneStream.share)}%，像是一台撐。`);
      return verdict('skip', '先不用排', '最近一天看的人不多。');
    case 'wait':
      return verdict('trial', '第 3 天後再確認', '首日過了第一關，第 3 天還有人看就值得試播。');
    case 'first':
      return earlyVerdict(launchPath(launch, 'global'));
    case 'prelaunch':
      return verdict('skip', '還沒上市', '還沒上市，上市後先看首日人氣。', '等上市後再看');
    default:
      return cooled ? verdict('cooled', '已退燒', cooledReason(outlook), '建議收尾或換題') : UNKNOWN;
  }
}

/**
 * Before the launch, a game streamed in the last three days (快上市,
 * plan-prerelease.js prereleaseActivity) gets its conclusion as a verdict, so
 * its chip, colors and hover are the others' and the game page says the same
 * (the owner, 2026-12-02 22:34: 快上市標籤也要統一標籤作法 不要另外獨立).
 * The rule is plan-prerelease.js prereleaseCall's: an hour of 450 viewers on
 * 15 channels (EARLY_RULES.pass) is 值得試播; otherwise 先觀察 until the
 * launch day's early call, from the first hour of the launch or early play.
 */
export function prereleaseVerdict(activity) {
  const { viewers, channels } = activity.peak, rule = EARLY_RULES.pass;
  if (viewers >= rule.viewers && channels >= rule.channels) {
    return verdict('trial', '上市前就很多台在播', '上市前就有很多台一起在播，不是靠一兩台撐的；這樣的遊戲上市第一天都很熱，上市當天值得排。', '上市當天值得排');
  }
  return viewers >= rule.viewers
    ? { ...verdict('trial', '多半是一兩台在播', '上市前的人數多半是一兩台大實況主帶起來的；上市或提前玩開放後，第一個小時就會先判斷首日。', '先觀察'), pulse: true }
    : { ...verdict('trial', '人還不多', '上市前看的人還不多；上市或提前玩開放後，第一個小時就會先判斷首日。', '先觀察'), pulse: true };
}

/** Worldwide verdict from the heat analysis and the launch rules. */
const STARTING = Object.freeze(verdict('unknown', '剛開始記錄', '剛開始記錄，滿一天後再判斷。', '先等滿一天'));
const started = day => day.days?.some(item => item.complete);

export function globalVerdict(day, launch) {
  if (launch?.stage === 'prelaunch' && launch.pre) return prereleaseVerdict(launch.pre);
  if (!day?.outlook) return UNKNOWN;
  // Until the first whole day since the launch (launchTransition), the launch rules decide and the reason
  // ends with which way the hours since the launch go.
  const transition = launch?.stage === 'first' ? null : launchPath(launch, 'global');
  if (!started(day) && !day.popularAt && !transition && !launch?.stage?.match?.(/^(first|prelaunch)$/)) return STARTING;
  const result = day.popularAt ? popularVerdict(day, day.outlook) : smallVerdict(day.outlook, launch);
  if (!transition?.path.length) return result;
  const pulse = launchPulse(transition, 'global');
  return { ...result, reason: `${result.reason}${pulse.label}：${pulse.reason}` };
}


/**
 * Chinese-region verdict, on nights from 08:00 (stream-heat-model.js
 * chineseNight). From the launch until its first whole day (launchPath), until
 * a night calls it, the hours since the launch say where it stands instead of
 * the days before it (launchPulse); the group stays the rule's.
 */
export function chineseVerdict(day, launch = null) {
  const base = chineseRule(day, launchWord(launch?.anchor)), early = launchPath(launch, 'zh');
  if (!early?.path?.some(hour => hour.viewers > 0) || !['skip', 'unknown'].includes(day?.night?.call ?? 'unknown')) return base;
  const pulse = launchPulse(early, 'zh');
  return { ...verdict(base.group, pulse.label, pulse.reason, '先觀察'), pulse: true };
}

// A night in words, with when its hours passed the line (the owner, 2026-12-02:
// 「昨晚 21:00～03:00 有 7 小時過 100 人，最高 4,233 人」).
const clock = at => new Date(at + 8 * HOUR).toISOString().slice(11, 16), ZH_LINE = cooldownThreshold('zh');
// 「4,233 人」, 「2 萬人」.
const hourPeople = value => { const text = hourCount(value); return `${text}${text.endsWith('萬') ? '' : ' '}人`; };
const hotText = (hot, hits) => hits === 1 ? `${clock(hot.from)} 有 1 小時過 ${ZH_LINE} 人（${hourPeople(hot.peak)}）`
  : `${clock(hot.from)}～${clock(hot.to)} 有 ${hits} 小時過 ${ZH_LINE} 人，最高 ${hourPeople(hot.peak)}`;
const nightText = night => `${night.lastNight ? '昨晚' : `${shortDate(night.date)} 晚上`} ${hotText(night.hot, night.hits)}`;
// The night so far is 今天 while its latest hour is between 08:00 and 18:00, then 今晚.
const tonightName = tonight => { const at = tonight.last?.at, hour = Number.isFinite(at) ? Number(clock(at).slice(0, 2)) : null;
  return hour >= 8 && hour < 18 ? '今天' : '今晚'; };
const tonightText = tonight => tonight.hot ? `${tonightName(tonight)}到現在 ${hotText(tonight.hot, tonight.hits)}`
  : `${tonightName(tonight)}到現在還沒有一小時過 ${ZH_LINE} 人${tonight.last ? `（最近一小時 ${hourPeople(tonight.last.viewers)}）` : ''}`;
function weekText(week) {
  const known = week && week.unknown !== week.total;
  return known && week.hot === week.total ? '最近每晚都有熱度' : known && week.hot * 2 > week.total ? '最近大部分的晚上有熱度' : '最近有熱度';
}

// Watching rather than advising: the chip says 先觀察 and the card stays last in its group.
const watching = (label, reason, headline = '先觀察') => ({ ...verdict('trial', label, reason, headline), pulse: true });

function chineseRule(day, word = '上市') {
  const night = day?.night;
  if (!day?.outlook || !night) return UNKNOWN;
  const { call, why, tonight, last, once, lowNights } = night;
  // One hot hour in the 24 hours after the launch (or early play's opening) is enough for its first night.
  const first = tonight.launch ? `${word === '上市' ? '上市' : '提前玩開放'}當天，` : '';
  switch (call) {
    case 'hot':
      if (why === 'recovered') return verdict('hot', '熱度回升', `中文區退燒後又熱起來了：${nightText(last)}。`, '中文台可以安排回訪');
      if (why === 'continuing') return verdict('hot', '有熱度', `${weekText(day.week)}：${nightText(last)}。`, '中文台可以繼續播');
      if (why === 'second') {
        const twice = night.lastNight?.hits >= CHINESE_DAILY_HEAT_HITS;
        return verdict('hot', twice ? '連兩晚有熱度' : '又熱起來了', `${twice ? '昨晚有熱度' : '之前確認過有熱度'}，${tonightText(tonight)}。`, '中文台可以繼續播');
      }
      return verdict('hot', '很多台一起播', `${first}${tonightText(tonight)}，很多台一起在播，不是靠一兩台撐的。`, '中文台值得開');
    case 'trial':
      return verdict('trial', '剛熱起來', `${first}${tonightText(tonight)}，有幾台在播；明晚再熱就值得開。`, '中文台可以先試播一場');
    case 'watch':
      if (why === 'one') return watching('一兩台在撐', `${first}${tonightText(tonight)}，但人大多在同一台，隔晚不一定還熱。`);
      if (why === 'once') return watching('只熱了一晚', `${nightText(last)}；${tonightText(tonight)}。`
        + (last.lastNight ? `今晚到 ${CHINESE_DAILY_HEAT_HITS} 小時過 ${ZH_LINE} 人就值得開。` : ''));
      return watching('開始降溫', lowNights ? `中文區${lowNights === 1 ? '昨晚' : `連續 ${lowNights} 晚`}沒有熱度，再 ${CONFIRM_DAYS - lowNights} 晚沒熱度就算退燒。`
        : '中文區最近幾晚缺紀錄，看不出熱度還在不在。', '中文台先暫緩加開');
    case 'cooled':
      return verdict('cooled', '已退燒', `中文區連續 ${CONFIRM_DAYS} 晚沒有熱度，已經退燒${last?.hits ? '，最近只剩零星時段有人看' : ''}。`, '中文台建議收尾或換題');
    case 'skip':
      if (why === 'faded') return verdict('skip', '只熱過一晚', `中文區只有 ${shortDate(once.date)} 晚上熱過，之後就沒熱度了。`, '中文台先不用排');
      if (why === 'sporadic') return verdict('skip', '零星有熱度', '中文台只偶爾有幾個小時比較多人看，還不算有熱度。', '中文台先不用排');
      return verdict('skip', '熱度偏低', '中文台最近看的人不多。', '中文台先不用排');
    default:
      return started(day) ? UNKNOWN : STARTING;
  }
}

/**
 * 中文區 in a launch's first week (the owner, 2026-12-03 10:14: 「全球值得播
 * 但中文區還沒人玩」「如果是剛上市的話 中文區應該可以先觀察吧」「使用者可以成為
 * 中文區唯一在玩的」; 13:41 「改」): for 7 days from where the launch's days
 * start (the launch, or early play's opening), while the worldwide verdict is
 * worth streaming (值得開, 值得試播, 黑馬候選, or the launch day's 先觀察), a
 * 中文區 its own nights call 先不用排 is 先觀察 instead, saying whether anyone
 * streams it there: 還沒人播 (nobody since the start), 最近沒人播 (nobody in
 * the last 24 hours) or 有人播但人不多 (the most channels and the busiest hour
 * of the last 24 hours). Replayed every day at 12:30 from 11-17 to 12-02, 8 of
 * 26 such cases had a Chinese hour of 100 viewers within three nights, against
 * 15 of 108 in the first week with the worldwide verdict 先不用排 or 已退燒, and
 * 1 of 18 after the first week. A week is a week, not fitted to that replay;
 * the monthly review reruns it (scripts/rule_checks.mjs firstWeekOutcome).
 */
export const FIRST_WEEK = Object.freeze({ days: 7 });
const WORTH = new Set(['hot', 'trial', 'horse']);

/** Whether `now` falls in the first week of the launch the rules count from (launch-model.js launchAnchor). */
export function inFirstWeek(launch, now) {
  const startAt = launch?.anchor?.startAt;
  return launch?.stage !== 'prelaunch' && Number.isFinite(startAt) && now >= startAt && now - startAt < FIRST_WEEK.days * DAY;
}

// The Chinese hours from `from` to `now` with their viewers and channels.
function knownHours(rows, from, now) {
  return (rows ?? []).flatMap(row => {
    const at = Date.parse(row?.hour), viewers = row?.status === 'observed' ? count(row.viewer_count) : null, channels = count(row?.streamer_count);
    return viewers === null || channels === null || !(at >= from && at <= now) || !(Date.parse(row.generated_at) <= now) ? [] : [{ at, viewers, channels }];
  });
}

/** The Chinese verdict with the first week's rule (FIRST_WEEK) applied. */
export function firstWeekChinese(zh, global, launch, zhRows, now) {
  if (zh?.group !== 'skip' || !WORTH.has(global?.group) || !inFirstWeek(launch, now)) return zh;
  // The launch day's hours already say 先觀察 (chineseVerdict); they now list with the others.
  if (zh.pulse) return { ...zh, group: 'trial', firstWeek: true };
  const startAt = launch.anchor.startAt, fresh = now - startAt < DAY, word = launchWord(launch.anchor) === '提前玩' ? '提前玩開放' : '上市';
  const hours = knownHours(zhRows, startAt, now), lately = hours.filter(hour => hour.at > now - DAY);
  const lead = `${word}${fresh ? '當天' : '一週內'}、全球${adviceOf(global)}；`, span = fresh ? `${word}到現在` : '最近 24 小時';
  const watch = (label, reason) => ({ ...watching(label, `${lead}${reason}`), firstWeek: true });
  if (!hours.length) return watch(zh.label, zh.reason);
  if (!hours.some(hour => hour.channels > 0)) return watch('還沒人播', '你開的話會是中文區少數幾台。');
  if (!lately.some(hour => hour.channels > 0)) return watch('最近沒人播', `${span}沒人播，你開的話會是中文區少數幾台。`);
  const most = Math.max(...lately.map(hour => hour.channels)), peak = Math.max(...lately.map(hour => hour.viewers));
  return watch('有人播但人不多', `${span}最多 ${formatCount(most)} 台、最高 ${hourPeople(peak)}。`);
}

/** Both regions' verdicts, as the list and the game page show them. */
export function regionVerdicts(days, launch, zhRows, now) {
  const global = globalVerdict(days?.global, launch);
  return { global, zh: firstWeekChinese(chineseVerdict(days?.zh, launch), global, launch, zhRows, now) };
}

/**
 * How a list shows both regions, grouped by `region`: one verdict when their
 * advice agrees (or the other region has no data), otherwise both (the owner,
 * 2026-12-03 13:41: a card said only 值得試播 while 中文區 said 先觀察).
 */
export function combineVerdicts(verdicts, region = 'global') {
  const other = region === 'zh' ? 'global' : 'zh', main = verdicts[region], second = verdicts[other];
  const split = main.group !== 'unknown' && second.group !== 'unknown' && adviceOf(main) !== adviceOf(second);
  return { ...verdicts, main, split };
}

/**
 * The sparkline's points in a 120×32 box, oldest first; null with fewer than
 * two values. The box's height stands for at least `minSpan` viewers, so a
 * few viewers more or less stay a flat line at the bottom.
 */
export function sparkPoints(values, minSpan = 0) {
  const known = values.map((value, i) => [i, value]).filter(([, value]) => Number.isFinite(value));
  if (known.length < 2) return null;
  const low = Math.min(...known.map(([, value]) => value)), high = Math.max(...known.map(([, value]) => value));
  const span = Math.max(high - low, minSpan);
  const x = i => 4 + (values.length > 1 ? i / (values.length - 1) : 0) * 112;
  const y = value => span > 0 ? 28 - (value - low) / span * 24 : 16;
  return known.map(([i, value]) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`).join(' ');
}
// The Chinese line's height is at least its heat line (100 viewers in the
// day's fourth busiest hour): 0 to 3 viewers is not drawn as a surge.
const SPARK_MIN_SPAN = { global: 0, zh: cooldownThreshold('zh') };

/** The last seven closed days' values up to `through`, oldest first (null for a gap). */
export function lastDays(day, region, count = 7) {
  const end = dayStartOf(day?.through, region);
  if (!Number.isFinite(end)) return [];
  const byStart = new Map((day.days ?? []).filter(item => item.isClosed).map(item => [Date.parse(item.startAt), item]));
  return Array.from({ length: count }, (_, i) => dailyValue(byStart.get(end - (count - 1 - i) * DAY), region));
}

/**
 * The number, trend and sparkline of one region's tile. On the launch day
 * (`early`, earlyCall's for the region) the latest hour, its channels and each
 * hour since the launch, not the days before it.
 */
export function regionTile(day, region, hours = null, early = null) {
  const last = early?.path?.at(-1);
  if (last) {
    return { per: `${early.word ?? '上市'} ${launchHours(early)} 小時`, hourly: true, value: compactCount(last.viewers), raw: last.viewers,
      trend: `${formatCount(last.channels)} 台在播`, direction: null, change: null,
      spark: sparkPoints(early.path.map(hour => hour.viewers), SPARK_MIN_SPAN[region] ?? 0) };
  }
  const comparison = day?.outlook?.comparison ?? null;
  const latest = day?.outlook?.latest;
  const value = comparison?.recent ?? dailyValue(latest, region);
  // Before the first whole day (the launch day, a game just picked up), the hours so far.
  if (!Number.isFinite(value) && hours) return { per: '每小時', value: compactCount(hours.viewers), raw: hours.viewers,
    trend: `${formatCount(Math.round(hours.channels))} 台在播`, direction: null, change: null, spark: null };
  // Under six days of records there is no three days against three: the
  // busiest hour of the same day instead.
  const trend = comparison ? trendOf(comparison, region)
    : { text: Number.isFinite(latest?.highestViewers) ? `最高 ${people(latest.highestViewers)}` : '', direction: null };
  return { per: region === 'zh' ? '每晚' : '每天', value: compactCount(value), raw: Number.isFinite(value) ? value : null, trend: trend.text, direction: trend.direction,
    change: comparison?.change ?? null, spark: sparkPoints(lastDays(day, region), SPARK_MIN_SPAN[region] ?? 0) };
}

// Before the launch, an hour worth streaming: the launch-day pass level
// worldwide (EARLY_RULES.pass), the heat line in 中文區.
export const BUSY_HOUR = Object.freeze({ global: EARLY_RULES.pass.viewers, zh: cooldownThreshold('zh') });

/**
 * The latest hour ({ at, viewers, channels }) when one of the last 24 reached
 * BUSY_HOUR, else null: the game page's tile for a game streamed before its
 * launch while its days had nobody (Rayman Legends Retold, 2026-12-02: 0 a
 * day, then 3,930 and 4,472 at 19:00 and 20:00).
 */
export function busyHour(rows, now, region) {
  let latest = null, busy = false;
  for (const row of rows || []) {
    const at = Date.parse(row?.hour);
    const viewers = row?.status === 'observed' && !(Date.parse(row.generated_at) > now) ? count(row.viewer_count) : null;
    if (viewers === null || !(at > now - DAY && at <= now)) continue;
    busy ||= viewers >= BUSY_HOUR[region];
    if (!latest || at > latest.at) latest = { at, viewers, channels: count(row.streamer_count) ?? 0 };
  }
  return busy ? latest : null;
}

/**
 * The hours with data from `from` (at most 24 hours back) to `now`: their
 * median viewers and channels, for the tiles before the first whole day.
 * Null without such hours.
 */
export function recentHours(rows, now, from = now - DAY) {
  const viewers = [], channels = [], start = Math.max(from, now - DAY);
  for (const row of rows ?? []) {
    const at = Date.parse(row?.hour), value = row?.status === 'observed' ? count(row.viewer_count) : null;
    if (value === null || !(at >= start && at <= now) || !(Date.parse(row.generated_at) <= now)) continue;
    viewers.push(value);
    channels.push(count(row.streamer_count) ?? 0);
  }
  return viewers.length ? { hours: viewers.length, viewers: quantile(viewers, .5), channels: quantile(channels, .5) } : null;
}

/**
 * The labels a card adds after its verdict: the same-age comparison, the full
 * release's peak and the dark horse. Their numbers are on the game page.
 */
export function extraTags(launch, global) {
  if (!launch) return [];
  return [launchPeerShort(launch.peer)?.label, launchPeakText(launch.peaks)?.label,
    global?.group !== 'horse' ? launchFlagShort(launch.darkHorse)?.label : null].filter(Boolean);
}

// Within a group: stronger labels first, then the busier games.
const STRENGTH = { 還很熱: 0, 有熱度: 0, 首日熱門: 0, 連兩晚有熱度: 0, 很多台一起播: 0, 回到高檔: 1, 又熱起來了: 1, 熱度回升: 2, 延燒中: 0, 黑馬候選: 1,
  值得試播: 0, '值得試播，趁早': 1, '第 3 天後再確認': 2, 首日大概過關: 3, 剛熱起來: 3, 人數上升中: 4, 人數持平: 4, 人數下滑中: 4, 一兩台在撐: 4,
  剛上市: 4, 剛開放: 4, 還沒人播: 4, 開始降溫: 4, 只熱了一晚: 4, 最近沒人播: 4, 有人播但人不多: 4 };

/** Sort entries ({ verdict, tile }) inside a group by advice, viewers or the recent change. */
export function sortEntries(entries, sort, region) {
  const value = entry => entry.tiles[region]?.raw ?? -1;
  const change = entry => entry.tiles[region]?.change ?? -Infinity;
  return [...entries].sort((a, b) => {
    if (sort === 'change') return change(b) - change(a) || value(b) - value(a);
    if (sort === 'viewers') return value(b) - value(a);
    const strength = entry => STRENGTH[entry.verdicts[region].label] ?? 5;
    return strength(a) - strength(b) || value(b) - value(a);
  });
}

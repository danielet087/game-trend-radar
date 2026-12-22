import { compactCount, formatCount as fmt } from './number-format.js';

// The words of 開台選題 and 適不適合你開: labels, their four families, and
// the sentence behind each code of channel-fit.js. No rule and no threshold
// belongs here (the owner, 2026-12-22: 網頁只寫理由和結果).

export const REGIONS = Object.freeze(['global', 'zh']);
export const REGION_NAMES = Object.freeze({ global: '全球', zh: '中文區' });
/** Every label from the best on: the order of the list's groups and of which region a card goes by. */
export const LABELS = Object.freeze({ hot: '值得開', trial: '值得試播', horse: '黑馬候選', watch: '先觀察', shift: '換時段', pre: '提前試玩',
  crowded: '太擠', cooled: '已退燒', skip: '先不用排', unknown: '還不能判斷' });
export const LABEL_ORDER = Object.freeze(Object.keys(LABELS));
export const FAMILIES = Object.freeze([['可以開', ['hot', 'trial', 'horse']], ['等等看', ['watch', 'shift']], ['還沒上市', ['pre']],
  ['先不要', ['crowded', 'cooled', 'skip']]]);
const NOT_NOW = new Set([...FAMILIES.at(-1)[1], 'unknown']);

/** The region a card goes by: the better label's, and 全球 when both are 先不要 (中文區 when 全球 cannot be judged). `view` is both, global or zh. */
export function leadRegion(labels, view = 'both') {
  if (view !== 'both') return view;
  if (NOT_NOW.has(labels.global) && NOT_NOW.has(labels.zh)) return labels.global === 'unknown' ? 'zh' : 'global';
  return LABEL_ORDER.indexOf(labels.zh) < LABEL_ORDER.indexOf(labels.global) ? 'zh' : 'global';
}
/** The group a card is listed in ('none' without hourly records). */
export const listedGroup = (labels, view = 'both') => labels[leadRegion(labels, view)];

const partOfDay = hour => hour <= 5 ? '凌晨' : hour <= 10 ? '早上' : hour <= 12 ? '中午' : hour <= 17 ? '下午' : '晚上';
/** 晚上 9 點後 */
export const afterText = hour => `${partOfDay(hour)} ${hour % 12 || 12} 點後`;
const place = ahead => Number.isFinite(ahead) ? `你大約排第 ${fmt(ahead + 1)}` : null;

const PULSE = { new: '再看幾個小時', nobody: '還沒人播', carried: '一兩台在撐', up: '人數上升中', flat: '人數持平', down: '人數下滑中' };
const WORDS = {
  clear: '有人看，也排得到前面', behind: '有人看，但前面比較擠', thin: '排得到前面，但看的人不多', few_channels: '有人看，但只靠幾台在撐',
  horse_burning: '上市一週後，看的人比首日還多', horse_late: '首日人不多，後來衝起來了', horse: '第 3 天看的人沒有比首日少',
  crowded: '很多人看，但前面的台太多', small: '整天看的人都不多', prelaunch: '還沒上市，上市後再看',
  new: '剛開始記錄，滿一天後再看', gap: '最近幾天缺資料',
  zh_one_night: '有人看，但多半在同一台', zh_one_late: '晚上才有人看，而且多半在同一台', one: '今晚剛熱起來，但多半在同一台', few: '今晚剛熱起來，有幾台在播',
  once: '只熱了一晚，再看今晚', cooling: '之前有人看，昨晚變少了', week_nobody: '剛上市，中文區還沒人播', week_lately: '剛上市，中文區最近沒人播',
  week_few: '剛上市，中文區有人播，但人不多', cooled: '最近幾晚沒什麼人看', zh_none: '最近沒有中文台開，看不出來',
  faded: '只熱過一晚，之後沒什麼人看', sporadic: '有中文台開，但看的人不多', low: '有中文台開，但看的人不多',
};

/**
 * The line beside a label, from [label, reason, more] (channel-fit.js):
 * `ahead` is how many channels are ahead in the slot, `early` whether early
 * play stands in for the launch.
 */
export function fitText([label, reason, more], { ahead = null, early = false } = {}) {
  const at = place(ahead);
  // Short: the label says 換時段, and the tile how the slot is now (the owner, 2026-12-22: 這兩個字有點多了 可以精簡一下).
  if (label === 'shift') return `${afterText(more)}${reason === 'one_stream' ? '比較好' : '比較多人'}`;
  switch (reason) {
    case 'clear': return at ? `有人看，${at}` : WORDS.clear;
    case 'behind': return at ? `有人看，但${at}` : WORDS.behind;
    case 'crowded': return at ? `很多人看，但${at}` : WORDS.crowded;
    case 'fresh': return early ? '剛開放提前玩，先試一場' : '剛上市，先試一場';
    case 'launch_day': return `${early ? '剛開放提前玩' : '剛上市'}，${PULSE[more] ?? PULSE.new}`;
    case 'one_stream': return label === 'trial' ? '有人看，但多半在同一台' : '看的人多半在同一台';
    case 'quiet': return label === 'watch' ? '看的人不多' : '這段沒什麼人看';
    default: return WORDS[reason] ?? '';
  }
}

const HEADLINES = { hot: '你的時段適合開', trial: '可以先試一場', horse: '可以趁早試播', watch: '先觀察', pre: '上市後再看', shift: '換個時段比較好',
  crowded: '開了很難被看到', cooled: '先別排', skip: '先別排', unknown: '還不能判斷' };
/** The game page's conclusion for a region. */
export const fitHeadline = (label, region) => `${region === 'zh' ? '中文區' : ''}${HEADLINES[label] ?? ''}`;

const people = value => { const text = compactCount(value); return `${text}${text.endsWith('萬') ? '' : ' '}人`; };
/** How the viewers spread over the channels, from the biggest channel's share; empty when it is not known. */
export const spreadText = share => !Number.isFinite(share) ? '' : share < 0.4 ? '觀眾分散' : share < 0.6 ? '近半在同一台' : '多半在同一台';
const shortDate = date => date.slice(5).replace('-', '/');

/** 「14 台有人看」, in 中文區 「昨晚 2 台有人看」; empty for none. */
export function watchedText({ night, count }) {
  if (!count) return '';
  const when = !night ? '' : night === 'last' ? '昨晚 ' : night === 'tonight' ? '今晚 ' : `${shortDate(night)} 晚上 `;
  return `${when}${fmt(count)} 台有人看`;
}

/** 比前 3 天: { text, direction } of a slot's viewers (stream-slot-model.js slotView). */
export function slotTrend({ viewers, previous }) {
  if (!Number.isFinite(viewers) || !Number.isFinite(previous)) return { text: '還不能比較', direction: null };
  const delta = viewers - previous, counted = Math.min(viewers, previous) < 100;
  const flat = counted ? Math.round(Math.abs(delta)) < 3 : Math.abs(delta / previous) * 100 < 5;
  if (flat) return { text: '持平', direction: 'flat' };
  const word = delta > 0 ? '多' : '少', amount = Math.abs(delta);
  return { text: `${delta > 0 ? '↑' : '↓'} ${counted ? `${word} ${people(amount)}` : `比前 3 天${word} ${fmt(Math.round(amount / previous * 100))}%`}`,
    direction: delta > 0 ? 'up' : 'down' };
}

export const CHECK_TITLES = Object.freeze({ seen: '有人看', place: '排得到', spread: '不靠一兩台', lasting: '撐得住' });
const lastingWords = { nights: '最近幾晚都有人看', once: '只熱了一晚', cooling: '昨晚變少了', cooled: '最近幾晚沒什麼人看了', faded: '只熱過一晚', one: '今晚剛熱起來', few: '今晚剛熱起來',
  small: '整天看的人都不多' };

/** One of the four things (channel-fit.js fitChecks) in words. `trend` is slotTrend's. */
export function checkText(check, trend) {
  switch (check.key) {
    case 'seen': {
      if (check.code === 'quiet') return check.viewers < 1 ? '這段沒什麼人看' : `這段只有約 ${people(check.viewers)}`;
      return `約 ${people(check.viewers)}在看${{ thin: '，人不多', one_stream: '，但多半在同一台' }[check.code] ?? ''}`;
    }
    case 'place': return place(check.ahead);
    case 'spread':
      if (check.code === 'few_channels') return `只有 ${fmt(Math.round(check.channels))} 台在播`;
      return [watchedText(check.watched), spreadText(check.share)].filter(Boolean).join('，') || '看不出來';
    default: {
      if (check.code === 'young') return `剛上市${check.age > 0 ? ` ${check.age} 天` : ''}，還看不出來`;
      if (check.code !== 'days') return lastingWords[check.code] ?? '看的人不多';
      const lead = check.seen === check.days ? `最近 ${check.days} 天都有人看` : `${check.days} 天有 ${check.seen} 天有人看`;
      const way = trend.direction === 'up' ? '還在變多' : trend.direction === 'flat' ? '跟前幾天差不多' : trend.direction === 'down' ? trend.text.replace(/^↓ /, '') : '';
      return [lead, way].filter(Boolean).join('，');
    }
  }
}

/** One line beside a group's title. */
export const GROUP_SUMMARY = Object.freeze({
  both: { hot: '你的時段有人看、你排得到前面，也不是靠一兩台撐', trial: '條件差一點，先試一場看看', horse: '首日不起眼，後來看的人沒有變少',
    watch: '還看不出來，再看一兩天', pre: '還沒正式上市，已經有人在播', shift: '你的時段沒什麼人看，別的時段比較多人',
    crowded: '很多人看，但比你大的台太多，開了很難被看到', cooled: '以前紅過，你的時段現在沒什麼人看了', skip: '你的時段沒什麼人看，或多半在同一台',
    unknown: '剛開始記錄或最近缺資料，滿一天後再看', none: '只有現在的觀眾，不列入建議' },
  zh: { hot: '晚上有熱度，不只一台有人看，你的時段也排得到前面', trial: '有人看，但多半在同一台或前面比較擠；或今晚剛熱起來',
    watch: '只熱了一晚、只有一台在撐、剛變少，或剛上市還沒什麼人播', shift: '這款晚上有人看，但你的時段沒有',
    crowded: '很多人看，但前面的台太多，你不容易被看到', cooled: '之前有熱度，最近幾晚都沒什麼人看', skip: '最近沒有中文台開，或看的人不多' },
});
export const groupSummary = (group, view) => (view === 'zh' ? GROUP_SUMMARY.zh[group] : null) ?? GROUP_SUMMARY.both[group] ?? '';
/** The lines of a group's ⓘ: the same words, with 中文區's own beside them. */
export const groupInfo = group => [GROUP_SUMMARY.zh[group] ? `兩區一起看、只看全球：${GROUP_SUMMARY.both[group]}。` : `${GROUP_SUMMARY.both[group]}。`,
  GROUP_SUMMARY.zh[group] ? `只看中文區：${GROUP_SUMMARY.zh[group]}。` : ''];

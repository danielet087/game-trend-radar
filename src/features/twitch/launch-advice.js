import { fmt } from './presentation.js';
import { dayOf } from './series.js';
import { shortDate } from './verdict-words.js';
import { EARLY_RULES as E, FORECAST_RULES as F, LAUNCH_RULES as R, START_RULES as S } from './launch-model.js';

const percent = value => `${Math.round(value * 100)}%`;
const times = value => `${fmt(Math.round(value * 10) / 10)} 倍`;

// Where the days start, in one sentence shared by every launch rule.
export const START_RULE_TEXT = `從上市時間起每 24 小時算一天（主機版比 Steam 早能玩的，從最早能玩的平台算，例如 PS5 的 00:00）；`
  + `上市前就已經有上市後首 24 小時中位數四分之一以上（至少 ${fmt(S.floor)} 人）的觀眾、`
  + '而且一路播到上市的（例如豪華版提前玩），從那時候起算；零星的搶先直播不算。';

// The launch-day call, in one paragraph shared by both pages.
export const EARLY_RULE_TEXT = '上市頭 24 小時（Steam 或 PS5 豪華版可以提前玩的，從最早開放那一小時起，正式上市那天再判斷一次），'
  + `從第一個小時起用到目前為止每小時的中位數提早判斷：${fmt(E.pass.viewers)} 人以上而且 ${fmt(E.pass.channels)} 台以上在播，`
  + `標「首日大概過關」；${fmt(E.hot.viewers)} 人以上而且 ${fmt(E.hot.channels)} 台以上，標「首日熱門」（算值得開）；`
  + `滿 ${E.failHours} 小時還不到 ${fmt(E.fail.viewers)} 人，標「先不用排」。剛上市的人數常常是一兩個大實況主帶起來的，所以也看台數。`
  + `2026 年 10～12 月 111 次上市逐小時重播：說首日會過 ${fmt(R.firstDay)} 人的 55 次對 51 次，說熱門的 11 次對 10 次`
  + `（錯的那次首日 2,915 人），說不到 ${fmt(R.firstDay)} 人的 38 次全對。`
  // Before the call, where the launch day stands (the owner, 2026-12-01 21:39).
  + '還判斷不出來時，標籤寫上市後的走勢：這一小時跟上一小時比，差兩成以內（或 20 人以內）是「人數持平」，多了是「人數上升中」，少了是「人數下滑中」；'
  + `人多但不到 ${fmt(E.pass.channels)} 台在播是「一兩台在撐」，只有一小時紀錄是「剛上市」，都沒人看是「還沒人播」。中文區上市第一天還沒有熱度時也這樣寫。`;

export const LAUNCH_RULE_TEXT = `小遊戲（全球每日觀眾中位數沒到過 ${fmt(R.popular)} 人）用全球觀眾判斷，${START_RULE_TEXT}`
  + `首 24 小時有 ${fmt(R.firstDay)} 人、最近一天有 ${fmt(R.trialDay)} 人以上才標「值得試播」，否則「先不用排」。`
  + `上市第 3 天（48～72 小時）不低於首日、最近一天也不低於首日，標「黑馬候選」；一週後仍是首日 ${R.burning} 倍以上，標「延燒中」。`
  + `首日不到 ${fmt(R.firstDay)} 人的，之後有一整天到 ${fmt(R.firstDay)} 人、而且是首日 ${R.lateStart} 倍以上，也照這兩條看黑馬（2026-12-06 起）。`
  + '2026 年 10～11 月 54 款小遊戲回測：兩關都過的 24 款，19 款接下來一週還有 100 人在看；其他 30 款只有 2 款。'
  + EARLY_RULE_TEXT;

// 同期 (the owner, 2026-12-01 17:40; it was 同齡): launches compared on the same day after their start.
export const PEER_RULE_TEXT = `上市第 3～21 天、首 24 小時有 ${fmt(R.firstDay)} 人以上的遊戲，最近一天跟同期遊戲比（全球觀眾，每 24 小時算一天，起算方式同上）：`
  + '剩下的觀眾比例比四分之三的同期遊戲多，標「比同期撐得久」；比四分之三的同期遊戲少，標「掉得比同期快」。'
  + '2026 年 10～11 月 60 款回測：標「撐得久」的，5 天後 96% 仍高於同期遊戲的中位數；標「掉得快」的只有 2%。';

// 「12/04 Steam 也開賣後變多」: the platform a 黑馬 label rose with (launch-model.js laterPlatform), if any.
const openedText = ({ opened }) => opened ? `${shortDate(dayOf(opened.at))} ${opened.platform} 也開賣後變多` : '';

// 「164→341」: the channels on the first day and on the third, whole ones (a day's middle can fall between two counts).
function channelsText({ channels }) {
  const [before, after] = channels ?? [];
  return Number.isFinite(before) && Number.isFinite(after) ? `${fmt(Math.round(before))}→${fmt(Math.round(after))}` : '';
}

/** Dark-horse line for the game page; `region` other than global marks the numbers as global. */
export function launchFlagText(flag, region = 'global') {
  if (!flag) return null;
  const opened = flag.opened ? `${openedText(flag)}。` : '';
  const scope = region === 'global' ? '' : '（全球觀眾）';
  // A first day under the bar that took off later says how low it started.
  const low = flag.late && Number.isFinite(flag.first) ? `首日只有 ${fmt(flag.first)} 人，` : '';
  if (flag.kind === 'burning') return `延燒中${scope}：${low}上市第 ${flag.day + 1} 天仍是首日的 ${times(flag.ratio)}。${opened}`;
  const streams = channelsText(flag), channels = streams && `開台數 ${streams}。`;
  // Shown before the third day is over (launch-model.js settledHorse): the numbers are that day's so far.
  if (flag.settled) return `黑馬候選${scope}：${low}上市第 3 天（48～72 小時）還沒過完，到目前是首日的 ${times(flag.ratio)}，已經確定不會比首日少；一般新作這時已經少很多。${channels}${opened}`;
  return `黑馬候選${scope}：${low}上市第 3 天（48～72 小時）是首日的 ${times(flag.ratio)}，一般新作這時已經少很多。${channels}${opened}`;
}

// The share of the first day as a percentage, or as times when it grew.
const shareOf = ratio => ratio >= 1 ? `的 ${times(ratio)}` : ratio > 0 && ratio < 0.005 ? '的不到 1%' : `的 ${percent(ratio)}`;

/** Same-age (同期) label and reason for the planning list. */
export function launchPeerShort(peer) {
  if (!peer || peer.verdict === 'typical') return null;
  return { label: peer.verdict === 'outlasting' ? '比同期撐得久' : '掉得比同期快',
    text: `第 ${peer.day + 1} 天是首日${shareOf(peer.ratio)} · 同期一般 ${percent(peer.typical)}` };
}

/** Dark-horse label for the planning list, and why in at most two lines: the platform it rose with, then the numbers. */
export function launchFlagShort(flag) {
  if (!flag) return null;
  const streams = channelsText(flag);
  const [label, numbers] = flag.kind === 'burning' ? ['延燒中', `第 ${flag.day + 1} 天是首日 ${times(flag.ratio)}`]
    : ['黑馬候選', `第 3 天${flag.settled ? '到目前' : ''}是首日 ${times(flag.ratio)}${streams && `，開台 ${streams}`}`];
  return { label, lines: [openedText(flag), numbers].filter(Boolean) };
}

/** The method behind the forecast, with how the published backtest did. */
export function forecastRuleText(forecast) {
  const parts = [`上市後預估：${START_RULE_TEXT}首 24 小時中位數不到 ${fmt(F.floor)} 人的不預估。`
    + `上市滿 24 小時用首 24 小時、滿 48 小時改用首 48 小時，乘上過去新作「第 7～9 天」跟同一段時間的比例。`
    + `只拿同一段時間人數跟這款最接近的一半新作（至少 ${fmt(F.neighbours)} 款）來比，小遊戲跟小遊戲比、大遊戲跟大遊戲比`
    + `（小遊戲到第 7～9 天可能一個人都沒有，大遊戲不會）。第 13～15 天的做法一樣，只跟已經看得到第 13～15 天的新作比。`
    + `寫的是這些新作照各自比例算出來的中間值，比例每天用已經看得到結果的新作重算。`];
  const test = forecast?.backtest;
  if (test?.launches) {
    parts.push(`回測（每款只用比它早、已經知道結果的新作）：首 ${forecast.checkpoint} 小時版 ${fmt(test.launches)} 款，`
      + `實際跟預估差距的中位數 ${test.median_miss.toFixed(1)} 倍，落在中間八成範圍內的 ${Math.round(test.within_range * 100)}%。`);
  }
  return parts.join('');
}

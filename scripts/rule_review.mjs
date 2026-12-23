// The monthly review of the launch and heat rules: the same checks as the
// backtest scripts, rerun on the latest data and set beside what each rule was
// validated on (11-25), so a rule that drifts shows up on the scheduler page.
// The site never changes a threshold by itself: 要注意 means look at it again
// with scripts/backtest_launch_advice.mjs or backtest_heat_signals.mjs.
//
// usage: node scripts/rule_review.mjs DATA_DIR OUT_JSON [GENERATED_AT]
//   DATA_DIR is laid out like the site's ./data/ (twitch_series, catalog.json,
//   store_facts.json, nintendo_upcoming.json, twitch-launch-curves.json). The publisher of the radar
//   insights runs it with the first projection of each Taiwan month.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EARLY_RULES, LAUNCH_RULES, PEER_CURVE } from '../src/features/twitch/launch-model.js';
import { readLaunches } from './launch_sample.mjs';
import { channelFitOutcome, chineseOutcome, cooldownOutcome, darkHorseLaunches, darkHorseOutcome, earlyOutcome, firstWeekOutcome, prelaunchOutcome, releaseDayOutcome,
  ruleOutcome, sameAgeCurve, sameAgeOutcome, smallLaunches, trialRule } from './rule_checks.mjs';

// When a rule needs another look, and how many cases it takes to say so.
export const REVIEW_RULES = Object.freeze({
  trial: { min: 10, held: 0.65, restHeld: 0.15 },
  darkHorse: { min: 3, caught: 0.75 },
  darkHorseRight: { min: 10, right: 0.5 },
  cooldown: { min: 20, back: 0.3 },
  sameAge: { min: 50, outlasting: 0.8, fading: 0.15 },
  curve: { min: 30, drift: 0.3, days: [2, 6, 13] },
  forecast: { min: 30, within: 0.55, likely: 5, hit: 0.7 },
  early: { min: 10, pass: 0.9, sure: 0.95 },
  prelaunch: { min: 8, hot: 0.8 },
  chinese: { min: 30, hot: 0.75 },
  firstWeek: { min: 20 },
  releaseDay: { min: 10, right: 0.9 },
  channelFit: { min: 30, games: 10, right: 0.85 },
});

// What each rule was validated on (11-25, with each launch's start as #122 counts it).
export const BASELINES = Object.freeze({
  trial: '11-25：標出 24 款，19 款（79%）接下來一週還有 100 人；沒標出的 30 款裡 2 款有。',
  darkHorse: '11-25：看滿兩週的 78 款裡 7 款黑馬，首日 300 人以上的 4 款全部標出（共標出 9 款）。',
  darkHorseRight: '12-23：標了 14 款，9 款（64%）真的是黑馬；其中 2 款是另一個平台開賣那天衝起來的，也算對。',
  peakCooldown: '11-25：涵蓋 102 款、判定 98 次，19 次（19%）一週內又回到高峰的 25% 以上。',
  thresholdCooldown: '11-25：涵蓋 52 款、判定 48 次，7 次（15%）一週內又回到 3,000 人。',
  sameAge: '11-25：標「撐得久」的 214 個遊戲日 96% 仍高於同期；標「掉得快」的 147 個只有 2%。',
  curve: '網站的同期曲線是 11-25 用 88 款算的：第 3 天一般剩 34%、第 7 天 16%、第 14 天 8%。',
  forecast: '11-25：回測 47 款，差距中位數 2.7 倍，64% 落在八成範圍內；說「還有 1,000 人」機率過半的 7 款，6 款真的有。',
  early: '12-02：從第一個小時起判斷（原本滿 3 小時），重播 111 次上市，說首日會過 300 人的 55 次對 51 次，說熱門的 11 次對 10 次（錯的那次首日 2,915 人），說不到 300 人的 38 次全對；7 次到 24 小時還看不出來。',
  prelaunch: '11-30：上市前 3 天有追蹤的 27 次上市，說「值得試播」的 10 款首日全部到每天 3,000 人（8 款一週後還有 1,000 人）；其他有人播的 12 款，3 款到。',
  chinese: '12-02：重播 11-17～12-01 的 15 晚，中午問的值得開 83 次、當晚有熱度 68 次（82%），22:30 問的 92 次對 77 次（84%）；改之前中午 144 次對 78 次（54%）。',
  firstWeek: '12-03：重播 11-17～11-30 每天 12:30，改標先觀察的 29 次，3 晚內中文區有一小時過 100 人 10 次（34%）；上市一週內、全球先不用排或已退燒的 108 次裡 15 次（14%）；上市一週後全球值得播、中文區先不用排的 18 次裡 1 次。',
  releaseDay: '12-22：Steam 283 款量到開賣時間，270 款（95%）日期對，不對的都是提早不到 3 小時、剛好跨過午夜；NS、NS2 從 12-23 開始量。',
  channelFit: '12-23：重播 12-01～12-21，中午 130 次對 121 次（93%），晚上 94 次對 84 次（89%），合起來 224 次對 205 次（92%），22 款。標籤是看 12-01～12-15 的資料訂的，之後 6 天也是 93%。',
});

const pct = (part, whole) => whole ? `${Math.round(part / whole * 100)}%` : '—';
const status = (enough, drifted) => !enough ? 'few' : drifted ? 'watch' : 'ok';

/** The checks, each with its status and a one-line Chinese summary, from the computed outcomes. */
export function reviewChecks({ trial, dark, cooldown, sameAge, curve, forecast, early, prelaunch, chinese, firstWeek, releaseDay, channelFit }) {
  const R = REVIEW_RULES, checks = [];
  checks.push({ id: 'trial', title: '小遊戲試播標準',
    rule: `首 24 小時 ${LAUNCH_RULES.firstDay} 人以上、最近一天還有 ${LAUNCH_RULES.trialDay} 人以上 → 值得試播（回測看上市第 3 天）`,
    status: status(trial.flagged >= R.trial.min, trial.held / trial.flagged < R.trial.held
      || (trial.rest >= R.trial.min && trial.restHeld / trial.rest > R.trial.restHeld)),
    summary: `標出 ${trial.flagged} 款，${trial.held} 款（${pct(trial.held, trial.flagged)}）接下來一週還有 100 人；沒標出的 ${trial.rest} 款裡 ${trial.restHeld} 款有。`,
    baseline: BASELINES.trial,
    advice: '標出的遊戲一週後還有 100 人的比例掉到 65% 以下，或沒標出的有超過 15% 還有 100 人時，試播門檻要重算。' });
  checks.push({ id: 'dark_horse', title: '黑馬候選：有沒有漏標',
    rule: `首日 ${LAUNCH_RULES.firstDay} 人以上、上市第 3 天不低於首日 → 黑馬候選`,
    status: status(dark.eligible >= R.darkHorse.min, dark.caught / dark.eligible < R.darkHorse.caught),
    summary: `看滿兩週的 ${dark.watched} 款裡 ${dark.dark} 款黑馬（後來衝到首日 2 倍），首日 ${LAUNCH_RULES.firstDay} 人以上的 ${dark.eligible} 款標出 ${dark.caught} 款；共標出 ${dark.flagged} 款。`
      + (dark.late ? `首日不到 ${LAUNCH_RULES.firstDay} 人、後來衝起來的（2026-12-06 起）另列：黑馬 ${dark.late.eligible} 款標出 ${dark.late.caught} 款，共標出 ${dark.late.flagged} 款。` : ''),
    baseline: BASELINES.darkHorse,
    advice: '首日 300 人以上的黑馬有超過四分之一沒標出時，第 3 天的條件要重看。' });
  checks.push({ id: 'dark_horse_right', title: '黑馬候選：標對幾成',
    rule: '標了黑馬候選（含首日人少、後來才標的）→ 上市兩週內真的衝成黑馬；因為新平台開賣才衝起來的也算對',
    status: status(dark.labels.said >= R.darkHorseRight.min, dark.labels.right / dark.labels.said <= R.darkHorseRight.right),
    summary: `看滿兩週的標了 ${dark.labels.said} 款，${dark.labels.right} 款（${pct(dark.labels.right, dark.labels.said)}）真的是黑馬。`,
    baseline: BASELINES.darkHorseRight,
    advice: '標的有一半以上不是黑馬時，黑馬候選的條件要重看。' });
  for (const [id, key, title, rule, back] of [
    ['peak_cooldown', 'peak', '退燒：跟自己高峰比', '高峰到過 300 人後，連續 3 天低於高峰的 25% → 已退燒', '又回到高峰的 25% 以上'],
    ['threshold_cooldown', 'threshold', '退燒：跟熱門線比', '到過每天 3,000 人後，連續 3 天低於 3,000 人 → 已退燒', '又回到 3,000 人']]) {
    const { covered, calls } = cooldown.rules[key], returned = calls.filter(call => call.back7).length;
    checks.push({ id, title, rule,
      status: status(calls.length >= R.cooldown.min, returned / calls.length > R.cooldown.back),
      summary: `涵蓋 ${covered} 款、判定 ${calls.length} 次，${returned} 次（${pct(returned, calls.length)}）一週內${back}。`,
      baseline: BASELINES[key === 'peak' ? 'peakCooldown' : 'thresholdCooldown'],
      advice: '判定退燒後一週內又回來的超過 30% 時，退燒條件要放寬。' });
  }
  const holding = sameAge.outcome.outlasting ?? { labels: 0, above: 0 }, fading = sameAge.outcome.fading ?? { labels: 0, above: 0 };
  checks.push({ id: 'same_age', title: '跟同期比', rule: '最近一天剩首日的比例，比四分之三的同期遊戲多 → 比同期撐得久；比四分之三少 → 掉得比同期快',
    status: status(holding.labels >= R.sameAge.min && fading.labels >= R.sameAge.min,
      holding.above / holding.labels < R.sameAge.outlasting || fading.above / fading.labels > R.sameAge.fading),
    summary: `標「撐得久」的 ${holding.labels} 個遊戲日，5 天後 ${pct(holding.above, holding.labels)} 仍高於同期中位數；標「掉得快」的 ${fading.labels} 個只有 ${pct(fading.above, fading.labels)}。`,
    baseline: BASELINES.sameAge,
    advice: '「撐得久」5 天後還高於同期的不到八成，或「掉得快」超過 15% 時，同期比較要重看。' });
  const days = R.curve.days.filter(k => curve.curve[k] && PEER_CURVE[k]);
  const moved = days.filter(k => Math.abs(curve.curve[k][1] - PEER_CURVE[k][1]) / PEER_CURVE[k][1] > R.curve.drift);
  checks.push({ id: 'same_age_curve', title: '同期曲線', rule: '網站用的「上市第 N 天一般剩首日幾成」',
    status: status(curve.sample >= R.curve.min && days.length > 0, moved.length > 0),
    summary: `用 ${curve.sample} 款重算：` + days.map(k => `第 ${k + 1} 天一般剩 ${pct(curve.curve[k][1], 1)}（網站用 ${pct(PEER_CURVE[k][1], 1)}）`).join('、') + '。',
    baseline: BASELINES.curve,
    advice: '任一天跟網站用的差超過三成時，把 backtest_heat_signals.mjs 印出的新曲線換進 PEER_CURVE。' });
  const test = forecast?.backtest?.['48'], likely = test?.thresholds?.['1000'], third = forecast?.backtest?.['72'];
  checks.push({ id: 'forecast', title: '上市後預估（首 48 小時版）', rule: '第 7～9 天預估的八成範圍與「還有 1,000 人」的機率',
    status: status(test?.launches >= R.forecast.min, test?.within_range < R.forecast.within
      || (likely?.likely >= R.forecast.likely && likely.likely_reached / likely.likely < R.forecast.hit)),
    summary: test ? `回測 ${test.launches} 款：差距中位數 ${test.median_miss.toFixed(1)} 倍，${pct(test.within_range, 1)} 落在八成範圍內；`
      + `說「還有 1,000 人」機率過半的 ${likely?.likely ?? 0} 款，${likely?.likely_reached ?? 0} 款真的有。`
      + (third?.launches ? `第 3 天版回測 ${third.launches} 款：差距中位數 ${third.median_miss.toFixed(1)} 倍，${pct(third.within_range, 1)} 落在八成範圍內。` : '')
      : '還沒有預估的回測。',
    baseline: BASELINES.forecast,
    advice: '落在八成範圍內的不到 55%，或「還有 1,000 人」說中的不到七成時，預估方法要重看。' });
  const E = EARLY_RULES, rate = side => side.said ? side.right / side.said : 1;
  checks.push({ id: 'early_call', title: '上市當天提早判斷',
    rule: `上市頭 24 小時，到目前為止每小時的中位數：滿 ${E.minHours} 小時、${E.pass.viewers} 人以上且 ${E.pass.channels} 台以上 → 首日大概過關；`
      + `${E.hot.viewers.toLocaleString('en')} 人以上且 ${E.hot.channels} 台以上 → 首日熱門；滿 ${E.failHours} 小時不到 ${E.fail.viewers} 人 → 先不用排`,
    status: early ? status(early.pass.said >= R.early.min, rate(early.pass) < R.early.pass
      || (early.hot.said >= R.early.min && rate(early.hot) < R.early.sure) || (early.fail.said >= R.early.min && rate(early.fail) < R.early.sure)) : 'few',
    summary: early ? `重播 ${early.launches} 次上市：說首日會過 300 人 ${early.pass.said} 次、對 ${early.pass.right} 次；說熱門 ${early.hot.said} 次、對 ${early.hot.right} 次；`
      + `說不到 300 人 ${early.fail.said} 次、對 ${early.fail.right} 次；${early.open} 次到 24 小時還看不出來。` : '還沒有提早判斷的重播。',
    baseline: BASELINES.early,
    advice: '說會過關的對不到九成，或說熱門、說不到 300 人的對不到九成五時，提早判斷的門檻要重算。' });
  const plan = prelaunch?.plan, wait = prelaunch?.wait;
  checks.push({ id: 'prelaunch', title: '提前試玩：值得試播',
    rule: `上市前 3 天有一小時 ${E.pass.viewers} 人以上、${E.pass.channels} 台以上（很多台在播）→ 值得試播；其他有人播的 → 先觀察`,
    status: prelaunch ? status(plan.said >= R.prelaunch.min, plan.hot / plan.said < R.prelaunch.hot) : 'few',
    summary: prelaunch ? `上市前 3 天有追蹤的 ${prelaunch.followed} 次上市：說「值得試播」的 ${plan.said} 款，${plan.hot} 款首日到每天 3,000 人`
      + `（${plan.lasting} 款一週後還有 1,000 人）；其他有人播的 ${wait.said} 款，${wait.hot} 款到。` : '還沒有上市前有追蹤的上市。',
    baseline: BASELINES.prelaunch,
    advice: '說「值得試播」的首日到每天 3,000 人不到八成時，提前試玩的門檻要重看。' });
  // 中文區's nights (stream-heat-model.js chineseNight), asked at noon and at 22:30.
  const noon = chinese?.noon?.said?.['值得開'], evening = chinese?.evening?.said?.['值得開'];
  const share = side => side?.said ? `${side.said} 次、當晚有熱度 ${side.right} 次（${pct(side.right, side.said)}）` : '0 次';
  checks.push({ id: 'chinese_night', title: '中文區：值得開',
    rule: '中文區一晚（早上 8 點到隔天 8 點）4 小時過 100 人算有熱度；連兩晚有熱度，或一晚有 2 小時 15 台以上、最大一台不到 8 成（很多台）才值得開；上市或提前玩開放後 24 小時內，一小時過 100 人就判斷',
    status: noon ? status(noon.said >= R.chinese.min, noon.right / noon.said < R.chinese.hot) : 'few',
    summary: chinese ? `重播 ${chinese.noon.from}～${chinese.noon.to} 的 ${chinese.noon.nights} 晚：中午問的值得開 ${share(noon)}，22:30 問的 ${share(evening)}；`
      + `有熱度的 ${chinese.noon.hotNights} 晚裡，中午沒標值得開或值得試播的 ${chinese.noon.missed} 晚。` : '還沒有中文區的重播。',
    baseline: BASELINES.chinese,
    advice: '中午說值得開的晚上，真的有熱度不到七成五時，中文區的規則要重看。' });
  // 中文區's first week (trend-verdict.js FIRST_WEEK): 先觀察 should find a Chinese audience more often than the cases left 先不用排.
  const reach = side => side.said ? side.reached / side.said : 0, week = firstWeek;
  checks.push({ id: 'chinese_first_week', title: '中文區：上市一週內先觀察',
    rule: '上市（或提前玩開放）起 7 天內，全球值得開、值得試播、黑馬候選（或上市當天先觀察），中文區照晚上的規則是先不用排 → 中文區改標先觀察',
    status: week ? status(week.rule.said >= R.firstWeek.min && week.control.said >= R.firstWeek.min, reach(week.rule) <= reach(week.control)) : 'few',
    summary: week ? `重播 ${week.from}～${week.to} 每天 12:30：改標先觀察的 ${week.rule.said} 次，3 晚內中文區有一小時過 100 人 ${week.rule.reached} 次`
      + `（${pct(week.rule.reached, week.rule.said)}）；上市一週內、全球先不用排或已退燒的 ${week.control.said} 次裡 ${week.control.reached} 次`
      + `（${pct(week.control.reached, week.control.said)}）。` : '還沒有上市一週內的重播。',
    baseline: BASELINES.firstWeek,
    advice: '改標先觀察的，3 晚內有一小時過 100 人的比例不比全球不值得播的高時，這條要重看（縮短天數，或改回先不用排）。' });
  // Each side on its own: hundreds of Steam games must not hide a wrong Nintendo rule.
  const sides = releaseDay ? [releaseDay.nintendo, releaseDay.steam].filter(side => side.measured >= R.releaseDay.min) : [];
  const right = side => `${side.measured} 款、日期對 ${side.right} 款（${pct(side.right, side.measured)}）`;
  checks.push({ id: 'release_day', title: '上市時間準不準',
    rule: '商店說得出真正開賣時間的版本，開賣那天（台灣日期）跟網站寫的是同一天',
    status: status(sides.length > 0, sides.some(side => side.right / side.measured < R.releaseDay.right)),
    summary: releaseDay ? `NS、NS2 量到 ${right(releaseDay.nintendo)}；Steam 量到 ${right(releaseDay.steam)}。` : '還沒有量到開賣時間的版本。',
    baseline: BASELINES.releaseDay,
    advice: 'NS、NS2 或 Steam 任一邊的日期對不到九成時，看主機後端 08:30 回條的 nintendo_launch_times，找是哪一條上市時間規則不準。' });
  // Both slots together: the evening alone has too few games to tell a drift from chance.
  const { noon: day, evening: night, games: labelled } = channelFit, both = { said: day.said + night.said, right: day.right + night.right };
  const suited = side => `${side.said} 次、真的適合 ${side.right} 次（${pct(side.right, side.said)}）`;
  checks.push({ id: 'channel_fit', title: '值得開：照我的台',
    rule: '全球照「我的台」標值得開 → 當天那一段真的適合：扣掉最大一台還有夠多人看，排在前面的台不多',
    status: status(both.said >= R.channelFit.min && labelled >= R.channelFit.games, both.right / both.said < R.channelFit.right),
    summary: `重播 ${channelFit.from}～${channelFit.to} 每天 10:30、預設的我的台：中午標值得開 ${suited(day)}，晚上 ${suited(night)}；合起來 ${suited(both)}，共 ${labelled} 款。`,
    baseline: BASELINES.channelFit,
    advice: '標值得開的，當天那一段真的適合的不到八成五時，照我的台的規則要重看。' });
  return checks;
}

/** The review of the data in `dir`, as published in data/rule_review.json. */
export function ruleReview(dir, generatedAt) {
  const { games, launches: all } = readLaunches(dir);
  const launches = all.filter(l => l.value(0) !== null);
  const index = JSON.parse(readFileSync(join(dir, 'twitch_series/index.json'), 'utf8'));
  const optional = name => existsSync(join(dir, name)) ? JSON.parse(readFileSync(join(dir, name), 'utf8')) : null;
  const forecast = optional('twitch-launch-curves.json')?.forecast ?? null;
  const checks = reviewChecks({
    trial: ruleOutcome(smallLaunches(launches), trialRule),
    dark: darkHorseOutcome(darkHorseLaunches(launches)),
    cooldown: cooldownOutcome(games),
    sameAge: sameAgeOutcome(all),
    curve: sameAgeCurve(all),
    forecast,
    early: earlyOutcome(all),
    prelaunch: prelaunchOutcome(all),
    chinese: { noon: chineseOutcome(games, { clocks: [4.5] }), evening: chineseOutcome(games, { clocks: [14.5] }) },
    firstWeek: firstWeekOutcome(games, { launches: all }),
    releaseDay: releaseDayOutcome({ catalog: optional('catalog.json'), facts: optional('store_facts.json'), consoles: optional('nintendo_upcoming.json') },
      Date.parse(generatedAt)),
    channelFit: channelFitOutcome(games),
  });
  return { schema_version: 1, generated_at: generatedAt, data_through: index.generated_at ?? null,
    launches: launches.length, attention: checks.filter(check => check.status === 'watch').length, checks };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [dir, out, at] = process.argv.slice(2);
  if (!dir || !out) {
    console.error('usage: node scripts/rule_review.mjs DATA_DIR OUT_JSON [GENERATED_AT]');
    process.exit(2);
  }
  const generatedAt = at ?? new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  writeFileSync(out, JSON.stringify(ruleReview(dir, generatedAt), null, 1) + '\n');
}

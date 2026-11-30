import { RadarStorage } from '../../data/storage.ts';
import { RadarData } from '../../domain/index.mjs';
import { readSaved } from '../../shared/state/favorites.ts';
import { storeFacts } from '../detail/store.js';
import { archiveGames, selectArchive } from './archive-model.js';
import { createTwitchArchive } from './archive.js';
import { forRegion, regionOf } from './audience-region.js';
import { steamStoreLinks } from './identity.js';
import { canonicalID, HOUR } from './metrics.js';
import { audienceNote, node, pendingLegacyMeasurement } from './presentation.js';
import { PLANNING_SORTS, dateStart, dayOf, detailHref, fullSeriesRows, heatPath, validChunk, validHeatChunk, validIndex } from './series.js';
import { streamHeatDate, streamHeatThrough, STREAM_HEAT_DAYS, STREAM_HEAT_FLOORS } from './stream-heat-model.js';
import { CHINESE_DAILY_HEAT_HITS, PEAK_COOLDOWN, cooldownThreshold } from './cooldown-model.js';
import { matches, select } from './selection.js';
import { latestHistorySnapshot } from './history.js';
import { readCurrentTwitchSnapshot, readPublishedJSON } from './load.js';
import { normalize } from './snapshot.js';
import { publicCatalog } from './model.js';
import { EARLY_RULES, steamAppOf } from './launch-model.js';
import { LAUNCH_RULE_TEXT, PEER_RULE_TEXT } from './launch-advice.js';
import { formatCount as fmt } from './number-format.js';
import { bindInfoNotes, infoHeading } from './info-notes.js';
import { GROUP_ORDER, VERDICT_GROUPS, combineVerdicts, compactCount, launchMeta, shortDate, sortEntries, sparkPoints } from './trend-verdict.js';
import { VIEWER_CHOICES, slotLabel, slotOf } from './stream-slot-model.js';
import { channelKey, onMyChannelChange, readMyChannel, saveMyChannel } from './my-channel.js';
import { TOP_PLACES, channelRanks, compareMine, mineKey, placeKind, placeNote, placeText } from './plan-ranks.js';
import { planGame } from './plan-game.js';
import { PRE_RULES, PRE_TAGS, earlyPlayNote, earlyPlayText, prereleaseMeta, prereleaseTags, upcomingLaunch } from './plan-prerelease.js';
import { PLAN_TAGS, largestShare } from './plan-tags.js';
import { dailyChanges } from './plan-changes.js';
import { bigLaunches } from './big-launches.js';

const REGIONS = ['global', 'zh'];
const REGION_NAMES = { global: '全球', zh: '中文區' };
const SORTS = PLANNING_SORTS;
// The current hour's sorts order games as the old observation list did.
const NOW_SORTS = { now: 'viewers', streamers: 'streamers', median: 'median' };
const SOURCES = ['signals', 'twitch_new', 'steam_recent', 'igdb', 'all'];
// Games followed before their Steam release are tracked, so these sources
// hold them (in 上市前就有人在播 only).
const UPCOMING_SOURCES = new Set(['signals', 'all']);
// Every group is listed, in this order; none of them folds away.
const LIST_ORDER = ['pre', 'hot', 'trial', 'horse', 'cooled', 'skip', 'unknown', 'none'];
const CHIP_GROUPS = ['pre', ...GROUP_ORDER];
const GROUP_TITLES = { pre: '上市前就有人在播', ...VERDICT_GROUPS, unknown: '還不能判斷', none: '沒有每小時紀錄' };
const PRE_VERDICT = Object.freeze({ group: 'pre', label: '上市前有人播' });
const CONCURRENCY = 6;
// A group shows its first cards; the rest open with a button.
const GROUP_PREVIEW = 6;
// 比昨天 folded today: the date it was folded, so it opens again tomorrow.
const CHANGES_FOLDED_KEY = 'game-trend-radar:plan-changes:folded';
const CHANGES_PREVIEW = 3;
const TARGET_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="3"></circle></svg>';
const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const updatedAt = value => Number.isFinite(Date.parse(value)) ? clock.format(new Date(value)).replace(/\s+/, ' ') : '';
const amount = value => value == null ? '—' : fmt(value);
const hh = hour => `${String(hour).padStart(2, '0')}:00`;
const hot = fmt(cooldownThreshold('global')), zhLine = fmt(cooldownThreshold('zh')), hours = CHINESE_DAILY_HEAT_HITS;
const pass = EARLY_RULES.pass;
const GROUP_INFO = {
  pre: [`還沒上市（Steam 或 IGDB 的上市日還沒到；搶先體驗的遊戲算到搶先體驗開始），最近 3 天有一個小時至少 ${fmt(PRE_RULES.minViewers)} 人在看：試玩版、搶先體驗、高級版提前玩或媒體試玩。上市後移到下面的組，照首日人氣判斷。`,
    `很多台在播：最多人的那小時有 ${fmt(pass.viewers)} 人以上、${pass.channels} 台以上；多半是一兩台在播：${fmt(pass.viewers)} 人以上但不到 ${pass.channels} 台，跟上市當天的判斷一樣。中文區也有人播：中文台最近 3 天有一個小時到 ${PRE_RULES.zhViewers} 人。`,
    '可以先玩：Steam 商店的「提前玩」（Advance Access），買指定版本能在上市前先玩；主機版沒有這項。'],
  hot: [`全球：每天 ${hot} 人以上，還沒退燒。`, `中文區：一天裡至少 ${hours} 個小時有 ${zhLine} 人以上在看。`],
  trial: [`小遊戲（每天沒到過 ${hot} 人）看全球觀眾：首 24 小時 300 人以上、最近一天還有 200 人以上。`,
    '還沒滿 3 天的新遊戲先放這裡，等第 3 天再確認。'],
  horse: ['小遊戲上市第 3 天（48～72 小時）不比首日少、最近一天也不比首日少；一週後還是首日的 2 倍以上叫「延燒中」。'],
  cooled: [`到過每天 ${hot} 人後，連續 3 天低於 ${hot} 人；或高峰到過 ${fmt(PEAK_COOLDOWN.minPeak)} 人後，連續 3 天低於自己高峰的 ${Math.round(PEAK_COOLDOWN.share * 100)}%。`,
    `中文區的熱門線是「一天裡有 ${hours} 個小時 ${zhLine} 人以上」。`],
  skip: ['小遊戲首 24 小時不到 300 人，或最近一天不到 200 人。', `中文區：最近一天不到 ${hours} 個小時過 ${zhLine} 人。`],
  unknown: ['剛開始記錄，或最近缺資料，還沒有一個完整的日子可以判斷。', '滿一天後就會分到上面的組。'],
  none: ['這次快照裡有觀眾、但沒有每小時紀錄的類別：只看得到現在的人數，不列入建議。'],
};
// One line beside a group's title: the rule of the region the list is
// grouped by (the Chinese verdicts have no 值得試播 or 黑馬候選).
const GROUP_SUMMARY = {
  pre: { global: '還沒上市，最近 3 天已經有人實況：試玩版、搶先體驗、高級版提前玩或媒體試玩' },
  hot: { global: `到過全球每天 ${hot} 人，還沒退燒`, zh: `中文區有過一天 ${hours} 個小時 ${zhLine} 人以上，還沒退燒` },
  trial: { global: '小遊戲首日 300 人、最近一天 200 人以上；未滿 3 天的新遊戲也在這' },
  horse: { global: '小遊戲第 3 天和最近一天都不比首日少' },
  cooled: { global: `連續 3 天低於每天 ${hot} 人，或低於自己高峰的 ${Math.round(PEAK_COOLDOWN.share * 100)}%`,
    zh: `熱過之後，連續 3 天沒有 ${hours} 個小時 ${zhLine} 人以上` },
  skip: { global: '小遊戲首日不到 300 人，或最近一天不到 200 人', zh: `中文區最近一天不到 ${hours} 個小時過 ${zhLine} 人` },
  unknown: { global: '剛開始記錄或最近缺資料，滿一天後再看' },
  none: { global: '只有現在的觀眾，不列入建議' },
};
// 比昨天's words after the names, by line kind.
const VERDICT_KINDS = new Set(['hot', 'back', 'horse', 'burning', 'trial', 'waiting', 'cooling', 'cooled', 'skip']);

async function read(path, validate, force) {
  const result = await RadarStorage.readJSONResult(path, validate, { force, allowStale: false });
  if (!result.data) throw new Error('觀測資料暫時無法讀取');
  return result.data;
}

// The closing view holds only the day's last usable hour; the raw day file
// stays the fallback.
async function readClosingSnapshot(date) {
  const end = dateStart(date) + 24 * HOUR - 1;
  try {
    const latest = latestHistorySnapshot(await readPublishedJSON(`./data/twitch_history_close/${date}.json`, true), end);
    if (latest) return latest;
  } catch { /* An unreadable view never hides the raw day file. */ }
  return latestHistorySnapshot(await readPublishedJSON(`./data/twitch_history/${date}.json`, true), end);
}

async function readHistoricalPlanningSnapshot(date) {
  const [latest, catalog] = await Promise.all([
    readClosingSnapshot(date),
    readPublishedJSON('./data/catalog.json', true).catch(() => null),
  ]);
  if (!latest) return null;
  const snapshot = normalize({ ...latest, schema_version: 2, candidate_games: latest.games });
  // The current catalog only resolves links to game pages.
  return { ...snapshot, public_catalog: publicCatalog(catalog) };
}

// The tracked games of yesterday's list as it closed, for 比昨天; null when
// that day has no published snapshot.
async function readYesterdayList(date) {
  try {
    const latest = await readClosingSnapshot(date);
    if (!latest) return null;
    const games = normalize({ ...latest, schema_version: 2, candidate_games: latest.games }).games.filter(game => matches(game, 'signals'));
    return new Map(games.map(game => [game.game_id, game]));
  } catch { return null; }
}

function savedIds() {
  try { return readSaved(); } catch { return new Set(); }
}

// A game is saved by its Steam AppID or its IGDB ID (shared/state/favorites.ts).
function isSavedGame(game, saved) {
  if (!saved.size) return false;
  if (steamStoreLinks(game).some(link => saved.has(Number(link.steam_appid)))) return true;
  const igdb = canonicalID(game.igdb_id);
  return Boolean(igdb && saved.has(`igdb:${igdb}`));
}

// Without storage 比昨天 folds for this visit only.
let foldedFallback = null;
function foldedToday(date) {
  try { return localStorage.getItem(CHANGES_FOLDED_KEY) === date; } catch { return foldedFallback === date; }
}
function setFolded(date, folded) {
  foldedFallback = folded ? date : null;
  try { if (folded) localStorage.setItem(CHANGES_FOLDED_KEY, date); else localStorage.removeItem(CHANGES_FOLDED_KEY); } catch { /* Kept for this visit. */ }
}

function initials(name) {
  const text = String(name || '').trim();
  if (/^[㐀-鿿]/.test(text)) return text[0];
  return text.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0].toUpperCase()).join('') || '?';
}

function cover(game) {
  if (game.box_art_url) {
    const image = node('img', 'tw-plan-cover');
    image.src = game.box_art_url; image.alt = ''; image.width = 44; image.height = 58;
    image.loading = 'lazy'; image.decoding = 'async';
    return image;
  }
  const box = node('div', 'tw-plan-cover', initials(game.game_name));
  box.setAttribute('aria-hidden', 'true');
  return box;
}

function chip(verdict, label = verdict.label, className = '') {
  const element = node('span', `tw-verdict-chip ${className}`.trim(), label);
  element.dataset.group = verdict.group;
  return element;
}

function tag(label, tone) {
  const element = node('span', 'tw-plan-tag', label);
  if (tone) element.dataset.tone = tone;
  return element;
}

function tile(region, value) {
  const box = node('div', 'tw-plan-tile');
  box.dataset.region = region;
  if (value?.per === '每小時') box.dataset.per = 'hour';
  // Each tile names its region and period itself; there are no column heads.
  box.append(node('span', 'tw-plan-tile-label', `${REGION_NAMES[region]}・${value?.per ?? '每天'}`), node('strong', '', value?.value ?? '—'));
  const trend = node('span', 'tw-plan-trend', value?.trend ?? '');
  if (value?.direction) trend.dataset.direction = value.direction;
  box.append(trend);
  if (value?.spark) {
    // Stretched to the tile's box; the stroke keeps its width (CSS).
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 120 32'); svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true'); svg.classList.add('tw-spark');
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('points', value.spark);
    svg.append(line); box.append(svg);
  }
  return box;
}

// A 上市前 card's tiles: the busiest hour of the last three days in each
// region, with each hour of them drawn beside it.
function preTile(region, activity) {
  if (region === 'global') return { per: '最近 3 天最高', value: compactCount(activity.peak.viewers),
    trend: `那小時 ${fmt(activity.peak.channels)} 台在播`, spark: sparkPoints(activity.values.global) };
  const { viewers, channels } = activity.zh;
  return { per: '最近 3 天最高', value: compactCount(viewers), trend: viewers ? `最多 ${fmt(channels)} 台` : '還沒人播',
    spark: sparkPoints(activity.values.zh, cooldownThreshold('zh')) };
}

export function initStreamPlanningPage() {
  const $ = id => document.getElementById(id);
  const events = new AbortController(), { signal } = events;
  const status = $('streamPlanStatus'), results = $('streamTrendResults'), dateInput = $('streamDate');
  const search = $('gameSearch'), sortSelect = $('gameSort'), regionSelect = $('audienceRegion');
  const sourceButtons = [...document.querySelectorAll('#planSources [data-source]')];
  const refresh = $('streamRefresh'), filters = $('planFilters'), filterToggle = $('planFilterToggle');
  const archiveBox = $('streamArchiveMatches'), archiveMatches = $('streamGameMatches'), archiveAll = $('streamArchiveAll');
  const changesBox = $('planChanges');
  let source = null, snapshot = null, request = 0, selectedDate = null, searchTimer, frame = 0;
  let entries = [], loaded = null, data = null, group = 'all', done = 0, sourceKey = 'signals', sourceCounts = null;
  let view = 'current', started = false, channel = readMyChannel(), changes = null, facts = null;
  const expanded = new Set();
  bindInfoNotes($('streamPlanning'), signal);
  // The history archive (formerly a tab of Twitch 新作觀測) is the second tab.
  const archive = createTwitchArchive({ $, signal, onIndex: count => { $('archiveCount').textContent = fmt(count); } });

  function getSnapshot(date, today, force) {
    if (!force && snapshot?.date === date) return snapshot.promise;
    const promise = date === today ? readCurrentTwitchSnapshot() : readHistoricalPlanningSnapshot(date);
    const current = { date, promise };
    snapshot = current;
    promise.catch(() => { if (snapshot === current) snapshot = null; });
    return promise;
  }

  $('streamTrendRule').textContent = `比較前後各 ${STREAM_HEAT_DAYS} 個已結束日。最近一天和近 ${STREAM_HEAT_DAYS} 日裡至少 2 天，`
    + `比前 ${STREAM_HEAT_DAYS} 日高 1.5 倍以上（且有全球 ${fmt(STREAM_HEAT_FLOORS.global)} 人或中文區 ${fmt(STREAM_HEAT_FLOORS.zh)} 人），標示「回到高檔」：熱度回來了，但不代表還會繼續漲。`
    + `近 ${STREAM_HEAT_DAYS} 日的跌幅只列數字、不標示：新遊戲本來就會一直掉，跌了也不代表之後掉得更多。`;
  $('streamDailyRule').textContent = `中文區一天裡有 ${hours} 個小時達 ${zhLine} 人為「有熱度」，1–${hours - 1} 個小時為「零星有熱度」，0 個小時為「熱度偏低」。缺資料可能改變是否達到 ${hours} 個小時時，先不判斷。`;
  $('streamGlobalRule').textContent = `全球用每天每小時觀眾的中間值，熱門線 ${hot} 人；`
    + `高峰到過 ${fmt(PEAK_COOLDOWN.minPeak)} 人的遊戲，連續 ${PEAK_COOLDOWN.confirmDays} 個完整日低於自己高峰的 ${Math.round(PEAK_COOLDOWN.share * 100)}%，也算已退燒。`
    + `中文區每天的數字取一天裡第 ${hours} 多人的那一小時。每天至少要有 12 個小時的紀錄才算數。`;
  $('streamLaunchRule').textContent = LAUNCH_RULE_TEXT;
  $('streamPeerRule').textContent = PEER_RULE_TEXT;

  // 我的台: the setting every card's place uses, shared with the game page.
  const channelBox = $('planChannel'), channelToggle = $('planChannelToggle');
  const channelViewers = $('planChannelViewers'), channelStart = $('planChannelStart'), channelEnd = $('planChannelEnd');
  const options = (select, values, label) => select.replaceChildren(...values.map(value => {
    const option = node('option', '', label(value));
    option.value = String(value);
    return option;
  }));
  options(channelViewers, VIEWER_CHOICES, value => `${value} 人`);
  options(channelStart, Array.from({ length: 24 }, (_, i) => i), hh);
  options(channelEnd, Array.from({ length: 24 }, (_, i) => i + 1), hh);
  function showChannel() {
    channelViewers.value = String(channel.viewers);
    channelStart.value = String(channel.start); channelEnd.value = String(channel.end);
    $('planChannelSummary').textContent = `平常 ${fmt(channel.viewers)} 人・${slotLabel(channel)}`;
  }
  function setChannel(next) {
    if (channelKey(next) === channelKey(channel)) return;
    channel = next;
    showChannel();
    schedule();
  }
  showChannel();
  for (const select of [channelViewers, channelStart, channelEnd]) select.addEventListener('change', () => {
    const slot = slotOf(channelStart.value, channelEnd.value);
    setChannel(saveMyChannel({ viewers: Number(channelViewers.value), start: slot.start, end: slot.end }));
  }, { signal });
  onMyChannelChange(setChannel, signal);
  channelToggle.addEventListener('click', () => {
    const open = channelToggle.getAttribute('aria-expanded') !== 'true';
    channelToggle.setAttribute('aria-expanded', String(open));
    channelBox.classList.toggle('is-open', open);
  }, { signal });

  function heatHref(id, date, record) {
    const back = new URLSearchParams(location.search);
    back.set('view', 'streamer');
    const url = new URL(detailHref(id, back), location.href);
    url.searchParams.set('region', regionSelect.value);
    const start = dateStart(date);
    if (Date.parse(record?.first_hour) < start + 24 * HOUR && Date.parse(record?.last_hour) >= start) {
      url.searchParams.set('range', 'custom');
      url.searchParams.set('start', date);
      url.searchParams.set('end', date);
    }
    return url.href;
  }

  function saveURL() {
    const url = new URL(location.href);
    for (const [key, value, fallback] of [['q', search.value.trim(), ''], ['state', sourceKey, 'signals'],
      ['sort', sortSelect.value, 'advice'], ['region', regionSelect.value, 'global'], ['group', group, 'all']]) {
      if (value === fallback) url.searchParams.delete(key); else url.searchParams.set(key, value);
    }
    for (const key of ['stream_q', 'stream_limit', 'stream_hour', 'stream_region']) url.searchParams.delete(key);
    if (selectedDate) url.searchParams.set('stream_date', selectedDate); else url.searchParams.delete('stream_date');
    history.replaceState(null, '', url);
  }

  // The snapshot's hour, for the region the list is grouped by: viewers,
  // channels, the median of the qualifying channels (and how many) and,
  // from half up, the biggest channel's share. A past date shows that day's
  // last snapshot (當時). A 上市前 card says when nobody streams.
  function nowLine(game, region, { quiet = false } = {}) {
    const line = node('span', 'tw-plan-now');
    const label = data && data.date !== dayOf(Date.now()) ? '當時' : '現在';
    if (pendingLegacyMeasurement(game)) { line.textContent = `${label}：待首次完整量測`; return line; }
    const view = region === 'zh' ? forRegion(game, 'zh') : game;
    if (view.audience_region_status === 'unavailable') { line.textContent = `${label}：未收集中文區`; return line; }
    if (quiet && game.observation_status !== 'retained' && !(view.viewer_count > 0)) { line.textContent = `${label}沒有人播`; return line; }
    const audience = view.filtered_audience ?? {}, median = audience.median_viewer_count;
    const qualified = audience.status === 'complete' && audience.eligible_streamer_count ? `${amount(audience.eligible_streamer_count)} 台` : audienceNote(audience);
    const strong = value => node('strong', '', amount(value));
    line.append(`${game.observation_status === 'retained' ? `上次觀測 ${updatedAt(game.observation_at)}` : label} `, strong(view.viewer_count),
      ' 人看・', strong(view.streamer_count), ' 台在播・每台中位數 ', ...(median == null ? ['—'] : [strong(median), ' 人']), `（${qualified}）`);
    const share = game.observation_status === 'retained' ? null : largestShare(view);
    if (share) line.append('・最大一台占 ', node('strong', '', `${Math.round(share * 100)}%`));
    return line;
  }

  // 你開的話: the card's places for 我的台, cached per setting.
  function ranksOf(entry) {
    if (!entry.chunks || !loaded) return null;
    const key = channelKey(channel);
    entry.ranks ||= {};
    if (!Object.hasOwn(entry.ranks, key)) {
      try { entry.ranks[key] = channelRanks(loaded.index, entry.chunks, entry.game.game_id, entry.asOf, channel); }
      catch { entry.ranks[key] = null; }
    }
    return entry.ranks[key];
  }

  function rankLine(entry) {
    const line = node('div', 'tw-plan-rank');
    line.dataset.channel = channelKey(channel);
    const ranks = ranksOf(entry);
    if (!ranks) { line.hidden = true; return line; }
    const lead = node('span', 'tw-plan-rank-lead', ranks.basis === 'latest' ? '紀錄不到 3 天，先看這一小時' : '你開的話');
    lead.insertAdjacentHTML('afterbegin', TARGET_ICON);
    line.append(lead);
    for (const region of REGIONS) {
      const place = ranks[region];
      if (!place) continue;
      const kind = placeKind(place, channel), box = node('span', 'tw-plan-rank-chip');
      box.dataset.kind = kind;
      box.append(`${REGION_NAMES[region]} `, node('strong', '', placeText(place)), node('span', 'tw-plan-rank-note', `・${placeNote(place, kind, ranks.basis)}`));
      line.append(box);
    }
    return line;
  }

  function links(entry) {
    const box = node('div', 'tw-plan-links');
    const profile = profileLink(entry);
    if (profile) box.append(profile);
    if (entry.href) {
      const analysis = node('a', 'tw-plan-action tw-plan-action-main', '詳細分析 →');
      analysis.href = entry.href;
      analysis.setAttribute('aria-label', `詳細分析（${entry.game.game_name}）`);
      box.append(analysis);
    }
    return box;
  }

  function buildCard(entry, region) {
    const { game } = entry, combined = combineVerdicts(entry.verdicts, region), main = combined.main;
    const card = node('article', 'tw-plan-card');
    card.dataset.game = game.game_id; card.dataset.group = main.group; card.dataset.split = String(combined.split);
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name'), titleRow = node('div', 'tw-plan-title-row');
    titleRow.append(node('h3', '', game.game_name));
    titleRow.append(combined.split ? node('span', 'tw-split-chip', '兩區不同') : chip(main, main.label, 'tw-chip-inline'));
    name.append(titleRow);
    if (entry.meta) name.append(node('span', 'tw-plan-meta', entry.meta));
    name.append(nowLine(game, region), rankLine(entry));
    head.append(cover(game), name);
    // The conclusion only: the verdict and its tags. Why, and the numbers
    // behind the tags, are on the game page (詳細分析).
    const advice = node('div', 'tw-plan-advice');
    if (combined.split) {
      // The region names beside the two chips say the regions differ.
      for (const key of [region, REGIONS.find(other => other !== region)]) {
        const verdict = entry.verdicts[key], row = node('div', 'tw-plan-region');
        row.dataset.region = key;
        row.append(node('span', 'tw-plan-region-name', REGION_NAMES[key]), chip(verdict));
        advice.append(row);
      }
    } else advice.append(chip(main, main.label, 'tw-chip-advice'));
    const tags = [...entry.tags.map(label => tag(label)), ...entry.flags.map(key => tag(PLAN_TAGS[key], key === 'gap' ? 'open' : 'warn')),
      ...(entry.plan?.event ? [tag(`${entry.plan.event.name} 上市那幾天`, 'event')] : [])];
    if (tags.length) {
      const box = node('div', 'tw-plan-tags');
      box.append(...tags);
      advice.append(box);
    // On a phone that chip sits beside the title, so nothing else here leaves the row out.
    } else if (!combined.split) card.dataset.advice = 'chip';
    card.append(head, advice, tile('global', entry.tiles.global), tile('zh', entry.tiles.zh), links(entry));
    return card;
  }

  // Steam Advance Access of a game before its launch, from data/store_facts.json.
  const namesOf = entry => [entry.game.game_name, entry.game.twitch_name, entry.record?.display_name, entry.record?.name,
    ...(entry.record?.aliases ?? []), ...(entry.game.steam_matches ?? []).flatMap(match => [match.display_name, match.name, match.name_en])].filter(Boolean);
  function accessOf(entry) {
    if (!facts?.document) return null;
    const appid = steamAppOf(entry.record) ?? steamStoreLinks(entry.game)[0]?.steam_appid;
    return appid ? storeFacts(facts.document, appid)?.advanceAccess ?? null : null;
  }
  function launchAtOf(entry) {
    const anchor = entry.plan?.launch?.anchor?.startAt, launch = upcomingLaunch(entry.record);
    return Number.isFinite(anchor) ? anchor : launch ? dateStart(launch.date) : NaN;
  }

  function buildPreCard(entry, region) {
    const { game } = entry, activity = entry.plan.pre;
    const card = node('article', 'tw-plan-card tw-plan-pre');
    card.dataset.game = game.game_id; card.dataset.group = 'pre';
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name'), titleRow = node('div', 'tw-plan-title-row');
    titleRow.append(node('h3', '', game.game_name), chip(PRE_VERDICT, PRE_VERDICT.label, 'tw-chip-inline'));
    name.append(titleRow);
    const meta = prereleaseMeta(entry.record, entry.date);
    if (meta) name.append(node('span', 'tw-plan-meta', meta));
    const early = earlyPlayText(accessOf(entry), namesOf(entry), launchAtOf(entry), entry.asOf);
    if (early) name.append(node('span', 'tw-plan-early', early));
    name.append(nowLine(game, region, { quiet: true }));
    head.append(cover(game), name);
    const advice = node('div', 'tw-plan-advice');
    advice.append(chip(PRE_VERDICT, PRE_VERDICT.label, 'tw-chip-advice'));
    // A game already popular before its launch keeps that verdict beside it (有熱度, 開始降溫).
    const popular = entry.verdicts.global.group === 'hot' ? entry.verdicts.global : null;
    if (popular) advice.append(chip(popular));
    const tags = prereleaseTags(activity);
    if (tags.length) {
      const box = node('div', 'tw-plan-tags');
      box.append(...tags.map(key => tag(PRE_TAGS[key], key === 'narrow' ? 'warn' : 'open')));
      advice.append(box);
    } else if (!popular) card.dataset.advice = 'chip';
    card.append(head, advice, tile('global', preTile('global', activity)), tile('zh', preTile('zh', activity)), links(entry));
    return card;
  }

  function cardFor(entry, region) {
    entry.cards ||= {};
    if (!entry.cards[region]) entry.cards[region] = entry.plan?.pre ? buildPreCard(entry, region) : buildCard(entry, region);
    const card = entry.cards[region];
    // The game page opens on the list's region now, and its back link
    // returns to the list as it is now.
    const analysis = card.querySelector('.tw-plan-action-main');
    if (analysis) analysis.href = heatHref(entry.game.game_id, entry.date, entry.record);
    // The places follow 我的台.
    const rank = card.querySelector('.tw-plan-rank');
    if (rank && rank.dataset.channel !== channelKey(channel)) rank.replaceWith(rankLine(entry));
    return card;
  }

  function plainRow(entry, region) {
    const row = node('article', 'tw-plan-card tw-plan-plain');
    row.dataset.game = entry.game.game_id; row.dataset.group = entry.state;
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name');
    name.append(node('h3', '', entry.game.game_name), node('span', 'tw-plan-meta', entry.state === 'loading' ? '判斷中…' : entry.message ?? ''),
      nowLine(entry.game, region));
    head.append(cover(entry.game), name);
    row.append(head);
    const profile = profileLink(entry);
    if (profile) {
      const box = node('div', 'tw-plan-links');
      box.append(profile);
      row.append(box);
    }
    return row;
  }

  // 上市前就有人在播's note: games nobody streams yet whose Steam edition plays before the launch.
  function earlyNote() {
    if (!facts?.document || search.value.trim()) return null;
    const items = entries.filter(entry => entry.plan && !entry.plan.pre && entry.plan.launch.stage === 'prelaunch').flatMap(entry => {
      const access = accessOf(entry), launch = upcomingLaunch(entry.record), launchAt = launchAtOf(entry);
      if (!access || !launch || !(access.startsAt < launchAt) || !(entry.asOf < launchAt)) return [];
      return [{ at: access.startsAt, text: earlyPlayNote(entry.game.game_name, access, namesOf(entry), launch) }];
    }).sort((a, b) => a.at - b.at);
    if (!items.length) return null;
    const note = node('p', 'tw-plan-group-note');
    note.append(node('strong', '', '還沒人播、但買高級版能先玩：'), `${items.map(item => item.text).join('；')}。資料來自 Steam 商店的「提前玩」（Advance Access），主機版沒有這項。`);
    return note;
  }

  function groupSection(key, list, region, sort) {
    const section = node('section', 'tw-plan-group');
    section.dataset.group = key;
    const title = GROUP_TITLES[key];
    const { wrap, heading, button } = infoHeading('h2', title, { id: `group-${key}-info`, label: `${title}的標準`,
      lines: GROUP_INFO[key], className: 'tw-plan-group-head' });
    // How many, and the rule in one line; the ⓘ note has all of it.
    wrap.insertBefore(node('span', 'tw-plan-count', `${fmt(list.length)} 款`), button);
    const summary = GROUP_SUMMARY[key]?.[region] ?? GROUP_SUMMARY[key]?.global;
    const mine = sort === 'mine' && !['pre', 'none'].includes(key) ? `・你排得進前 ${TOP_PLACES} 名的排前面` : '';
    if (summary) wrap.append(node('span', 'tw-plan-group-rule', `${summary}${mine}`));
    section.setAttribute('aria-labelledby', heading.id);
    const open = expanded.has(key) || group !== 'all', shown = open ? list : list.slice(0, GROUP_PREVIEW);
    section.append(wrap, ...shown.map(entry => key === 'none' ? plainRow(entry, region) : cardFor(entry, region)));
    const note = key === 'pre' ? earlyNote() : null;
    if (note) section.append(note);
    if (shown.length < list.length) {
      const more = node('button', 'tw-plan-show', `再看 ${list.length - shown.length} 款${title} ↓`);
      more.type = 'button';
      more.addEventListener('click', () => { expanded.add(key); render(); });
      section.append(more);
    }
    return section;
  }

  function visibleIds() {
    if (!data) return new Set();
    const ids = select(data.games, { query: search.value, filter: sourceKey, sort: 'viewers' }).map(game => game.game_id);
    if (UPCOMING_SOURCES.has(sourceKey)) ids.push(...select(data.upcoming, { query: search.value, filter: 'all', sort: 'viewers' }).map(game => game.game_id));
    return new Set(ids);
  }

  // Search matches in the history archive that the list does not show, and
  // the way to all of them in the archive tab.
  function renderArchive(shown) {
    const term = search.value.trim();
    if (!term || !loaded) { archiveBox.hidden = true; archiveMatches.replaceChildren(); return; }
    const found = selectArchive(loaded.games, { query: term, filter: 'all', sort: 'recent' });
    const games = found.filter(game => !shown.has(game.id)).slice(0, 6);
    archiveBox.hidden = !games.length;
    archiveMatches.replaceChildren(...games.map(game => {
      const link = node('a', 'tw-plan-match');
      link.href = heatHref(game.id);
      link.append(node('strong', '', game.displayName), node('span', '', game.status === 'ended' ? '回看歷史判定 →' : '查看詳細分析 →'));
      return link;
    }));
    const url = new URL(location.href);
    url.search = new URLSearchParams({ view: 'archive', archive_region: 'global', q: term }).toString();
    archiveAll.href = url.pathname + url.search;
    archiveAll.textContent = `在歷史資料庫看全部 ${fmt(found.length)} 款 →`;
  }

  // The current hour's order, as the old observation list sorted it.
  function nowRanks(shown, sort, region) {
    const games = shown.map(entry => region === 'zh' ? forRegion(entry.game, 'zh') : entry.game);
    return new Map(select(games, { filter: 'all', sort: NOW_SORTS[sort] }).map((game, i) => [game.game_id, i]));
  }

  // 我開的話排得前面, ties in the advice order.
  function mineSort(list, region) {
    const position = new Map(sortEntries(list, 'advice', region).map((entry, i) => [entry, i]));
    const keys = new Map(list.map(entry => [entry, mineKey(ranksOf(entry), region, channel)]));
    return [...list].sort((a, b) => compareMine(keys.get(a), keys.get(b)) || position.get(a) - position.get(b));
  }

  // Where an entry is listed: a group, 判斷中 while loading, or nowhere (a
  // game before its release that nobody streams).
  function bucketOf(entry, region) {
    if (entry.state === 'hidden' || (entry.upcoming && entry.state !== 'ready')) return null;
    if (entry.state === 'loading') return 'loading';
    if (entry.state !== 'ready') return 'none';
    return entry.plan.pre ? 'pre' : combineVerdicts(entry.verdicts, region).main.group;
  }

  function render() {
    frame = 0;
    const region = regionSelect.value, sort = sortSelect.value, ids = visibleIds();
    const buckets = Object.fromEntries([...LIST_ORDER, 'loading'].map(key => [key, []]));
    const shown = [];
    for (const entry of entries) {
      const key = ids.has(entry.game.game_id) ? bucketOf(entry, region) : null;
      if (key) { buckets[key].push(entry); shown.push(entry); }
    }
    const ranks = NOW_SORTS[sort] ? nowRanks(shown, sort, region) : null;
    for (const key of LIST_ORDER) {
      if (ranks) buckets[key] = [...buckets[key]].sort((a, b) => ranks.get(a.game.game_id) - ranks.get(b.game.game_id));
      else if (key === 'pre') buckets[key] = [...buckets[key]].sort((a, b) => b.plan.pre.peak.viewers - a.plan.pre.peak.viewers);
      else if (key === 'none') continue;
      else if (sort === 'mine') buckets[key] = mineSort(buckets[key], region);
      else buckets[key] = sortEntries(buckets[key], sort, region);
    }
    const parts = [];
    if (group === 'all') {
      for (const key of LIST_ORDER) if (buckets[key].length) parts.push(groupSection(key, buckets[key], region, sort));
    } else if (buckets[group].length) parts.push(groupSection(group, buckets[group], region, sort));
    else if (!buckets.loading.length) parts.push(node('p', 'tw-plan-empty', `目前沒有「${GROUP_TITLES[group]}」的遊戲。`));
    if (buckets.loading.length) {
      const box = node('section', 'tw-plan-group tw-plan-loading');
      box.dataset.group = 'loading';
      box.append(node('h2', '', '判斷中'), ...buckets.loading.map(entry => plainRow(entry, region)));
      parts.push(box);
    }
    if (data && !shown.length) parts.push(node('p', 'tw-plan-empty', search.value.trim() ? '找不到遊戲，試試英文名稱或遊戲 ID。' : '這個條件下沒有符合的遊戲。'));
    results.replaceChildren(...parts);
    renderArchive(new Set(shown.map(entry => entry.game.game_id)));
    renderChanges();
    $('planInfoGrouping').textContent = `依現在還值不值得播分組；分組照${REGION_NAMES[region]}的建議，篩選裡可改成照${REGION_NAMES[region === 'zh' ? 'global' : 'zh']}。`;
    const counts = { all: shown.length, ...Object.fromEntries(CHIP_GROUPS.map(key => [key, buckets[key].length])) };
    for (const button of document.querySelectorAll('#verdictFilters [data-group]')) {
      button.setAttribute('aria-pressed', String(button.dataset.group === group));
      const count = button.querySelector('.tw-plan-chip-count');
      if (count) count.textContent = data ? fmt(counts[button.dataset.group] ?? 0) : '';
    }
    // The sources holding the games before their release count the ones listed.
    const early = entries.filter(entry => entry.upcoming && entry.state === 'ready').length;
    for (const button of sourceButtons) {
      button.setAttribute('aria-pressed', String(button.dataset.source === sourceKey));
      const key = button.dataset.source, count = sourceCounts ? (sourceCounts[key] ?? 0) + (UPCOMING_SOURCES.has(key) ? early : 0) : null;
      button.querySelector('.tw-plan-source-count').textContent = count === null ? '' : fmt(count);
    }
    $('planCurrentCount').textContent = data ? fmt(shown.length) : '';
    writeStatus(shown.length);
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };

  function writeStatus(count) {
    if (!data) return;
    const pending = entries.filter(entry => entry.state === 'loading').length;
    const today = dayOf(Date.now()) === data.date;
    const when = today ? `${updatedAt(data.generated_at)} 更新` : `${updatedAt(data.generated_at)} 的觀測`;
    status.textContent = pending ? `${when}・正在判斷 ${fmt(done)}／${fmt(entries.length)} 款…`
      : `${when}・${fmt(count)} 款・趨勢算到 ${shortDate(data.through)}`;
  }

  // Scroll to a card from 比昨天, opening its group and clearing a search or
  // source that hides it.
  function reveal(id) {
    const entry = entries.find(item => item.game.game_id === id);
    if (!entry) return;
    group = 'all';
    if (!visibleIds().has(id)) { search.value = ''; sourceKey = 'signals'; }
    const key = bucketOf(entry, regionSelect.value);
    if (key) expanded.add(key);
    saveURL(); render();
    const card = [...results.querySelectorAll('.tw-plan-card')].find(item => item.dataset.game === id);
    if (!card) return;
    card.tabIndex = -1;
    card.scrollIntoView({ block: 'center' });
    card.focus({ preventScroll: true });
  }
  function revealGroup(key) {
    group = 'all'; saveURL(); render();
    const heading = results.querySelector(`.tw-plan-group[data-group="${key}"] h2`);
    if (!heading) return;
    heading.tabIndex = -1;
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
  }

  // 比昨天: today's verdicts against the list at the end of yesterday.
  function changeText(line) {
    if (VERDICT_KINDS.has(line.kind)) return `：${line.from} → ${line.to}（${REGION_NAMES[line.region]}）`;
    if (line.kind === 'judged' || line.kind === 'launched') return `：${line.from} → ${line.to}`;
    if (line.kind === 'pre') return '：還沒上市，最近 3 天開始有人實況';
    if (line.kind === 'removed') return line.ended ? '：追蹤滿 30 天，歷史資料庫還查得到' : '：不再追蹤，歷史資料庫還查得到';
    return '';
  }
  function changeAction(line) {
    const action = (label, run, extra = '') => {
      const button = node('button', `tw-plan-change-go ${extra}`.trim(), label);
      button.type = 'button';
      button.addEventListener('click', run);
      return button;
    };
    if (line.kind === 'removed') return action('去歷史資料庫', () => switchView('archive'));
    if (line.kind === 'pre') return action('看這組 ↓', () => revealGroup('pre'));
    // The names open the cards too; on a phone this link is left out.
    return line.games.length === 1 ? action('看卡片 ↓', () => reveal(line.games[0].id), 'tw-plan-change-card') : null;
  }
  function changeItem(line) {
    const item = node('li', 'tw-plan-change');
    const badge = node('span', 'tw-plan-change-badge', line.badge);
    badge.dataset.group = line.tone;
    const text = node('span', 'tw-plan-change-text');
    line.games.slice(0, CHANGES_PREVIEW).forEach((game, i) => {
      if (i) text.append('、');
      const name = line.kind === 'removed' ? node('strong', '', game.name) : node('button', 'tw-plan-change-game', game.name);
      if (name.tagName === 'BUTTON') { name.type = 'button'; name.addEventListener('click', () => reveal(game.id)); }
      if (game.saved) { name.prepend(node('span', 'tw-plan-change-saved', '★')); name.title = '已收藏'; }
      text.append(name);
    });
    if (line.games.length > CHANGES_PREVIEW) text.append(` 等 ${fmt(line.games.length)} 款`);
    const what = changeText(line);
    if (what) text.append(node('span', 'tw-plan-change-what', what));
    item.append(badge, text);
    const action = changeAction(line);
    if (action) item.append(action);
    return item;
  }
  function renderChanges() {
    if (!changes || view !== 'current' || data?.date !== changes.date) { changesBox.hidden = true; return; }
    const lines = dailyChanges({ ...changes, region: regionSelect.value });
    // Nothing to compare: no list from yesterday and no game with yesterday's verdicts.
    const known = Boolean(changes.listed.yesterday);
    if (!lines.length && !known && !changes.games.some(game => game.before)) { changesBox.hidden = true; return; }
    const folded = foldedToday(changes.date);
    changesBox.hidden = false;
    changesBox.dataset.folded = String(folded);
    $('planChangesRange').textContent = folded ? `${fmt(lines.length)} 項變化`
      : `趨勢算到 ${shortDate(data.through)}，跟昨天看到的（算到 ${shortDate(dayOf(dateStart(data.through) - 1))}）比`;
    const fold = $('planChangesFold');
    fold.textContent = folded ? '展開' : '收起';
    fold.setAttribute('aria-expanded', String(!folded));
    $('planChangesBody').hidden = folded;
    $('planChangesList').replaceChildren(...(lines.length ? lines.map(changeItem)
      : [node('li', 'tw-plan-change tw-plan-change-none', known ? '跟昨天比，判斷和清單都沒有變化。' : '跟昨天比，判斷都沒有變化。')]));
    const more = $('planChangesMore');
    more.hidden = lines.length <= CHANGES_PREVIEW || changesBox.dataset.all === 'true';
    more.textContent = `看全部 ${fmt(lines.length)} 項 ↓`;
  }
  $('planChangesFold').addEventListener('click', () => {
    if (!changes) return;
    setFolded(changes.date, !foldedToday(changes.date));
    renderChanges();
  }, { signal });
  $('planChangesMore').addEventListener('click', () => { changesBox.dataset.all = 'true'; renderChanges(); }, { signal });

  async function compareWithYesterday(date, yesterday, active) {
    const list = await yesterday;
    if (!active()) return;
    const saved = savedIds();
    const tracked = new Set(data.games.filter(game => matches(game, 'signals')).map(game => game.game_id));
    const listed = entries.filter(entry => entry.upcoming ? entry.state === 'ready' : tracked.has(entry.game.game_id));
    const shownToday = new Set(listed.map(entry => entry.game.game_id));
    changes = {
      date,
      games: listed.map(entry => ({ id: entry.game.game_id, name: entry.game.game_name, saved: isSavedGame(entry.game, saved),
        before: entry.plan?.before ?? null,
        after: entry.plan ? { global: entry.verdicts.global, zh: entry.verdicts.zh, pre: Boolean(entry.plan.pre) } : { global: null, zh: null, pre: false } })),
      listed: { yesterday: list ? new Set(list.keys()) : null, today: tracked },
      removed: list ? [...list.values()].filter(game => !shownToday.has(game.game_id)).map(game => ({ id: game.game_id, name: game.game_name,
        ended: loaded?.index.games[game.game_id]?.tracking_status === 'ended', saved: isSavedGame(game, saved) })) : [],
    };
    renderChanges();
  }

  async function observeGame(entry, archive, date, now, releaseTimes, compare, big) {
    const { game, record } = entry, id = game.game_id;
    if (!archive) return { message: '逐時資料暫時無法讀取' };
    if (!Array.isArray(record?.months) || !record.months.length) return { message: '尚無逐時紀錄' };
    try {
      const chunks = Object.fromEntries(await Promise.all(record.months.map(async month => {
        if (!Object.hasOwn(archive.index.months, month)) throw new Error('觀測月份無法確認');
        const key = `${id}/${month}`;
        if (!archive.chunks.has(key)) {
          // The heat file is about a fifth of the month; the full month stays
          // the fallback while a heat file is missing or from another version.
          const pending = read(heatPath(id, month), value => validHeatChunk(value, id, month), archive.force)
            .catch(() => read(`./data/twitch_series/${key}.json`, value => validChunk(value, id, month), archive.force));
          archive.chunks.set(key, pending);
          pending.catch(() => { if (archive.chunks.get(key) === pending) archive.chunks.delete(key); });
        }
        return [month, await archive.chunks.get(key)];
      })));
      const rows = fullSeriesRows(archive.index, chunks, id);
      const plan = planGame(record, rows, { date, now, releaseTime: releaseTimes.get(steamAppOf(record) ?? ''), compare, bigLaunches: big, gameId: id });
      return { plan, chunks };
    } catch { return { message: '逐時資料暫時無法讀取' }; }
  }

  function profileLink(entry) {
    if (!entry.profileHref) return null;
    const link = node('a', 'tw-plan-action', '遊戲頁');
    link.href = entry.profileHref;
    link.setAttribute('aria-label', `遊戲頁（${entry.game.game_name}）`);
    return link;
  }

  async function load(force = false) {
    const now = Date.now(), today = dayOf(now), date = streamHeatDate(selectedDate, now);
    dateInput.max = today;
    dateInput.value = date;
    saveURL();
    const token = ++request;
    const active = () => token === request && !signal.aborted;
    status.textContent = '正在讀取選題清單…';
    entries = []; data = null; done = 0; sourceCounts = null; changes = null; facts = null;
    delete changesBox.dataset.all;
    changesBox.hidden = true;
    results.replaceChildren();
    results.setAttribute('aria-busy', 'true'); refresh.disabled = true;
    if (!source || force) {
      const pending = read('./data/twitch_series/index.json', validIndex, force)
        .then(index => ({ index, games: archiveGames(index), chunks: new Map(), force }))
        .catch(() => { if (source === pending) source = null; return null; });
      source = pending;
    }
    try {
      const [snapshotData, archive] = await Promise.all([getSnapshot(date, today, force), source]);
      if (!active()) return;
      loaded = archive;
      if (archive) $('archiveCount').textContent = fmt(archive.games.length);
      if (!snapshotData) {
        status.textContent = `${shortDate(date)} 沒有已發布的觀測快照。`;
        renderArchive(new Set());
        return;
      }
      const upcoming = snapshotData.legacy ? [] : snapshotData.upcoming_games ?? [];
      data = { games: snapshotData.games, upcoming, generated_at: snapshotData.generated_at, date, through: streamHeatThrough(date, now) };
      // Each source button says how many games of the snapshot it holds.
      sourceCounts = Object.fromEntries(SOURCES.map(key => [key, snapshotData.legacy ? 0 : snapshotData.games.filter(game => matches(game, key)).length]));
      const games = snapshotData.legacy ? [] : select(snapshotData.games, { filter: 'all', sort: 'viewers' });
      const steamPages = new Map((snapshotData.public_catalog?.games || []).flatMap(raw => {
        const profile = RadarData.normalize(raw, true);
        return profile ? [[String(profile.appid), RadarData.detailURL(profile)]] : [];
      }));
      const releaseTimes = new Map((snapshotData.public_catalog?.games || []).map(raw => [String(raw.appid), raw.release_time_utc]));
      const entryOf = game => {
        const record = archive?.index.games[game.game_id];
        const profileHref = steamStoreLinks(game).map(item => steamPages.get(item.steam_appid)).find(Boolean) ?? null;
        return { game, record, date, state: 'loading', profileHref, consoleId: profileHref ? null : canonicalID(game.igdb_id),
          href: record?.archive_eligible === true && Array.isArray(record.months) && record.months.length ? heatHref(game.game_id, date, record) : null };
      };
      entries = [...games.map(entryOf), ...upcoming.map(game => ({ ...entryOf(game), upcoming: true }))];
      // A game with neither a Steam nor a console page gets the simple game
      // page of its IGDB and Twitch data, once no console page is found.
      const twitchPage = entry => {
        if (entry.profileHref || !entry.record) return false;
        entry.profileHref = `./game.html?twitch=${encodeURIComponent(entry.game.game_id)}`;
        entry.cards = null;
        return true;
      };
      for (const entry of entries) if (!entry.consoleId) twitchPage(entry);
      render();
      const consoles = entries.filter(entry => entry.consoleId);
      if (consoles.length) {
        RadarStorage.loadNintendo({ force, allowStale: false }).then(catalog => {
          if (!active()) return;
          const pages = new Map();
          for (const profile of RadarData.nintendoGames(catalog)) {
            const id = String(profile.igdbId);
            if (!pages.has(id)) pages.set(id, RadarData.detailURL(profile));
          }
          for (const entry of consoles) {
            const href = pages.get(entry.consoleId);
            if (href) { entry.profileHref = href; entry.cards = null; } else twitchPage(entry);
          }
          schedule();
        }).catch(() => {
          // Console profiles are independent of the observation list.
          if (!active()) return;
          if (consoles.map(twitchPage).some(Boolean)) schedule();
        });
      }
      // Steam Advance Access for the games before their release.
      if (upcoming.length) {
        const pending = { document: null };
        facts = pending;
        RadarStorage.loadStoreFacts({ force, allowStale: false }).then(document => {
          if (!active() || facts !== pending || !document) return;
          pending.document = document;
          for (const entry of entries) if (entry.plan?.pre) entry.cards = null;
          schedule();
        }).catch(() => { /* The cards stay without the early-play line. */ });
      }
      // 比昨天 compares today's list with yesterday's as it closed.
      const compare = date === today;
      const yesterday = compare ? readYesterdayList(dayOf(dateStart(date) - 1)) : null;
      // A launch with a million-viewer hour explains a fall around it (big-launches.js).
      const big = archive ? bigLaunches(archive.index) : [];
      // The visible games first, a few at a time.
      const first = visibleIds();
      const order = [...entries].sort((a, b) => Number(first.has(b.game.game_id)) - Number(first.has(a.game.game_id)));
      let next = 0;
      const worker = async () => {
        while (next < order.length && active()) {
          const entry = order[next++];
          const result = await observeGame(entry, archive, date, now, releaseTimes, compare, big);
          if (!active()) return;
          done++;
          if (result.plan) {
            const { plan } = result;
            Object.assign(entry, { state: entry.upcoming && !plan.pre ? 'hidden' : 'ready', plan, chunks: result.chunks, asOf: plan.asOf,
              days: plan.days, launch: plan.launch, verdicts: plan.verdicts, tiles: plan.tiles, tags: plan.tags, flags: plan.flags,
              meta: launchMeta(entry.record, date), ranks: null, cards: null });
          } else Object.assign(entry, { state: entry.upcoming ? 'hidden' : 'none', message: result.message });
          schedule();
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (!active()) return;
      if (frame) cancelAnimationFrame(frame);
      render();
      if (compare) compareWithYesterday(date, yesterday, active);
    } catch {
      if (!active()) return;
      status.textContent = '觀測資料暫時無法讀取。請按重新讀取。';
      results.replaceChildren();
    } finally {
      if (active()) { results.setAttribute('aria-busy', 'false'); refresh.disabled = false; }
    }
  }

  const rerender = () => { saveURL(); render(); };
  dateInput.addEventListener('change', () => {
    const now = Date.now(), date = streamHeatDate(dateInput.value, now);
    selectedDate = date === dayOf(now) ? null : date;
    load();
  }, { signal });
  refresh.addEventListener('click', () => load(true), { signal });
  for (const button of sourceButtons) button.addEventListener('click', () => { sourceKey = button.dataset.source; rerender(); }, { signal });
  regionSelect.addEventListener('change', rerender, { signal });
  sortSelect.addEventListener('change', rerender, { signal });
  search.addEventListener('input', event => {
    clearTimeout(searchTimer);
    if (!event.isComposing) searchTimer = setTimeout(rerender, 140);
  }, { signal });
  search.addEventListener('compositionend', rerender, { signal });
  $('verdictFilters').addEventListener('click', event => {
    const button = event.target.closest('[data-group]');
    if (!button) return;
    group = button.dataset.group;
    rerender();
  }, { signal });
  filterToggle.addEventListener('click', () => {
    const open = filterToggle.getAttribute('aria-expanded') !== 'true';
    filterToggle.setAttribute('aria-expanded', String(open));
    filters.classList.toggle('is-open', open);
  }, { signal });
  // The page's color field (body::before, CSS --plan-wash) ends under the
  // verdict chips, or the archive's tools, wherever the filters wrap; its
  // lower edge curves up toward the sides, hence ÷ 0.88.
  const archiveTools = document.querySelector('.tw-plan-history-tools');
  const fitWash = () => {
    const top = parseFloat(getComputedStyle(document.body, '::before').top);
    const bottom = (view === 'archive' ? archiveTools : $('verdictFilters')).getBoundingClientRect().bottom + scrollY;
    if (Number.isFinite(top) && bottom > top) document.body.style.setProperty('--plan-wash', `${Math.ceil((bottom + 12 - top) / 0.88)}px`);
  };
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(fitWash);
    for (const element of [status.parentElement, filters.parentElement, $('verdictFilters'), archiveTools]) observer.observe(element);
    signal.addEventListener('abort', () => { observer.disconnect(); document.body.style.removeProperty('--plan-wash'); });
  }

  // The list's state lives in the address: search, source, sort, region and chip.
  function readURL() {
    const params = new URLSearchParams(location.search);
    search.value = (params.get('q') || params.get('stream_q') || '').slice(0, 160);
    sourceKey = SOURCES.includes(params.get('state')) ? params.get('state') : 'signals';
    sortSelect.value = SORTS.includes(params.get('sort')) ? params.get('sort') : 'advice';
    regionSelect.value = regionOf(params.get('region') ?? params.get('stream_region'));
    group = ['all', ...CHIP_GROUPS].includes(params.get('group')) ? params.get('group') : 'all';
  }
  // Two tabs: the list (選題) and the history archive (歷史資料庫, view=archive).
  // The list loads the first time it is shown, so the archive alone reads no
  // current snapshot.
  const tabs = [...document.querySelectorAll('[data-plan-view]')];
  function showView() {
    clearTimeout(searchTimer);
    view = new URLSearchParams(location.search).get('view') === 'archive' ? 'archive' : 'current';
    $('planCurrent').hidden = view !== 'current';
    $('historyArchive').hidden = view !== 'archive';
    for (const tab of tabs) {
      const selected = tab.dataset.planView === view;
      tab.setAttribute('aria-selected', String(selected)); tab.tabIndex = selected ? 0 : -1;
    }
    if (view === 'archive') { archive.readURL(); archive.load(); }
    else {
      readURL();
      if (!started) { started = true; load(); } else render();
    }
    fitWash();
  }
  function switchView(next) {
    if (next === view) return;
    // The search carries over: the archive reads q as its own search.
    if (view === 'archive') archive.flushSearch(false); else { clearTimeout(searchTimer); saveURL(); }
    const url = new URL(location.href);
    if (next === 'archive') {
      url.searchParams.set('view', 'archive');
      if (!url.searchParams.has('archive_region')) url.searchParams.set('archive_region', 'global');
    } else url.searchParams.delete('view');
    history.pushState(null, '', url);
    showView();
  }
  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => switchView(tab.dataset.planView), { signal });
    tab.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (i + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      tabs[next].focus(); switchView(tabs[next].dataset.planView);
    }, { signal });
  });
  archiveAll.addEventListener('click', event => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    switchView('archive');
  }, { signal });
  window.addEventListener('popstate', showView, { signal });
  document.addEventListener('keydown', event => {
    if (event.key === '/' && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey &&
        !event.target.closest?.('input,textarea,select,[contenteditable]')) {
      event.preventDefault();
      (view === 'archive' ? $('archiveSearch') : search).focus();
    }
  }, { signal });

  const params = new URLSearchParams(location.search);
  const now = Date.now(), date = streamHeatDate(params.get('stream_date'), now);
  selectedDate = date === dayOf(now) ? null : date;
  showView();
  return { destroy() { events.abort(); archive.destroy(); clearTimeout(searchTimer); if (frame) cancelAnimationFrame(frame); } };
}

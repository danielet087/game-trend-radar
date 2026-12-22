import { openPlace, prepared, settle as pageSettled } from '../../shared/first-screen.js';
import { RadarStorage } from '../../data/storage.ts';
import { RadarData } from '../../domain/index.mjs';
import { demoStreamText, earlyPlay, storeFacts } from '../detail/store.js';
import { demoTickerItem, earlyList, earlyTickerItem } from '../detail/early-ticker.js';
import { createFlipTicker } from '../../shared/flip-ticker.js';
import { archiveGames, selectArchive } from './archive-model.js';
import { createTwitchArchive } from './archive.js';
import { forRegion } from './audience-region.js';
import { steamStoreLinks } from './identity.js';
import { canonicalID, HOUR } from './metrics.js';
import { audienceNote, node, pendingLegacyMeasurement } from './presentation.js';
import { PLANNING_SORTS, dateStart, dayOf, detailHref, heatPath, validChunk, validHeatChunk, validIndex } from './series.js';
import { streamHeatDate, streamHeatThrough } from './stream-heat-model.js';
import { cooldownThreshold } from './cooldown-model.js';
import { select } from './selection.js';
import { latestHistorySnapshot } from './history.js';
import { readCurrentTwitchSnapshot, readPublishedJSON } from './load.js';
import { normalize } from './snapshot.js';
import { publicCatalog } from './model.js';
import { steamAppOf } from './launch-model.js';
import { formatCount as fmt } from './number-format.js';
import { bindInfoNotes, infoHeading } from './info-notes.js';
import { adviceOf, compactCount, launchMeta, prereleaseVerdict, shortDate, sparkPoints, verdictState } from './trend-verdict.js';
import { FAMILIES, LABELS, LABEL_ORDER, REGIONS, REGION_NAMES, fitText, groupInfo, groupSummary, leadRegion, listedGroup, slotTrend, spreadText, watchedText } from './fit-words.js';
import { SLOT_DEFAULTS, VIEWER_CHOICES, slotLabel, slotOf } from './stream-slot-model.js';
import { channelKey, onMyChannelChange, readMyChannel, saveMyChannel } from './my-channel.js';
import { compareMine, mineKey } from './plan-ranks.js';
import { PRE_CALLS, PRE_TAGS, earlyPlayText, prereleaseCall, prereleaseMeta, prereleaseTags, upcomingLaunch } from './plan-prerelease.js';
import { largestShare } from './plan-tags.js';
import { PLAN_PATH, PLAN_SLOTS_PATH, changeMark, earlyStarts, fitGame, labelsOf, launchTimes, listedBefore, listedIds, planEntries, releaseTimes,
  slotViews, tableFit, unpackFacts, validPlan, validPlanSlots } from './plan-list.js';

const SORTS = PLANNING_SORTS;
// The current hour's sorts order games as the old observation list did.
const NOW_SORTS = { now: 'viewers', streamers: 'streamers', median: 'median' };
// Every group is listed, in this order; none of them folds away.
const LIST_ORDER = [...LABEL_ORDER, 'none'];
const GROUP_TITLES = { ...LABELS, none: '沒有每小時紀錄' };
const CHIP_GROUPS = FAMILIES.flatMap(([, labels]) => labels);
const CONCURRENCY = 6;
// A group shows its first cards; the rest open with a button.
const GROUP_PREVIEW = 6;
const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const updatedAt = value => Number.isFinite(Date.parse(value)) ? clock.format(new Date(value)).replace(/\s+/, ' ') : '';
const amount = value => value == null ? '—' : fmt(value);
const hh = hour => `${String(hour).padStart(2, '0')}:00`;
// The ⓘ of the groups (fit-words.js groupInfo has the others').
const PRE_INFO = ['還沒上市，但最近 3 天已經有人在播：試玩版、搶先體驗或媒體試玩。上市後照「我的台」分到其他組；Steam 高級版的提前玩一開放，就當成上市第一天，移到其他組。',
  `${PRE_CALLS.plan}：很多台在播。以前這樣的遊戲，上市第一天多半很多人看。`,
  `${PRE_CALLS.wait}：人多但多半是一兩台在播，或人還不多。上市或提前玩開放後第一個小時，網站就會先判斷首日。`,
  '中文區也有人播：中文台最近 3 天也有人看。',
  '想搶先：Steam 商店的「提前玩」（Advance Access），買指定版本能在上市前先播；主機版沒有這項。',
  '可能是在玩 Demo：Steam 上架了免費試玩版的遊戲，上市前的實況可能是在玩 Demo；卡片寫 Demo 上架的日期。'];
const VIEWS = ['both', ...REGIONS];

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

// The games of yesterday's list as it closed, for the cards' 今天新進 and
// 昨天還… while today's list is worked out here; null without that day's snapshot.
async function readYesterdayList(date) {
  try {
    const latest = await readClosingSnapshot(date);
    return latest ? listedIds(latest) : null;
  } catch { return null; }
}

// Today's list as the deploy worked it out (plan-list.js); null when it cannot be read.
async function readPublishedPlan(force) {
  const result = await RadarStorage.readJSONResult(PLAN_PATH, validPlan, { force, allowStale: false });
  return result.data ?? null;
}

// The labels of every other 我的台, from the same run as `plan` (any, when it is not known yet); null when it cannot be read.
async function readSlots(plan, force = false) {
  const result = await RadarStorage.readJSONResult(PLAN_SLOTS_PATH, value => validPlanSlots(value, plan), { force, allowStale: false }).catch(() => null);
  return result?.data ?? null;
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
    // Drawn at once where a prepared card shows the same cover.
    image.loading = 'lazy'; image.decoding = prepared() ? 'sync' : 'async';
    return image;
  }
  const box = node('div', 'tw-plan-cover', initials(game.game_name));
  box.setAttribute('aria-hidden', 'true');
  return box;
}

function chip(verdict, label = verdict.label, className = '') {
  const element = node('span', `tw-verdict-chip ${className}`.trim(), label);
  element.dataset.group = verdict.pulse ? 'watch' : verdict.group;
  return element;
}

/**
 * A 快上市 card's advice chip (adviceOf: 值得開, 值得試播, 先觀察, …) with the state
 * and why behind it shown on hover (the owner, 2026-12-01 22:28: 「原因部分改成
 * hover 顯示 標籤還是要統一」). `lines` are the hint's lines; screen readers get
 * them as the chip's description.
 */
function adviceChip(verdict, lines, id, className = '') {
  const wrap = node('span', 'tw-chip-hint'), element = chip(verdict, adviceOf(verdict), className);
  if (verdict.pulse) element.dataset.pulse = 'true';
  wrap.append(element);
  const text = lines.filter(Boolean).join('\n');
  if (text) {
    const tip = node('span', 'tw-chip-tip', text);
    tip.id = id; tip.setAttribute('role', 'tooltip');
    element.setAttribute('aria-describedby', id);
    wrap.append(tip);
  }
  return wrap;
}

// One region's line in a hint: 首日大概過關：剛上市就有一定人氣…
const hintLine = (verdict, prefix = '') => {
  const state = verdictState(verdict);
  return verdict?.reason ? `${prefix}${state ? `${state}：` : ''}${verdict.reason}` : state && `${prefix}${state}`;
};

function tag(label, tone) {
  const element = node('span', 'tw-plan-tag', label);
  if (tone) element.dataset.tone = tone;
  return element;
}

// A card's name on one line, cut short with its full name on hover (the
// owner, 2026-12-03 13:41: 「名字部分再優化一下 改短一點 只講重點」): the
// row beside it keeps the advice chip whole, so nothing leaves the card.
function cardTitle(text) {
  const element = node('h3', '', text);
  element.title = text;
  return element;
}

// The line under the name: 今天新進 or 昨天還… (plan-list.js changeMark) before the launch's line.
function metaLine(text, mark) {
  const meta = text ? node('span', 'tw-plan-meta', text) : null;
  if (!mark) return meta;
  const line = node('div', 'tw-plan-sub'), badge = node('span', 'tw-plan-mark', mark.text);
  badge.dataset.kind = mark.kind;
  line.append(badge);
  if (meta) line.append(meta);
  return line;
}

function drawSpark(points) {
  // Stretched to the tile's box; the stroke keeps its width (CSS).
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 120 32'); svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true'); svg.classList.add('tw-spark');
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  line.setAttribute('points', points);
  svg.append(line);
  return svg;
}

function tile(region, value) {
  const box = node('div', 'tw-plan-tile');
  box.dataset.region = region;
  if (value?.hourly || value?.per === '每小時') box.dataset.per = 'hour';
  if (value?.none) box.dataset.none = '';
  // Each tile names its region and period itself; there are no column heads.
  box.append(node('span', 'tw-plan-tile-label', `${REGION_NAMES[region]}・${value?.per ?? '每天'}`), node('strong', '', value?.value ?? '—'));
  const trend = node('span', 'tw-plan-trend', value?.trend ?? '');
  if (value?.direction) trend.dataset.direction = value.direction;
  box.append(trend);
  if (value?.spark) box.append(drawSpark(value.spark));
  // How many channels are watched, and how much of the viewers the biggest has.
  if (value?.watched) {
    if (Number.isFinite(value.share)) {
      const bar = node('span', 'tw-plan-share'), fill = node('i');
      bar.setAttribute('aria-hidden', 'true');
      fill.style.width = `${Math.round(value.share * 100)}%`;
      bar.append(fill); box.append(bar);
    }
    const spread = spreadText(value.share), note = node('span', 'tw-plan-watched');
    note.append(node('b', '', value.watched), ...(spread ? [node('i', '', '・'), spread] : []));
    box.append(note);
  }
  return box;
}

// A region's 你的時段 tile, or the hours since the launch until a slot has closed.
function slotTile(region, slot, plan) {
  if (region === 'zh' && plan.silent) return { per: '你的時段', value: '沒有中文台', trend: '最近 3 晚都沒有人開', none: true };
  if (!Number.isFinite(slot?.viewers)) return plan.tiles[region];
  const trend = slotTrend(slot);
  return { per: '你的時段', value: compactCount(slot.viewers), trend: trend.text, direction: trend.direction,
    // The Chinese line's height is at least its heat line: a few viewers are not drawn as a surge.
    spark: sparkPoints(slot.week, region === 'zh' ? cooldownThreshold('zh') : 0),
    watched: watchedText(region === 'zh' ? plan.watched : { night: null, count: slot.watched }), share: slot.share };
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
  const refresh = $('streamRefresh'), filters = $('planFilters'), filterToggle = $('planFilterToggle');
  const archiveBox = $('streamArchiveMatches'), archiveMatches = $('streamGameMatches'), archiveAll = $('streamArchiveAll');
  // Steam editions that play early, one at a time above the list (renderEarly).
  const earlyRoot = $('planEarlyPlay');
  const earlyTicker = earlyRoot ? createFlipTicker(earlyRoot, { label: '想搶先開播', shortLabel: '搶先播', title: '想搶先開播：買高級版提前玩，或播免費 Demo',
    lead: count => `${count} 款・資料來自 Steam 商店的「提前玩」（Advance Access）和免費 Demo，主機版不算`, note: '時間都是台灣時間。' }) : null;
  let source = null, snapshot = null, request = 0, selectedDate = null, searchTimer, frame = 0;
  // The page came with its list (shared/first-screen.js): it stays until every file is in, then one drawing takes its place.
  let hold = false;
  let entries = [], loaded = null, data = null, group = 'all', done = 0;
  // `channel` is what the cards show; `wanted` what is set, until its labels are ready (moveChannel).
  let view = 'current', started = false, channel = readMyChannel(), wanted = channel, facts = null;
  // Where the labels come from: the published list, its file for every other 我的台, and yesterday's facts of the games worked out here.
  let published = null, slots = null, before = null, marks = null;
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

  // 我的台: the setting every label is for, shared with the game page.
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
    channelViewers.value = String(wanted.viewers);
    channelStart.value = String(wanted.start); channelEnd.value = String(wanted.end);
    $('planChannelSummary').textContent = `平常 ${fmt(wanted.viewers)} 人・${slotLabel(wanted)}`;
  }
  function setChannel(next) {
    if (channelKey(next) === channelKey(wanted)) return;
    wanted = next;
    showChannel();
    moveChannel();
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

  function heatHref(id, date, record, region = 'global') {
    const back = new URLSearchParams(location.search);
    back.set('view', 'streamer');
    const url = new URL(detailHref(id, back), location.href);
    url.searchParams.set('region', region);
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
    for (const [key, value, fallback] of [['q', search.value.trim(), ''],
      ['sort', sortSelect.value, 'advice'], ['region', regionSelect.value, 'both'], ['group', group, 'all']]) {
      if (value === fallback) url.searchParams.delete(key); else url.searchParams.set(key, value);
    }
    // state: the source buttons' choice until 2026-12-01; the list holds the tracked games only.
    for (const key of ['stream_q', 'stream_limit', 'stream_hour', 'stream_region', 'state']) url.searchParams.delete(key);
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

  /**
   * An entry's labels and slot numbers for 我的台 ({ fit, slot }), kept per
   * setting: the published list has the default one's, its other file every
   * other's, and a game worked out here its own. Null while none has them.
   */
  function judged(entry, setting = channel) {
    const key = channelKey(setting);
    entry.judged ||= {};
    if (entry.judged[key]) return entry.judged[key];
    const id = entry.game.game_id, { facts: own } = entry.plan ?? {};
    let result = null;
    if (own) result = { fit: fitGame(own, setting), slot: slotViews(own, setting) };
    else if (published && key === channelKey(published.channel)) result = { fit: entry.fit, slot: entry.slot };
    else if (entry.plan?.pre) result = { fit: entry.fit, slot: {} };
    else if (slots) {
      const fit = tableFit(slots.today, id, setting), hours = slots.hours[id];
      if (fit && hours) result = { fit, slot: slotViews(unpackFacts(hours), setting) };
    }
    if (result) entry.judged[key] = result;
    return result;
  }

  // Yesterday's labels of a game for 我的台, from the same places as judged's.
  function yesterdayOf(id) {
    const key = channelKey(channel);
    if (marks?.key !== key) marks = { key, labels: new Map() };
    if (!marks.labels.has(id)) {
      const own = before?.get(id), fit = own ? fitGame(own, channel) : slots ? tableFit(slots.previous, id, channel) : null;
      marks.labels.set(id, published && key === channelKey(published.channel) ? published.previous?.groups[id] ?? null : fit && labelsOf(fit));
    }
    return marks.labels.get(id);
  }

  // 今天新進 / 昨天還…: today's list against the end of yesterday's (plan-list.js).
  function markOf(entry) {
    if (entry.state !== 'ready' || !(before || published?.previous)) return null;
    return changeMark(labelsOf(judged(entry).fit), yesterdayOf(entry.game.game_id), regionSelect.value);
  }

  // The region a card goes by, and its number there (the slot's viewers, or the latest hour's before one has closed).
  const labelsFor = entry => labelsOf(judged(entry).fit);
  const leadOf = entry => entry.state === 'ready' ? leadRegion(labelsFor(entry), regionSelect.value) : regionSelect.value === 'zh' ? 'zh' : 'global';
  const viewersIn = (entry, region) => { const slot = judged(entry).slot[region]; return slot?.viewers ?? slot?.latest ?? -1; };
  function viewersOf(entry) {
    const labels = labelsFor(entry);
    return regionSelect.value === 'both' && labels.global === labels.zh ? Math.max(viewersIn(entry, 'global'), viewersIn(entry, 'zh')) : viewersIn(entry, leadOf(entry));
  }
  function changeOf(entry) {
    const { viewers, previous } = judged(entry).slot[leadOf(entry)] ?? {};
    return Number.isFinite(viewers) && previous > 0 ? viewers / previous - 1 : -Infinity;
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

  const shownRegions = () => regionSelect.value === 'both' ? REGIONS : [regionSelect.value];

  function buildCard(entry, region) {
    const { game, plan } = entry, { fit, slot } = judged(entry), earlyLaunch = plan.launch?.anchor?.kind === 'early_play';
    const card = node('article', 'tw-plan-card');
    card.dataset.game = game.game_id; card.dataset.group = listedGroup(labelsFor(entry), regionSelect.value);
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name'), titleRow = node('div', 'tw-plan-title-row');
    titleRow.append(cardTitle(game.game_name));
    name.append(titleRow);
    const mark = markOf(entry);
    if (mark) card.dataset.mark = mark.kind;
    const meta = metaLine(entry.meta, mark);
    if (meta) name.append(meta);
    // Early play open before the launch: which edition plays (as on a 快上市 card).
    const early = earlyLaunch ? earlyPlayText(accessOf(entry), namesOf(entry), launchAtOf(entry), entry.asOf) : '';
    if (early) name.append(node('span', 'tw-plan-early', early));
    name.append(nowLine(game, region));
    head.append(cover(game), name);
    // Each region's label and why, for 我的台.
    const advice = node('div', 'tw-plan-advice'), lead = leadOf(entry), regions = shownRegions();
    for (const key of regions) {
      const row = node('div', 'tw-plan-region'), text = node('div', 'tw-plan-verdict'), label = fit[key][0];
      row.dataset.region = key;
      if (key !== lead && ['cooled', 'skip', 'unknown'].includes(label)) row.dataset.dim = 'true';
      text.append(chip({ group: label }, LABELS[label]), node('span', 'tw-plan-why', fitText(fit[key], { ahead: slot[key]?.ahead, early: earlyLaunch })));
      row.append(node('span', 'tw-plan-region-name', REGION_NAMES[key]), text);
      advice.append(row);
    }
    if (plan.horse && !regions.some(key => fit[key][0] === 'horse')) {
      const box = node('div', 'tw-plan-tags');
      box.append(tag(plan.horse));
      advice.append(box);
    }
    card.append(head, advice, ...regions.map(key => tile(key, slotTile(key, slot[key], plan))), links(entry));
    return card;
  }

  // Steam Advance Access of a game before its launch, from data/store_facts.json.
  const namesOf = entry => [entry.game.game_name, entry.game.twitch_name, entry.record?.display_name, entry.record?.name,
    ...(entry.record?.aliases ?? []), ...(entry.game.steam_matches ?? []).flatMap(match => [match.display_name, match.name, match.name_en])].filter(Boolean);
  function factsOf(entry) {
    if (!facts?.document) return null;
    const appid = steamAppOf(entry.record) ?? steamStoreLinks(entry.game)[0]?.steam_appid;
    return appid ? storeFacts(facts.document, appid) : null;
  }
  const accessOf = entry => factsOf(entry)?.advanceAccess ?? null;
  // The launch's own instant (early play keeps it as releaseAt).
  function launchAtOf(entry) {
    const anchor = entry.plan?.launch?.anchor, at = anchor?.releaseAt ?? anchor?.startAt, launch = upcomingLaunch(entry.record);
    return Number.isFinite(at) ? at : launch ? dateStart(launch.date) : NaN;
  }

  // 快上市: one conclusion, whether to plan the launch day (plan-prerelease.js), on the
  // advice chips like every card: 值得試播 or 先觀察, the state and why on hover.
  function buildPreCard(entry, region) {
    const { game } = entry, activity = entry.plan.pre, call = prereleaseCall(activity), verdict = prereleaseVerdict(activity);
    const card = node('article', 'tw-plan-card tw-plan-pre');
    card.dataset.game = game.game_id; card.dataset.group = 'pre'; card.dataset.call = call;
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name'), titleRow = node('div', 'tw-plan-title-row');
    titleRow.append(cardTitle(game.game_name), adviceChip(verdict, [hintLine(verdict)], `tip-${game.game_id}-inline`, 'tw-chip-inline'));
    name.append(titleRow);
    const meta = prereleaseMeta(entry.record, entry.date);
    if (meta) name.append(node('span', 'tw-plan-meta', meta));
    const early = earlyPlayText(accessOf(entry), namesOf(entry), launchAtOf(entry), entry.asOf);
    if (early) name.append(node('span', 'tw-plan-early', early));
    // A Steam demo out before the launch (2026-12-04, the owner: 有可能是玩DEMO).
    const demo = demoStreamText(factsOf(entry)?.demo, entry.asOf, launchAtOf(entry));
    if (demo) name.append(node('span', 'tw-plan-demo', demo));
    name.append(nowLine(game, region, { quiet: true }));
    head.append(cover(game), name);
    const advice = node('div', 'tw-plan-advice');
    advice.append(adviceChip(verdict, [hintLine(verdict)], `tip-${game.game_id}-advice`, 'tw-chip-advice'));
    const tags = prereleaseTags(activity);
    if (tags.length) {
      const box = node('div', 'tw-plan-tags');
      box.append(...tags.map(key => tag(PRE_TAGS[key], key === 'narrow' ? 'warn' : 'open')));
      advice.append(box);
    } else card.dataset.advice = 'chip';
    card.append(head, advice, ...shownRegions().map(key => tile(key, preTile(key, activity))), links(entry));
    return card;
  }

  function cardFor(entry, region) {
    const key = `${regionSelect.value}|${channelKey(channel)}`;
    if (entry.cards?.key !== key) entry.cards = { key, card: entry.plan?.pre ? buildPreCard(entry, region) : buildCard(entry, region) };
    const { card } = entry.cards;
    card.dataset.view = regionSelect.value === 'both' ? 'both' : 'one';
    // The game page opens on the card's region, and its back link returns to the list as it is now.
    const analysis = card.querySelector('.tw-plan-action-main');
    if (analysis) analysis.href = heatHref(entry.game.game_id, entry.date, entry.record, leadOf(entry));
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

  // Above the list (11-30 evening, the owner's asks): every game before its
  // launch whose Steam edition plays early, streamed yet (快上市) or not, in
  // a ticker of its own that shows one at a time (shared/flip-ticker.js);
  // then those with a free Steam demo out (2026-12-04, the owner: 「跑馬燈
  // 多資訊通知有demo版可以玩」), the soonest launch first.
  function renderEarly() {
    const before = entry => entry.plan?.launch?.stage === 'prelaunch' || entry.plan?.launch?.anchor?.kind === 'early_play';
    const ahead = !facts?.document || search.value.trim() ? [] : entries.filter(before);
    const items = ahead.flatMap(entry => {
      const launch = upcomingLaunch(entry.record);
      const play = launch ? earlyPlay(accessOf(entry), launchAtOf(entry), namesOf(entry), entry.asOf) : null;
      return play ? [{ entry, play, launch }] : [];
    }).sort((a, b) => a.play.startsAt - b.play.startsAt);
    const demos = ahead.flatMap(entry => {
      const launch = upcomingLaunch(entry.record), demo = factsOf(entry)?.demo, releaseAt = launchAtOf(entry);
      return launch && demo && demo.releasedAt <= entry.asOf && entry.asOf < releaseAt ? [{ entry, launch, demo: { releasedAt: demo.releasedAt, releaseAt } }] : [];
    }).sort((a, b) => a.demo.releaseAt - b.demo.releaseAt);
    // One date a line in the ticker; the list sets both side by side (early-ticker.js).
    const now = (items[0] ?? demos[0])?.entry.asOf ?? Date.now();
    // 還沒人播: no 快上市 card, or, once early play is open, no card of its own.
    const listed = entry => entry.plan.pre || (entry.plan.launch?.anchor?.kind === 'early_play' && entry.state === 'ready');
    const shown = items.map(({ entry, play, launch }) => ({ name: entry.game.game_name, play, launch: launch.label, extra: listed(entry) ? '' : '還沒人播' }));
    const shownDemos = demos.map(({ entry, demo, launch }) => ({ name: entry.game.game_name, demo, launch: launch.label, extra: listed(entry) ? '' : '還沒人播' }));
    earlyTicker?.render([...shown.map(item => earlyTickerItem({ ...item, verb: '播', now })), ...shownDemos.map(item => demoTickerItem({ ...item, verb: '播', now }))],
      [...items.map(({ entry, play }) => `${entry.game.game_id}:${play.startsAt}:${play.open}:${!!entry.plan.pre}`),
        ...demos.map(({ entry, demo }) => `${entry.game.game_id}:demo:${demo.releasedAt}:${!!entry.plan.pre}`)].join('|'),
      earlyList([...shown, ...shownDemos], { now, verb: '播' }));
  }

  function groupSection(key, list, region, sort) {
    const section = node('section', 'tw-plan-group');
    section.dataset.group = key;
    const title = GROUP_TITLES[key];
    const { wrap, heading, button } = infoHeading('h2', title, { id: `group-${key}-info`, label: `${title}的標準`,
      lines: key === 'pre' ? PRE_INFO : groupInfo(key), className: 'tw-plan-group-head' });
    // How many, and the rule in one line; the ⓘ note has all of it.
    wrap.insertBefore(node('span', 'tw-plan-count', `${fmt(list.length)} 款`), button);
    const summary = groupSummary(key, regionSelect.value);
    const mine = sort === 'mine' && !['pre', 'none'].includes(key) ? '・你排得到前面的排前面' : '';
    if (summary) wrap.append(node('span', 'tw-plan-group-rule', `${summary}${mine}`));
    section.setAttribute('aria-labelledby', heading.id);
    const open = expanded.has(key) || group !== 'all', shown = open ? list : list.slice(0, GROUP_PREVIEW);
    section.append(wrap, ...shown.map(entry => key === 'none' ? plainRow(entry, region) : cardFor(entry, region)));
    if (shown.length < list.length) {
      const more = node('button', 'tw-plan-show', `再看 ${list.length - shown.length} 款${title} ↓`);
      more.type = 'button';
      // The rest of the group takes the button's place and the page stays where
      // it is (2026-12-06, the owner: 「點下去都會直接轉移到網頁上方」): no rebuild
      // of the list, and the keyboard carries on from the first new card.
      more.addEventListener('click', () => {
        expanded.add(key);
        const rest = list.slice(shown.length).map(entry => key === 'none' ? plainRow(entry, region) : cardFor(entry, region));
        more.blur();
        more.replaceWith(...rest);
        rest[0].tabIndex = -1;
        rest[0].focus({ preventScroll: true });
      });
      section.append(more);
    }
    return section;
  }

  function visibleIds() {
    if (!data) return new Set();
    const ids = select(data.games, { query: search.value, filter: 'signals', sort: 'viewers' }).map(game => game.game_id);
    ids.push(...select(data.upcoming, { query: search.value, filter: 'all', sort: 'viewers' }).map(game => game.game_id));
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

  // Inside a group: the slot's viewers (建議優先 and 你的時段人數), the change, or 我開的話排得前面.
  function sortGroup(list, sort) {
    const sorted = [...list].sort((a, b) => viewersOf(b) - viewersOf(a));
    if (sort === 'change') return sorted.sort((a, b) => { const x = changeOf(a), y = changeOf(b); return x === y ? 0 : y - x; });
    if (sort !== 'mine') return sorted;
    const keys = new Map(list.map(entry => [entry, mineKey(judged(entry).slot[leadOf(entry)], channel)]));
    return sorted.sort((a, b) => compareMine(keys.get(a), keys.get(b)));
  }

  // Where an entry is listed: a group, 判斷中 while loading, or nowhere (a
  // game before its release that nobody streams).
  function bucketOf(entry) {
    if (entry.state === 'hidden' || (entry.upcoming && entry.state !== 'ready')) return null;
    if (entry.state === 'loading') return 'loading';
    if (entry.state !== 'ready') return 'none';
    return listedGroup(labelsFor(entry), regionSelect.value);
  }

  // The list is rebuilt on every render, and a focused element in it leaves
  // the page: Chrome then scrolls away (2026-12-06, 交接單「再看不跳頂」). Focus
  // steps out first and comes back after, to the same element (a card is kept
  // per region and only moves) or to the one in its place, without scrolling.
  const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex]';
  const ownFocusables = box => [...box.querySelectorAll(FOCUSABLE)].filter(el => el.closest('[data-game], .tw-plan-group') === box);
  function holdFocus() {
    const active = document.activeElement;
    if (!active || active === document.body || !results.contains(active)) return null;
    const box = active.closest('[data-game]') ?? active.closest('.tw-plan-group');
    const place = box && { game: box.dataset.game, group: box.dataset.group, self: active === box,
      index: ownFocusables(box).indexOf(active) };
    active.blur();
    return () => {
      if (results.contains(active)) return active.focus({ preventScroll: true });
      if (!place) return;
      const again = [...results.querySelectorAll(place.game ? '[data-game]' : '.tw-plan-group')]
        .find(el => place.game ? el.dataset.game === place.game : el.dataset.group === place.group);
      if (!again) return;
      if (place.self) again.tabIndex = -1;
      (place.self ? again : ownFocusables(again)[place.index])?.focus({ preventScroll: true });
    };
  }

  function render() {
    frame = 0;
    if (hold) return;
    // Before any card moves: a kept card goes into a new group at once.
    const refocus = holdFocus();
    // The current hour's line and sorts read 全球 while both regions are shown.
    const region = regionSelect.value === 'zh' ? 'zh' : 'global', sort = sortSelect.value, ids = visibleIds();
    const buckets = Object.fromEntries([...LIST_ORDER, 'loading'].map(key => [key, []]));
    const shown = [];
    for (const entry of entries) {
      const key = ids.has(entry.game.game_id) ? bucketOf(entry) : null;
      if (key) { buckets[key].push(entry); shown.push(entry); }
    }
    const ranks = NOW_SORTS[sort] ? nowRanks(shown, sort, region) : null;
    for (const key of LIST_ORDER) {
      if (ranks) buckets[key] = [...buckets[key]].sort((a, b) => ranks.get(a.game.game_id) - ranks.get(b.game.game_id));
      // 快上市: the launch days to plan first, then the busier hours.
      else if (key === 'pre') buckets[key] = [...buckets[key]].sort((a, b) => Number(prereleaseCall(a.plan.pre) !== 'plan')
        - Number(prereleaseCall(b.plan.pre) !== 'plan') || b.plan.pre.peak.viewers - a.plan.pre.peak.viewers);
      else if (key === 'none') continue;
      else buckets[key] = sortGroup(buckets[key], sort);
      // 今天新進 and 昨天還… first in their group.
      if (sort === 'advice') buckets[key] = [...buckets[key]].sort((a, b) => Number(!markOf(a)) - Number(!markOf(b)));
    }
    const parts = [];
    renderEarly();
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
    refocus?.();
    renderArchive(new Set(shown.map(entry => entry.game.game_id)));
    const counts = { all: shown.length, ...Object.fromEntries(CHIP_GROUPS.map(key => [key, buckets[key].length])) };
    for (const button of document.querySelectorAll('#verdictFilters [data-group]')) {
      button.setAttribute('aria-pressed', String(button.dataset.group === group));
      const count = button.querySelector('.tw-plan-chip-count');
      if (count) count.textContent = data ? fmt(counts[button.dataset.group] ?? 0) : '';
    }
    $('planCurrentCount').textContent = data ? fmt(shown.length) : '';
    writeStatus(shown.length);
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };

  function writeStatus(count) {
    if (!data) return;
    if (channelKey(wanted) !== channelKey(channel)) { status.textContent = '正在照新設定重算…'; return; }
    const pending = entries.filter(entry => entry.state === 'loading').length;
    const today = dayOf(Date.now()) === data.date;
    const when = today ? `${updatedAt(data.generated_at)} 更新` : `${updatedAt(data.generated_at)} 的觀測`;
    status.textContent = pending ? `${when}・正在判斷 ${fmt(done)}／${fmt(entries.length)} 款…`
      : `${when}・${fmt(count)} 款・趨勢算到 ${shortDate(data.through)}`;
  }

  // A game's months, read once a visit: the heat file (about a fifth of the
  // month), else the full month while a heat file is missing or from another version.
  async function chunksFor(entry, archive) {
    const id = entry.game.game_id;
    return Object.fromEntries(await Promise.all(entry.record.months.map(async month => {
      if (!Object.hasOwn(archive.index.months, month)) throw new Error('觀測月份無法確認');
      const key = `${id}/${month}`;
      if (!archive.chunks.has(key)) {
        const pending = read(heatPath(id, month), value => validHeatChunk(value, id, month), archive.force)
          .catch(() => read(`./data/twitch_series/${key}.json`, value => validChunk(value, id, month), archive.force));
        archive.chunks.set(key, pending);
        pending.catch(() => { if (archive.chunks.get(key) === pending) archive.chunks.delete(key); });
      }
      return [month, await archive.chunks.get(key)];
    })));
  }

  // A game worked out here: another date, or one today's published list lacks.
  async function observeGame(entry, archive, date, now, times, early, compare) {
    const { record } = entry;
    if (!archive) return { message: '逐時資料暫時無法讀取' };
    if (!Array.isArray(record?.months) || !record.months.length) return { message: '尚無逐時紀錄' };
    try {
      const [{ analyzeGame }, chunks] = await Promise.all([import('./plan-analysis.js'), chunksFor(entry, archive)]);
      return { ...analyzeGame({ id: entry.game.game_id, record, index: archive.index, chunks, upcoming: entry.upcoming, date, now, times, early, compare }), chunks };
    } catch { return { message: '逐時資料暫時無法讀取' }; }
  }

  // An entry from its analysis (worked out here or published): a card, or a plain row with the reason.
  function settle(entry, result) {
    if (result.plan) {
      const { plan, fit = null, slot = null } = result;
      Object.assign(entry, { state: result.state, plan, fit, slot, asOf: plan.asOf,
        meta: launchMeta(entry.record, entry.date, plan.launch?.anchor), judged: null, cards: null });
    } else Object.assign(entry, { state: entry.upcoming ? 'hidden' : 'none', message: result.message, judged: null, cards: null });
  }

  /**
   * Shows the labels of the 我的台 now set, once they are all ready: from the
   * list's other file, or from every game's hours when it cannot be read. The
   * cards of the old one stay until then, and the list is grouped again once.
   */
  let moving = null, workOutAll = async () => {};
  function moveChannel() {
    if (!data) { channel = wanted; return; }
    const token = request, next = wanted, current = () => token === request && !signal.aborted && channelKey(next) === channelKey(wanted);
    const ready = () => entries.every(entry => entry.state !== 'ready' || judged(entry, next));
    const show = () => { channel = next; schedule(); };
    if (ready()) return show();
    writeStatus();
    moving ??= readSlots(published).then(file => { if (token === request) slots = file; });
    moving.then(async () => {
      if (!current()) return;
      if (!ready()) await workOutAll(token);
      if (current()) show();
    });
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
    hold = token === 1 && prepared();
    if (!hold) { status.textContent = '正在讀取選題清單…'; results.replaceChildren(); openPlace(); }
    entries = []; data = null; done = 0; facts = null; published = null; slots = null; before = null; marks = null; moving = null; channel = wanted;
    // What adds to cards already shown: console pages, early play. A page drawn once waits
    // for them too, so there they are asked for with the rest.
    const extras = [], fresh = { force, allowStale: false };
    const ahead = hold ? { consoles: RadarStorage.loadNintendo(fresh), facts: RadarStorage.loadStoreFacts(fresh) } : {};
    for (const file of Object.values(ahead)) file.catch(() => {}); // Handled where it is used, if it is.
    results.setAttribute('aria-busy', 'true'); refresh.disabled = true;
    if (!source || force) {
      const pending = read('./data/twitch_series/index.json', validIndex, force)
        .then(index => ({ index, games: archiveGames(index), chunks: new Map(), force }))
        .catch(() => { if (source === pending) source = null; return null; });
      source = pending;
    }
    // Today's list as the deploy worked it out (plan-list.js); other dates are worked out here, also
    // with the console openings it carries (launchTimes).
    const planned = readPublishedPlan(force).catch(() => null);
    // Another 我的台 than the default reads its labels before the first cards, so they are grouped once.
    const planSlots = date === today && channelKey(channel) !== channelKey(SLOT_DEFAULTS) ? readSlots(null, force) : null;
    // A Twitch game whose IGDB lists one Steam page links that Steam version's page
    // (2026-12-08, the owner's 34 Twitch games), not the simple one.
    const referenced = RadarStorage.loadSteamReferences({ force })
      .then(value => RadarData.twitchReferencePages(value)).catch(() => new Map());
    try {
      const [snapshotData, archive, plan, referencePages] = await Promise.all([getSnapshot(date, today, force), source, planned, referenced]);
      if (!active()) return;
      loaded = archive;
      if (archive) $('archiveCount').textContent = fmt(archive.games.length);
      if (!snapshotData) {
        status.textContent = `${shortDate(date)} 沒有已發布的觀測快照。`;
        results.replaceChildren();
        renderArchive(new Set());
        return;
      }
      const upcoming = snapshotData.legacy ? [] : snapshotData.upcoming_games ?? [];
      data = { games: snapshotData.games, upcoming, generated_at: snapshotData.generated_at, date, through: streamHeatThrough(date, now) };
      const steamPages = new Map((snapshotData.public_catalog?.games || []).flatMap(raw => {
        const profile = RadarData.normalize(raw, true);
        return profile ? [[String(profile.appid), RadarData.detailURL(profile)]] : [];
      }));
      const entryOf = game => {
        const record = archive?.index.games[game.game_id];
        const profileHref = steamStoreLinks(game).map(item => steamPages.get(item.steam_appid)).find(Boolean)
          ?? referencePages.get(String(game.game_id)) ?? null;
        return { game, record, date, state: 'loading', profileHref, consoleId: profileHref ? null : canonicalID(game.igdb_id),
          href: record?.archive_eligible === true && Array.isArray(record.months) && record.months.length ? heatHref(game.game_id, date, record) : null };
      };
      entries = planEntries(snapshotData).map(({ game, upcoming: before }) => before ? { ...entryOf(game), upcoming: true } : entryOf(game));
      // The published list when it was worked out from this very snapshot and index; a game it lacks is worked out here.
      let usable = Boolean(plan && archive && plan.date === date && plan.snapshot_generated_at === snapshotData.generated_at
        && plan.index_generated_at === archive.index.generated_at);
      if (usable && channelKey(channel) !== channelKey(plan.channel)) {
        const file = await (planSlots ?? readSlots(plan, force));
        if (!active()) return;
        if (validPlanSlots(file, plan)) slots = file; else usable = false;
      }
      if (usable) {
        published = plan;
        for (const entry of entries) {
          const item = plan.games[entry.game.game_id];
          if (!item) continue;
          settle(entry, item);
          done++;
        }
      }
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
        extras.push((ahead.consoles ?? RadarStorage.loadNintendo(fresh)).then(catalog => {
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
        }));
      }
      // Steam Advance Access for the games before their release: the cards' early-play line, and early
      // play's opening, from which a game worked out here is judged as if launched (plan-list.js earlyStarts).
      let early = Promise.resolve(null);
      if (upcoming.length) {
        const pending = { document: null };
        facts = pending;
        const loading = (ahead.facts ?? RadarStorage.loadStoreFacts(fresh)).catch(() => null);
        // A console version playable before Steam opens early play then (the published list's openings).
        early = loading.then(document => launchTimes(null, earlyStarts(document), plan?.openings).early);
        extras.push(loading.then(document => {
          if (!active() || facts !== pending || !document) return;
          pending.document = document;
          for (const entry of entries) if (entry.plan?.pre || entry.plan?.launch?.anchor?.kind === 'early_play') entry.cards = null;
          schedule();
        }));
      }
      // Worked out here, today's cards also hold yesterday's facts for their marks.
      const compare = date === today && !usable;
      const yesterday = compare ? readYesterdayList(dayOf(dateStart(date) - 1)) : null;
      const keepBefore = async listed => { before = new Map(listedBefore(entries.filter(entry => entry.plan).map(entry => [entry.game.game_id, entry.plan.before]), listed)); marks = null; };
      // Where a console version can be played before Steam, its time (plan-list.js launchTimes).
      const times = launchTimes(releaseTimes(snapshotData), null, plan?.openings).times;
      // The visible games first, a few at a time.
      const first = visibleIds();
      const order = entries.filter(entry => entry.state === 'loading')
        .sort((a, b) => Number(first.has(b.game.game_id)) - Number(first.has(a.game.game_id)));
      const inTurn = async (list, take, going) => {
        let next = 0;
        const worker = async () => { while (next < list.length && going()) await take(list[next++]); };
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      };
      // Every game here after all, for a 我的台 whose file cannot be read; the cards stay until all are done.
      workOutAll = async token => {
        const going = () => token === request && !signal.aborted, listed = date === today ? readYesterdayList(dayOf(dateStart(date) - 1)) : null, found = [];
        await inTurn(entries.filter(entry => entry.state === 'ready' && !entry.plan.facts), async entry => {
          found.push([entry, await observeGame(entry, archive, date, now, times, entry.upcoming ? await early : null, date === today)]);
        }, going);
        const known = await listed;
        if (!going()) return;
        for (const [entry, result] of found) settle(entry, result);
        if (date === today) { published = null; await keepBefore(known); }
      };
      await inTurn(order, async entry => {
        const result = await observeGame(entry, archive, date, now, times, entry.upcoming ? await early : null, compare);
        if (!active()) return;
        done++;
        settle(entry, result);
        schedule();
      }, active);
      if (!active()) return;
      if (compare) {
        await keepBefore(await yesterday);
        if (!active()) return;
        for (const entry of entries) entry.cards = null;
      }
      if (hold) await Promise.allSettled(extras);
      if (!active()) return;
      hold = false;
      if (frame) cancelAnimationFrame(frame);
      render();
    } catch {
      if (!active()) return;
      status.textContent = '觀測資料暫時無法讀取。請按重新讀取。';
      results.replaceChildren();
    } finally {
      if (active()) {
        hold = false;
        results.setAttribute('aria-busy', 'false'); refresh.disabled = false;
        Promise.allSettled(extras).then(() => { if (active()) pageSettled(); });
      }
    }
  }

  const rerender = () => { saveURL(); render(); };
  dateInput.addEventListener('change', () => {
    const now = Date.now(), date = streamHeatDate(dateInput.value, now);
    selectedDate = date === dayOf(now) ? null : date;
    load();
  }, { signal });
  refresh.addEventListener('click', () => load(true), { signal });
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

  // The list's state lives in the address: search, sort, region and chip.
  function readURL() {
    const params = new URLSearchParams(location.search);
    search.value = (params.get('q') || params.get('stream_q') || '').slice(0, 160);
    sortSelect.value = SORTS.includes(params.get('sort')) ? params.get('sort') : 'advice';
    const region = params.get('region') ?? params.get('stream_region');
    regionSelect.value = VIEWS.includes(region) ? region : 'both';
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
  return { destroy() { events.abort(); archive.destroy(); earlyTicker?.dispose(); clearTimeout(searchTimer); if (frame) cancelAnimationFrame(frame); } };
}

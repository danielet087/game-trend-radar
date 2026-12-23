import { openPlace, prepared, settle as pageSettled } from '../../shared/first-screen.js';
import { RadarStorage } from '../../data/storage.ts';
import { RadarData } from '../../domain/index.mjs';
import { earlyPlay, storeFacts } from '../detail/store.js';
import { demoTickerItem, earlyList, earlyTickerItem } from '../detail/early-ticker.js';
import { createFlipTicker } from '../../shared/flip-ticker.js';
import { keepSetting, setting } from '../../shared/settings.js';
import { archiveGames, selectArchive } from './archive-model.js';
import { createTwitchArchive } from './archive.js';
import { forRegion } from './audience-region.js';
import { steamStoreLinks } from './identity.js';
import { canonicalID, HOUR } from './metrics.js';
import { audienceNote, node, pendingLegacyMeasurement } from './presentation.js';
import { PLANNING_SORTS, dateStart, dayOf, detailHref, validIndex } from './series.js';
import { searchGames } from './search.js';
import { matches, select } from './selection.js';
import { latestHistorySnapshot } from './history.js';
import { readCurrentTwitchSnapshot, readPublishedJSON } from './load.js';
import { normalize } from './snapshot.js';
import { publicCatalog } from './model.js';
import { steamAppOf } from './launches.js';
import { compactCount, formatCount as fmt } from './number-format.js';
import { bindInfoNotes, infoHeading, infoPair } from './info-notes.js';
import { CHART_SPAN, adviceOf, launchMeta, shortDate, sparkPoints, verdictState } from './verdict-words.js';
import { FAMILIES, LABELS, LABEL_ORDER, REGIONS, REGION_NAMES, fitText, groupInfo, groupSummary, leadRegion, listedGroup, slotTrend, spreadText, watchedText } from './fit-words.js';
import { SLOT_DEFAULTS, slotLabel } from './stream-slot-model.js';
import { channelFields, channelKey, channelText, hasMyChannel, onMyChannelChange, readMyChannel, saveMyChannel } from './my-channel.js';
import { compareMine, mineKey } from './plan-ranks.js';
import { PRE_CALLS, PRE_TAGS, doorMark, doorWords, earlyPlayText, prereleaseDate, upcomingLaunch } from './prerelease-words.js';
import { PLAN_PATH, PLAN_SLOTS_PATH, pastPlanPath, pastSlotsPath, tableFit, validPlan, validPlanSlots } from './plan-file.js';
import { changeMark, labelsOf, planDate, planEntries, slotViews, unpackFacts } from './plan-view.js';
import { createPlanTerms } from './plan-terms.js';

// Every judgement on this page was worked out by the deploy (plan-file.js names
// the files); the page shows them and works out only the slot's own numbers.

const SORTS = PLANNING_SORTS;
// The current hour's sorts order games as the old observation list did.
const NOW_SORTS = { now: 'viewers', streamers: 'streamers', median: 'median' };
const LIST_ORDER = [...LABEL_ORDER, 'none'];
const GROUP_TITLES = { ...LABELS, none: '沒有每小時紀錄' };
// 先不要 and what has no label yet: one line each, until opened, picked by a chip or searched.
const FOLDED_GROUPS = [...FAMILIES.at(-1)[1], 'unknown', 'none'];
const CHIP_GROUPS = FAMILIES.flatMap(([, labels]) => labels);
// A group shows its first cards; the rest open with a button.
const GROUP_PREVIEW = 6;
const clock = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const updatedAt = value => Number.isFinite(Date.parse(value)) ? clock.format(new Date(value)).replace(/\s+/, ' ') : '';
const amount = value => value == null ? '—' : fmt(value);
// The ⓘ of the groups (fit-words.js groupInfo has the others').
const PRE_INFO = ['還沒正式上市，但最近 3 天已經有人在播。名字下面第一行是現在能播什麼，第二行只寫一個日期：有還沒開放的豪華版就寫豪華版，沒有才寫正式上市。',
  'Demo 可以播：Steam 或 PS5 商店有免費 Demo，誰都能下載來播。',
  '查不到公開試玩：Steam 和 PS5 商店都沒有 Demo，可能是封測、預購測試，或只發給部分實況主。',
  `${PRE_CALLS.plan}：很多台在播，而且有 Demo。以前這樣的遊戲，上市第一天多半很多人看。`,
  `${PRE_CALLS.day}：很多台在播，但查不到 Demo，等上市當天再排。`,
  `${PRE_CALLS.wait}：人多但多半是一兩台在播，或人還不多。正式上市或豪華版提前玩開放後第一個小時，網站就會先判斷首日。`,
  '中文區也有人播：中文台最近 3 天也有人看。',
  '豪華版提前玩是完整的遊戲：一開放就照上市判斷，移到其他組。'];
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

// The list of a date as the deploy worked it out; null when it cannot be read. Until
// the first deploy after midnight, yesterday's is still the one published for today.
async function readResult(paths, validate, force) {
  for (const path of paths) {
    const result = await RadarStorage.readJSONResult(path, validate, { force, allowStale: false }).catch(() => null);
    if (result?.data) return result.data;
  }
  return null;
}
const readPlan = (date, today, force) => date === today ? readResult([PLAN_PATH], validPlan, force)
  : readResult([pastPlanPath(date), PLAN_PATH], value => validPlan(value) && value.date === date, force);
// The labels of every other 我的台, from the same run as `plan` (any, when it is not known yet).
const readSlots = (date, today, plan, force = false) => date === today ? readResult([PLAN_SLOTS_PATH], value => validPlanSlots(value, plan), force)
  : readResult([pastSlotsPath(date), PLAN_SLOTS_PATH], value => validPlanSlots(value, plan) && value.date === date, force);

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
 * A 提前試玩 card's advice chip (adviceOf: 值得開, 值得試播, 先觀察, …) with the state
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

/**
 * A 黑馬 label that says why (the owner, 2026-12-23: 「縮減起來 作成類似 "i"」): the whole label is
 * the ⓘ of its note, `lines` (plan-game.js horseWhy). A mouse over it opens the note as well (CSS).
 * Without lines, in a list from before then, only the label.
 */
function horseLabel(label, lines, id) {
  if (!lines) return label;
  const box = node('div', 'tw-plan-horse'), { button, note } = infoPair({ id, label: `${label.textContent}：為什麼`, lines });
  label.append(...button.childNodes);
  button.append(label);
  box.append(button, note);
  // Opened by a click or a key, it closes once the mouse or the focus is gone; a finger closes it by a tap elsewhere.
  const leave = event => { if ((event.pointerType ?? 'mouse') === 'mouse' && button.getAttribute('aria-expanded') === 'true') button.click(); };
  box.addEventListener('pointerleave', leave);
  box.addEventListener('focusout', leave);
  return box;
}

// A card's name on one line, cut short with its full name on hover (the
// owner, 2026-12-03 13:41: 「名字部分再優化一下 改短一點 只講重點」): the
// row beside it keeps the advice chip whole, so nothing leaves the card.
function cardTitle(text) {
  const element = node('h3', '', text);
  element.title = text;
  return element;
}

// The line under the name: 今天新進 or 昨天還… (plan-view.js changeMark), the launch's part, then how it plays
// (「搶先體驗中・第一人稱射擊・玩家對戰」, 2026-12-23, the owner). Null with nothing to say.
function metaLine(meta, play, mark = null) {
  const line = node('div', 'tw-plan-sub');
  if (mark) {
    const badge = node('span', 'tw-plan-mark', mark.text);
    badge.dataset.kind = mark.kind;
    line.append(badge);
  }
  if (meta) line.append(meta);
  if (play?.length) line.append(node('span', 'tw-plan-play', play.join('・')));
  return line.childNodes.length ? line : null;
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

/**
 * A region's block: its name with the label (or nothing for 提前試玩), the reason, the viewers,
 * and a row of pictures: the week's line with the change, and how much the biggest channel has.
 * The number is 你的時段's unless `value.per` says otherwise in front of it. `mark` draws the label's chip.
 */
function regionBlock(region, value, { label = null, why = null, dim = false, mark = element => element } = {}) {
  const box = node('div', 'tw-plan-region'), who = node('div', 'tw-plan-who'), reason = node('div', 'tw-plan-why');
  box.dataset.region = region;
  if (label) box.dataset.label = label;
  if (dim) box.dataset.dim = 'true';
  who.append(node('span', 'tw-plan-region-name', REGION_NAMES[region]), ...(label ? [mark(chip({ group: label }, LABELS[label]))] : []));
  if (why) reason.append(why);
  const number = node('div', 'tw-plan-number'), counted = value && !value.none && value.value !== '—';
  if (value?.per) number.append(node('span', 'tw-plan-per', value.per));
  number.append(node('strong', '', value?.value ?? '—'), ...(counted ? [node('small', '', '人')] : []));
  if (value?.none) number.dataset.none = '';
  box.append(who, reason, number);
  const graphs = node('div', 'tw-plan-graphs');
  if (value?.spark) graphs.append(drawSpark(value.spark));
  if (value?.trend) {
    const trend = node('span', 'tw-plan-trend'), change = /^([↑↓] )(?:比前 3 天)?(.+)$/.exec(value.trend);
    // 比前 3 天 is left out on the narrowest phones (CSS).
    trend.append(...(change ? [change[1], node('span', 'tw-plan-base', '比前 3 天'), change[2]] : [value.trend]));
    if (value.direction) trend.dataset.direction = value.direction;
    graphs.append(trend);
  }
  if (value?.watched && Number.isFinite(value.share)) {
    const bar = node('span', 'tw-plan-share'), fill = node('i');
    bar.setAttribute('aria-hidden', 'true');
    fill.style.width = `${Math.round(value.share * 100)}%`;
    bar.append(fill);
    graphs.append(bar, node('span', 'tw-plan-spread', spreadText(value.share)));
  }
  if (graphs.childNodes.length) box.append(graphs);
  return box;
}

// A region's numbers in 你的時段, or those of the hours since the launch until a slot has closed.
function slotValue(region, slot, plan) {
  if (region === 'zh' && plan.silent) return { value: '沒有中文台', none: true };
  if (!Number.isFinite(slot?.viewers)) {
    const value = plan.tiles[region];
    return value && { ...value, per: value.per ?? '每天' };
  }
  const trend = slotTrend(slot);
  return { value: compactCount(slot.viewers), trend: trend.text, direction: trend.direction,
    // The Chinese line's height is at least its heat line: a few viewers are not drawn as a surge.
    spark: sparkPoints(slot.week, CHART_SPAN[region]),
    watched: watchedText(region === 'zh' ? plan.watched : { night: null, count: slot.watched }), share: slot.share };
}

// A 上市前 card's numbers: the busiest hour of the last three days in each
// region, with each hour of them drawn beside it.
function preValue(region, activity) {
  if (region === 'global') return { per: '最近 3 天最高', value: compactCount(activity.peak.viewers),
    trend: `那小時 ${fmt(activity.peak.channels)} 台在播`, spark: sparkPoints(activity.values.global) };
  const { viewers, channels } = activity.zh;
  return { per: '最近 3 天最高', value: compactCount(viewers), trend: viewers ? `最多 ${fmt(channels)} 台` : '還沒人播',
    spark: sparkPoints(activity.values.zh, CHART_SPAN.zh) };
}

export function initStreamPlanningPage() {
  const $ = id => document.getElementById(id);
  const events = new AbortController(), { signal } = events;
  const status = $('streamPlanStatus'), results = $('streamTrendResults'), dateInput = $('streamDate');
  const search = $('gameSearch'), sortSelect = $('gameSort'), regionSelect = $('audienceRegion');
  const refresh = $('streamRefresh'), filters = $('planFilters'), filterToggle = $('planFilterToggle');
  const archiveBox = $('streamArchiveMatches'), archiveMatches = $('streamGameMatches'), archiveAll = $('streamArchiveAll');
  // Steam editions that play early, one at a time (renderEarly).
  // It leads 提前試玩, inside the list; the prepared page may carry it there already.
  const earlyRoot = $('planEarlyPlay') ?? node('section', 'flip-ticker');
  if (!earlyRoot.id) { earlyRoot.id = 'planEarlyPlay'; earlyRoot.hidden = true; }
  const earlyTicker = createFlipTicker(earlyRoot, { label: '提前玩', title: '提前玩：買豪華版提前玩，或播免費 Demo',
    lead: count => `${count} 款・資料來自 Steam 商店的「提前玩」（Advance Access）和免費 Demo，主機版不算`, note: '時間都是台灣時間。' });
  let source = null, snapshot = null, request = 0, selectedDate = null, searchTimer, frame = 0;
  // The page came with its list (shared/first-screen.js): it stays until every file is in, then one drawing takes its place.
  let hold = false;
  let entries = [], loaded = null, data = null, group = 'all';
  // `channel` is what the cards show; `wanted` what is set, until its labels are ready (moveChannel).
  let view = 'current', started = false, channel = readMyChannel(), wanted = channel, facts = null;
  // Where the labels come from: the published list of the date and its file for every other 我的台.
  // `unread` while that second file cannot be read: the cards then keep the setting they have.
  let published = null, slots = null, marks = null, unread = false;
  // Groups whose 再看 was pressed, and FOLDED_GROUPS that are open (kept in the address).
  const expanded = new Set(), opened = new Set();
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

  // 我的台: the setting every label is for, shared with the game page. Until it is set, a line asks for it.
  const channelBox = $('planChannel'), channelToggle = $('planChannelToggle');
  const channelSelects = [$('planChannelViewers'), $('planChannelStart'), $('planChannelEnd')], fields = channelFields(channelSelects);
  function showChannel() {
    fields.show(wanted);
    $('planChannelSummary').textContent = channelText(wanted);
    $('planChannelAsk').hidden = hasMyChannel();
  }
  function setChannel(next) {
    const same = channelKey(next) === channelKey(wanted);
    wanted = next;
    showChannel();
    if (!same) moveChannel();
  }
  showChannel();
  for (const select of channelSelects) select.addEventListener('change', () => saveMyChannel(fields.read()), { signal });
  $('planChannelKeep').addEventListener('click', () => {
    saveMyChannel(wanted);
    // The line goes, and the keyboard goes on from the row it stood in: one button on a phone, else the fields.
    for (const place of [channelSelects[0], channelToggle]) place.focus({ preventScroll: true });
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

  // 我的條件 and ♡ 只看收藏: which of the games are listed, here and in the 提前玩 ticker.
  const terms = createPlanTerms($, { signal, changed: () => rerender() });

  // The region chosen here is the one the next visit opens with; an address that names one comes first.
  const keptRegion = () => VIEWS.includes(setting('region')) ? setting('region') : 'both';
  function saveURL() {
    const url = new URL(location.href);
    // Both regions go without saying, unless this visitor would get another one then.
    for (const [key, value, fallback] of [['q', search.value.trim(), ''],
      ['sort', sortSelect.value, 'advice'], ['region', regionSelect.value, keptRegion() === 'both' ? 'both' : ''], ['group', group, 'all'],
      ['open', FOLDED_GROUPS.filter(key => opened.has(key)).join(), ''], ['saved', terms.savedOnly ? '1' : '', '']]) {
      if (value === fallback) url.searchParams.delete(key); else url.searchParams.set(key, value);
    }
    // state: the source buttons' choice until 2026-12-01; the list holds the tracked games only.
    for (const key of ['stream_q', 'stream_limit', 'stream_hour', 'stream_region', 'state']) url.searchParams.delete(key);
    if (selectedDate) url.searchParams.set('stream_date', selectedDate); else url.searchParams.delete('stream_date');
    history.replaceState(null, '', url);
  }

  // The one number of the snapshot's hour a sort goes by, for the region the
  // list is grouped by: viewers, channels or the median of the qualifying
  // channels. A past date shows that day's last snapshot (當時).
  function nowLine(game, region, sort) {
    const line = node('span', 'tw-plan-now'), metric = NOW_SORTS[sort] ?? 'viewers', retained = game.observation_status === 'retained';
    const label = data && data.date !== dayOf(Date.now()) ? '當時' : '現在';
    const say = text => { line.textContent = text; return line; };
    if (pendingLegacyMeasurement(game)) return say(`${label}：待首次完整量測`);
    const view = region === 'zh' ? forRegion(game, 'zh') : game;
    if (view.audience_region_status === 'unavailable') return say(`${label}：未收集中文區`);
    const when = retained ? `上次觀測 ${updatedAt(game.observation_at)} ` : `${label} `, strong = value => node('strong', '', amount(value));
    if (metric === 'median') {
      const audience = view.filtered_audience ?? {}, median = audience.median_viewer_count;
      line.append(`${retained || label === '當時' ? when : ''}每台中位數 `, ...(median == null ? [`—（${audienceNote(audience)}）`] : [strong(median), ' 人']));
    } else if (!retained && view.viewer_count === 0 && !(view.streamer_count > 0)) return say(`${label}沒有人播`);
    else line.append(when, ...(metric === 'streamers' ? [strong(view.streamer_count), ' 台在播'] : [strong(view.viewer_count), ' 人看']));
    return line;
  }

  /**
   * An entry's labels and slot numbers for 我的台 ({ fit, slot }), kept per
   * setting: the published list has the default one's, its other file every
   * other's. Null while that one is not read.
   */
  function judged(entry, setting = channel) {
    const key = channelKey(setting);
    entry.judged ||= {};
    if (entry.judged[key]) return entry.judged[key];
    const id = entry.game.game_id;
    let result = null;
    if (published && key === channelKey(published.channel)) result = { fit: entry.fit, slot: entry.slot };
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
      const fit = slots ? tableFit(slots.previous, id, channel) : null;
      marks.labels.set(id, published && key === channelKey(published.channel) ? published.previous?.groups[id] ?? null : fit && labelsOf(fit));
    }
    return marks.labels.get(id);
  }

  // 今天新進 / 昨天還…: today's list against the end of yesterday's (plan-list.js).
  function markOf(entry) {
    if (entry.state !== 'ready' || !published?.previous || published.date !== entry.date) return null;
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

  function buildCard(entry, region, sort) {
    const { game, plan } = entry, { fit, slot } = judged(entry), earlyLaunch = plan.launch?.anchor?.kind === 'early_play';
    const card = node('article', 'tw-plan-card');
    card.dataset.game = game.game_id; card.dataset.group = listedGroup(labelsFor(entry), regionSelect.value);
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name'), titleRow = node('div', 'tw-plan-title-row');
    titleRow.append(cardTitle(game.game_name));
    name.append(titleRow);
    const mark = markOf(entry);
    if (mark) card.dataset.mark = mark.kind;
    const meta = metaLine(entry.meta && node('span', 'tw-plan-meta', entry.meta), entry.play, mark);
    if (meta) name.append(meta);
    // Early play open before the launch: which edition plays (as on a 提前試玩 card).
    const early = earlyLaunch ? earlyPlayText(accessOf(entry), namesOf(entry), launchAtOf(entry), entry.asOf) : '';
    if (early) name.append(node('span', 'tw-plan-early', early));
    if (NOW_SORTS[sort]) name.append(nowLine(game, region, sort));
    const lead = leadOf(entry), regions = shownRegions();
    // Why it is 黑馬, on its label under the name or in a region's block. The numbers are worldwide, said so beside 中文區 alone.
    const lines = plan.horseWhy?.map((line, i, all) => i === all.length - 1 && !regions.includes('global') ? `全球${line}` : line);
    if (plan.horse && !regions.some(key => fit[key][0] === 'horse')) {
      const box = node('div', 'tw-plan-tags');
      box.append(horseLabel(tag(plan.horse), lines, `horse-${game.game_id}`));
      name.append(box);
    }
    name.append(links(entry));
    head.append(cover(game), name);
    // Each region's label, why, viewers and pictures, for 我的台.
    card.append(head, ...regions.map(key => regionBlock(key, slotValue(key, slot[key], plan), { label: fit[key][0],
      why: fitText(fit[key], { ahead: slot[key]?.ahead, early: earlyLaunch }), dim: key !== lead && FOLDED_GROUPS.includes(fit[key][0]),
      ...(fit[key][0] === 'horse' && { mark: label => horseLabel(label, lines, `horse-${game.game_id}-${key}`) }) })));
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

  // 提前試玩: one conclusion, whether to plan the launch day (plan-prerelease.js), on an
  // advice chip beside the name: 值得試播, 首日值得排 or 先觀察, the state and why on hover.
  function buildPreCard(entry, region, sort) {
    const { game } = entry, activity = entry.plan.pre, { call, verdict, tags } = activity;
    const card = node('article', 'tw-plan-card tw-plan-pre');
    card.dataset.game = game.game_id; card.dataset.group = 'pre'; card.dataset.call = call;
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name'), titleRow = node('div', 'tw-plan-title-row');
    titleRow.append(cardTitle(game.game_name), adviceChip(verdict, [hintLine(verdict)], `tip-${game.game_id}`));
    name.append(titleRow);
    // What can be streamed now, then one date (the owner, 2026-12-23). A list from before then has no `door`.
    if (activity.door) {
      const words = doorWords(activity.door, entry.date), line = node('span', 'tw-plan-door');
      line.append(doorMark(words, node), words.stores);
      name.append(line);
    }
    const on = prereleaseDate(entry.record, entry.date, activity.door?.early, namesOf(entry)), day = on && node('span', 'tw-plan-meta', on.text);
    if (on?.detail) day.title = on.detail;
    const line = metaLine(day, entry.play);
    if (line) name.append(line);
    if (NOW_SORTS[sort]) name.append(nowLine(game, region, sort));
    name.append(links(entry));
    head.append(cover(game), name);
    // What stood out while it was streamed, in the region it is about.
    const why = region => {
      const found = tags.filter(key => (key === 'zh' ? 'zh' : 'global') === region);
      if (!found.length) return null;
      const box = node('div', 'tw-plan-tags');
      box.append(...found.map(key => tag(PRE_TAGS[key], key === 'narrow' ? 'warn' : 'open')));
      return box;
    };
    card.append(head, ...shownRegions().map(key => regionBlock(key, preValue(key, activity), { why: why(key) })));
    return card;
  }

  // The game page opens on the card's region, and its back link returns to the list as it is now.
  function pointBack(entry) {
    const analysis = entry.cards?.card.querySelector('.tw-plan-action-main');
    if (analysis) analysis.href = heatHref(entry.game.game_id, entry.date, entry.record, leadOf(entry));
  }

  function cardFor(entry, region, sort) {
    const key = `${regionSelect.value}|${channelKey(channel)}|${NOW_SORTS[sort] ?? ''}`;
    if (entry.cards?.key !== key) entry.cards = { key, card: entry.plan?.pre ? buildPreCard(entry, region, sort) : buildCard(entry, region, sort) };
    const { card } = entry.cards;
    card.dataset.view = regionSelect.value === 'both' ? 'both' : 'one';
    pointBack(entry);
    return card;
  }

  function plainRow(entry, region, sort) {
    const row = node('article', 'tw-plan-card tw-plan-plain');
    row.dataset.game = entry.game.game_id; row.dataset.group = entry.state;
    const head = node('div', 'tw-plan-game'), name = node('div', 'tw-plan-name');
    name.append(node('h3', '', entry.game.game_name), node('span', 'tw-plan-meta', entry.message ?? ''),
      nowLine(entry.game, region, sort));
    const profile = profileLink(entry);
    if (profile) {
      const box = node('div', 'tw-plan-links');
      box.append(profile);
      name.append(box);
    }
    head.append(cover(entry.game), name);
    row.append(head);
    return row;
  }

  // At the top of 提前試玩 (11-30 evening, the owner's asks): every game before its
  // launch whose Steam edition plays early, streamed yet (提前試玩) or not, in
  // a ticker of its own that shows one at a time (shared/flip-ticker.js);
  // then those with a free Steam demo out (2026-12-04, the owner: 「跑馬燈
  // 多資訊通知有demo版可以玩」), the soonest launch first.
  function renderEarly() {
    const before = entry => entry.plan?.launch?.stage === 'prelaunch' || entry.plan?.launch?.anchor?.kind === 'early_play';
    const ahead = !facts?.document || search.value.trim() ? [] : entries.filter(entry => before(entry) && terms.ask(entry).listed);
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
    // 還沒人播: no 提前試玩 card, or, once early play is open, no card of its own.
    const listed = entry => entry.plan.pre || (entry.plan.launch?.anchor?.kind === 'early_play' && entry.state === 'ready');
    const shown = items.map(({ entry, play, launch }) => ({ name: entry.game.game_name, play, launch: launch.label, extra: listed(entry) ? '' : '還沒人播' }));
    const shownDemos = demos.map(({ entry, demo, launch }) => ({ name: entry.game.game_name, demo, launch: launch.label, extra: listed(entry) ? '' : '還沒人播' }));
    earlyTicker.render([...shown.map(item => earlyTickerItem({ ...item, verb: '播', now })), ...shownDemos.map(item => demoTickerItem({ ...item, verb: '播', now }))],
      [...items.map(({ entry, play }) => `${entry.game.game_id}:${play.startsAt}:${play.open}:${!!entry.plan.pre}`),
        ...demos.map(({ entry, demo }) => `${entry.game.game_id}:demo:${demo.releasedAt}:${!!entry.plan.pre}`)].join('|'),
      earlyList([...shown, ...shownDemos], { now, verb: '播' }));
  }

  const rowsOf = (key, list, region, sort) => list.map(entry => key === 'none' ? plainRow(entry, region, sort) : cardFor(entry, region, sort));

  // One line for a group of FOLDED_GROUPS: its name, how many, and 展開.
  const folds = key => FOLDED_GROUPS.includes(key) && group === 'all' && !search.value.trim() && !terms.savedOnly;
  function foldedSection(key, list, region, sort) {
    const section = node('section', 'tw-plan-group tw-plan-folded'), heading = node('h2'), button = node('button', 'tw-plan-fold');
    section.dataset.group = key;
    button.type = 'button';
    button.setAttribute('aria-expanded', 'false');
    button.append(node('span', '', GROUP_TITLES[key]), node('span', 'tw-plan-count', `${fmt(list.length)} 款`), node('span', 'tw-plan-fold-word', '展開'));
    button.addEventListener('click', () => fold(section, true, key, list, region, sort));
    heading.append(button);
    section.append(heading);
    return section;
  }
  // Opens or closes a group in its place: the rest of the list stays, so the page does not move.
  function fold(section, open, ...rest) {
    if (open) opened.add(rest[0]); else opened.delete(rest[0]);
    saveURL();
    const next = open ? groupSection(...rest) : foldedSection(...rest);
    section.replaceWith(next);
    next.querySelector('.tw-plan-fold').focus({ preventScroll: true });
    entries.forEach(pointBack);
    noteSlot();
  }

  // Whose viewers the numbers are, once: at the first group that shows 你的時段.
  function noteSlot() {
    results.querySelector('.tw-plan-slot')?.remove();
    const number = results.querySelector('.tw-plan-card:not(.tw-plan-pre) .tw-plan-number:not([data-none], :has(.tw-plan-per))');
    number?.closest('.tw-plan-group').querySelector('.tw-plan-group-head').append(node('span', 'tw-plan-slot', `人數是你的時段 ${slotLabel(channel)}`));
  }

  function groupSection(key, list, region, sort) {
    const section = node('section', 'tw-plan-group');
    section.dataset.group = key;
    const title = GROUP_TITLES[key];
    const { wrap, heading, button } = infoHeading('h2', title, { id: `group-${key}-info`, label: `${title}的標準`,
      lines: key === 'pre' ? PRE_INFO : groupInfo(key), className: 'tw-plan-group-head' });
    // How many, and the rule in one line; the ⓘ note has all of it.
    if (list.length) wrap.insertBefore(node('span', 'tw-plan-count', `${fmt(list.length)} 款`), button);
    const summary = groupSummary(key, regionSelect.value);
    const mine = sort === 'mine' && !['pre', 'none'].includes(key) ? '・你排得到前面的排前面' : '';
    if (summary) wrap.append(node('span', 'tw-plan-group-rule', `${summary}${mine}`));
    if (folds(key)) {
      const close = node('button', 'tw-plan-fold', '收合');
      close.type = 'button';
      close.setAttribute('aria-expanded', 'true');
      close.setAttribute('aria-label', `收合${title}`);
      close.addEventListener('click', () => fold(section, false, key, list, region, sort));
      wrap.append(close);
    }
    section.setAttribute('aria-labelledby', heading.id);
    const open = expanded.has(key) || group !== 'all' || FOLDED_GROUPS.includes(key), shown = open ? list : list.slice(0, GROUP_PREVIEW);
    section.append(wrap, ...(key === 'pre' && !earlyRoot.hidden ? [earlyRoot] : []), ...rowsOf(key, shown, region, sort));
    if (shown.length < list.length) {
      const more = node('button', 'tw-plan-show', `再看 ${list.length - shown.length} 款${title} ↓`);
      more.type = 'button';
      // The rest of the group takes the button's place and the page stays where
      // it is (2026-12-06, the owner: 「點下去都會直接轉移到網頁上方」): no rebuild
      // of the list, and the keyboard carries on from the first new card.
      more.addEventListener('click', () => {
        expanded.add(key);
        const rest = rowsOf(key, list.slice(shown.length), region, sort);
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
    const listed = [...data.games.filter(game => matches(game, 'signals')), ...data.upcoming];
    return new Set(searchGames(listed, search.value).map(game => game.game_id));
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

  // Where an entry is listed: a group, or nowhere (a
  // game before its release that nobody streams).
  function bucketOf(entry) {
    if (entry.state === 'hidden' || (entry.upcoming && entry.state !== 'ready')) return null;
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
    // The early-play list is a dialog inside the list: the list waits until it is closed.
    const dialog = earlyRoot.querySelector('dialog');
    if (dialog.open) { dialog.addEventListener('close', schedule, { once: true, signal }); return; }
    // Before any card moves: a kept card goes into a new group at once.
    const refocus = holdFocus();
    // The current hour's line and sorts read 全球 while both regions are shown.
    const region = regionSelect.value === 'zh' ? 'zh' : 'global', sort = sortSelect.value, ids = visibleIds();
    const buckets = Object.fromEntries(LIST_ORDER.map(key => [key, []]));
    const shown = [], unsure = [];
    let left = 0; // The games there are, but not on 我的條件.
    for (const entry of entries) {
      const key = ids.has(entry.game.game_id) ? bucketOf(entry) : null;
      if (!key) continue;
      const { listed, unknown } = terms.ask(entry);
      if (unknown) unsure.push(unknown);
      if (listed) { buckets[key].push(entry); shown.push(entry); } else left++;
    }
    terms.tell(unsure);
    const ranks = NOW_SORTS[sort] ? nowRanks(shown, sort, region) : null;
    for (const key of LIST_ORDER) {
      if (ranks) buckets[key] = [...buckets[key]].sort((a, b) => ranks.get(a.game.game_id) - ranks.get(b.game.game_id));
      // 提前試玩: the launch days to plan first, then the busier hours.
      else if (key === 'pre') buckets[key] = [...buckets[key]].sort((a, b) => Number(a.plan.pre.call !== 'plan')
        - Number(b.plan.pre.call !== 'plan') || b.plan.pre.peak.viewers - a.plan.pre.peak.viewers);
      else if (key === 'none') continue;
      else buckets[key] = sortGroup(buckets[key], sort);
      // 今天新進 and 昨天還… first in their group.
      if (sort === 'advice') buckets[key] = [...buckets[key]].sort((a, b) => Number(!markOf(a)) - Number(!markOf(b)));
    }
    const parts = [];
    renderEarly();
    // 提前試玩 also stands for its early-play line alone.
    const has = key => buckets[key].length > 0 || (key === 'pre' && !earlyRoot.hidden);
    if (group === 'all') {
      for (const key of LIST_ORDER) if (has(key)) parts.push((folds(key) && !opened.has(key) ? foldedSection : groupSection)(key, buckets[key], region, sort));
    } else if (has(group)) parts.push(groupSection(group, buckets[group], region, sort));
    else parts.push(node('p', 'tw-plan-empty', `目前沒有「${GROUP_TITLES[group]}」的遊戲。`));
    if (data && !shown.length) parts.push(node('p', 'tw-plan-empty', !search.value.trim() ? terms.nothing : left ? `找到 ${left} 款，被「我的條件」濾掉了。` : '找不到遊戲，試試英文名稱或遊戲 ID。'));
    results.replaceChildren(...parts);
    noteSlot();
    refocus?.();
    renderArchive(new Set(shown.map(entry => entry.game.game_id)));
    const counts = { all: shown.length, ...Object.fromEntries(CHIP_GROUPS.map(key => [key, buckets[key].length])) };
    for (const button of document.querySelectorAll('#verdictFilters [data-group]')) {
      button.setAttribute('aria-pressed', String(button.dataset.group === group));
      const count = button.querySelector('.tw-plan-chip-count');
      if (count) count.textContent = data ? fmt(counts[button.dataset.group] ?? 0) : '';
      // A label no game has now is left out, unless it is the one picked.
      button.hidden = !!data && button.dataset.group !== 'all' && button.dataset.group !== group && !counts[button.dataset.group];
    }
    for (const family of document.querySelectorAll('#verdictFilters .tw-plan-family')) family.hidden = !family.querySelector('[data-group]:not([hidden])');
    $('planCurrentCount').textContent = data ? fmt(shown.length) : '';
    writeStatus();
  }

  const schedule = () => { if (!frame) frame = requestAnimationFrame(render); };

  function writeStatus() {
    if (!data) return;
    refresh.hidden = !unread;
    if (!unread && channelKey(wanted) !== channelKey(channel)) { status.textContent = '正在照新設定重算…'; return; }
    const today = dayOf(Date.now()) === data.date;
    const when = today ? `${updatedAt(data.generated_at)} 更新` : `${updatedAt(data.generated_at)} 的觀測`;
    // The deploy kept an earlier list: say from when.
    const judgedAt = published?.snapshot_generated_at !== data.generated_at && updatedAt(published?.computed_at);
    status.textContent = `${when}${judgedAt ? `・判斷是 ${judgedAt} 算的` : ''}`
      + (unread ? `・暫時讀不到你設定的判斷，先照平常 ${fmt(channel.viewers)} 人、${slotLabel(channel)} 顯示` : '');
  }

  // An entry from its published result: a card, or a plain row with the reason. One the list
  // lacks came in after an earlier list was kept.
  function settle(entry, result = { message: '下次更新時判斷' }) {
    Object.assign(entry, { ids: result.ids ?? [], terms: result.terms });
    if (result.plan) {
      const { plan, fit = null, slot = null, play } = result;
      Object.assign(entry, { state: result.state, plan, fit, slot, play, asOf: plan.asOf,
        meta: launchMeta(entry.record, entry.date, plan.launch?.anchor, { dated: false }), judged: null, cards: null });
    } else Object.assign(entry, { state: entry.upcoming ? 'hidden' : 'none', message: result.message, judged: null, cards: null });
  }

  /**
   * Shows the labels of the 我的台 now set, once they are ready: from the
   * list's other file. The cards of the old one stay until then, and when that
   * file cannot be read, with a line that says so.
   */
  let moving = null, askSlots = async () => null;
  const ready = setting => entries.every(entry => entry.state !== 'ready' || judged(entry, setting));
  function moveChannel() {
    if (!data) { channel = wanted; return; }
    const token = request, next = wanted, current = () => token === request && !signal.aborted && channelKey(next) === channelKey(wanted);
    const show = () => { unread = !ready(next); if (!unread) channel = next; schedule(); };
    unread = false;
    if (ready(next)) return show();
    writeStatus();
    moving ??= askSlots().then(file => { if (token !== request) return; slots = file; if (!file) moving = null; });
    moving.then(() => { if (current()) show(); });
  }

  function profileLink(entry) {
    if (!entry.profileHref) return null;
    const link = node('a', 'tw-plan-action', '遊戲頁');
    link.href = entry.profileHref;
    link.setAttribute('aria-label', `遊戲頁（${entry.game.game_name}）`);
    return link;
  }

  async function load(force = false) {
    const now = Date.now(), today = dayOf(now), date = planDate(selectedDate, now);
    dateInput.max = today;
    dateInput.value = date;
    saveURL();
    const token = ++request;
    const active = () => token === request && !signal.aborted;
    hold = token === 1 && prepared();
    if (!hold) { status.textContent = '正在讀取選題清單…'; results.replaceChildren(); openPlace(); }
    entries = []; data = null; facts = null; published = null; slots = null; marks = null; moving = null; unread = false; channel = wanted;
    // What adds to cards already shown: console pages, early play. A page drawn once waits
    // for them too, so there they are asked for with the rest.
    const extras = [], fresh = { force, allowStale: false };
    const ahead = hold ? { consoles: RadarStorage.loadNintendo(fresh), facts: RadarStorage.loadStoreFacts(fresh) } : {};
    for (const file of Object.values(ahead)) file.catch(() => {}); // Handled where it is used, if it is.
    results.setAttribute('aria-busy', 'true'); refresh.disabled = true;
    if (!source || force) {
      const pending = read('./data/twitch_series/index.json', validIndex, force)
        .then(index => ({ index, games: archiveGames(index) }))
        .catch(() => { if (source === pending) source = null; return null; });
      source = pending;
    }
    const planned = readPlan(date, today, force);
    // Another 我的台 than the list's reads its labels before the first cards, so they are grouped once.
    askSlots = async () => published && readSlots(date, today, published, true);
    const planSlots = channelKey(channel) !== channelKey(SLOT_DEFAULTS) ? readSlots(date, today, null, force) : null;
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
        // Also clears the counts and the early-play ticker, which the first screen has from today.
        hold = false;
        render();
        results.replaceChildren();
        refresh.hidden = true;
        status.textContent = `${shortDate(date)} 沒有已發布的觀測快照。`;
        return;
      }
      const upcoming = snapshotData.legacy ? [] : snapshotData.upcoming_games ?? [];
      data = { games: snapshotData.games, upcoming, generated_at: snapshotData.generated_at, date };
      const steamPages = new Map((snapshotData.public_catalog?.games || []).flatMap(raw => {
        const profile = RadarData.normalize(raw, true);
        return profile ? [[String(profile.appid), RadarData.detailURL(profile)]] : [];
      }));
      const entryOf = game => {
        const record = archive?.index.games[game.game_id];
        const profileHref = steamStoreLinks(game).map(item => steamPages.get(item.steam_appid)).find(Boolean)
          ?? referencePages.get(String(game.game_id)) ?? null;
        return { game, record, date, state: 'none', profileHref, consoleId: profileHref ? null : canonicalID(game.igdb_id),
          href: record?.archive_eligible === true && Array.isArray(record.months) && record.months.length ? heatHref(game.game_id, date, record) : null };
      };
      entries = planEntries(snapshotData).map(({ game, upcoming: before }) => before ? { ...entryOf(game), upcoming: true } : entryOf(game));
      if (!plan) throw new Error('判斷結果暫時無法讀取');
      published = plan;
      for (const entry of entries) settle(entry, plan.games[entry.game.game_id]);
      if (channelKey(channel) !== channelKey(plan.channel)) {
        // The two files can come from two deploys, one after the other.
        const file = await planSlots;
        slots = validPlanSlots(file, plan) ? file : await askSlots();
        if (!active()) return;
        if (!ready(channel)) { unread = true; channel = { ...plan.channel }; }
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
      // Steam Advance Access for the games before their release: the cards' early-play line.
      if (upcoming.length) {
        const pending = { document: null };
        facts = pending;
        const loading = (ahead.facts ?? RadarStorage.loadStoreFacts(fresh)).catch(() => null);
        extras.push(loading.then(document => {
          if (!active() || facts !== pending || !document) return;
          pending.document = document;
          for (const entry of entries) if (entry.plan?.pre || entry.plan?.launch?.anchor?.kind === 'early_play') entry.cards = null;
          schedule();
        }));
      }
      if (hold) await Promise.allSettled(extras);
      if (!active()) return;
      hold = false;
      if (frame) cancelAnimationFrame(frame);
      render();
    } catch {
      if (!active()) return;
      status.textContent = '觀測資料暫時無法讀取。請按重新讀取。';
      refresh.hidden = false;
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
    const now = Date.now(), date = planDate(dateInput.value, now);
    selectedDate = date === dayOf(now) ? null : date;
    load();
  }, { signal });
  refresh.addEventListener('click', () => load(true), { signal });
  regionSelect.addEventListener('change', () => { keepSetting('region', regionSelect.value); rerender(); }, { signal });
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
    regionSelect.value = VIEWS.includes(region) ? region : keptRegion();
    opened.clear();
    for (const key of (params.get('open') ?? '').split(',')) if (FOLDED_GROUPS.includes(key)) opened.add(key);
    group = ['all', ...CHIP_GROUPS].includes(params.get('group')) ? params.get('group') : 'all';
    terms.savedOnly = params.get('saved') === '1';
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
  const now = Date.now(), date = planDate(params.get('stream_date'), now);
  selectedDate = date === dayOf(now) ? null : date;
  showView();
  return { destroy() { events.abort(); archive.destroy(); earlyTicker.dispose(); clearTimeout(searchTimer); if (frame) cancelAnimationFrame(frame); } };
}

import { RadarStorage } from '../../data/storage.ts';
import { regionNames, regionOf } from './audience-region.js';
import { fmt, node } from './presentation.js';
import { dateStart } from './series.js';
import { quantile } from './statistics-model.js';
import { HOUR, timestamp } from './metrics.js';
import { currentLaunch, leadText, startLead, taipeiHour } from './launches.js';

// The file the deploy writes (scripts/build_twitch_curves.mjs): the viewers a
// day and whether the day was hot. What counts as hot is not said here.
export const CURVES_SCHEMA = 3;
export const CURVES_PATH = './data/twitch_curves.json';
const DAYS = 7;
const DAY = 24 * HOUR;
const MIN_PEERS = 5;
// A genre's own line needs this many launches. With fewer, every launch of the group was the closer guide
// (2026-12-22, the owner agreed: 同類太少時改跟全部新作比).
const MIN_GENRE_PEERS = 15;
const REFERENCE = Object.freeze({ genre:'同類', all:'全部新作' });
const NS = 'http://www.w3.org/2000/svg';
export const LAUNCH_KINDS = Object.freeze({ release:'Steam 商店上市', early_access:'Steam 搶先體驗', full_release:'Steam 正式上市（結束搶先體驗）' });
const measured = value => Number.isFinite(value) && value >= 0;
const validDaily = values => Array.isArray(values) && values.length === DAYS && values.every(value => value === null || measured(value));
const validHeat = values => Array.isArray(values) && values.length === DAYS && values.every(on => on === null || typeof on === 'boolean');
const validChinese = value => value === undefined || value && validDaily(value.daily) && validHeat(value.heat) &&
  Array.isArray(value.measurement_sources) && value.measurement_sources.length === DAYS &&
  value.measurement_sources.every(source => [null, 'global_census', 'helix_language_filter', 'mixed'].includes(source));
const validLaunch = launch => Object.hasOwn(LAUNCH_KINDS, launch?.kind) && Number.isFinite(dateStart(launch.date)) &&
  Boolean(timestamp(launch.launch_at)) && Boolean(timestamp(launch.start_at)) && ['launch', 'pre_launch'].includes(launch.start_basis) &&
  Date.parse(launch.start_at) <= Date.parse(launch.launch_at) && validDaily(launch.daily) && validHeat(launch.heat) && validChinese(launch.audience_regions?.zh);

// Every launch of a game, its days counted every 24 hours from its start.
export function validCurves(data) {
  return data?.schema_version === CURVES_SCHEMA && Boolean(timestamp(data.generated_at)) && data.genres && typeof data.genres === 'object' &&
    data.games && typeof data.games === 'object' && !Array.isArray(data.games) &&
    Object.values(data.games).every(game => Array.isArray(game?.genres) && game.genres.every(genre => typeof data.genres[genre] === 'string') &&
      Array.isArray(game.launches) && game.launches.length > 0 && game.launches.every(validLaunch));
}

// Early Access launches compare with Early Access launches; releases and full releases with each other.
const group = kind => kind === 'early_access' ? 'early_access' : 'release';

/** The game's entry for a launch kind: its full release, or else its first launch. */
export function launchEntry(game, kind) {
  const launches = game?.launches ?? [];
  return kind === 'full_release' ? launches.find(launch => launch.kind === 'full_release') ?? null
    : launches.find(launch => launch.kind !== 'full_release') ?? null;
}

function launchHeat(days) {
  let hot = 0, observed = 0, longest = 0, run = 0, firstHot = null, firstDrop = null, returnDay = null;
  let sawHot = false;
  days.forEach((on, i) => {
    if (on === null) {
      run = 0; sawHot = false;
      return;
    }
    observed++;
    const day = i + 1;
    if (on) {
      if (sawHot && run === 0) returnDay ??= day;
      hot++; run++;
      longest = Math.max(longest, run);
      firstHot ??= day;
      sawHot = true;
    } else {
      if (run > 0) firstDrop ??= day;
      run = 0;
    }
  });
  return { hot, observed, longest, firstHot, firstDrop, returnDay };
}

const scopedCurve = (launch, region) => region === 'zh' ? launch.audience_regions?.zh : launch;

/**
 * This launch's first week against launches of the same group that had finished
 * their first week before it started: those of its genre when there are enough
 * (`basis` 'genre'), otherwise every one of them ('all'); with too few of those
 * as well there is no line (null). Days end every 24 hours from the start;
 * `until` hides days that ended later.
 */
export function launchComparison(data, id, genre, until = Infinity, region = 'global', kind = null) {
  const launch = launchEntry(data.games[id], kind);
  const start = Date.parse(launch.start_at);
  const published = Date.parse(data.generated_at);
  const cutoff = Number.isFinite(published) ? Math.min(until, published) : until;
  const closedDays = Math.min(DAYS, Math.max(0, Math.floor((cutoff - start) / DAY)));
  const curve = scopedCurve(launch, region);
  const methods = new Set(curve?.measurement_sources?.slice(0, closedDays).filter(Boolean));
  const measurementSource = methods.size > 1 ? 'mixed' : methods.values().next().value;
  const daily = Array.from({ length: DAYS }, (_, i) => i < closedDays ? curve?.daily[i] ?? null : null);
  const older = Object.entries(data.games).flatMap(([otherId, other]) => {
    if (otherId === id) return [];
    return other.launches.flatMap(candidate => {
      if (group(candidate.kind) !== group(launch.kind) ||
          Date.parse(candidate.start_at) + DAYS * DAY > Math.min(cutoff, start)) return [];
      const peer = scopedCurve(candidate, region);
      if (!peer || !peer.daily.every(measured)) return [];
      if (region === 'zh' && (!measurementSource || measurementSource === 'mixed' ||
          !peer.measurement_sources.every(source => source === measurementSource) || peer.heat.includes(null))) return [];
      return [{ peer, sameGenre:other.genres.includes(genre) }];
    });
  });
  const sameGenre = older.filter(entry => entry.sameGenre);
  const basis = sameGenre.length >= MIN_GENRE_PEERS ? 'genre' : older.length >= MIN_PEERS ? 'all' : null;
  const peers = (basis === 'genre' ? sameGenre : basis ? older : []).map(entry => entry.peer);
  const typicalDay = basis ? daily.map((_, i) => quantile(peers.map(peer => peer.daily[i]), .5)) : null;
  const retained = (value, first) => measured(value) && first > 0 ? value / first * 100 : null;
  const remainingOnDay7 = basis
    ? quantile(peers.map(peer => retained(peer.daily.at(-1), peer.daily[0])), .5) : null;
  const peerRuns = basis && closedDays ? peers.map(peer => launchHeat(peer.heat.slice(0, closedDays)).longest)
    .filter(run => run > 0) : [];
  const peerHeat = basis && closedDays ? {
    hot:peerRuns.length, longest:peerRuns.length >= MIN_PEERS ? quantile(peerRuns, .5) : null,
  } : null;
  const gameRemaining = measurementSource === 'mixed' ? null : retained(daily.at(-1), daily[0]);
  return { launch: { ...launch, daily }, basis, peers: peers.length, genrePeers: sameGenre.length, typicalDay, gameRemaining,
    remainingOnDay7, closedDays, heat:launchHeat(curve?.heat.slice(0, closedDays) ?? []), peerHeat,
    region, measurementSource };
}

/** The status line: launch day, kind, where the days start, and the scope. */
export function launchStatus(launch, region, measurementSource) {
  const start = Date.parse(launch.start_at);
  const lead = launch.start_basis === 'pre_launch' ? startLead(Date.parse(launch.launch_at), start) : null;
  const moved = lead === null ? '' : ` · 上市前 ${leadText(lead)}就有人實況，從 ${taipeiHour(start)} 起算`;
  const source = measurementSource === 'mixed' ? ' · 首週量測方式曾切換' : '';
  return `${launch.date} · ${LAUNCH_KINDS[launch.kind]}${moved} · ${regionNames[region]} Twitch${source}`;
}

function svgNode(tag, attrs, value) {
  const element = document.createElementNS(NS, tag);
  for (const [name, setting] of Object.entries(attrs)) element.setAttribute(name, String(setting));
  if (value !== undefined) element.textContent = value;
  return element;
}

function viewerChart(game, typical, region) {
  const svg = svgNode('svg', { viewBox:'0 0 420 174', role:'img', 'aria-label':`上市後首週每日${regionNames[region]}觀眾中位數` });
  const maximum = Math.max(2, ...game.filter(measured), ...(typical || []));
  const x = i => 58 + i * 55;
  const y = value => 142 - value / maximum * 120;
  for (const tick of [0, maximum / 2, maximum]) {
    svg.append(svgNode('line', { x1:x(0), x2:x(DAYS - 1), y1:y(tick), y2:y(tick), class:'tw-launch-grid' }),
      svgNode('text', { x:51, y:y(tick) + 4, 'text-anchor':'end' }, fmt(tick)));
  }
  for (let i = 0; i < DAYS; i++) svg.append(svgNode('text', { x:x(i), y:165, 'text-anchor':'middle' }, `第 ${i + 1} 天`));
  for (const [values, kind] of [[typical, 'peer'], [game, 'game']]) {
    if (!values) continue;
    let path = '', bridge = '', last = null;
    const dots = [];
    values.forEach((value, i) => {
      if (!measured(value)) return;
      // A missed collection day is drawn as a dashed bridge; the missing day keeps no value.
      if (last !== null && last < i - 1) bridge += `M${x(last)} ${y(values[last])} L${x(i)} ${y(value)} `;
      path += `${last === i - 1 ? 'L' : 'M'}${x(i)} ${y(value)} `;
      last = i;
      const dot = svgNode('circle', { cx:x(i), cy:y(value), r:3.4, class:`tw-launch-${kind}` });
      dot.append(svgNode('title', {}, `第 ${i + 1} 天 ${fmt(value)} 人`));
      dots.push(dot);
    });
    if (bridge) svg.append(svgNode('path', { d:bridge, class:`tw-launch-${kind} tw-launch-bridge`, fill:'none' }));
    if (path) svg.append(svgNode('path', { d:path, class:`tw-launch-${kind}`, fill:'none' }), ...dots);
  }
  return svg;
}

function heatSummary({ closedDays, heat, peerHeat, peers, basis }) {
  const summary = node('div', 'tw-launch-heat');
  const heading = node('h3', 'tw-region-caption', '首週熱度');
  summary.append(heading);
  if (!closedDays) {
    summary.append(node('p', 'tw-trial-coverage', '首個完整觀測日尚未發布。'));
    return summary;
  }
  const metrics = node('dl', 'tw-launch-heat-metrics');
  for (const [label, value] of [['有熱度的天數', heat.hot], ['最長連續幾天', heat.longest]]) {
    const item = node('div');
    item.append(node('dt', '', label), node('dd', '', heat.observed ? `${value} 天` : '—'));
    metrics.append(item);
  }
  const coverage = node('p', 'tw-trial-coverage', `前 ${closedDays} 天有 ${heat.observed} 天看得出有沒有熱度`);
  const events = [
    heat.firstHot > 1 && `第 ${heat.firstHot} 天開始有熱度`,
    heat.firstDrop && `第 ${heat.firstDrop} 天熱度變低`,
    heat.returnDay && `第 ${heat.returnDay} 天又有熱度`,
  ].filter(Boolean);
  summary.append(metrics, coverage);
  if (events.length) summary.append(node('p', 'tw-launch-heat-signal', events.join(' · ')));
  if (peerHeat) {
    const duration = peerHeat.longest === null ? '' : ` · 它們最長連續的中位數 ${fmt(peerHeat.longest)} 天`;
    summary.append(node('p', 'tw-trial-coverage', `${REFERENCE[basis]} ${peerHeat.hot}／${peers} 款在前 ${closedDays} 天有過熱度${duration}`));
  }
  return summary;
}

function compactTable({ launch, typicalDay, basis }) {
  const table = node('table', 'tw-compare-table');
  const head = table.createTHead().insertRow();
  const labels = ['每日觀眾', '第 1 天', '第 3 天', '第 7 天'];
  for (const label of labels) {
    const cell = node('th', '', label); cell.scope = 'col'; head.append(cell);
  }
  const body = table.createTBody();
  const rows = [['這款遊戲', launch.daily]];
  if (typicalDay) rows.push([`${REFERENCE[basis]}中位數`, typicalDay]);
  for (const [label, values] of rows) {
    const row = body.insertRow(), cell = node('th', '', label); cell.scope = 'row'; row.append(cell);
    for (const day of [1, 3, 7]) {
      const value = values[day - 1];
      row.append(node('td', '', value === null ? '—' : `${fmt(value)} 人`));
    }
  }
  return table;
}

export function createLaunchCurves({ $, params, onChange, region: regionOfPage = () => 'global', onShow = () => {} }) {
  const section = $('launchCurves'), genre = $('launchCurveGenre'), status = $('launchCurveStatus');
  const results = $('launchCurveResults');
  let pending, game, gameId, cutoff, kind, token = 0;

  function render(data, id) {
    const region = regionOf(regionOfPage());
    const comparison = launchComparison(data, id, genre.value, cutoff, region, kind);
    const { launch, basis, peers, genrePeers, typicalDay, gameRemaining, remainingOnDay7 } = comparison;
    const reference = typicalDay ? `${REFERENCE[basis]}中位數` : null;
    status.textContent = launchStatus(launch, region, comparison.measurementSource);
    results.replaceChildren();
    const legend = node('p', 'tw-launch-legend');
    legend.append(node('span', 'tw-launch-key tw-launch-key-game', '這款遊戲'));
    if (typicalDay) legend.append(node('span', 'tw-launch-key tw-launch-key-peer', `${reference} · ${fmt(peers)} 款`));
    results.append(heatSummary(comparison), legend, viewerChart(launch.daily, typicalDay, region), compactTable(comparison));
    if (basis !== 'genre') results.append(node('p', 'tw-trial-coverage',
      `同類有 ${fmt(genrePeers)} 款首週資料齊全，還不夠多，${basis ? '改跟全部新作比' : '先不畫比較線'}。`));
    if (gameRemaining !== null || remainingOnDay7 !== null) {
      const format = value => value === null ? '—' : `${fmt(value)}%`;
      results.append(node('p', 'tw-trial-coverage', `第 7 天相對第 1 天的觀眾比例 · 這款 ${format(gameRemaining)}${typicalDay ? ` · ${reference} ${format(remainingOnDay7)}` : ''}`));
    }
    // The title follows what the line stands for, so the region and the genre can change it.
    onShow(true, data.genres[genre.value], basis);
  }

  const rerender = () => {
    if (pending) pending.then(data => { if (data && !section.hidden && data.games[gameId]) render(data, gameId); });
  };
  genre.addEventListener('change', () => {
    params.set('launch_genre', genre.value); onChange(); rerender();
  });
  return {
    render: rerender,
    // Days hide after the end of the selected range; the current launch decides
    // which of an Early Access game's two launches is shown.
    async update(id, selectedGame, selectedEnd, refresh) {
      const until = Math.min(Date.now(), selectedEnd + HOUR);
      if (!refresh && game === selectedGame && cutoff === until) return;
      const request = ++token;
      game = selectedGame; gameId = id; cutoff = until; kind = currentLaunch(selectedGame, until)?.kind ?? null;
      section.hidden = true; onShow(false);
      const reference = selectedGame.release_reference;
      if (!reference?.steam_appid || reference.precision !== 'day') return;
      if (refresh) pending = null;
      pending ||= RadarStorage.readJSON(CURVES_PATH, validCurves, { force:refresh, allowStale:false });
      const data = await pending;
      if (request !== token) return;
      if (!data) { pending = null; game = null; return; }
      const entry = data.games[id];
      if (!entry || !launchEntry(entry, kind) || !entry.genres.length) return;
      const choice = params.get('launch_genre');
      genre.replaceChildren(...entry.genres.map(key => {
        const option = node('option', '', data.genres[key]); option.value = key; return option;
      }));
      genre.value = entry.genres.includes(choice) ? choice : entry.genres[0];
      render(data, id);
      section.hidden = false;
    },
    reset() { token++; game = null; gameId = null; section.hidden = true; onShow(false); },
  };
}

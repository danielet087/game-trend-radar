import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { publicCurves } from '../scripts/build_twitch_curves.mjs';
import { RULE_MODULES, ruleFields, ruleModules } from '../scripts/rule-modules.mjs';
import { buildVerdict, buildVerdicts, gamePages, sharedFacts } from '../scripts/build_twitch_verdicts.mjs';
import { directoryReader } from '../scripts/build_twitch_plan.mjs';
import { analyzeCooldown } from '../src/features/twitch/cooldown-model.js';
import { analyzeStreamHeat } from '../src/features/twitch/stream-heat-model.js';
import { fitChecks, fitFacts, fitGame } from '../src/features/twitch/channel-fit.js';
import { LABELS, checkText, fitText, slotTrend } from '../src/features/twitch/fit-words.js';
import { projectRows } from '../src/features/twitch/region-views.js';
import { regionVerdicts } from '../src/features/twitch/trend-verdict.js';
import { launchAdvice, launchAnchor, launchDays } from '../src/features/twitch/launch-model.js';
import { fullSeriesRows, dayOf } from '../src/features/twitch/series.js';
import { channelResult, cooldownRecord, validVerdict } from '../src/features/twitch/verdict-file.js';
import { stoppedDay, twitchEntry, verdictLines } from '../src/features/detail/verdict.js';

// The game pages' results, worked out in the deploy (scripts/build_twitch_verdicts.mjs, game-result.js) and
// read by the page (verdict-file.js).
const HOUR = 3600000, NOW = Date.parse('2026-11-20T04:30:00Z'), FIRST = Date.parse('2026-11-05T16:00:00Z');
const iso = at => new Date(at).toISOString().replace('.000Z', 'Z');

/** A site's data folder: game 1 is followed, busier in the evening; 2 ended and has one big channel. */
function site() {
  const dir = mkdtempSync(join(tmpdir(), 'radar-verdicts-')), hours = {}, rows = { 1: {}, 2: {} };
  for (let at = FIRST; at <= NOW - 30 * 60000; at += HOUR) {
    const hour = iso(at), generated_at = iso(at + 600000), evening = new Date(at + 8 * HOUR).getUTCHours() >= 18;
    hours[hour] = generated_at;
    const viewers = evening ? 5200 : 2600, day = Math.floor((at - FIRST) / HOUR / 24);
    rows[1][hour] = { generated_at, viewer_count: viewers, streamer_count: evening ? 90 : 40, streamer_counts_above_viewers: evening ? [40, 25, 12, 6] : [9, 6, 4, 2],
      largest_stream_viewer_count: 500 };
    if (day < 8) rows[2][hour] = { generated_at, viewer_count: day < 2 ? 4000 : 90, streamer_count: 5, streamer_counts_above_viewers: [2, 1, 1, 1], largest_stream_viewer_count: 80 };
  }
  const record = (id, more) => ({ name: `Game ${id}`, archive_eligible: true, tracking_status: 'active', months: ['2026-11'], first_hour: Object.keys(rows[id])[0],
    last_hour: Object.keys(rows[id]).at(-1), release_reference: { date: '2026-11-06', precision: 'day', source: 'Steam', steam_appid: 10 + id }, ...more });
  const index = { schema_version: 1, timezone: 'Asia/Taipei', generated_at: iso(NOW - 10 * 60000), months: { '2026-11': hours },
    games: { 1: record(1), 2: record(2, { tracking_status: 'ended' }), 3: { ...record(1), archive_eligible: false } } };
  const write = (name, value) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), JSON.stringify(value)); };
  write('twitch_series/index.json', index);
  for (const id of [1, 2]) write(`twitch_series/${id}/2026-11.json`, { schema_version: 1, timezone: 'Asia/Taipei', game_id: String(id), month: '2026-11', hours: rows[id] });
  return { dir, index, write, out: join(dir, 'twitch_verdicts') };
}
const readResult = file => JSON.parse(gunzipSync(readFileSync(file)));

test('the deploy writes every archived game, drops the others and keeps the copy of one that fails', async () => {
  const { dir, out, write } = site();
  try {
    mkdirSync(out);
    writeFileSync(join(out, '99.json.gz'), 'a game no longer archived');
    assert.deepEqual(await buildVerdicts(dir, NOW), { games: 2, built: 2, failed: [] });
    assert.deepEqual(readdirSync(out).sort(), ['1.json.gz', '2.json.gz']);
    for (const id of ['1', '2']) assert.equal(validVerdict(readResult(join(out, `${id}.json.gz`)), id), true);
    assert.equal(validVerdict(readResult(join(out, '1.json.gz')), '2'), false);
    // A game no longer followed is asked just after its last record, the others now.
    assert.deepEqual(['1', '2'].map(id => readResult(join(out, `${id}.json.gz`)).now), [NOW, FIRST + 8 * 24 * HOUR]);
    const before = readFileSync(join(out, '2.json.gz'));
    write('twitch_series/2/2026-11.json', { broken: true });
    const { built, failed } = await buildVerdicts(dir, NOW + HOUR);
    assert.deepEqual([built, failed.map(({ id }) => id)], [1, ['2']]);
    assert.deepEqual(readFileSync(join(out, '2.json.gz')), before);
    assert.ok(existsSync(join(out, '1.json.gz')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a followed game is judged at the hour of today\'s list when both read the same records', () => {
  const { dir, index, write } = site();
  try {
    const at = NOW - 5 * 60000, now = () => sharedFacts(directoryReader(dir), NOW).listed;
    write('twitch_plan.json', { index_generated_at: index.generated_at, date: dayOf(NOW), now: at });
    assert.equal(now(), at);
    write('twitch_plan.json', { index_generated_at: '2026-11-20T03:00:00Z', date: dayOf(NOW), now: at });
    assert.equal(now(), NOW);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the page reads the same labels, four things and cooldown out of the file as the rules give', () => {
  const { dir, index } = site();
  try {
    const read = directoryReader(dir), shared = sharedFacts(read, NOW);
    for (const id of ['1', '2']) {
      const file = JSON.parse(JSON.stringify(buildVerdict(read, shared, id))), record = index.games[id], now = file.now;
      const full = fullSeriesRows(index, { '2026-11': read(`twitch_series/${id}/2026-11.json`) }, id);
      const rows = { global: projectRows(full, 'global'), zh: projectRows(full, 'zh') }, anchor = launchAnchor(record, rows.global, now, null);
      const heat = region => analyzeStreamHeat(rows[region], { game: record, region, date: dayOf(now), now, launchAt: anchor.startAt, starts: [anchor.launchAt] });
      const days = { global: heat('global'), zh: heat('zh') };
      const launch = { ...launchAdvice({ days: launchDays(rows.global, anchor.startAt, now), releaseAt: anchor.startAt, now, rows: rows.global }), anchor };
      const facts = fitFacts({ verdicts: regionVerdicts(days, launch, rows.zh, now), launch, days, asOf: now }, full, rows.zh), labels = new Set();
      for (const viewers of [30, 50, 60, 100]) for (const [start, end] of [[11, 15], [20, 24], [22, 3], [0, 24], [5, 6]]) {
        const channel = { viewers, start, end }, shown = channelResult(file, channel);
        assert.deepEqual(shown.fit, fitGame(facts, channel));
        labels.add(shown.fit.global[0]);
        for (const region of ['global', 'zh']) {
          const words = checks => checks && checks.map(check => [check.key, check.ok, checkText(check, slotTrend(shown.slot[region]))]);
          assert.deepEqual(words(shown.checks[region]), words(fitChecks(facts, channel, region)));
        }
      }
      if (id === '1') assert.ok(labels.size > 1, 'the label follows 我的台');
      for (const region of ['global', 'zh']) {
        const data = analyzeCooldown(rows[region], { region, now: NOW }), shown = cooldownRecord(file, region, rows[region]);
        assert.deepEqual(shown.points, data.points);
        assert.deepEqual(shown.days.map(({ date, startAt, endAt, median, complete }) => [date, startAt, endAt, median, complete]),
          data.days.map(({ date, startAt, endAt, median, complete }) => [date, startAt, endAt, median, complete]));
        assert.equal(shown.status, data.status);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the game page says each region\'s label and why for 我的台, in the words of the 開台選題 card', () => {
  const { dir } = site();
  try {
    const read = directoryReader(dir), file = JSON.parse(JSON.stringify(buildVerdict(read, sharedFacts(read, NOW), '1')));
    for (const channel of [{ viewers: 30, start: 11, end: 15 }, { viewers: 100, start: 20, end: 24 }]) {
      const { fit, slot, early } = channelResult(file, channel), lines = verdictLines(file, channel);
      for (const region of ['global', 'zh']) assert.deepEqual(lines[region], { group: fit[region][0], label: LABELS[fit[region][0]],
        why: fitText(fit[region], { ahead: slot[region]?.ahead, early }) });
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('接下來會怎樣 ends the 黑馬 line with the platform whose opening it rose with', () => {
  const { dir, index, write } = site();
  try {
    // On PS5 from 11/06 00:00, on Steam 25 hours later; followed for five days.
    const hours = Object.fromEntries(Array.from({ length: 5 * 24 }, (_, i) => {
      const at = FIRST + i * HOUR, day = Math.floor(i / 24);
      return [iso(at), { generated_at: iso(at + 600000), viewer_count: [600, 900, 1200][day] ?? 1300, streamer_count: 44 + 10 * day }];
    }));
    index.games[4] = { ...index.games[2], name: 'Game 4', last_hour: Object.keys(hours).at(-1), release_reference: { ...index.games[2].release_reference, steam_appid: '14' } };
    write('twitch_series/4/2026-11.json', { schema_version: 1, timezone: 'Asia/Taipei', game_id: '4', month: '2026-11', hours });
    write('games/14.json', { appid: 14, name: 'Game 4', release_time_utc: '2026-11-06T17:00:00Z' });
    const shared = { ...sharedFacts(directoryReader(dir), NOW), index }, line = '黑馬候選：上市第 3 天（48～72 小時）是首日的 2 倍，一般新作這時已經少很多。開台數 44→64。';
    const lines = openings => buildVerdict(directoryReader(dir), { ...shared, openings }, '4').next.lines;
    assert.deepEqual(lines({ 14: { release_at: '2026-11-05T16:00:00Z', early_at: null } }), [`${line}11/07 Steam 也開賣後變多。`]);
    // Its Steam hour alone moves nothing: the days start at midnight, and no other platform is known.
    assert.deepEqual(lines({}).filter(text => text.includes('也開賣')), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a game finds its Twitch record by its Steam AppID, or for a console game by one exact name', () => {
  const entry = (name, more) => ({ name, aliases: [], steam_appids: [], tracking_status: 'active', last_hour: '2026-10-04T10:00:00Z', ...more });
  const index = { games: { 5: entry('Alpha', { steam_appids: ['70'], peak_viewer_count: 5 }), 6: entry('Alpha Two', { steam_appids: ['70'], peak_viewer_count: 9 }),
    7: entry('Beta', { aliases: ['B'] }), 8: entry('Gamma'), 9: entry('gamma') } };
  assert.equal(twitchEntry({ appid: 70 }, index).id, '6');
  assert.equal(twitchEntry({ appid: 70, referenceTwitchIds: ['5'] }, index).id, '5');
  assert.equal(twitchEntry({ appid: 71 }, index), null);
  assert.equal(twitchEntry({ source: 'nintendo', name: '貝塔', nameEn: ' b ' }, index).id, '7');
  assert.equal(twitchEntry({ source: 'nintendo', name: 'Gamma' }, index), null);
  assert.equal(twitchEntry({ appid: 70 }, null), null);
  assert.equal(stoppedDay(index.games[5]), '');
  assert.equal(stoppedDay(entry('Alpha', { tracking_status: 'ended' })), '2026-10-04');
});

test('each result names the game\'s own page, the one its card on 開台選題 links', () => {
  const steam = appid => ({ appid, name: `Steam ${appid}`, followers: 9000, release_start: '2026-11-05' });
  const live = (id, more) => ({ game_id: id, game_name: `Game ${id}`, viewer_count: 9000, streamer_count: 5, verification: { status: 'new', observed_at: iso(NOW) }, ...more });
  const files = {
    'twitch_live.json': { schema_version: 2, generated_at: iso(NOW), min_viewers: 7000, coverage: { collection_complete: true },
      candidate_games: [live('1', { steam_matches: [{ steam_appid: 11, display_name: 'Steam 11' }] }), live('3', { igdb_id: '303' }), live('6')] },
    'catalog.json': { version: 3, generated_at: iso(NOW), count: 3, games: [steam(11), steam(12), { ...steam(17), followers: null, steam_type: 'game', sexual_content_screened: true,
      release_end: '2026-11-05', release_precision: 'day', release_display_precision: 'date_full', release_date_timezone: 'Asia/Taipei', release_time_utc: '2026-11-04T17:00:00Z',
      twitch_admission: { schema_version: 1, method: 'twitch_igdb_external_steam_v1', appid: 17, twitch_game_id: '7', igdb_id: '707', checked_at: iso(NOW), source_frontend_commit: 'a'.repeat(40),
        source_enrollment: { min_viewers: 7000, observed_at: iso(NOW), source: 'igdb_first_release_date', viewer_count: 9000 } } }] },
    'steam_references.json': { schema_version: 1, generated_at: iso(NOW), games: [{ appid: 14, name: 'Game 4', name_en: 'Game 4', display_name: 'Game 4', steam_type: 'game', followers: null,
      sexual_content_screened: true, release_start: '2026-11-20', release_precision: 'day', reference: { method: 'igdb_console_steam_link_v1', igdb_ids: [404],
        console_titles: [], twitch_game_ids: ['4'], twitch_titles: ['Game 4'], title_match: 'exact' } }] },
    'nintendo_upcoming.json': { schema_version: 1, generated_at: iso(NOW), games: [303, 505].map(id => ({ id: `igdb:${id}`, igdb_id: id, name: `Console ${id}`, hypes: 60,
      sexual_content_screened: true, platforms: [{ id: 167, code: 'PS5' }], releases: [{ date: '2026-11-20', precision: 'day', platform: 'PS5', source: 'IGDB', region: 'worldwide',
        source_region: 'worldwide', source_date: '2026-11-20', date_basis: 'igdb_calendar_day', timezone_status: 'date_only', time_zone: 'Asia/Taipei', taiwan_release_confirmed: false }] })) },
    'twitch_profiles.json': { schema_version: 1, generated_at: iso(NOW), games: { 5: { igdb_id: 505 } } },
  };
  const reader = held => (name, optional) => { if (held[name]) return structuredClone(held[name]); if (optional) return null; throw new Error(`${name}: missing`); };
  const pages = held => { const pageOf = gamePages(reader(held)); return Object.fromEntries(['1', '2', '3', '4', '5', '6', '7'].map(id => [id, pageOf(id, { steam_appids: id === '2' ? ['99', '12'] : [] })])); };
  const plain = id => `./game.html?twitch=${id}`;
  // 1 is on today's list; 2 only in the archive, which keeps its Steam AppIDs; 3 and 5 are console games (5 known from its IGDB profile); 4 has a Steam version; Twitch brought 7 in.
  const all = { 1: './game-11.html', 2: './game-12.html', 3: './game-igdb-303.html?date=2026-11-20', 4: './game.html?appid=14', 5: './game-igdb-505.html?date=2026-11-20', 6: plain(6), 7: './game-17.html' };
  assert.deepEqual(pages(files), all);
  // Without today's snapshot the archive's own AppIDs and the profiles still lead there.
  assert.deepEqual(pages({ ...files, 'twitch_live.json': null }), { ...all, 1: plain(1), 3: plain(3) });
  assert.deepEqual(pages({}), Object.fromEntries(Object.keys(all).map(id => [id, plain(id)])));
  const { dir, write } = site();
  try {
    for (const name of ['twitch_live.json', 'catalog.json']) write(name, files[name]);
    const read = directoryReader(dir), shared = sharedFacts(read, NOW), page = id => JSON.parse(JSON.stringify(buildVerdict(read, shared, id))).page;
    assert.deepEqual([page('1'), page('2')], ['./game-11.html', plain(2)]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('no file carries a rule\'s setting', () => {
  const { dir } = site();
  try {
    const read = directoryReader(dir), shared = sharedFacts(read, NOW);
    for (const id of ['1', '2']) assert.deepEqual(ruleFields(buildVerdict(read, shared, id)), []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the game page and 詳細分析 load no module that judges', () => {
  const root = resolve(import.meta.dirname, '../src/features/twitch'), seen = new Set();
  const follow = file => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, name] of readFileSync(file, 'utf8').matchAll(/(?:from\s*|import\s*\(?\s*)["'](\.[^"']+)["']/g)) if (/\.(?:js|mjs|ts)$/.test(name)) follow(resolve(dirname(file), name));
  };
  follow(join(root, 'detail.js'));
  follow(join(root, '../detail/index.js'));
  for (const name of ['game-verdict', 'cooldown', 'verdict-file', 'launch-curves']) assert.ok(seen.has(join(root, `${name}.js`)), name);
  assert.deepEqual(ruleModules(seen), []);
});

test('the public launch curves keep the viewers a day and which days were hot, not the forecast\'s samples', () => {
  const launch = { kind: 'release', date: '2026-11-01', launch_at: '2026-10-31T16:00:00Z', start_at: '2026-10-31T16:00:00Z', start_basis: 'launch',
    daily: [9000, 10, null, null, null, null, null] };
  const source = { schema_version: 2, generated_at: iso(NOW), genres: { Action: '動作' }, games: { 1: { genres: ['Action'], launches: [launch] } },
    forecast: { samples: { 24: [[9000, 0.5]] }, checkpoints: { 24: [0.5] }, backtest: { 24: { thresholds: { 1000: {} } } } } };
  const value = publicCurves(source);
  assert.deepEqual(value.games[1].launches, [{ ...launch, heat: [true, false, null, null, null, null, null] }]);
  assert.deepEqual(ruleFields(source), ['backtest', 'checkpoints', 'forecast', 'samples', 'thresholds']);
  assert.deepEqual(ruleFields(value), []);
  assert.throws(() => publicCurves({ ...source, schema_version: 1 }));
  assert.throws(() => publicCurves({ ...source, games: { 1: { genres: ['Action'], launches: [{ ...launch, daily: [1] }] } } }));
});

test('without the database\'s launch curves every game keeps the file it had', async () => {
  const { dir, out } = site();
  try {
    await buildVerdicts(dir, NOW);
    const before = readFileSync(join(out, '1.json.gz'));
    await assert.rejects(buildVerdicts(dir, NOW + HOUR, join(dir, 'missing.json')));
    assert.deepEqual(readFileSync(join(out, '1.json.gz')), before);
    const curves = join(dir, 'curves.json');
    writeFileSync(curves, JSON.stringify({ schema_version: 2, forecast: null }));
    assert.equal((await buildVerdicts(dir, NOW, curves)).built, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the build\'s guard names every rule module, and nothing else in the folder', () => {
  const root = resolve(import.meta.dirname, '../src/features/twitch');
  for (const name of RULE_MODULES) assert.ok(existsSync(join(root, `${name}.js`)), name);
  assert.deepEqual(ruleModules([join(root, 'launch-model.js'), `${join(root, 'plan-list.js')}?x`, join(root, 'verdict-file.js'), '/x/launch-model.js']), ['launch-model', 'plan-list']);
});

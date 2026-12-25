const { test } = require('node:test');
const assert = require('node:assert/strict');
const W = require('../scripts/radar-watchdog.cjs');

const NOW = Date.parse('2026-11-16T10:50:00Z');
const hoursAgo = hours => new Date(NOW - hours * 3600000).toISOString();
const spec = W.RECEIPTS[0];

// The live site's build record (site-data.json); since the host move it, not GitHub Pages, says when the site was built.
const LIVE = { schema_version: 1, commit: 'live', built_at: '2026-11-16T10:33:00Z' };
const SITE = 'https://radar.gametrend.workers.dev/game-trend-radar/';
const USAGE = { month: '2026-11', rows_read: 60e6, rows_read_by_month_end: 120e6, rows_written: 1e6, rows_written_by_month_end: 2e6 };
const STANDBY = { schema_version: 1, checked_at: hoursAgo(1), d1_bytes: 279_000_000, last_full_check_at: hoursAgo(10), primary_usage: USAGE };

function fakeGithub({ files = {}, dirs = {}, runs = [], scheduled = {}, issues = [], siteData = LIVE, standby = STANDBY } = {}) {
  files = { 'game-trend-radar@main:site-data.json': siteData, ...files };
  if (standby) files[`${W.STANDBY_REPO}@radar-notification-state:${W.STANDBY_PATH}`] = standby;
  const calls = [];
  const notFound = () => Object.assign(new Error('Not Found'), { status: 404 });
  const github = { rest: {
    repos: {
      async getContent({ repo, path, ref, mediaType }) {
        const id = `${repo}@${ref}:${path}`;
        if (id in dirs) return { data: dirs[id] };
        if (!(id in files)) throw notFound();
        if (mediaType?.format === 'raw') return { data: JSON.stringify(files[id]) };
        return { data: { type: 'file', sha: 'sha-1', content: Buffer.from(JSON.stringify(files[id])).toString('base64') } };
      },
      async createOrUpdateFileContents(args) { calls.push(['write', args]); },
    },
    actions: {
      async listWorkflowRunsForRepo({ repo, actor }) { assert.equal(actor, 'danielet087'); assert.equal(repo, 'game-trend-radar-twitch-backend'); return { data: { workflow_runs: runs } }; },
      async listWorkflowRuns({ repo, workflow_id, actor }) { assert.equal(actor, 'danielet087'); return { data: { workflow_runs: scheduled[`${repo}/${workflow_id}`] || [] } }; },
    },
    issues: {
      async listForRepo() { return { data: issues }; },
      async createLabel(args) { calls.push(['createLabel', args]); },
      async create(args) { calls.push(['create', args]); return { data: { number: 7 } }; },
      async update(args) { calls.push(['update', args]); },
      async createComment(args) { calls.push(['comment', args]); },
    },
  } };
  // Receipts come from the published site, which serves the frontend's data.
  const fetchImpl = async url => {
    const match = /^https:\/\/radar\.gametrend\.workers\.dev\/game-trend-radar\/(.+)\?watchdog=\d+$/.exec(url);
    if (!match) throw new Error('unexpected URL ' + url);
    const id = `game-trend-radar@main:${match[1]}`;
    calls.push(['site', match[1]]);
    return id in files ? { ok: true, status: 200, json: async () => files[id] } : { ok: false, status: 404 };
  };
  return { github, calls, fetchImpl };
}
const context = { repo: { owner: 'danielet087', repo: 'game-trend-radar-twitch-backend' } };
const core = { info() {}, warning() {} };

test('receipts alert only past their limit or without a valid time', () => {
  assert.deepEqual(W.receiptProblems([{ spec, value: { completed_at: hoursAgo(2.5) } }], NOW), []);
  const [late] = W.receiptProblems([{ spec, value: { completed_at: hoursAgo(4.25) } }], NOW);
  assert.equal(late.key, 'receipt:data/twitch_collection_status.json');
  assert.match(late.text, /4\.3 小時前（2026-11-16 14:35）/);
  assert.equal(W.receiptProblems([{ spec, value: null }], NOW).length, 1);
  assert.equal(W.receiptProblems([{ spec, value: { completed_at: '2026-11-16 10:00' } }], NOW).length, 1);
});

test('a refusal by Steam alerts while it stops the queue, and a game refused on two days until it is solved', () => {
  const receipt = W.RECEIPTS.find(item => item.path === 'data/scheduler_queue_status.json');
  const found = value => W.findings({ receipts: [{ spec: receipt, value: { generated_at: hoursAgo(1), ...value } }], counters: [], pages: [], latest: [] }, NOW);
  const stop = { active: true, until: hoursAgo(-20), reason: 'steam_http_403' };
  const game = { appid: 123, name: 'Foo @home', refused_days: ['2026-11-14', '2026-11-16'], http: 403, message: 'Sorry!\n<b>Private</b> group' };
  const both = found({ cooldown: stop, refused_games: [game] });
  assert.deepEqual(both.map(problem => problem.key), ['refusal:queue', 'refusal:123']);
  assert.match(both[0].text, /先停到 2026-11-17 14:50/);
  assert.match(both[1].text, /《Foo ＠home》（123）在 2026-11-14、2026-11-16 都被拒絕（HTTP 403，Steam 說「Sorry! b Private \/b group」）/);
  // The 排程觀測 page gives a line that starts with a receipt's label to that receipt; these stand alone.
  assert.ok(both.every(({ text }) => !text.includes('\n') && !W.RECEIPTS.some(item => text.startsWith(item.label + '：'))));
  // Another reason to wait, a stop that is over, and a status from before the list existed are quiet.
  for (const cooldown of [{ ...stop, reason: 'steam_http_429' }, { ...stop, reason: 'access_or_server_error' }, { ...stop, until: hoursAgo(1) },
    { active: false, until: null, reason: null }]) assert.deepEqual(found({ cooldown, refused_games: [] }), []);
  assert.deepEqual(found({}), []);
  assert.equal(found({ refused_games: [{ appid: 5, name: 'Bar', refused_days: ['2026-11-15', '2026-11-16'], http: 401, message: null }] })[0].text,
    'Steam 拒絕查詢：《Bar》（5）在 2026-11-15、2026-11-16 都被拒絕（HTTP 401），已排到佇列最後，要查這款是什麼問題');
});

test('a 429 is told at once, and each thing a person decides is a problem of its own', async () => {
  const receipt = W.RECEIPTS.find(item => item.path === 'data/scheduler_queue_status.json');
  const block = { since: hoursAgo(1), job: 'queue', per_run: 8, failed_days: 0 };
  const status = (limit, until = hoursAgo(-16)) => ({ generated_at: hoursAgo(1), cooldown: { active: true, until, reason: 'steam_http_429' },
    follower_limit: { per_run: 7, workflow_per_run: 8, quiet_since: null, block: null, ...limit } });
  const found = (...args) => W.findings({ receipts: [{ spec: receipt, value: status(...args) }], counters: [], pages: [], latest: [] }, NOW);
  const keys = limit => found(limit).map(problem => problem.key);
  assert.deepEqual(found({ block }), [{ key: 'followers:blocked',
    text: 'Steam Followers：被 Steam 擋下，先停到 2026-11-17 10:50，到時先查 1 款，過了改成每小時 7 款（原本 8 款）。會自己恢復，不用處理' }]);
  // The growth job was refused: the queue stops too, its amount stays.
  assert.match(found({ per_run: 8, block: { ...block, job: 'growth', per_run: null } })[0].text, /過了照樣每小時 8 款/);
  assert.match(found({ block }, hoursAgo(1))[0].text, /擋下，下一輪先查 1 款/);
  assert.deepEqual([2, 3].map(failed_days => keys({ block: { ...block, failed_days } })), [['followers:blocked'], ['followers:identity']]);
  assert.match(found({ block: { ...block, failed_days: 3 } })[0].text, /從 2026-11-16 17:50 被 Steam 擋到現在，試了 3 天都沒過。要不要換備用身分查？/);
  assert.deepEqual(keys({ per_run: 6, block: { ...block, per_run: 6 } }), ['followers:cause']);
  assert.deepEqual(keys({ per_run: 6, block: { ...block, per_run: 6, failed_days: 3 } }), ['followers:identity', 'followers:cause']);
  // Seven quiet days on a lower amount are a question; the full amount never is.
  const quiet = days => ({ quiet_since: hoursAgo(days * 24) });
  assert.deepEqual([quiet(6.9), { ...quiet(9), per_run: 8 }, {}].map(keys), [[], [], []]);
  assert.match(found(quiet(7))[0].text, /已經 7 天沒被 Steam 擋了，要不要加回一級？現在每小時 7 款，原本 8 款/);
  // A line that changes its key notifies again: here from the stop to the question.
  const { github, calls } = fakeGithub({ issues: [{ number: 9, body: W.issueBody(found({ block }), NOW) }] });
  await W.report({ github, context, core, problems: found({ block: { ...block, failed_days: 3 } }), errors: [], now: NOW });
  assert.match(calls.find(([name]) => name === 'comment')[1].body, /^新增異常：\n- Steam Followers：從 .*要不要換備用身分查？/);
});

test('failure streaks, Pages deployments and scheduled runs', () => {
  const counter = n => ({ repo: 'r', workflow: 'w.yml', state: { consecutive_failures: n, updated_at: hoursAgo(1) } });
  assert.deepEqual(W.streakProblems([counter(W.FAILURE_STREAK - 1)]), []);
  assert.match(W.streakProblems([counter(W.FAILURE_STREAK)])[0].text, /連續失敗 3 次/);
  const run = (conclusion, hours) => ({ name: 'pages build and deployment', status: 'completed', conclusion, created_at: hoursAgo(hours) });
  assert.equal(W.pagesProblems([run('failure', 1), run('cancelled', 1.5), run('failure', 2)]).length, 1);
  assert.deepEqual(W.pagesProblems([run('failure', 1), run('success', 2)]), []);
  assert.deepEqual(W.pagesProblems([run('failure', 1)]), []);
  const actions = (conclusion, hours) => ({ ...run(conclusion, hours), name: 'Deploy site to Pages' });
  assert.equal(W.pagesProblems([actions('failure', 1), actions('skipped', 1.2), run('failure', 2)]).length, 1);
  assert.deepEqual(W.pagesProblems([actions('failure', 1), actions('success', 1.5), run('failure', 2)]), []);
  const [scheduled] = W.SCHEDULED;
  assert.equal(W.scheduledProblems([{ spec: scheduled, run: { conclusion: 'failure', created_at: hoursAgo(6) } }]).length, 1);
  assert.deepEqual(W.scheduledProblems([{ spec: scheduled, run: { conclusion: 'success', created_at: hoursAgo(6) } },
    { spec: scheduled, run: null }]), []);
});

test('a site whose last live deploy is over three hours old alerts', () => {
  assert.deepEqual(W.deployProblems({ sha: 'a', live_at: hoursAgo(W.DEPLOY_STALE_HOURS - 0.1) }, NOW), []);
  const [stale] = W.deployProblems({ sha: 'a', live_at: hoursAgo(3.5) }, NOW);
  assert.equal(stale.key, 'pages-stale');
  assert.match(stale.text, /最後一次部署上線在 3\.5 小時前（2026-11-16 15:20）/);
  assert.match(W.deployProblems(null, NOW)[0].text, /^網站：`site-data.json` 沒有有效的建置時間/);
  assert.match(stale.text, /^網站：/);
  // An unavailable deployment check is reported as unavailable, not as a problem.
  assert.deepEqual(W.findings({ receipts: [], counters: [], pages: [], latest: [] }, NOW), []);
});

test("the build time comes from the live site's site-data.json, not GitHub Pages deployments", async () => {
  const files = { ...healthyCredentials(), ...Object.fromEntries(W.RECEIPTS.map(item => [`game-trend-radar@main:${item.path}`, { [item.field]: hoursAgo(1) }])) };
  const fake = fakeGithub({ files, siteData: { schema_version: 1, commit: 'live', built_at: hoursAgo(4) } });
  await W.run({ ...fake, context, core, now: NOW });
  const created = fake.calls.find(([name]) => name === 'create')[1];
  assert.equal(created.title, '雷達網站監控：1 項異常');
  assert.match(created.body, /網站：最後一次部署上線在 4\.0 小時前/);
  assert.ok(fake.calls.some(([name, path]) => name === 'site' && path === 'site-data.json'));
  // A fresh build is quiet.
  const fresh = fakeGithub({ files });
  await W.run({ ...fresh, context, core, now: NOW });
  assert.equal(fresh.calls.find(([name]) => name === 'create'), undefined);
});

test('receipts are read from the published site, not from Git', async () => {
  const files = { ...healthyCredentials(), ...Object.fromEntries(W.RECEIPTS.map(item => [`game-trend-radar@main:${item.path}`, { [item.field]: hoursAgo(1) }])) };
  delete files['game-trend-radar@main:data/content_refresh_status.json'];
  const fake = fakeGithub({ files });
  const asked = [];
  const fetchImpl = async (url, options) => { asked.push([url, options]); return fake.fetchImpl(url); };
  await W.run({ ...fake, fetchImpl, context, core, now: NOW });
  assert.deepEqual(asked.map(([url]) => url).filter(url => !url.includes('site-data.json')), W.RECEIPTS.map(item =>
    `${SITE}${item.path}?watchdog=${NOW}`));
  assert.equal(asked[0][1].headers['Cache-Control'], 'no-cache');
  // A receipt the site does not serve is a problem; an unreachable site is an unavailable check.
  assert.match(fake.calls.find(([name]) => name === 'create')[1].body, /Steam 內容更新：`data\/content_refresh_status\.json` 沒有有效的/);
  const offline = fakeGithub({ files, issues: [] });
  const failing = async () => { throw new Error('network down'); };
  const warnings = [];
  await W.run({ ...offline, fetchImpl: failing, context, core: { info() {}, warning: text => warnings.push(text) }, now: NOW });
  assert.equal(warnings.filter(text => /Watchdog check unavailable: data\//.test(text)).length, W.RECEIPTS.length);
});

test('the issue body records its problem keys and mentions the owner', () => {
  const body = W.issueBody([{ key: 'b', text: 'B' }, { key: 'a', text: 'A' }], NOW);
  assert.match(body, /^<!-- radar-watchdog keys=\["a","b"\] -->/);
  assert.match(body, /@danielet087 /);
  assert.deepEqual([...W.previousKeys(body)], ['a', 'b']);
  assert.deepEqual([...W.previousKeys('no marker')], []);
});

test('opens one labelled issue, comments only on new problems and closes on recovery', async () => {
  const problems = [{ key: 'a', text: 'A' }];
  let fake = fakeGithub();
  await W.report({ ...fake, context, core, problems, errors: [], now: NOW });
  assert.deepEqual(fake.calls.map(([name]) => name), ['createLabel', 'create']);
  assert.deepEqual(fake.calls[1][1].labels, [W.LABEL]);
  const open = { number: 7, body: W.issueBody(problems, NOW) };
  fake = fakeGithub({ issues: [open] });
  await W.report({ ...fake, context, core, problems, errors: [], now: NOW });
  assert.deepEqual(fake.calls.map(([name]) => name), ['update']);
  fake = fakeGithub({ issues: [open] });
  await W.report({ ...fake, context, core, problems: [...problems, { key: 'b', text: 'B' }], errors: [], now: NOW });
  assert.deepEqual(fake.calls.map(([name]) => name), ['update', 'comment']);
  assert.match(fake.calls[1][1].body, /- B/);
  assert.doesNotMatch(fake.calls[1][1].body, /- A/);
  fake = fakeGithub({ issues: [open] });
  await W.report({ ...fake, context, core, problems: [], errors: ['counters unavailable'], now: NOW });
  assert.deepEqual(fake.calls, []);
  fake = fakeGithub({ issues: [open] });
  await W.report({ ...fake, context, core, problems: [], errors: [], now: NOW });
  assert.deepEqual(fake.calls.map(([name]) => name), ['comment', 'update']);
  assert.equal(fake.calls[1][1].state, 'closed');
});

const daysFromNow = days => new Date(NOW + days * 86400000).toISOString();
const record = (credentials, checkedHoursAgo = 1) => ({ schema_version: 1, checked_at: hoursAgo(checkedHoursAgo), credentials });
const healthyCredentials = () => Object.fromEntries(W.CREDENTIAL_REPOS.map(repo =>
  [`${repo}@radar-notification-state:${W.CREDENTIAL_PATH}`, record([{ name: 'TURSO_AUTH_TOKEN', status: 'ok', expires_at: null }])]));

test('the standby alerts before it is full, when its record stops and when no full check passes', async () => {
  const at = changes => W.standbyProblems({ ...STANDBY, ...changes }, NOW);
  assert.deepEqual(at({ d1_bytes: 399_000_000, checked_at: hoursAgo(23.9), last_full_check_at: hoursAgo(35.9) }), []);
  const [size] = at({ d1_bytes: 401_000_000 });
  assert.equal(size.key, 'standby:size');
  assert.match(size.text, /已用 401 MB，上限 500 MB/);
  assert.match(at({ checked_at: hoursAgo(24.1) })[0].text, /最後一次同步紀錄在 2026-11-15 18:44/);
  assert.match(at({ last_full_check_at: hoursAgo(36.1) })[0].text, /最後通過在 2026-11-15 06:44/);
  assert.match(at({ last_full_check_at: undefined })[0].text, /還沒有通過的紀錄/);
  // The backend writes +00:00 instead of Z.
  assert.deepEqual(at({ checked_at: hoursAgo(1).replace('.000Z', '+00:00') }), []);
  for (const broken of [null, {}, { ...STANDBY, d1_bytes: '279' }, { ...STANDBY, checked_at: 'today' }]) {
    assert.match(W.standbyProblems(broken, NOW)[0].text, /沒有有效內容/);
  }
  // A missing record is a problem; a failed read is an unavailable check.
  const files = { ...healthyCredentials(), ...Object.fromEntries(W.RECEIPTS.map(item => [`game-trend-radar@main:${item.path}`, { [item.field]: hoursAgo(1) }])) };
  const missing = fakeGithub({ files, standby: null });
  await W.run({ ...missing, context, core, now: NOW });
  assert.match(missing.calls.find(([name]) => name === 'create')[1].body, /發現 1 項異常[^]*備用資料庫/);
  const failing = fakeGithub({ files });
  const read = failing.github.rest.repos.getContent;
  failing.github.rest.repos.getContent = args => {
    if (args.path === W.STANDBY_PATH) throw Object.assign(new Error('busy'), { status: 503 });
    return read(args);
  };
  const warnings = [];
  await W.run({ ...failing, context, core: { info() {}, warning: text => warnings.push(text) }, now: NOW });
  assert.equal(failing.calls.find(([name]) => name === 'create'), undefined);
  assert.deepEqual(warnings, ['Watchdog check unavailable: standby record: busy']);
});

test('the main database alerts when its month will not last, when it is nearly used up and when nothing is counted', () => {
  const at = changes => W.standbyProblems({ ...STANDBY, primary_usage: { ...USAGE, ...changes } }, NOW);
  assert.deepEqual(at({ rows_read: 449e6, rows_read_by_month_end: 499e6, rows_written: 8.9e6, rows_written_by_month_end: 9.9e6 }), []);
  const [early, ...others] = at({ rows_read: 300e6, rows_read_by_month_end: 560e6 });
  assert.deepEqual([early.key, others], ['primary:rows_read', []]);
  assert.match(early.text, /Turso 這個月的讀取量已用 60%，照最近 7 天的速度月底會到 112%/);
  const [late] = at({ rows_written: 9e6, rows_written_by_month_end: 9.4e6 });
  assert.match(late.text, /寫入量已用 90%，照最近 7 天的速度月底會到 94%/);
  assert.deepEqual(at({ rows_read_by_month_end: 500e6, rows_written_by_month_end: 10e6 }).map(problem => problem.key),
    ['primary:rows_read', 'primary:rows_written']);
  for (const primary_usage of [undefined, null, { ...USAGE, rows_read: 0 }]) {
    const problems = W.standbyProblems({ ...STANDBY, primary_usage }, NOW);
    assert.deepEqual(problems.map(problem => problem.key), ['primary']);
    assert.match(problems[0].text, /看不到 Turso 用了多少/);
  }
});

test('credentials alert 14 days ahead, when expired or invalid, and when the check stops', () => {
  const at = (credentials, hours) => W.credentialProblems([{ repo: 'r', value: record(credentials, hours) }], null, NOW);
  assert.deepEqual(at([{ name: 'A', status: 'ok', expires_at: null }, { name: 'B', status: 'ok', expires_at: daysFromNow(15) },
    { name: 'C', status: 'missing', expires_at: null }, { name: 'D', status: 'unknown', expires_at: null }]), []);
  const [soon] = at([{ name: 'A', status: 'ok', expires_at: daysFromNow(13.5) }]);
  assert.equal(soon.key, 'credential:r/A:expiring');
  assert.match(soon.text, /r \/ `A`：將在 2026-11-30 06:50 到期（剩 14 天）/);
  assert.equal(at([{ name: 'A', status: 'ok', expires_at: hoursAgo(1) }])[0].key, 'credential:r/A:expired');
  assert.match(at([{ name: 'A', status: 'invalid', detail: 'http_401' }])[0].text, /已經失效（http_401）/);
  assert.deepEqual(at([], 79), []);
  assert.match(at([], 81)[0].text, /超過 3 天沒有更新/);
  assert.match(W.credentialProblems([{ repo: 'r', value: null }], null, NOW)[0].text, /沒有有效結果/);
  const scheduler = expires => W.credentialProblems([], { status: 'ok', expires_at: expires }, NOW);
  assert.deepEqual(scheduler(null), []);
  assert.deepEqual(scheduler(daysFromNow(30)), []);
  assert.match(scheduler(daysFromNow(3))[0].text, /Cloudflare 排程器用的 GitHub token.*剩 3 天/);
});

test('only "none" or a full timestamp counts as a scheduler token report', () => {
  assert.deepEqual(W.schedulerReport('none', NOW), { schema_version: 1, status: 'ok', expires_at: null, reported_at: '2026-11-16T10:50:00Z' });
  assert.equal(W.schedulerReport('2026-12-01T00:00:00Z', NOW).expires_at, '2026-12-01T00:00:00Z');
  for (const value of [undefined, '', 'unknown', '2026-12-01', 'none; rm -rf']) assert.equal(W.schedulerReport(value, NOW), null);
});

test('nothing is read from the site\'s own repository through the API', () => {
  const code = require('node:fs').readFileSync(require.resolve('../scripts/radar-watchdog.cjs'), 'utf8');
  assert.doesNotMatch(code, /["\'`]game-trend-radar["\'`]/);
});

test('a scheduler report is stored only when it changes and later runs use the stored one', async () => {
  const files = { ...healthyCredentials(), ...Object.fromEntries(W.RECEIPTS.map(item => [`game-trend-radar@main:${item.path}`, { [item.field]: hoursAgo(1) }])) };
  const dispatched = soon => ({ ...context, payload: { inputs: { scheduler_token_expires_at: soon } } });
  let fake = fakeGithub({ files });
  await W.run({ ...fake, context: dispatched(daysFromNow(5)), core, now: NOW });
  const write = fake.calls.find(([name]) => name === 'write')[1];
  assert.equal(write.repo, 'game-trend-radar-twitch-backend');
  assert.equal(write.branch, 'radar-notification-state');
  assert.equal(write.path, W.SCHEDULER_PATH);
  assert.match(fake.calls.find(([name]) => name === 'create')[1].body, /Worker secret `GITHUB_ACTIONS_TOKEN`/);
  files[`game-trend-radar-twitch-backend@radar-notification-state:${W.SCHEDULER_PATH}`] = JSON.parse(Buffer.from(write.content, 'base64').toString('utf8'));
  for (const run of [dispatched(daysFromNow(5)), context]) {
    fake = fakeGithub({ files });
    await W.run({ ...fake, context: run, core, now: NOW });
    assert.deepEqual(fake.calls.filter(([name]) => name === 'write'), []);
    assert.match(fake.calls.find(([name]) => name === 'create')[1].body, /剩 5 天/);
  }
  fake = fakeGithub({ files });
  await W.run({ ...fake, context: dispatched('none'), core, now: NOW });
  assert.equal(fake.calls.filter(([name]) => name === 'write').length, 1);
  assert.equal(fake.calls.filter(([name]) => name === 'create').length, 0);
});

test('run reads receipts, counters and runs from GitHub', async () => {
  const files = Object.fromEntries(W.RECEIPTS.map(item => [`game-trend-radar@main:${item.path}`, { [item.field]: hoursAgo(1) }]));
  Object.assign(files, healthyCredentials());
  files['game-trend-radar@main:data/twitch_collection_status.json'] = { completed_at: hoursAgo(5) };
  files['game-trend-radar-twitch-backend@radar-notification-state:workflows/collect.yml.json'] =
    { consecutive_failures: 4, updated_at: hoursAgo(1) };
  const dirs = { 'game-trend-radar-twitch-backend@radar-notification-state:workflows':
    [{ type: 'file', name: 'collect.yml.json', path: 'workflows/collect.yml.json' }] };
  const fake = fakeGithub({ files, dirs, scheduled: {
    'game-trend-radar-backend/storage-evidence-retention.yml': [{ conclusion: 'failure', created_at: hoursAgo(6) }] } });
  await W.run({ ...fake, context, core, now: NOW });
  const created = fake.calls.find(([name]) => name === 'create')[1];
  assert.equal(created.title, '雷達網站監控：3 項異常');
  assert.match(created.body, /Twitch 每小時收集：最後成功在 5\.0 小時前/);
  assert.match(created.body, /game-trend-radar-twitch-backend \/ `collect\.yml`：連續失敗 4 次/);
  assert.match(created.body, /資料庫每日清理/);
});

test('the hour limits come from the settings that the 排程觀測 page reads too', () => {
  const limits = require('../config/freshness.json').max_hours;
  assert.deepEqual(W.RECEIPTS.map(item => item.maxHours), [limits.twitch, limits.followers, limits.descriptions, limits.content, limits.console,
    limits.steam_new]);
  assert.deepEqual([limits.site, ...W.RECEIPTS.map(item => item.maxHours)], [3, 3, 6, 13, 25, 30, 44]);
});

"use strict";

// Hourly health check for the whole radar pipeline. It reads the receipts the
// published site serves and, from GitHub, the failure counters that
// scheduled-failure-notice keeps in each repository, the daily credential
// expiry records, the standby database's size and last full check, the main
// database's use this month, recent workflow runs and the live Pages deployment.
// Collector jobs use continue-on-error, so their runs stay green; these signals do not.
// Findings go to one labelled issue in the repository this runs in.
// Its only write besides the issue is the scheduler token's reported expiry
// date on the notification-state branch.

const LABEL = "radar-watchdog";
const OWNER = "danielet087";
// The site's own jobs, this check among them, run in this public repository.
const JOBS_REPO = "game-trend-radar-twitch-backend";
const COUNTER_BRANCH = "radar-notification-state";
const COUNTER_REPOS = ["game-trend-radar-backend", JOBS_REPO, "game-trend-radar-content-backend"];
// Each of these runs credential-expiry.yml daily and keeps the result here.
const CREDENTIAL_REPOS = COUNTER_REPOS;
const CREDENTIAL_PATH = "credentials/status.json";
const SCHEDULER_PATH = "credentials/scheduler.json";
const CREDENTIAL_WARN_DAYS = 14;
// A daily check: two missed days stay quiet, the third alerts.
const CREDENTIAL_STALE_HOURS = 80;
// Every storage sync (about hourly) records the standby database's size, and
// when its once-a-day full comparison with the primary last passed.
const STANDBY_REPO = "game-trend-radar-backend";
const STANDBY_PATH = "storage/standby.json";
const STANDBY_STALE_HOURS = 24;
const FULL_CHECK_STALE_HOURS = 36;
// Cloudflare's free D1 size per database. A full standby stops taking copies.
const D1_LIMIT_MB = 500;
const D1_WARN_MB = 400;
// Turso's free rows per calendar month (UTC). Past either limit it blocks the
// main database until the next month, and with it every update of the site.
const TURSO_MONTH = [["rows_read", "讀取", 500e6], ["rows_written", "寫入", 10e6]];
const TURSO_WARN_SHARE = 0.9;
const FAILURE_STREAK = 3;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Receipts are read from the published site: its data is built from the
// database at each hourly deploy and is not kept in Git. A receipt's age is
// therefore what visitors see, including a deploy that stopped.
// The site's address lives in config/site.json (one place for the host move).
const SITE = require("../config/site.json").site_url;
// Each limit allows at least one missed run, so a single slow run stays quiet.
// The limits are shared with the 排程觀測 page (config/freshness.json).
const { max_hours: LIMITS, followers_429: ASK } = require("../config/freshness.json");
const QUEUE_PATH = "data/scheduler_queue_status.json";
const RECEIPTS = [
  { path: "data/twitch_collection_status.json", field: "completed_at", maxHours: LIMITS.twitch, label: "Twitch 每小時收集" },
  { path: QUEUE_PATH, field: "generated_at", maxHours: LIMITS.followers, label: "Steam 收集佇列" },
  { path: "data/description_refresh_status.json", field: "generated_at", maxHours: LIMITS.descriptions, label: "Steam 簡介更新" },
  { path: "data/content_refresh_status.json", field: "generated_at", maxHours: LIMITS.content, label: "Steam 內容更新" },
  { path: "data/nintendo_refresh_status.json", field: "generated_at", maxHours: LIMITS.console, label: "Nintendo 每日更新" },
  // Read in the daily Steam job; a day that was not read cannot be read later.
  { path: "data/steam_tw_charts.json", field: "completed_at", maxHours: LIMITS.steam_new, label: "Steam 台灣兩個榜的每日紀錄" },
];
const SCHEDULED = [
  { repo: "game-trend-radar-backend", workflow: "storage-evidence-retention.yml", label: "資料庫每日清理" },
];
// The branch deploy's built-in workflow, and the Actions deploy that replaces
// it once the Pages source is switched. A run of either that got as far as a
// result counts; cancelled (superseded) and skipped runs do not.
const PAGES = ["pages build and deployment", "Deploy site to Pages"];
// Data reaches the site only through the hourly deploy (:30), so a deploy that
// stops leaves the site on old data while every receipt in Git stays fresh.
// The site's own site-data.json says when it was built (since the host move,
// 2026-12-21, GitHub Pages only serves redirect pages, so its deployments say
// nothing). Two missed hours stay quiet; the third alerts.
const DEPLOY_STALE_HOURS = LIMITS.site;
const MARKER = /<!-- radar-watchdog keys=(\[.*?\]) -->/;

function taipei(ms) {
  return new Date(ms + 8 * HOUR).toISOString().slice(0, 16).replace("T", " ");
}

function parseTime(value) {
  return typeof value === "string" && /T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
}

function receiptProblems(receipts, now) {
  const problems = [];
  for (const { spec, value } of receipts) {
    const at = parseTime(value?.[spec.field]);
    const key = "receipt:" + spec.path;
    if (!Number.isFinite(at)) {
      problems.push({ key, text: `${spec.label}：\`${spec.path}\` 沒有有效的 \`${spec.field}\`` });
    } else if (now - at > spec.maxHours * HOUR) {
      const hours = ((now - at) / HOUR).toFixed(1);
      problems.push({ key, text: `${spec.label}：最後成功在 ${hours} 小時前（${taipei(at)}），超過 ${spec.maxHours} 小時` });
    }
  }
  return problems;
}

// Names and answers come from Steam: one line of plain text, no mention, no markup.
function plain(value) {
  return String(value ?? "").replace(/[\s<>`]+/g, " ").replace(/@/g, "＠").trim().slice(0, 120);
}

// queue: the Followers queue's status. One refusal (401/403) stops every check
// for a day; a game refused on two days waits last in the queue, listed in
// refused_games, until someone finds out why (the owner, 2026-12-22).
function refusalProblems(queue, now) {
  const problems = [], until = parseTime(queue?.cooldown?.until);
  if (until > now && /^steam_http_40[13]$/.test(queue.cooldown.reason)) {
    problems.push({ key: "refusal:queue", text: `Steam 拒絕查詢：所有遊戲的 Followers 先停到 ${taipei(until)}，時間到會自己再查` });
  }
  for (const game of Array.isArray(queue?.refused_games) ? queue.refused_games : []) {
    const said = plain(game.message);
    problems.push({ key: `refusal:${game.appid}`,
      text: `Steam 拒絕查詢：《${plain(game.name)}》（${game.appid}）在 ${plain(game.refused_days?.join("、"))} 都被拒絕` +
        `（HTTP ${game.http}${said ? `，Steam 說「${said}」` : ""}），已排到佇列最後，要查這款是什麼問題` });
  }
  return problems;
}

// The queue after Steam answered 429 (follower_limit of its status; the owner,
// 2026-12-23): it stops until 03:00, tries one game a day until Steam answers
// and goes on one level lower, all by itself. He is told at once, and asked
// when the tests keep failing, when the lowest amount is refused too, and when
// enough quiet days allow one level back. Each of these is a key of its own, so
// each one notifies. The 排程觀測 page says the same (followersNotice).
function limitProblems(queue, now) {
  const limit = queue?.follower_limit, block = limit?.block;
  if (!limit) return [];
  const { per_run: amount, workflow_per_run: usual } = limit, name = "Steam Followers";
  if (!block) {
    const days = Math.floor((now - parseTime(limit.quiet_since)) / DAY);
    return amount < usual && days >= ASK.ask_quiet_days ? [{ key: "followers:raise",
      text: `${name}：已經 ${days} 天沒被 Steam 擋了，要不要加回一級？現在每小時 ${amount} 款，原本 ${usual} 款。要加就跟 Claude 說，不說就維持` }] : [];
  }
  const until = parseTime(queue.cooldown?.until), refused = block.per_run, problems = [];
  const next = until > now ? `先停到 ${taipei(until)}，到時` : "下一輪";
  if (block.failed_days >= ASK.ask_failed_days) problems.push({ key: "followers:identity",
    text: `${name}：從 ${taipei(parseTime(block.since))} 被 Steam 擋到現在，試了 ${block.failed_days} 天都沒過。要不要換備用身分查？要換就跟 Claude 說，不換就每天再試 1 款` });
  if (refused === amount) problems.push({ key: "followers:cause",
    text: `${name}：每小時 ${amount} 款也被 Steam 擋下，不是次數的問題，要請 Claude 查原因。${next}再試 1 款` });
  if (!problems.length) problems.push({ key: "followers:blocked",
    text: `${name}：被 Steam 擋下，${next}先查 1 款，過了${refused === null ? `照樣每小時 ${amount} 款` : `改成每小時 ${amount} 款（原本 ${refused} 款）`}。會自己恢復，不用處理` });
  return problems;
}

function streakProblems(counters) {
  return counters.filter(({ state }) => Number.isSafeInteger(state?.consecutive_failures) &&
      state.consecutive_failures >= FAILURE_STREAK)
    .map(({ repo, workflow, state }) => {
      const at = parseTime(state.updated_at);
      return { key: `streak:${repo}/${workflow}`,
        text: `${repo} / \`${workflow}\`：連續失敗 ${state.consecutive_failures} 次` +
          (Number.isFinite(at) ? `（最近一次 ${taipei(at)}）` : "") };
    });
}

function pagesProblems(runs) {
  const finished = runs.filter(run => PAGES.includes(run.name) && run.status === "completed" &&
      ["success", "failure"].includes(run.conclusion))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (finished.length < 2 || finished[0].conclusion !== "failure" || finished[1].conclusion !== "failure") return [];
  return [{ key: "pages", text: `網站：最近兩次部署都失敗（${taipei(Date.parse(finished[0].created_at))}），網站停在舊版` }];
}

// deployment: the live site's build ({ sha, live_at } from its site-data.json), or null.
function deployProblems(deployment, now) {
  const at = parseTime(deployment?.live_at);
  if (!Number.isFinite(at)) return [{ key: "pages-stale", text: "網站：`site-data.json` 沒有有效的建置時間，無法確認最近一次部署" }];
  if (now - at <= DEPLOY_STALE_HOURS * HOUR) return [];
  const hours = ((now - at) / HOUR).toFixed(1);
  return [{ key: "pages-stale", text: `網站：最後一次部署上線在 ${hours} 小時前（${taipei(at)}），網站資料停在那時` }];
}

function scheduledProblems(latest) {
  return latest.filter(({ run }) => run && run.conclusion === "failure")
    .map(({ spec, run }) => ({ key: `scheduled:${spec.repo}/${spec.workflow}`,
      text: `${spec.label}（${spec.repo} / \`${spec.workflow}\`）：最近一次執行失敗（${taipei(Date.parse(run.created_at))}）` }));
}

function expiryProblem(expiresAt, now) {
  const at = parseTime(expiresAt);
  if (!Number.isFinite(at)) return null;
  if (at <= now) return { kind: "expired", text: `已在 ${taipei(at)} 到期` };
  if (at - now > CREDENTIAL_WARN_DAYS * DAY) return null;
  return { kind: "expiring", text: `將在 ${taipei(at)} 到期（剩 ${Math.ceil((at - now) / DAY)} 天）` };
}

// Records come from credential-expiry.yml; they hold names and dates only.
function credentialProblems(statuses, scheduler, now) {
  const problems = [];
  for (const { repo, value } of statuses) {
    const checked = parseTime(value?.checked_at);
    if (!value || value.schema_version !== 1 || !Number.isFinite(checked) || !Array.isArray(value.credentials)) {
      problems.push({ key: `credentials:${repo}`, text: `${repo}：金鑰到期檢查（\`credential-expiry.yml\`）沒有有效結果` });
      continue;
    }
    if (now - checked > CREDENTIAL_STALE_HOURS * HOUR) {
      problems.push({ key: `credentials:${repo}`,
        text: `${repo}：金鑰到期檢查最後一次在 ${taipei(checked)}，已超過 3 天沒有更新` });
    }
    for (const item of value.credentials) {
      if (!item || typeof item.name !== "string") continue;
      const name = `${repo} / \`${item.name}\``;
      if (item.status === "invalid") {
        problems.push({ key: `credential:${repo}/${item.name}:invalid`,
          text: `${name}：已經失效${item.detail ? `（${item.detail}）` : ""}，要重新產生並更新這個 secret` });
        continue;
      }
      const expiry = item.status === "ok" ? expiryProblem(item.expires_at, now) : null;
      if (expiry) {
        problems.push({ key: `credential:${repo}/${item.name}:${expiry.kind}`,
          text: `${name}：${expiry.text}，要換新並更新這個 secret` });
      }
    }
  }
  const expiry = scheduler?.status === "ok" ? expiryProblem(scheduler.expires_at, now) : null;
  if (expiry) {
    problems.push({ key: `credential:scheduler/GITHUB_ACTIONS_TOKEN:${expiry.kind}`,
      text: `Cloudflare 排程器用的 GitHub token（Worker secret \`GITHUB_ACTIONS_TOKEN\`）：${expiry.text}，` +
        "到期後所有自動排程都會停，要換新並更新 Worker 的 secret" });
  }
  return problems;
}

// value: the record the storage sync keeps, or null when there is none.
function standbyProblems(value, now) {
  const checked = parseTime(value?.checked_at), passed = parseTime(value?.last_full_check_at);
  if (value?.schema_version !== 1 || !Number.isFinite(checked) || !Number.isSafeInteger(value.d1_bytes)) {
    return [{ key: "standby", text: `備用資料庫：${STANDBY_REPO} 的 \`${STANDBY_PATH}\` 沒有有效內容，看不到 D1 用了多少` }];
  }
  const problems = [];
  if (now - checked > STANDBY_STALE_HOURS * HOUR) {
    problems.push({ key: "standby:stale", text: `備用資料庫：最後一次同步紀錄在 ${taipei(checked)}，已超過 ${STANDBY_STALE_HOURS} 小時` });
  }
  if (value.d1_bytes > D1_WARN_MB * 1e6) {
    problems.push({ key: "standby:size",
      text: `備用資料庫：D1 已用 ${Math.round(value.d1_bytes / 1e6)} MB，上限 ${D1_LIMIT_MB} MB，滿了備援就會停止更新` });
  }
  if (!(now - passed <= FULL_CHECK_STALE_HOURS * HOUR)) {
    problems.push({ key: "standby:full-check", text: "備用資料庫：每天一次的完整比對" +
      (Number.isFinite(passed) ? `最後通過在 ${taipei(passed)}，已超過 ${FULL_CHECK_STALE_HOURS} 小時` : "還沒有通過的紀錄") });
  }
  return [...problems, ...usageProblems(value.primary_usage)];
}

// The same record sums what every job read and wrote in the main database, and
// where the last seven days' pace takes it by the end of the month.
function usageProblems(usage) {
  if (!(usage?.rows_read > 0)) {
    return [{ key: "primary", text: `主資料庫：${STANDBY_REPO} 的 \`${STANDBY_PATH}\` 沒有這個月的用量，看不到 Turso 用了多少` }];
  }
  return TURSO_MONTH.flatMap(([name, label, limit]) => {
    const used = usage[name] / limit, end = usage[`${name}_by_month_end`] / limit;
    if (used < TURSO_WARN_SHARE && end < 1) return [];
    return [{ key: `primary:${name}`, text: `主資料庫：Turso 這個月的${label}量已用 ${Math.round(used * 100)}%，` +
      `照最近 7 天的速度月底會到 ${Math.round(end * 100)}%，用完就停用到下個月，整個網站停止更新` }];
  });
}

// The Cloudflare scheduler reports its own token's expiry ("none" or a time)
// with each hourly dispatch. GitHub-scheduled runs carry no report and use the
// stored one, so the two kinds of run always agree.
function schedulerReport(value, now) {
  const text = typeof value === "string" ? value.trim() : "";
  const at = parseTime(text);
  if (text !== "none" && !Number.isFinite(at)) return null;
  return { schema_version: 1, status: "ok",
    expires_at: text === "none" ? null : new Date(at).toISOString().replace(".000Z", "Z"),
    reported_at: new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z") };
}

function issueBody(problems, now, owner = OWNER) {
  const keys = JSON.stringify(problems.map(problem => problem.key).sort());
  return [`<!-- radar-watchdog keys=${keys} -->`,
    `@${owner} 雷達網站自動檢查（台灣時間 ${taipei(now)}）發現 ${problems.length} 項異常：`, "",
    ...problems.map(problem => "- " + problem.text), "",
    "每小時重新檢查；全部恢復後這則 issue 會自動關閉。"].join("\n");
}

function previousKeys(body) {
  try { return new Set(JSON.parse(MARKER.exec(body || "")?.[1] || "[]")); } catch { return new Set(); }
}

async function readJSON(github, repo, path, ref) {
  const { data } = await github.rest.repos.getContent({ owner: OWNER, repo, path, ref, mediaType: { format: "raw" } });
  return JSON.parse(typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
}

async function readSite(fetchImpl, path, now) {
  // A new query each run skips a CDN copy cached before the newest deploy.
  const response = await fetchImpl(`${SITE}${path}?watchdog=${now}`, { headers: { "Cache-Control": "no-cache" } });
  if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  return await response.json();
}

async function readScheduler(github) {
  try {
    const { data } = await github.rest.repos.getContent({ owner: OWNER, repo: JOBS_REPO, path: SCHEDULER_PATH, ref: COUNTER_BRANCH });
    if (!data || data.type !== "file" || typeof data.content !== "string" || !data.sha) throw new Error("invalid scheduler record");
    return { value: JSON.parse(Buffer.from(data.content, "base64").toString("utf8")), sha: data.sha };
  } catch (error) {
    if (error.status === 404) return { value: null, sha: undefined };
    throw error;
  }
}

async function storeScheduler(github, report, sha) {
  await github.rest.repos.createOrUpdateFileContents({ owner: OWNER, repo: JOBS_REPO, path: SCHEDULER_PATH,
    branch: COUNTER_BRANCH, message: "Record the Cloudflare scheduler token's reported expiry",
    content: Buffer.from(JSON.stringify(report, null, 2) + "\n").toString("base64"), ...(sha ? { sha } : {}) });
}

async function collect(github, fetchImpl = globalThis.fetch, now = Date.now()) {
  const errors = [], receipts = [], counters = [], latest = [], credentials = [];
  for (const spec of RECEIPTS) {
    try { receipts.push({ spec, value: await readSite(fetchImpl, spec.path, now) }); }
    catch (error) {
      if (error.status === 404) receipts.push({ spec, value: null });
      else errors.push(`${spec.path}: ${error.message}`);
    }
  }
  for (const repo of COUNTER_REPOS) {
    try {
      const { data } = await github.rest.repos.getContent({ owner: OWNER, repo, path: "workflows", ref: COUNTER_BRANCH });
      for (const entry of Array.isArray(data) ? data : []) {
        if (entry.type !== "file" || !entry.name.endsWith(".json")) continue;
        counters.push({ repo, workflow: entry.name.replace(/\.json$/, ""),
          state: await readJSON(github, repo, entry.path, COUNTER_BRANCH) });
      }
    } catch (error) { if (error.status !== 404) errors.push(`${repo} counters: ${error.message}`); }
  }
  // The owner's runs only: anyone can open a pull request whose run is listed here too.
  let pages = [];
  try {
    pages = (await github.rest.actions.listWorkflowRunsForRepo({ owner: OWNER, repo: JOBS_REPO, actor: OWNER, per_page: 50 })).data.workflow_runs;
  } catch (error) { errors.push(`Pages runs: ${error.message}`); }
  // Left undefined when the check itself fails, so it is reported as unavailable.
  let deployment;
  try { deployment = await liveBuild(fetchImpl, now); }
  catch (error) { errors.push(`site-data.json: ${error.message}`); }
  for (const spec of SCHEDULED) {
    try {
      // Cloudflare dispatches these; GitHub's own schedule is only a fallback.
      const { data } = await github.rest.actions.listWorkflowRuns({ owner: OWNER, repo: spec.repo,
        workflow_id: spec.workflow, actor: OWNER, status: "completed", per_page: 1 });
      latest.push({ spec, run: data.workflow_runs[0] || null });
    } catch (error) { if (error.status !== 404) errors.push(`${spec.workflow}: ${error.message}`); }
  }
  for (const repo of CREDENTIAL_REPOS) {
    try { credentials.push({ repo, value: await readJSON(github, repo, CREDENTIAL_PATH, COUNTER_BRANCH) }); }
    catch (error) {
      if (error.status === 404) credentials.push({ repo, value: null });
      else errors.push(`${repo} credentials: ${error.message}`);
    }
  }
  let scheduler = { value: null, sha: undefined };
  try { scheduler = await readScheduler(github); }
  catch (error) { errors.push(`scheduler token record: ${error.message}`); }
  let standby;
  try { standby = await readJSON(github, STANDBY_REPO, STANDBY_PATH, COUNTER_BRANCH); }
  catch (error) {
    if (error.status === 404) standby = null;
    else errors.push(`standby record: ${error.message}`);
  }
  return { errors, receipts, counters, pages, deployment, latest, credentials, scheduler, standby };
}

// The build the site serves: site-data.json records its commit and build time.
async function liveBuild(fetchImpl, now) {
  const record = await readSite(fetchImpl, "site-data.json", now);
  return record ? { sha: record.commit ?? null, live_at: record.built_at ?? null } : null;
}

function findings(inputs, now) {
  const queue = inputs.receipts.find(({ spec }) => spec.path === QUEUE_PATH)?.value;
  return [...receiptProblems(inputs.receipts, now), ...refusalProblems(queue, now), ...limitProblems(queue, now), ...streakProblems(inputs.counters),
    ...pagesProblems(inputs.pages),
    ...(inputs.deployment === undefined ? [] : deployProblems(inputs.deployment, now)),
    ...scheduledProblems(inputs.latest),
    ...credentialProblems(inputs.credentials || [], inputs.scheduler?.value, now),
    ...(inputs.standby === undefined ? [] : standbyProblems(inputs.standby, now))];
}

async function report({ github, context, core, problems, errors, now }) {
  const repo = { owner: context.repo.owner, repo: context.repo.repo };
  const { data: open } = await github.rest.issues.listForRepo({ ...repo, labels: LABEL, state: "open", per_page: 10 });
  const issue = open.find(item => !item.pull_request);
  for (const error of errors) core.warning("Watchdog check unavailable: " + error);
  if (!problems.length) {
    // An unavailable check cannot prove recovery.
    if (issue && !errors.length) {
      await github.rest.issues.createComment({ ...repo, issue_number: issue.number,
        body: `台灣時間 ${taipei(now)} 檢查全部正常，自動關閉。` });
      await github.rest.issues.update({ ...repo, issue_number: issue.number, state: "closed", state_reason: "completed" });
      core.info(`Closed #${issue.number}; every check passed.`);
    } else core.info(errors.length ? "No problems found, but some checks were unavailable." : "Every check passed.");
    return;
  }
  const title = `雷達網站監控：${problems.length} 項異常`;
  const body = issueBody(problems, now, context.repo.owner);
  if (!issue) {
    try { await github.rest.issues.createLabel({ ...repo, name: LABEL, color: "b60205", description: "雷達網站自動監控警報" }); }
    catch (error) { if (error.status !== 422) throw error; }
    const { data } = await github.rest.issues.create({ ...repo, title, body, labels: [LABEL] });
    core.warning(`Opened #${data.number}: ${problems.length} problem(s).`);
    return;
  }
  const before = previousKeys(issue.body);
  const added = problems.filter(problem => !before.has(problem.key));
  await github.rest.issues.update({ ...repo, issue_number: issue.number, title, body });
  if (added.length) {
    await github.rest.issues.createComment({ ...repo, issue_number: issue.number,
      body: ["新增異常：", ...added.map(problem => "- " + problem.text)].join("\n") });
  }
  core.warning(`Updated #${issue.number}: ${problems.length} problem(s), ${added.length} new.`);
}

async function run({ github, context, core, now = Date.now(), fetchImpl = globalThis.fetch }) {
  const inputs = await collect(github, fetchImpl, now);
  const reported = schedulerReport(context.payload?.inputs?.scheduler_token_expires_at, now);
  const stored = inputs.scheduler.value;
  if (reported && (stored?.status !== reported.status || stored?.expires_at !== reported.expires_at)) {
    // Store only changes; evaluate the fresh report even if storing fails.
    try { await storeScheduler(github, reported, inputs.scheduler.sha); }
    catch (error) { inputs.errors.push(`scheduler token record: ${error.message}`); }
    inputs.scheduler = { value: reported, sha: undefined };
  }
  const problems = findings(inputs, now);
  for (const problem of problems) core.info("Problem: " + problem.text);
  await report({ github, context, core, problems, errors: inputs.errors, now });
}

module.exports = { RECEIPTS, SCHEDULED, FAILURE_STREAK, LABEL, CREDENTIAL_REPOS, CREDENTIAL_PATH, SCHEDULER_PATH,
  CREDENTIAL_WARN_DAYS, DEPLOY_STALE_HOURS, STANDBY_REPO, STANDBY_PATH, taipei, receiptProblems, streakProblems, pagesProblems, deployProblems, scheduledProblems,
  credentialProblems, standbyProblems, schedulerReport, issueBody, previousKeys, findings, report, run };

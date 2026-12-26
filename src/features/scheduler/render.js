import { JOBS, num, instant, day, dateLabel, clockLabel, esc, steamUrl } from "./primitives.js";
import { buildSlots, dashboardState, eventHistory, queueGameState, groupQueueCounts, wishlistQueueCounts, igdbReceiptSummary } from "./data.js";
import { freshRepositories } from "./state.js";
import { reviewPanel } from "./review.js";
import { clock, duration, judgeAll, shortDay, spaced, when } from "./freshness.js";
import { claudeReport, limitsText, overallStatus, workflowUrl } from "./status.js";
import { findGame, followerLimits, followersSummary, queueTimes } from "./followers.js";
import { finder, queryOf } from "../../shared/search/words.ts";
const PAGE = 20;
const count = value => Number(value).toLocaleString("zh-TW");
const ICONS = {
  ok: ["正常", '<circle cx="12" cy="12" r="11"/><path class="mark" d="M7 12.4 10.6 16 17 9"/>'],
  late: ["慢了一輪", '<path d="M12 2.2 22.6 21H1.4Z"/><path class="mark" d="M12 9v5.2M12 17.6h.01"/>'],
  stopped: ["停了", '<rect x="1" y="1" width="22" height="22" rx="6"/><path class="mark" d="M8 8l8 8M16 8l-8 8"/>'],
  unknown: ["讀不到", '<circle cx="12" cy="12" r="11"/><path class="mark" d="M7 12h10"/>'],
};
const icon = state => `<svg class="state-icon is-${state}" viewBox="0 0 24 24" role="img" aria-label="${ICONS[state][0]}">${ICONS[state][1]}</svg>`;
const OUT = 'target="_blank" rel="noopener noreferrer"';
// The lanes in the page's own words; the timeline's data keeps the jobs' names.
const LANE_NAMES = { steam_daily: "Steam 新遊戲", steam_rechecks: "要回查的清單", steam_growth: "Steam 成長", steam_catchup: "Steam Followers",
  twitch: "Twitch 觀看人數", frontend_insights: "動態與成長榜", steam_content: "內容對帳", steam_descriptions: "遊戲介紹", nintendo_daily: "主機新作", nintendo_watch: "任天堂開賣",
  frontend_pages: "網站上線", frontend_watchdog: "健康檢查", twitch_archive: "Twitch 封存", storage_retention: "資料庫清理", credentials: "憑證檢查" };
const CELL = { success: "done", skipped: "skipped", planned: "planned", running: "running", interrupted: "failed", waiting: "partial", unknown: "unknown" };
const STATE_LABEL = { success: "已完成", interrupted: "已中斷", running: "進行中", waiting: "等待", skipped: "已略過", unknown: "待確認" };
const ALERT_ROW = { loading: "正在讀取警示", unreadable: "健康檢查的警示讀不到" };

export function createSchedulerRenderer(state, $) {
const freshRepos = () => freshRepositories(state);
const view = { limit: PAGE, key: "", panel: null, source: null, freshOpen: null, status: null, judged: null };
/** Writes only what changed, so a minute without news leaves focus and selection alone. */
const written = new Map();
function put(id, html) { if (written.get(id) === html) return; written.set(id, html); $(id).innerHTML = html; }
const text = (id, value) => { const node = $(id); if (node.textContent !== value) node.textContent = value; };

// ---- The first card ----
function stoppedCard(item, index) {
  const link = item.alertUrl ? [item.alertUrl, "看警示"] : item.source ? [workflowUrl(item.source), "看執行紀錄"] : null;
  return `<div class="status-stop"><div class="status-stop-text"><h3>${esc(item.title)}</h3><p>${esc(item.note)}${index ? "" : "<br>按「複製給 Claude」會複製好整個情況，貼到聊天室就能開始查。"}</p></div>`
    + `<div class="status-stop-actions"><button class="button is-main" type="button" data-copy="${index}"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="3"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg><span aria-live="polite">複製給 Claude</span></button>`
    + (link ? `<a class="button" href="${esc(link[0])}" ${OUT}>${link[1]} <span aria-hidden="true">↗</span></a>` : "") + "</div></div>";
}
function noticeLine(item, kind) {
  const more = item.target ? ` <a href="#${item.target}" data-open="${item.target}"${item.filter ? ` data-filter="${item.filter}"` : ""}>看細節 <span aria-hidden="true">↓</span></a>`
    : item.url ? ` <a href="${esc(item.url)}" ${OUT}>看警示 <span aria-hidden="true">↗</span></a>` : "";
  return `<p class="status-note is-${kind}">${icon(kind)}<span><b>${esc(item.title)}</b><span>${esc(item.note)}${more}</span></span></p>`;
}
function renderStatus(now) {
  const { status, judged } = view, { site } = judged;
  $("statusBar").className = "status-card is-" + status.state;
  put("statusIcon", icon(status.state));
  text("statusSummary", status.headline);
  put("statusLine", status.line ? `<span class="wide-only">${esc(status.line)}</span><span class="phone-only">${esc(status.short)}</span>` : "");
  $("statusLine").hidden = !status.line;
  text("siteUpdated", site.at === null ? "讀不到" : when(site.at, now));
  text("siteUpdatedWord", site.at === null ? " 更新時間，" : " 更新過，");
  text("siteNext", site.next ? when(site.next.shown, now) : "—");
  put("statusIssues", status.stopped.map(stoppedCard).join("") + status.late.map(item => noticeLine(item, "late")).join("") + status.unreadable.map(item => noticeLine(item, "unknown")).join(""));
  $("statusIssues").hidden = status.state === "ok";
}

// ---- 資料多新 ----
/** Today in 24 cells; an hour without a run of this job stays empty. */
function dayCells(slots, name, links = false) {
  return Array.from({ length: 24 }, (_, hour) => {
    const slot = slots.find(item => item.hour === hour);
    if (!slot) return '<span class="cell"></span>';
    const label = `${clockLabel(slot.at)} · ${name} · ${slot.text}${slot.run?.started_at ? `，${clockLabel(instant(slot.run.started_at))} 開始` : ""}`;
    const kind = `class="cell is-${CELL[slot.state]}" title="${esc(label)}"`;
    return links && slot.run?.url ? `<a ${kind} href="${slot.run.url}" ${OUT} aria-label="${esc(label)}"></a>` : links ? `<span ${kind} role="img" aria-label="${esc(label)}"></span>` : `<span ${kind}></span>`;
  }).join("");
}
const jobOf = source => JOBS.find(job => job.id === source.job);
function sourceDetail(row, slots) {
  const { source } = row, repo = jobOf(source).repo, error = state.repoErrors[repo];
  const ran = slots.filter(slot => slot.run || slot.state === "success").length, left = slots.filter(slot => slot.state === "planned").length;
  const today = state.repoChecks[repo]
    ? `<div class="day-cells" role="img" aria-label="今天 24 小時：跑了 ${ran} 次，還有 ${left} 次">${dayCells(slots, source.name)}</div><div class="day-hours" aria-hidden="true"><span>0 點</span><span>6</span><span>12</span><span>18</span><span>24</span></div>`
    : `<p class="day-missing">${error ? "今天的執行紀錄讀不到（GitHub 暫時不給讀）。" : "正在讀取今天的執行紀錄…"}</p>`;
  return `<div class="fresh-detail"><p><b>用在</b> ${esc(source.uses)}</p>${today}<p>${esc(source.how(state))}超過 ${source.maxHours} 小時沒換新，這裡會變紅${row.held ? "，被 Steam 擋下的時間不算" : ""}。</p><a href="${workflowUrl(source)}" ${OUT}>看執行紀錄 <span aria-hidden="true">↗</span></a></div>`;
}
const RANK = { stopped: 0, unknown: 1, late: 2, ok: 3 };
function renderFreshness(now) {
  const { judged } = view, rows = [...judged.sources].sort((a, b) => RANK[a.state] - RANK[b.state]);
  const lanes = view.source ? slotRows(now) : [];
  const list = rows.map(row => {
    const open = view.source === row.id, shown = row.at === null ? "讀不到" : when(row.at, now);
    const next = row.state === "stopped" ? `停了${spaced(duration(now - row.at))}` : row.next ? when(row.next.shown, now) : "—";
    return `<li class="fresh-row is-${row.state}"><button type="button" class="fresh-line" data-source="${row.id}" aria-expanded="${open}">${icon(row.state)}<span class="fresh-name">${esc(row.source.name)}</span><b class="fresh-at">${shown}</b><span class="fresh-next">${next}</span><span class="toggle-mark" aria-hidden="true"></span></button>`
      + (open ? sourceDetail(row, lanes.find(lane => lane.job.id === row.source.job)?.slots ?? []) : "") + "</li>";
  });
  const alert = state.alert.value, lines = alert?.lines.length ?? 0;
  const upkeep = alert ? (view.status.state === "stopped" ? "stopped" : "late") : state.alert.status === "read" ? "ok" : "unknown";
  const said = alert ? `<a href="${esc(alert.url || `https://github.com/danielet087/game-trend-radar-twitch-backend/issues`)}" ${OUT}>健康檢查有 ${lines || 1} 個警示 <span aria-hidden="true">↗</span></a>` : ALERT_ROW[state.alert.status] ?? "健康檢查沒有警示";
  list.push(`<li class="fresh-row is-upkeep"><div class="fresh-line">${icon(upkeep)}<span class="fresh-name">維護工作</span><span class="fresh-said">${said}</span><span class="toggle-mark is-empty" aria-hidden="true"></span></div></li>`);
  const focused = globalThis.document?.activeElement?.dataset?.source;
  put("freshRows", list.join(""));
  if (focused) $("freshRows").querySelector?.(`[data-source="${focused}"]`)?.focus({ preventScroll: true });
  // Phones fold the card to one line while all is well.
  const trouble = rows.filter(row => row.state !== "ok").length, open = view.freshOpen ?? trouble > 0;
  $("freshCard").className = `card fresh-card${open ? " is-open" : ""}`;
  $("freshToggle").setAttribute?.("aria-expanded", String(open));
  text("freshShort", trouble ? `${trouble} 種要看一下` : `${rows.length} 種都準時，點開看幾點的`);
}

// ---- Steam Followers ----
function renderFollowers(now) {
  const card = followersSummary(state.queue, now), known = card.attempts !== null && card.daily !== null;
  text("followersHeadline", card.headline); text("followersNote", card.note);
  put("followersToday", `${esc(card.today)} <b>${card.attempts === null ? "—" : count(card.attempts)}</b> 款`);
  text("followersDaily", card.daily === null ? "" : `一天最多 ${count(card.daily)}`);
  if ($("followersBar").style) $("followersBar").style.width = known ? Math.min(100, card.attempts / card.daily * 100) + "%" : "0%";
  text("followersBlocked", card.blocked === null ? "" : `被 Steam 擋下 ${count(card.blocked)} 次`);
  renderFound(now);
}
function renderFound(now = Date.now()) {
  const query = ($("findGame")?.value || "").trim();
  if (!query) { put("foundGames", '<p class="found-hint">看它查過了沒、排第幾、大約幾點輪到</p>'); return; }
  const found = findGame(state.queue, query, now, state.games || null);
  put("foundGames", found.length ? found.map(game => `<p><b>${esc(game.name)}</b> ${esc(game.text)}</p>`).join("")
    : `<p>${!state.queue ? "待查清單讀不到，現在找不了。" : state.games === null ? "不在待查清單裡，正在找網站上的遊戲…"
      : state.games ? "找不到。這裡只有 Steam 遊戲：網站上有的、待查的和暫停的。" : "不在清單裡。這裡只找得到待查、暫停和最近 100 次查過的遊戲。"}</p>`);
}

// ---- 待查清單 ----
const category = (game, parked) => parked ? "暫停" : game.priority === true ? "Twitch 優先" : game.cold === true ? "冷門" : "重要";
// One table row per game; AppID, GroupID and the last attempt open under it.
function gameRow({ game, index, parked, turn }, now) {
  const title = game.name || "Steam AppID " + game.appid, progress = queueGameState(game, state.queue, now, parked);
  const kind = category(game, parked), id = `queue-row-${game.appid}`, place = parked ? "暫停" : String(game.position || index + 1);
  const facts = [`AppID ${game.appid}`, ...progress.metadata];
  if (game.last_attempt_at && instant(game.last_attempt_at)) facts.push(`上次 Followers 嘗試 ${dateLabel(instant(game.last_attempt_at))}${/rate_limit/.test(game.last_attempt_status || "") ? " · 429" : ""}`);
  const release = /^\d{4}-\d\d-\d\d$/.test(game.release_date || "") ? game.release_date.replaceAll("-", "/") : "待確認";
  return `<tr class="queue-row${parked ? " is-paused" : ""}" data-row="${id}"><td><button class="row-toggle" type="button" aria-expanded="false" aria-controls="${id}" aria-label="展開 ${esc(title)} 的細節">${esc(place)}</button></td>`
    + `<td><a href="${steamUrl(game.appid)}" ${OUT}>${esc(title)}</a><small>${parked ? "暫停" : `第 ${esc(place)}・${kind}`}</small></td>`
    + `<td>${release}</td><td>${kind}</td><td>${esc(parked ? "先解決群組資料" : turn)}</td></tr>`
    + `<tr class="queue-row-detail" id="${id}" hidden><td colspan="5"><p>${esc(facts.join(" · "))}</p><p>${progress.label ? esc(progress.label) + "。" : ""}${esc(progress.detail)}</p></td></tr>`;
}
function renderQueue(more = false) {
  const q = state.queue, now = Date.now(), search = queryOf($("queueSearch")?.value), filter = $("queueFilter")?.value || "all";
  const key = search.text + "|" + filter;
  if (more === true) view.limit += PAGE; else if (key !== view.key) view.limit = PAGE;
  view.key = key;
  text("queueSummary", q ? `${count(q.summary.total_pending)} 款` : "讀不到");
  if (view.panel !== "queue") return;
  if (!q) { put("pendingQueue", '<tr><td colspan="5" class="empty-state">待查清單讀不到，沒有把它當成 0 款。</td></tr>'); $("queueMore").hidden = true; text("queueCount", ""); return; }
  const turns = queueTimes(q, now), finds = search.text ? finder([...q.queue, ...q.parked], search) : () => true;
  const rows = [...q.queue.map((game, index) => ({ game, index, parked: false, turn: turns[index] })), ...q.parked.map((game, index) => ({ game, index, parked: true, turn: "" }))]
    .filter(({ game: g, parked }) => (filter === "all" || filter === "paused" && parked || filter === "twitch" && !parked && g.priority || filter === "ordinary" && !parked && !g.priority || filter === "first" && !parked && g.cold !== true || filter === "cold" && !parked && g.cold === true)
      && finds(g));
  const shown = rows.slice(0, view.limit);
  text("queueCount", `顯示 ${shown.length} / ${rows.length} 款`);
  put("pendingQueue", shown.length ? shown.map(row => gameRow(row, now)).join("") : '<tr><td colspan="5" class="empty-state">沒有符合搜尋條件的遊戲。</td></tr>');
  $("queueMore").hidden = rows.length <= shown.length;
}

// ---- 今天跑過什麼 ----
function slotRows(now = Date.now()) {
  const snapshot = state.queue ? { ...state.queue, twitchReceipt: state.twitch } : { twitchReceipt: state.twitch };
  return buildSlots(day(now), state.runs, snapshot, state.growth, now, freshRepos());
}
function renderTimeline(now) {
  const lanes = slotRows(now).map(({ job, members, slots, summary }) => ({ name: LANE_NAMES[job.id] ?? job.name, slots, summary,
    repos: job.id === "steam_rechecks" ? [] : members ? [...new Set(members.map(member => member.repo))] : [job.repo] }));
  const failed = lane => lane.slots.some(slot => slot.state === "interrupted");
  // A lane is read when its repository answered, now or earlier in this tab.
  const missing = lane => lane.repos.filter(repo => !state.repoChecks[repo]);
  const hours = Array.from({ length: 24 }, (_, hour) => `<span>${hour % 3 ? "" : hour}</span>`).join("");
  put("scheduleTimeline", `<div class="lane lane-hours" aria-hidden="true"><span class="lane-name"></span><span class="day-cells">${hours}</span></div>`
    + [...lanes.filter(failed), ...lanes.filter(lane => !failed(lane))].map(lane => {
      const gone = missing(lane);
      const body = gone.length ? `<span class="lane-missing">${gone.some(repo => state.repoErrors[repo]) ? "執行紀錄讀不到" : "讀取中…"}</span>` : `<span class="day-cells">${dayCells(lane.slots, lane.name, true)}</span>`;
      return `<div class="lane${failed(lane) ? " is-failed" : ""}"><span class="lane-name">${esc(lane.name)}</span>${body}</div>`;
    }).join(""));
  const plan = lanes.find(lane => lane.summary)?.summary;
  text("recheckNote", plan ? `要回查的清單：${plan.text}${plan.confirmed && plan.total ? `，已完成 ${count(plan.completed)} · 尚待 ${count(plan.remaining)}` : ""}。` : "");
  const stale = Object.values(state.repoErrors);
  text("runsNote", stale.length ? `部分執行紀錄讀不到：${[...new Set(stale)].join("；")}。` : "");
}
function eventItem(e) {
  return `<li class="run-event is-${e.state}" id="${e.id}"><time datetime="${new Date(e.at).toISOString()}">${clockLabel(e.at)}</time><div><h3><span class="event-state state-${e.state}">${STATE_LABEL[e.state]}</span>${esc(e.title)}</h3><p>${esc(e.detail)}${e.url ? ` <a href="${e.url}" ${OUT}>看這次執行 ↗</a>` : ""}</p></div></li>`;
}
function renderEvents(now) {
  const events = eventHistory(state.queue, state.runs, state.growth, now, freshRepos()).filter(e => !e.routine);
  put("eventTimeline", events.length ? events.map(eventItem).join("") : `<li class="empty-state">${Object.keys(state.repoChecks).length ? "今天沒有中斷，也沒有手動執行。" : "執行紀錄還沒讀到。"}</li>`);
}
function renderReview() {
  const panel = reviewPanel(state.review);
  text("reviewSummary", panel.short);
  text("reviewNote", panel.note); put("reviewChecks", panel.items);
}
function renderSources(now) {
  const q = state.queue, hero = dashboardState(q, state.runs, freshRepos(), now);
  text("judgeLimits", limitsText());
  const wishlist = wishlistQueueCounts(q);
  const oldDay = q && q.today_taipei !== day(now);
  const incompleteCandidates = q && q.source_status?.status !== "current_day_prefilter_complete";
  const awaitingGroups = q ? q.queue.filter(game => queueGameState(game, q).awaitingGroup).length : 0;
  const groupCounts = groupQueueCounts(q);
  const groupBreakdown = groupCounts ? `（${groupCounts.followersReady} 款已取得 ID／${groupCounts.awaitingGroup} 款等待解析）` : awaitingGroups ? `（${awaitingGroups} 款先解析群組 ID）` : "";
  const overviewNote = q ? `${q.summary.ready_pending} 款可處理${groupBreakdown} + ${q.summary.parked} 款暫停。${oldDay ? "快照屬於前一個日期，今日數量尚待更新。" : incompleteCandidates ? "今日候選初篩尚未完成，保留既有佇列；待查可能再增加。" : "數量取自後端實際佇列，會隨處理與新增變動。"}` : "待查數量尚未取得。";
  const coldNote = wishlist ? (wishlist.rankOk
    ? `不在 Steam 熱門願望清單排名（約 5,000 款）的新遊戲，查到的多半只有個位數；每天 ${followerLimits(q).daily ?? "—"} 次先給優先的，剩下的才查冷門，上市前沒查到就不再查。排名抓於 ${dateLabel(wishlist.rankAt)}。`
    : "排名過期，照舊順序。") : "";
  $("sourceFreshness").textContent = q ? `網站快照 · 產生於 ${dateLabel(instant(q.generated_at))}` : "佇列快照尚未取得";
  const issues = Object.values(state.repoErrors);
  const sources = [`<p><strong>佇列目前狀況</strong> ${esc(hero.headline)}：${esc(hero.detail)}</p>`, `<p><strong>可處理數</strong> ${esc(overviewNote)}</p>`,
    ...(coldNote ? [`<p><strong>冷門排隊</strong> ${esc(coldNote)}</p>`] : []),
    `<p><strong>更新頻率</strong> ${issues.length ? "部分執行狀態暫時無法更新；保留已取得紀錄並標示待確認。" : "每分鐘看一次網站有沒有換新，換了才重抓資料；Actions 執行紀錄打開才讀，每 5 分鐘更新。"}</p>`,
    q ? `<p><strong>佇列快照</strong> ${esc(q.generated_at)} · 網站快照</p>` : "<p>佇列快照無法讀取。</p>", ...[...new Set(JOBS.map(j => j.repo))].map(repo => `<p><strong>${esc(repo)}</strong> · ${state.repoChecks[repo] ? "上次核對 " + dateLabel(state.repoChecks[repo]) : "尚未取得執行紀錄"}${state.repoErrors[repo] ? " · " + esc(state.repoErrors[repo]) : ""}</p>`), `<p>Cloudflare 沿用 <code>0,5,15,17,30 * * * *</code>。原定排程、Actions 執行結果與實際收集成果分開呈現。</p>`, `<p>內容對帳：${state.content ? state.content.complete ? "最近快照已完成對帳" : "仍有未完成內容" : "尚未取得"}。Twitch 最近完整發布：${instant(state.twitch?.completed_at) ? dateLabel(instant(state.twitch.completed_at)) : "尚未確認"}。</p>`];
  const igdb = igdbReceiptSummary(state.igdb);
  sources.push(igdb ? `<p><strong>IGDB 主機收集（${igdb.platforms}）</strong> ${igdb.partial ? "公開資料已保存於 " + dateLabel(igdb.committedAt) + "，另有歷史候選待查；保留原查詢時間，下次排程再試" : igdb.persisted ? "資料已保存於 " + dateLabel(igdb.committedAt) : igdb.published ? "完整發布於 " + dateLabel(igdb.publishedAt) : "最近回報尚未確認完成"}；收集時間 ${dateLabel(igdb.generatedAt)}；候選 ${igdb.candidateCount.toLocaleString("zh-TW")} 款、公開 ${igdb.publicCount.toLocaleString("zh-TW")} 款、待處理 ${igdb.pendingCount.toLocaleString("zh-TW")} 款。每日 08:30 沿用既有 IGDB 流程，這些數量不計入上方 Steam Followers 待查佇列。</p>` : "<p><strong>IGDB 主機收集（NS／NS2／PS5）</strong> 最近收集與發布回條尚未取得；待處理數量保留未知。每日 08:30 沿用既有 IGDB 流程，與 Steam Followers 待查佇列分開。</p>");
  // How many NS/NS2 versions still show 「語言待確認」, and where the others' lists come from.
  if (igdb?.languages) sources.push(`<p><strong>NS／NS2 語言</strong> ${igdb.languages.map(row => `${row.code} ${row.versions.toLocaleString("zh-TW")} 個版本，語言待確認 ${row.unknown.toLocaleString("zh-TW")} 個${Object.keys(row.regions).length ? "（" + Object.entries(row.regions).map(([region, count]) => `${esc(region)} ${count.toLocaleString("zh-TW")}`).join("、") + "）" : ""}`).join("；")}。待確認的數字突然變多，代表某個語言來源讀不到。</p>`);
  // How many console versions still link IGDB's page instead of a store, and how many a US store's (2026-12-08).
  if (igdb?.storePages) sources.push(`<p><strong>主機商店頁</strong> ${igdb.storePages.map(row => `${row.code} ${row.versions.toLocaleString("zh-TW")} 個版本，沒有商店頁 ${row.without.toLocaleString("zh-TW")} 個（30 天內上市 ${row.soon.toLocaleString("zh-TW")} 個），用美國商店頁 ${row.us.toLocaleString("zh-TW")} 個`).join("；")}。沒有商店頁的版本，遊戲頁的商店欄連到 IGDB 遊戲頁。</p>`);
  if (q) {
    const groupUpdated = q.source && Object.prototype.hasOwnProperty.call(q.source, "group_resolution_updated_at") ? `；群組解析回報 ${instant(q.source.group_resolution_updated_at) !== null ? dateLabel(instant(q.source.group_resolution_updated_at)) : "尚未確認"}` : "";
    sources.push(`<p><strong>來源資料時間</strong> 官方查詢紀錄 ${instant(q.source?.checkpoint_updated_at) ? dateLabel(instant(q.source.checkpoint_updated_at)) : "尚未確認"}；每日初篩 ${instant(q.source?.prefilter_updated_at) ? dateLabel(instant(q.source.prefilter_updated_at)) : "尚未確認"}；資格清單 ${instant(q.source?.eligible_screened_at) ? dateLabel(instant(q.source.eligible_screened_at)) : "尚未確認"}；Twitch 匯入 ${instant(q.source?.twitch_import_updated_at) ? dateLabel(instant(q.source.twitch_import_updated_at)) : "尚未確認"}${groupUpdated}。快照產生時間不代表上述來源剛剛更新。</p>`);
  }
  if (q?.batch) sources.push(`<p><strong>最新批次回報</strong> ${instant(q.batch.last_updated_at) ? dateLabel(instant(q.batch.last_updated_at)) : "時間未確認"} · 本批查詢 ${num(q.batch.requests_this_run) ?? "未知"} 次 · 新取得官方值 ${num(q.batch.official_new_this_run) ?? "未知"} 款${q.batch.last_name ? "；最後回報嘗試 " + esc(q.batch.last_name) : ""}。這是已回報進度，當下執行狀態以 Actions 觀測為準。</p>`);
  if (q?.group_resolution_api_cooldown) {
    const apiCooldown = q.group_resolution_api_cooldown;
    const observed = instant(apiCooldown.observed_at), retry = instant(apiCooldown.retry_at);
    sources.push(`<p><strong>群組 ID 解析 API</strong> ${observed !== null ? "觀測於 " + dateLabel(observed) : "觀測時間未確認"}${apiCooldown.status ? " · " + esc(apiCooldown.status) : ""}${Number.isInteger(apiCooldown.http) ? " · HTTP " + apiCooldown.http : ""}${retry !== null ? " · 解析 API 可重試時間 " + dateLabel(retry) : ""}。這是群組解析 API 的狀態，與 Steam Community Followers 冷卻分開記錄。</p>`);
  }
  sources.push("<p>每個儲存庫讀取今日（台灣時間）建立的 Actions；當天超過 100 筆時，較早的部分最多每 30 分鐘補讀一次，仍未涵蓋的時段保留待確認。官方查詢事件保留最近 100 筆，本頁呈現其中今日事件。</p>");
  put("sourcesDetails", sources.join(""));
}

const PANELS = { timeline: now => { renderTimeline(now); renderEvents(now); }, queue: () => renderQueue(), review: () => {}, sources: renderSources };
function renderPanel(now = Date.now()) {
  for (const id of Object.keys(PANELS)) {
    $(id).hidden = view.panel !== id;
    $(id + "Button").setAttribute?.("aria-expanded", String(view.panel === id));
  }
  if (view.panel) PANELS[view.panel](now);
}
function render() {
  const now = Date.now();
  view.judged = judgeAll(state, now);
  view.status = overallStatus({ judged: view.judged, alert: state.alert.value, queue: state.queue, review: state.review, now });
  text("currentTime", `${shortDay(now, now)} ${clock(now)}`);
  renderStatus(now); renderFreshness(now); renderFollowers(now); renderReview();
  if (view.panel !== "queue") renderQueue();
  renderPanel(now);
}
return { view, render, renderQueue, renderFound,
  setPanel(id) { view.panel = id; if (state.filesRead) renderPanel(); },
  toggleSource(id) { view.source = view.source === id ? null : id; renderFreshness(Date.now()); },
  toggleFreshness() { view.freshOpen = !/ is-open/.test($("freshCard").className); renderFreshness(Date.now()); },
  report(index) { const item = view.status?.stopped[index]; return item ? claudeReport(item, state, Date.now()) : ""; } };
}

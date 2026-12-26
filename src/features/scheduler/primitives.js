const HOUR = 3600000, DAY = 24 * HOUR, ACTION_REFRESH = 5 * 60000;
const OWNER = "danielet087";
const JOBS = Object.freeze([
  { id: "steam_daily", name: "每日候選更新", repo: "game-trend-radar-backend", workflow: "steam-two-phase.yml", hours: [0, 6, 12, 18], minute: 0, oncePerDay: true, note: "00:00／06:00／12:00／18:00 · 今日成功後略過" },
  { id: "steam_rechecks", name: "Follower 回查盤點", repo: "game-trend-radar-backend", workflow: null, hours: [], minute: 0, note: "候選更新後 · 顯示最近盤點時間" },
  { id: "steam_growth", name: "Steam 成長追蹤", repo: "game-trend-radar-backend", workflow: "steam-public-growth.yml", hours: [1, 7, 13, 19], minute: 15, oncePerDay: true, note: "01:15／07:15／13:15／19:15 · 今日成功後略過" },
  { id: "steam_catchup", name: "官方 Followers", repo: "game-trend-radar-backend", workflow: "steam-official-daily-catchup-250.yml", hours: Array.from({ length: 21 }, (_, i) => i + 3), minute: 0, note: "03:00–23:00，每小時" },
  { id: "twitch", name: "Twitch 新作觀測", repo: "game-trend-radar-twitch-backend", workflow: "collect.yml", hours: Array.from({ length: 24 }, (_, i) => i), minute: 5, note: "每小時 :05" },
  // A run by hand makes the same data; the Worker skips :17 while it is active.
  { id: "frontend_insights", name: "前端動態與成長榜", repo: "game-trend-radar-twitch-backend", workflow: "radar-insights.yml", hours: Array.from({ length: 24 }, (_, i) => i), minute: 17, coveredByUnscheduledRuns: true, note: "每小時 :17" },
  { id: "steam_content", name: "內容對帳與發布", repo: "game-trend-radar-content-backend", workflow: "steam-catalog-reconcile.yml", hours: [7, 19], minute: 30, note: "每日 07:30、19:30" },
  { id: "steam_descriptions", name: "遊戲簡介更新", repo: "game-trend-radar-content-backend", workflow: "steam-description-refresh.yml", hours: [1, 7, 13, 19], minute: 30, note: "01:30／07:30／13:30／19:30 · 官方中文與英文原文回查" },
  { id: "nintendo_daily", name: "IGDB 主機新作", repo: "game-trend-radar-twitch-backend", workflow: "collect-nintendo.yml", hours: [8], minute: 30, note: "每日 08:30 · NS／NS2／PS5" },
  { id: "nintendo_watch", name: "任天堂開賣時間", repo: "game-trend-radar-twitch-backend", workflow: "watch-nintendo-launches.yml", hours: [0, 1, 2, 3, 4, 22, 23], minute: 5, note: "22:05–04:05，每小時 · 沒有遊戲要上市的晚上馬上結束" },
  // Maintenance runs. The Worker dispatches them; each workflow also keeps GitHub's
  // own best-effort cron as a fallback, so a fallback run can stand in for a slot.
  { id: "frontend_watchdog", name: "整體健康檢查", repo: "game-trend-radar-twitch-backend", workflow: "radar-watchdog.yml", hours: Array.from({ length: 24 }, (_, i) => i), minute: 17, maintenance: true, fallbackCron: true, note: "每小時 :17 · 發現異常時更新警示 issue" },
  // Data and merged code reach the site with this hourly deploy; one by hand
  // that is running when :30 comes due covers that slot.
  { id: "frontend_pages", name: "網站部署", repo: "game-trend-radar-twitch-backend", workflow: "pages-deploy.yml", hours: Array.from({ length: 24 }, (_, i) => i), minute: 30, maintenance: true, coveredByUnscheduledRuns: true, note: "每小時 :30 · 這一小時的資料和程式更新上線" },
  { id: "twitch_archive", name: "Twitch 歷史封存", repo: "game-trend-radar-twitch-backend", workflow: "archive-twitch-history.yml", hours: [3], minute: 30, maintenance: true, fallbackCron: true, note: "每日 03:30 · 3 天前的資料存入 Releases，核對後移出網站" },
  { id: "storage_retention", name: "資料庫每日清理", repo: "game-trend-radar-backend", workflow: "storage-evidence-retention.yml", hours: [4], minute: 30, maintenance: true, fallbackCron: true, note: "每日 04:30 · 釋放 3 天前未引用的證據，一次最多 200 份" },
  ...[["backend", "game-trend-radar-backend", "Steam 後端"], ["twitch", "game-trend-radar-twitch-backend", "Twitch／IGDB"], ["content", "game-trend-radar-content-backend", "內容"]]
    .map(([key, repo, label]) => ({ id: "credentials_" + key, name: "憑證到期檢查 · " + label, repo, workflow: "credential-expiry.yml", hours: [5], minute: 30, maintenance: true, fallbackCron: true, lane: "credentials", laneLabel: label, note: "每日 05:30" })),
]);
// Jobs sharing a lane are drawn as one row; each still keeps its own runs and events.
const LANES = Object.freeze({
  credentials: Object.freeze({ id: "credentials", name: "憑證到期檢查", maintenance: true, note: "每日 05:30 · 三個儲存庫各自記錄到期日" }),
});
const ACTIVE = new Set(["queued", "in_progress", "waiting", "pending", "requested"]);
const num = v => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
const appid = v => /^[1-9]\d{0,9}$/.test(String(v)) ? Number(v) : null;
const instant = v => typeof v === "string" && /(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;
const day = v => new Date(Number(v) + 8 * HOUR).toISOString().slice(0, 10);
const dateLabel = v => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(v));
const clockLabel = v => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(v));
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const runUrl = (job, id) => appid(id) || /^[1-9]\d{0,19}$/.test(String(id)) ? `https://github.com/${OWNER}/${job.repo}/actions/runs/${id}` : null;
const steamUrl = id => `https://store.steampowered.com/app/${appid(id)}/`;
const UNRESOLVED_GROUP_STATUSES = new Set(["not_found", "missing_api_key", "api_rate_limited", "api_forbidden", "network_error", "api_error", "invalid_response"]);

export { HOUR, DAY, ACTION_REFRESH, OWNER, JOBS, LANES, ACTIVE, num, appid, instant, day, dateLabel, clockLabel, esc, runUrl, steamUrl, UNRESOLVED_GROUP_STATUSES };

import { HOUR, JOBS, num, instant, day, clockLabel } from "./primitives.js";

// The page's first screen (2026-12-21, the owner: 「太多資訊，大多我都沒有要看」):
// one status line, the Followers queue card and today's jobs. Everything else
// sits folded in the details rows. These helpers only read what the page
// already computes (buildSlots rows, the queue snapshot, the monthly review).

// Today's official Followers requests. The backend's cap (120 a Taiwan day,
// owner 2026-11-20) is not in the snapshot yet; a snapshot that carries
// summary.daily_request_limit wins.
export const DAILY_FOLLOWER_LIMIT = 120;
export const dailyFollowerLimit = snapshot => num(snapshot?.summary?.daily_request_limit) || DAILY_FOLLOWER_LIMIT;

// Short names for the job chips, in the timeline's order.
const SHORT = Object.freeze({ steam_rechecks: "回查盤點", frontend_insights: "動態與成長榜", storage_retention: "資料庫清理" });
export const jobShortName = job => SHORT[job.id] || job.name;

const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
// A chip's dot: green done, blue running, orange interrupted, red failed.
function tone(slot) {
  if (!slot) return "idle";
  if (slot.state === "interrupted") return FAILED.has(slot.run?.conclusion) ? "failed" : "interrupted";
  if (slot.state === "success" || slot.state === "skipped") return "success";
  if (slot.state === "running") return "running";
  return slot.state === "waiting" ? "waiting" : "idle";
}
const TONE_TEXT = { success: "", running: "進行中", interrupted: "中斷", failed: "失敗", waiting: "等待", idle: "待確認" };

/** One chip per timeline row: the latest slot that ran (or is running) today, and the next planned one. */
export function jobChips(rows, now = Date.now()) {
  return rows.map(row => {
    const ran = row.slots.filter(slot => slot.at <= now && slot.state !== "planned" && slot.state !== "unknown");
    const latest = ran.at(-1) ?? null, next = row.slots.find(slot => slot.at > now) ?? null;
    const runs = row.slots.filter(slot => slot.run).length;
    const kind = latest ? tone(latest) : "idle";
    const at = latest ? instant(latest.run?.started_at) ?? latest.at : null;
    const label = latest ? clockLabel(at) + (TONE_TEXT[kind] ? " " + TONE_TEXT[kind] : "") : next ? "下次 " + clockLabel(next.at) : "今天沒有排程";
    const job = row.job, single = !row.members && job.workflow;
    return { id: job.id, name: jobShortName(job), maintenance: Boolean(job.maintenance), kind, label, runs, latest, next,
      actions: single ? `https://github.com/danielet087/${job.repo}/actions/workflows/${job.workflow}` : null };
  });
}

/**
 * What needs a look: a job whose latest run was interrupted or failed (a later
 * success clears it; it stays in the events), paused games, and monthly-review
 * rules marked 要注意. 紀錄待確認 does not count. state: ok, watch (orange) or
 * failed (red); unknown without a queue snapshot.
 */
export function attentionState({ rows = [], queue = null, review = null, now = Date.now() } = {}) {
  const issues = [];
  for (const chip of jobChips(rows, now)) {
    if (chip.kind !== "interrupted" && chip.kind !== "failed") continue;
    issues.push({ kind: chip.kind === "failed" ? "failed" : "interrupted", label: chip.kind === "failed" ? "失敗" : "中斷",
      text: `${chip.name}：${clockLabel(chip.latest.at)} 那輪${chip.latest.text}`, target: "timeline", job: chip.id });
  }
  const parked = num(queue?.summary?.parked);
  if (parked) issues.push({ kind: "paused", label: "暫停", text: `${parked} 款遊戲暫停處理，要先解決群組資料`, target: "queue", filter: "paused" });
  const watch = review ? review.checks.filter(check => check.status === "watch") : [];
  if (watch.length) issues.push({ kind: "watch", label: "要注意", text: `每月重算 ${watch.length} 項要注意：${watch.map(check => check.title).join("、")}`, target: "review" });
  if (!queue && !issues.length) return { state: "unknown", headline: "佇列資料暫時無法讀取", line: "保留已取得的執行紀錄；待查數量不填成 0。", issues };
  if (!issues.length) return { state: "ok", headline: "一切正常", line: `今天 ${rows.length} 項工作都照排程跑，沒有要處理的事。`, issues };
  const failed = issues.some(issue => issue.kind === "failed");
  return { state: failed ? "failed" : "watch", headline: `有 ${issues.length} 件事要看`, line: failed ? "有工作失敗，點下面的連結看細節。" : "點下面的連結看細節。", issues };
}

/** The queue card's next run: the snapshot's next eligible slot, else the next 官方 Followers hour. */
export function nextFollowersRun(snapshot, now = Date.now()) {
  const slot = instant(snapshot?.cooldown?.next_eligible_slot);
  if (slot !== null && slot > now - HOUR) return slot;
  const job = JOBS.find(j => j.id === "steam_catchup"), midnight = Date.parse(day(now) + "T00:00:00+08:00");
  const hours = [...job.hours.map(h => midnight + h * HOUR), ...job.hours.map(h => midnight + 24 * HOUR + h * HOUR)];
  return hours.find(at => at > now) ?? null;
}

/** The next planned slot on the timeline, for its folded summary. */
export function nextTimelineSlot(rows, now = Date.now()) {
  let best = null;
  for (const row of rows) for (const slot of row.slots) if (slot.at > now && (!best || slot.at < best.at)) best = { at: slot.at, name: row.job.name };
  return best;
}

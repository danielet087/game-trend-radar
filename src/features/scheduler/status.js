import { OWNER, JOBS, num, instant, dateLabel } from "./primitives.js";
import { SITE, SOURCES, clock, duration, spaced, when } from "./freshness.js";
import { followersNotice } from "./followers.js";

// The page's first card: is anything wrong? From the data's age (freshness.js),
// the watchdog's open alert, the paused games and the monthly review.
const jobOf = source => JOBS.find(job => job.id === source.job);
export const workflowUrl = source => { const job = jobOf(source); return `https://github.com/${OWNER}/${job.repo}/actions/workflows/${job.workflow}`; };
/** 「Steam Followers 停在」 keeps a space after a Latin name, 「主機新作停在」 has none. */
const after = name => name + (/[A-Za-z0-9]$/.test(name) ? " " : "");

/**
 * The watchdog's open issue as { url, at, lines }, or null when `issues` holds
 * none. Its keys are sorted and its lines are not, so a line is told by the
 * label it starts with (scripts/radar-watchdog.cjs).
 */
export function parseAlert(issues) {
  const issue = (Array.isArray(issues) ? issues : []).find(item => item && !item.pull_request && /^<!-- radar-watchdog keys=\[/.test(String(item.body)));
  if (!issue) return null;
  const lines = String(issue.body).split("\n").filter(line => line.startsWith("- ")).map(line => line.slice(2).trim()).filter(Boolean);
  const url = String(issue.html_url || "");
  return { url: url.startsWith(`https://github.com/${OWNER}/`) ? url : null, at: instant(issue.created_at), lines };
}

function stoppedItem(row, alerted, alert, now) {
  const { source, at, partial } = row, age = now - at;
  const title = partial && age <= source.maxHours * 3600000 ? `${after(source.name)}今天只收到一半，重試也沒補齊`
    : `${after(source.name)}停在${spaced(when(at, now))}，${duration(age)}沒換新`;
  const told = alerted ? `，健康檢查${alert.at === null ? "" : `${spaced(when(alert.at, now))} `}已經開了警示` : "";
  return { id: row.id, source, title, note: source.impact + told + "。", at, alertUrl: alerted ? alert.url : null };
}
function lateItem(row, now) {
  const { source, at, partial, next } = row;
  const again = next ? `，${when(next.shown, now)} 左右會自己補上` : "";
  return { id: row.id, title: partial ? `${after(source.name)}只收到一半` : `${after(source.name)}慢了一輪`,
    note: `網站先用${spaced(when(at, now))} 的${again}，不用處理。` };
}

/** Several kinds unreadable at once is one thing, the connection, not one line each. */
function unreadableLines(rows) {
  return rows.length < 3 ? rows : [{ id: "connection", title: "多半是網路或網站暫時連不上", note: `讀不到：${rows.map(row => row.name).join("、")}。等一下再按更新。` }];
}

/**
 * Everything the first card says: { state, headline, line, short, stopped, late,
 * unreadable }. `judged` is judgeAll()'s answer; `alert` parseAlert()'s (null
 * when there is none or it cannot be read, which the 維護工作 row says).
 */
export function overallStatus({ judged, alert = null, queue = null, review = null, now }) {
  const { site, sources } = judged;
  // A site that stopped makes everything on it old: that is one thing, not seven.
  const rows = site.state === "stopped" ? [site] : [site, ...sources];
  const lines = alert?.lines ?? [], claimed = new Set();
  // By the name of its receipt in the watchdog, or by its own.
  const alertFor = row => { const found = lines.filter(line => [row.source.alert, row.source.name].some(label => label && line.startsWith(label + "："))); found.forEach(line => claimed.add(line)); return found.length > 0; };
  const stopped = [], late = [], unreadable = [], notice = followersNotice(queue, now);
  for (const row of rows) {
    // Steam's 429 and the amount after it say more than the data's age, until that is past its limit.
    if (notice && row.id === "followers" && (notice.state === "stopped" || row.state !== "stopped"))
      (notice.state === "stopped" ? stopped : late).push({ id: row.id, source: row.source, at: row.at, alertUrl: alertFor(row) ? alert.url : null, ...notice });
    else if (row.state === "stopped") stopped.push(stoppedItem(row, alertFor(row), alert, now));
    else if (row.state === "unknown") unreadable.push({ id: row.id, name: row.source.name, title: `${after(row.source.name)}的時間讀不到`, note: "讀不到不代表正常，等一下再按更新。" });
    else if (row.state === "late") { alertFor(row); if (row === site || site.state !== "late") late.push(lateItem(row, now)); }
    else if (alertFor(row)) late.push({ id: row.id, title: `${after(row.source.name)}有警示`, note: "資料已恢復，下次健康檢查會自己關。", url: alert.url });
  }
  if (site.state === "stopped") sources.forEach(alertFor);
  for (const line of lines) if (!claimed.has(line)) stopped.push({ id: "alert", source: null, title: line, note: "這是每小時的健康檢查發現的。", at: null, alertUrl: alert.url });
  const parked = num(queue?.summary?.parked);
  if (parked) late.push({ id: "parked", title: `${parked} 款遊戲暫停處理`, note: "要先解決群組資料。", target: "queue", filter: "paused" });
  const watch = review ? review.checks.filter(check => check.status === "watch") : [];
  if (watch.length) late.push({ id: "review", title: `每月重算有 ${watch.length} 項要注意`, note: watch.map(check => check.title).join("、") + "。", target: "review" });
  const base = { stopped, late, unreadable: unreadableLines(unreadable) };
  if (stopped.length) return { ...base, state: "stopped", headline: `有 ${stopped.length} 件事要處理`, line: "", short: "" };
  if (unreadable.length) return { ...base, state: "unknown", headline: `有 ${unreadable.length} 種資料讀不到`, line: "", short: "" };
  if (late.length) return { ...base, state: "late", headline: `大致正常，有 ${late.length} 件先知道就好`, line: "", short: "" };
  return { ...base, state: "ok", headline: "一切正常", line: `${sources.length} 種資料都在該更新的時間內，沒有要你處理的事。`, short: `${sources.length} 種資料都準時更新，沒有要處理的事。` };
}

/** The newest run a stopped source is known by: its runs when read, else its receipt's. */
export function latestRunUrl(source, { runs = [], queue = null, twitch = null } = {}) {
  const job = jobOf(source), ours = `https://github.com/${OWNER}/${job.repo}/actions/runs/`;
  const newest = runs.filter(run => run.job_id === job.id && run.url).sort((a, b) => instant(b.created_at) - instant(a.created_at))[0];
  if (newest) return newest.url;
  const known = source.id === "followers" ? queue?.batch?.run_id : source.id === "twitch" ? twitch?.run_id : null;
  return /^[1-9]\d{0,19}$/.test(String(known)) ? ours + known : null;
}

/** What 「複製給 Claude」 copies: enough to start looking, and what not to do yet. */
export function claudeReport(item, state, now) {
  const lines = ["Game Trend Radar 的排程觀測頁有一件事要處理。", `時間：${dateLabel(now)}（台灣時間）`, `狀況：${item.title}`];
  const { source } = item;
  if (source) {
    const job = jobOf(source), run = latestRunUrl(source, state);
    lines.push(item.state ? `說明：${item.note}` : `標準：超過 ${source.maxHours} 小時沒換新就算停了`, `影響：${source.impact}`,
      `負責的工作：${OWNER}/${job.repo} 的 .github/workflows/${job.workflow}（${workflowUrl(source)}）`);
    if (run) lines.push(`最近一次執行：${run}`);
  }
  if (item.alertUrl) lines.push(`健康檢查的警示：${item.alertUrl}`);
  lines.push("請幫我查原因，要改東西前先跟我說。");
  return lines.join("\n");
}

/** One line of 「怎麼判斷的」: the hour limits, in the shared settings' words. */
export function limitsText() {
  const hours = Object.fromEntries([SITE, ...SOURCES].map(source => [source.id, source.maxHours]));
  return `網站 ${hours.site} 小時，Twitch ${hours.twitch} 小時，Followers ${hours.followers} 小時，遊戲介紹 ${hours.descriptions} 小時，主機 ${hours.console} 小時。一天收一次、沒成功會自己再試的（Steam 新遊戲、關注成長榜）是 ${hours.growth} 小時`;
}

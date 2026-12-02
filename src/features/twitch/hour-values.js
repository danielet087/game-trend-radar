import { formatCount } from "./number-format.js";

// One hour's number for a metric, and what to say about it, for the game
// page's hourly table. Missing, unlisted and unfinished hours have no number:
// nothing is filled with zero. (Until 2026-12-02 this file was also the
// folded section's chart, removed as a copy of the 每天 card's.)
const KEYS = { viewers: "viewer_count", streamers: "streamer_count" };
const numeric = value => typeof value === "number" && Number.isFinite(value) && value >= 0;

export function valueOf(row, metric) {
  if (!row || row.status !== "observed") return null;
  if (metric !== "median") return numeric(row[KEYS[metric]]) ? row[KEYS[metric]] : null;
  const filtered = row.filtered_audience;
  return filtered?.status === "complete" && filtered.eligible_streamer_count > 0 && filtered.unknown_follower_count === 0 && numeric(filtered.median_viewer_count)
    ? filtered.median_viewer_count : null;
}

export function statusOf(row, metric) {
  if (!row || row.status === "missing") return "此時段沒有收集紀錄。";
  if (row.status === "absent") return "此時段有收集紀錄，但本遊戲未列入；不代表觀眾為 0。";
  if (row.audience_region_status === 'unavailable') return '未收集中文區；這筆紀錄沒有語言分區資料，不代表 0。';
  if (metric !== "median") return valueOf(row, metric) === null ? "此時段未提供這項數據。" : `統計${row.audience_region === 'zh' ? '中文區' : '全球'}全部直播頻道，未套用追隨者篩選。`;
  const filtered = row.filtered_audience;
  if (filtered?.status === "partial") return `追隨者數待補 ${formatCount(filtered.unknown_follower_count || 0)} 個頻道，中位數尚未完成。`;
  if (filtered?.status === "invalid") return "此時段的篩選資料無法驗證，暫不顯示中位數。";
  if (filtered?.status !== "complete") return "此筆歷史紀錄未提供新版篩選中位數。";
  if (!filtered.eligible_streamer_count) return "此時段沒有符合篩選條件的頻道，中位數不適用。";
  return `符合條件 ${formatCount(filtered.eligible_streamer_count)} 台 · Followers > 1,000 且觀眾 ≥ 10。`;
}

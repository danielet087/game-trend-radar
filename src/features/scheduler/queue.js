import { HOUR, num, appid, instant, dateLabel, UNRESOLVED_GROUP_STATUSES } from "./primitives.js";
import { languageRegionNames } from "../../domain/constants.mjs";
function queueGameState(game, snapshot, now = Date.now(), parked = false) {
  const hasGroupField = Object.prototype.hasOwnProperty.call(game, "group_id64");
  const groupId = typeof game.group_id64 === "string" && /^[1-9]\d{0,19}$/.test(game.group_id64) ? game.group_id64 : null;
  const resolution = game.group_resolution && typeof game.group_resolution === "object" ? game.group_resolution : null;
  const awaitingGroup = game.state === "awaiting_group" || hasGroupField && game.group_id64 === null || !groupId && UNRESOLVED_GROUP_STATUSES.has(resolution?.status);
  const metadata = [];
  if (groupId) metadata.push("GroupID " + groupId);
  if (instant(resolution?.checked_at) !== null) metadata.push("群組解析查核 " + dateLabel(instant(resolution.checked_at)));
  if (typeof resolution?.source === "string" && resolution.source) metadata.push("群組來源 " + resolution.source);
  if (Number.isInteger(resolution?.http) && resolution.http >= 100 && resolution.http <= 599) metadata.push("解析 API HTTP " + resolution.http);
  if (instant(resolution?.retry_at) !== null) metadata.push("群組解析可重試時間 " + dateLabel(instant(resolution.retry_at)));
  if (awaitingGroup) {
    const states = {
      not_found: ["本次未取得 GroupID", "本次 API 回應未取得群組 ID，保留候選等待後續解析；這不代表該遊戲沒有群組。", "waiting"],
      missing_api_key: ["群組解析缺少 API Key", "群組 ID 尚未解析；缺少 Steam API Key，等待設定後解析。", "waiting"],
      api_rate_limited: ["群組解析 API 限流", "群組 ID 解析 API 收到限流，等待可重試時間後再解析；尚未進入 Followers 查詢。", "interrupted"],
      api_forbidden: ["群組解析 API 拒絕存取", "本次群組解析 API 拒絕存取，尚未取得群組 ID，保留候選等待處理。", "interrupted"],
      network_error: ["群組解析網路錯誤", "本次群組解析網路連線失敗，尚未取得群組 ID，保留候選待重試。", "interrupted"],
      api_error: ["群組解析 API 錯誤", "本次群組解析 API 查詢失敗，尚未取得群組 ID，等待後續重試。", "interrupted"],
      invalid_response: ["群組解析回應無效", "本次群組解析 API 回應缺少有效資料，尚未取得群組 ID，等待後續解析。", "interrupted"],
    };
    const [label, detail, kind] = states[resolution?.status] || ["等待群組 ID 解析", "群組 ID 尚未解析；先取得 GroupID，再查詢官方 Followers。", "waiting"];
    return { stage: "awaiting_group", awaitingGroup: true, label, detail: detail + (parked ? " 目前仍計入暫停項目。" : ""), kind, metadata };
  }
  const until = instant(snapshot?.cooldown?.until), cooling = until !== null && until > now;
  const oldPausedReason = ({ official_xml_fallback_returned_html: "官方端點回傳 HTML，尚未取得有效群組 ID。", missing_official_group_id: "尚未取得有效官方群組 ID。" })[game.reason] || game.reason || "目前資料不足，暫停官方查詢。";
  return { stage: groupId ? "followers" : "legacy", awaitingGroup: false,
    label: groupId ? parked ? "群組 ID 已備妥，等待恢復" : cooling ? "Followers 冷卻中" : "等待 Followers 查詢" : null,
    detail: parked ? groupId ? "已取得群組 ID；目前仍列暫停項目，等待後端恢復處理。" : oldPausedReason : groupId ? cooling ? "群組 ID 已備妥；Followers 冷卻結束後依序查詢。" : "群組 ID 已備妥；等待官方 Followers 查詢。" : cooling ? "冷卻結束後依序處理" : "等待官方查詢",
    kind: "waiting", metadata };
}
function groupQueueCounts(snapshot) {
  const summary = snapshot?.summary;
  const ready = num(summary?.followers_ready_pending), awaiting = num(summary?.awaiting_group_pending);
  if (ready === null || awaiting === null || ready + awaiting !== num(summary?.ready_pending)) return null;
  return { followersReady: ready, awaitingGroup: awaiting };
}
// Followers first checks split by the Steam popular wishlist rank (backend
// #95, 2026-12-17): priority = ranked or likely games, cold = not ranked, only
// checked when the day's 120 requests have room. Older snapshots have none.
const WISHLIST_RANK_MAX_AGE = 48 * 3600_000;
function wishlistQueueCounts(snapshot, now = Date.now()) {
  const summary = snapshot?.summary;
  const priority = num(summary?.priority_pending), cold = num(summary?.cold_pending);
  if (priority === null || cold === null || priority + cold !== num(summary?.ready_pending)) return null;
  const rankAt = instant(snapshot?.source?.wishlist_rank_fetched_at);
  const rankOk = snapshot?.source?.wishlist_rank_status === "ok" && rankAt !== null && now - rankAt <= WISHLIST_RANK_MAX_AGE;
  return { priority, cold, top: num(summary?.wishlist_top_pending) ?? 0, rankAt, rankOk };
}
// The published NS/NS2 versions without a language list (the game page's 「語言待確認」)
// and the regions the others' lists come from (nintendo_languages, 2026-12-08).
function switchLanguageSummary(value) {
  if (value?.schema_version !== 1 || !value.platforms || typeof value.platforms !== "object") return null;
  const rows = [];
  for (const code of ["NS", "NS2"]) {
    const row = value.platforms[code];
    const versions = num(row?.version_count), unknown = num(row?.unknown_count);
    const regions = row?.regions && typeof row.regions === "object" && !Array.isArray(row.regions) ? Object.entries(row.regions) : null;
    if (versions === null || unknown === null || !regions || regions.some(([, count]) => num(count) === null) ||
        regions.reduce((sum, [, count]) => sum + count, unknown) !== versions) return null;
    const named = {};
    for (const [region, count] of regions) {
      const label = Object.hasOwn(languageRegionNames, region) ? languageRegionNames[region] : "其他";
      named[label] = (named[label] || 0) + count;
    }
    rows.push({ code, versions, unknown, regions: named });
  }
  return rows;
}

// Each console version's shop on its game page (store_pages, 2026-12-08): the
// versions with no shop page (the game page links IGDB's instead), those of them
// out within 30 days, and those whose shop is a US store page.
function storePageSummary(value) {
  if (value?.schema_version !== 1 || !value.platforms || typeof value.platforms !== "object") return null;
  const rows = [];
  for (const code of ["NS", "NS2", "PS5"]) {
    const row = value.platforms[code];
    const versions = num(row?.version_count), without = num(row?.without_store_count),
      soon = num(row?.without_store_soon_count), us = num(row?.us_store_count);
    if ([versions, without, soon, us].some(count => count === null) || soon > without || without + us > versions) return null;
    rows.push({ code, versions, without, soon, us });
  }
  return rows;
}

function igdbReceiptSummary(receipt, now = Date.now()) {
  const platforms = receipt?.source?.platform_ids_verified;
  if (receipt?.schema_version !== 1 || receipt.source?.provider !== "IGDB" ||
      !Array.isArray(platforms) || ![[130, 508], [130, 508, 167]].some(ids =>
        ids.length === platforms.length && ids.every(id => platforms.includes(id))) ||
      instant(receipt.generated_at) === null || num(receipt.candidate_count) === null ||
      num(receipt.public_count) === null || num(receipt.pending_count) === null) return null;
  const published = receipt.complete === true && receipt.status === "published" && receipt.source.complete === true &&
    instant(receipt.published_at) !== null && instant(receipt.published_at) >= instant(receipt.generated_at);
  // A durable database receipt confirms collection, independently of Git delivery.
  const utc = value => {
    const parsed = instant(value);
    return typeof value === "string" && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/.test(value) &&
      parsed !== null && new Date(parsed).toISOString().replace(".000Z", "Z") === value ? parsed : null;
  };
  const targetAt = utc(receipt.target_slot), generatedAt = utc(receipt.generated_at), committedAt = utc(receipt.committed_at);
  const lookup = receipt.source.game_lookup;
  const unavailable = lookup?.unavailable_ids;
  const partial = receipt.complete === false && receipt.collection_status === "partial" && receipt.source.complete === false &&
    [receipt, receipt.source].every(value => value.ledger_complete === true && value.lookup_complete === false && value.public_complete === true) &&
    receipt.source.hypes_threshold === 30 && Array.isArray(unavailable) && unavailable.length > 0 &&
    unavailable.every((id, index) => Number.isSafeInteger(id) && id > 0 && (index === 0 || id > unavailable[index - 1])) &&
    receipt.pending_count === unavailable.length && receipt.unavailable_count === unavailable.length &&
    unavailable.length <= receipt.candidate_count - receipt.public_count &&
    ["initial_missing_count", "recovered_count", "recovery_requests", "max_recovery_requests"].every(key => Number.isSafeInteger(lookup[key]) && lookup[key] >= 0) &&
    lookup.initial_missing_count === lookup.recovered_count + unavailable.length &&
    lookup.recovery_requests >= 2 && lookup.recovery_requests <= lookup.max_recovery_requests && lookup.max_recovery_requests <= 20 &&
    Array.isArray(lookup.unavailable) && lookup.unavailable.length === unavailable.length &&
    lookup.unavailable.every((detail, index) => detail && typeof detail === "object" &&
      Object.keys(detail).sort().join(",") === "igdb_id,last_checked_at,reason,request_attempts" &&
      detail.igdb_id === unavailable[index] && detail.reason === "missing_after_bounded_recovery" && detail.request_attempts === 3 &&
      utc(detail.last_checked_at) !== null && generatedAt !== null && utc(detail.last_checked_at) <= generatedAt);
  const persisted = ((receipt.complete === true && receipt.source.complete === true && receipt.status === "persisted") ||
    (partial && receipt.status === "persisted_partial" && receipt.authoritative_source === "danielet087/game-trend-radar@main" && receipt.backend_mirror === "not_required")) &&
    receipt.storage_backend === "turso" && receipt.state_persisted === true &&
    typeof receipt.run_id === "string" && /^[0-9]+$/.test(receipt.run_id) &&
    targetAt !== null && generatedAt !== null && committedAt !== null &&
    targetAt <= generatedAt && generatedAt <= committedAt && committedAt <= now;
  return { platforms: platforms.includes(167) ? "NS／NS2／PS5" : "NS／NS2", published, persisted, partial: partial && persisted,
    generatedAt: instant(receipt.generated_at), publishedAt: published ? instant(receipt.published_at) : null,
    committedAt: persisted ? committedAt : null,
    candidateCount: receipt.candidate_count, publicCount: receipt.public_count, pendingCount: receipt.pending_count,
    languages: switchLanguageSummary(receipt.nintendo_languages), storePages: storePageSummary(receipt.store_pages) };
}

function validateQueue(data) {
  if (!data || data.schema_version !== 1 || !instant(data.generated_at) || !data.summary || !Array.isArray(data.queue) || !Array.isArray(data.parked)) throw new Error("queue_shape");
  const s = data.summary;
  if (["normal_pending", "twitch_priority_pending", "parked", "total_pending", "ready_pending"].some(k => num(s[k]) === null)) throw new Error("queue_counts");
  if (s.normal_pending + s.twitch_priority_pending !== s.ready_pending || s.ready_pending + s.parked !== s.total_pending || data.queue.length !== s.ready_pending || data.parked.length !== s.parked) throw new Error("queue_mismatch");
  const ids = [...data.queue, ...data.parked].map(g => appid(g.appid));
  if (ids.some(v => v === null) || new Set(ids).size !== ids.length) throw new Error("queue_ids");
  if (data.queue.filter(g => g.priority === true).length !== s.twitch_priority_pending) throw new Error("queue_priority");
  return data;
}
export { queueGameState, groupQueueCounts, wishlistQueueCounts, igdbReceiptSummary, validateQueue };

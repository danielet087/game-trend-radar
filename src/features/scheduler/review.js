import { instant, dateLabel, esc } from "./primitives.js";

// The monthly rule review: scripts/rule_review.mjs reruns the checks behind the
// launch and heat rules with the first projection of each Taiwan month and the
// site publishes each rule's name and state as data/rule_status.json. The rules
// and the numbers behind them stay in the database (site_data.INTERNAL, owner
// 2026-12-22); a rule marked 要注意 is looked at again with the backtest scripts.
const STATES = Object.freeze({
  watch: Object.freeze({ label: "要注意", tone: "state-interrupted" }),
  few: Object.freeze({ label: "樣本不足", tone: "state-waiting" }),
  ok: Object.freeze({ label: "正常", tone: "state-success" }),
});
const ORDER = Object.keys(STATES);
const dayLabel = v => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", month: "2-digit", day: "2-digit" }).format(new Date(v));
const text = value => typeof value === "string" && value.trim() ? value.trim() : null;

/** The review in a shape the page can trust, or null when it is missing or malformed. */
export function validateReview(value) {
  if (!value || typeof value !== "object" || value.schema_version !== 1 || !Array.isArray(value.checks)) return null;
  const generatedAt = instant(value.generated_at);
  if (generatedAt === null) return null;
  const checks = value.checks
    .filter(check => check && typeof check === "object" && text(check.id) && text(check.title) && Object.hasOwn(STATES, check.status))
    .map(check => ({ id: text(check.id), title: text(check.title), status: check.status }));
  if (!checks.length) return null;
  return { generatedAt, stamp: value.generated_at, dataThrough: instant(value.data_through),
    launches: Number.isSafeInteger(value.launches) && value.launches >= 0 ? value.launches : null, checks };
}

const count = (review, status) => review.checks.filter(check => check.status === status).length;

/** One line on what this month's review found. */
export function reviewVerdict(review) {
  const watch = review.checks.filter(check => check.status === "watch"), ok = count(review, "ok"), few = count(review, "few");
  const parts = [];
  if (watch.length) parts.push(`${watch.length} 項要注意（${watch.map(check => check.title).join("、")}），要用回測重看`);
  if (ok) parts.push(watch.length ? `${ok} 項正常` : `${ok} 項都還在標準內，不用改`);
  if (few) parts.push(`${few} 項案例還不夠，先不判斷`);
  return parts.join("；") + "。";
}

/** The folded row's one-line summary. */
function reviewSummary(review) {
  const watch = count(review, "watch"), few = count(review, "few"), total = review.checks.length;
  const verdict = watch ? `${watch} 項要注意` : few ? `${total - few} 項正常、${few} 項案例不夠` : `${total} 項規則都正常`;
  return `${dayLabel(review.generatedAt)} · ${verdict}`;
}

/** The closed button's few words: 「12/01 正常」. */
function reviewShort(review) {
  const watch = count(review, "watch"), few = count(review, "few");
  return `${dayLabel(review.generatedAt)} ${watch ? `${watch} 項要注意` : few ? `${few} 項案例不夠` : "正常"}`;
}

/** The row's date, note and one small cell per rule (its name and state). */
export function reviewPanel(review) {
  if (!review) return { date: "讀不到", note: "每月重算的結果讀不到，沒有把它當成正常。等一下再按更新。", summary: "讀不到", short: "讀不到", items: "" };
  const facts = [`${dateLabel(review.generatedAt)} 重算`];
  if (review.dataThrough !== null) facts.push(`資料到 ${dateLabel(review.dataThrough)}`);
  if (review.launches !== null) facts.push(`有首日紀錄的新作 ${review.launches.toLocaleString("zh-TW")} 款`);
  const checks = [...review.checks].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const items = checks.map(check => {
    const state = STATES[check.status];
    return `<li class="review-check is-${check.status}"><h3>${esc(check.title)}</h3><span class="event-state ${state.tone}">${state.label}</span></li>`;
  });
  return { date: dayLabel(review.generatedAt) + " 重算", note: facts.join(" · ") + "。" + reviewVerdict(review), items: items.join(""),
    summary: reviewSummary(review), short: reviewShort(review) };
}

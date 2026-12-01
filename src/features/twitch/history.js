import { HOUR, timestamp } from "./metrics.js";
function taipeiDay(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? new Date(date.getTime() + 8 * HOUR).toISOString().slice(0, 10) : null;
}
function* validHistoryHours(file, cutoff) {
  if (file?.schema_version !== 1 || file.timezone !== 'Asia/Taipei' || !file.hours) return;
  for (const [key, entry] of Object.entries(file.hours)) {
    const time = timestamp(key) ? Date.parse(key) : NaN;
    const observed = timestamp(entry?.generated_at) ? Date.parse(entry.generated_at) : NaN;
    const started = entry?.collection_schedule && timestamp(entry.collection_started_at);
    const bucketAt = started ? Date.parse(started) : observed;
    if (!Number.isFinite(time) || time % HOUR || !Number.isFinite(observed) || observed > cutoff ||
        Math.floor(bucketAt / HOUR) * HOUR !== time || taipeiDay(bucketAt) !== file.date || !Array.isArray(entry.games)) continue;
    yield { time, observed, entry };
  }
}

function latestHistorySnapshot(file, cutoff) {
  let latest;
  for (const hour of validHistoryHours(file, cutoff)) {
    if (!latest || hour.time > latest.time) latest = hour;
  }
  return latest?.entry ?? null;
}

export { taipeiDay, latestHistorySnapshot, validHistoryHours };

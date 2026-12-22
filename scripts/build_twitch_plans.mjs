// 開台選題's list for every past date, worked out in the deploy so the page
// reads a result and judges nothing itself (the owner, 2026-12-22). Today's is
// build_twitch_plan.mjs, whose code this runs for each day.
//
// usage: node scripts/build_twitch_plans.mjs DATA_DIR [--now ISO]
//   For each day with a closing snapshot (twitch_history_close/, before today)
//   writes DATA_DIR/twitch_plans/DATE.json.gz and DATE-slots.json.gz, the pair
//   of twitch_plan.json and twitch_plan_slots.json, and index.json.
//   The deploy first puts the live site's twitch_plans/ in place
//   (live_site_data.py restore). All days are worked out again in the first
//   deploy of a Taiwan day and whenever the code below changes: release dates
//   and records can be corrected later. In between only yesterday is, whose
//   last hours may still arrive. A day that fails keeps the file it had.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { gzipSync } from 'node:zlib';
import { dateStart, dayOf } from '../src/features/twitch/series.js';
import { buildPastPlans, directoryReader } from './build_twitch_plan.mjs';

const SCHEMA = 1;
const FOLDER = 'twitch_plans';
const here = fileURLToPath(new URL('.', import.meta.url));
// What a day's result is worked out by.
const CODE = ['../src/features/twitch', '../src/features/detail', '../src/domain'];

/** A digest of the code the lists come from: another one means every day again. */
export function codeDigest() {
  const hash = createHash('sha256');
  const files = [...CODE.flatMap(dir => readdirSync(join(here, dir)).filter(name => /\.(js|mjs|ts)$/.test(name)).sort().map(name => join(here, dir, name))),
    join(here, 'build_twitch_plan.mjs'), join(here, 'build_twitch_plans.mjs')];
  for (const file of files) hash.update(readFileSync(file));
  return hash.digest('hex').slice(0, 16);
}

/** The days to work out now, of `days` (all before `today`), given the index the live site had. */
export function daysToBuild(days, today, digest, live, has = () => true) {
  const fresh = live?.schema_version === SCHEMA && live.built_for === today && live.code === digest;
  const yesterday = dayOf(dateStart(today) - 1);
  return fresh ? days.filter(day => day === yesterday || !has(day)) : [...days];
}

const names = date => [`${date}.json.gz`, `${date}-slots.json.gz`];

/** Writes one day's pair; false without a snapshot of that day. */
export function writeDay(read, out, date) {
  const result = buildPastPlans(read, date);
  if (!result) return false;
  const [plan, slots] = names(date), pack = value => gzipSync(JSON.stringify(value), { level: 9 });
  const packed = [pack(result.plan), pack(result.slots)];
  writeFileSync(join(out, plan), packed[0]);
  writeFileSync(join(out, slots), packed[1]);
  return true;
}

/** Reads each file once: a game's months serve every day. */
function keptReader(dir) {
  const read = directoryReader(dir), kept = new Map();
  return (name, optional) => {
    if (name.startsWith('twitch_history')) return read(name, optional);
    if (!kept.has(name)) kept.set(name, read(name, optional));
    return kept.get(name);
  };
}

function work(dir, out, days) {
  const read = keptReader(dir), failed = [];
  for (const day of days) {
    try { writeDay(read, out, day); } catch (error) { failed.push({ day, message: error.message }); }
  }
  return failed;
}

/** Works the days out on every core; the days that failed. */
async function workAll(dir, out, days) {
  const count = Math.min(availableParallelism(), 4, days.length);
  if (count < 2) return work(dir, out, days);
  const share = i => days.filter((_, at) => at % count === i);
  const run = part => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { dir, out, days: part } });
    worker.once('message', resolve); worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`worker stopped (${code})`)));
  });
  return (await Promise.all(Array.from({ length: count }, (_, i) => run(share(i))))).flat();
}

export async function buildAll(dir, now = Date.now()) {
  const out = join(dir, FOLDER), today = dayOf(now), indexFile = join(out, 'index.json');
  mkdirSync(out, { recursive: true });
  let live = null;
  try { live = JSON.parse(readFileSync(indexFile, 'utf8')); } catch { /* The first run, or no live copy. */ }
  const days = [...new Set(['twitch_history_close', 'twitch_history'].flatMap(name => existsSync(join(dir, name)) ? readdirSync(join(dir, name)) : [])
    .map(name => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name)?.[1]).filter(Boolean))].filter(day => day < today).sort();
  const has = day => names(day).every(name => existsSync(join(out, name)));
  const digest = codeDigest(), list = daysToBuild(days, today, digest, live, has), failed = await workAll(dir, out, list);
  // After a failure the next deploy tries every day again.
  writeFileSync(indexFile, JSON.stringify({ schema_version: SCHEMA, built_for: failed.length ? null : today, code: digest, days: days.filter(has) }));
  return { days: days.length, built: list.length - failed.length, failed };
}

if (!isMainThread && workerData?.days) parentPort.postMessage(work(workerData.dir, workerData.out, workerData.days));
else if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [dir, flag, value] = process.argv.slice(2), now = flag === '--now' ? Date.parse(value) : Date.now();
  if (!dir || !Number.isFinite(now)) { console.error('usage: node scripts/build_twitch_plans.mjs DATA_DIR [--now ISO]'); process.exit(2); }
  const started = Date.now(), { days, built, failed } = await buildAll(dir, now);
  for (const { day, message } of failed) console.log(`::warning::開台選題 for ${day} was not worked out (${message}); the copy before stays.`);
  console.log(`twitch_plans: ${built} of ${days} past days worked out, ${failed.length} failed, ${Date.now() - started} ms`);
}

// 同類新作的上市曲線 on the game page: each launch's viewers a day in its first
// week and whether the day was hot, from the database's launch curves. Those
// also hold the forecast's samples and backtest, which stay out of the site
// (site_data.py INTERNAL; the owner, 2026-12-22: 網頁只拿算好的結果).
//
// usage: node scripts/build_twitch_curves.mjs DATA_DIR [--curves FILE]
//   Writes DATA_DIR/twitch_curves.json. FILE is the database's
//   twitch-launch-curves.json (scripts/build_twitch_launch_curves.py),
//   DATA_DIR's own without it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cooldownThreshold } from '../src/features/twitch/cooldown-model.js';
import { CURVES_SCHEMA, validCurves } from '../src/features/twitch/launch-curves.js';

export function publicCurves(source) {
  if (source?.schema_version !== 2) throw new Error('twitch-launch-curves.json: invalid');
  const line = cooldownThreshold('global');
  const launch = ({ kind, date, launch_at, start_at, start_basis, daily, audience_regions: regions }) => ({ kind, date, launch_at, start_at, start_basis, daily,
    heat: daily.map(value => value === null ? null : value >= line),
    ...(regions?.zh ? { audience_regions: { zh: { daily: regions.zh.daily, heat: regions.zh.heat, measurement_sources: regions.zh.measurement_sources } } } : {}) });
  const value = { schema_version: CURVES_SCHEMA, generated_at: source.generated_at, genres: source.genres,
    games: Object.fromEntries(Object.entries(source.games).map(([id, game]) => [id, { genres: game.genres, launches: game.launches.map(launch) }])) };
  if (!validCurves(value)) throw new Error('twitch-launch-curves.json: invalid');
  return value;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2), at = args.indexOf('--curves'), dir = args[0];
  if (!dir || dir.startsWith('--')) { console.error('usage: node scripts/build_twitch_curves.mjs DATA_DIR [--curves FILE]'); process.exit(2); }
  const value = publicCurves(JSON.parse(readFileSync(at > 0 ? args[at + 1] : join(dir, 'twitch-launch-curves.json'), 'utf8')));
  writeFileSync(join(dir, 'twitch_curves.json'), JSON.stringify(value));
  console.log(`twitch_curves: ${Object.keys(value.games).length} games`);
}

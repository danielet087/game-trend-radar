import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

// 開台選題 and its past dates as the hourly deploy publishes them: the deploy's
// own scripts, on the files a test serves.
type Files = Record<string, unknown>;

/** Runs the deploy's scripts on `files` (paths under data/) at `now`; `read` gets what they wrote. */
export function published<T>(files: Files, now: string, read: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'radar-plan-'));
  try {
    for (const [name, json] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), JSON.stringify(json));
    }
    for (const script of ['build_twitch_plan.mjs', 'build_twitch_plans.mjs'])
      execFileSync(process.execPath, [`scripts/${script}`, dir, '--now', now], { stdio: 'pipe' });
    return read(dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/**
 * Serves the published lists of whatever the page's own routes serve. Call it
 * after those routes. The files are read through the page, so a missing or
 * blocked one is missing for the deploy too.
 */
export async function publishPlans(page: Page) {
  await page.route(/\/data\/twitch_plans?[_/.]/, async route => {
    const name = decodeURIComponent(new URL(route.request().url()).pathname).split('/data/')[1];
    const day = /^twitch_plans\/(\d{4}-\d{2}-\d{2})/.exec(name)?.[1];
    const served = await page.evaluate(async day => {
      const files: Record<string, any> = {};
      const get = async (path: string) => {
        try { const response = await fetch(`./data/${path}`); if (response.ok) files[path] = await response.json(); } catch { /* Missing. */ }
      };
      const now = Date.now(), before = (at: number) => new Date(at + 8 * 3600000 - 24 * 3600000).toISOString().slice(0, 10);
      const days = [before(now), ...(day ? [day] : [])];
      await Promise.all(['twitch_live', 'twitch_tracking', 'twitch_steam_mapping', 'catalog', 'store_facts', 'nintendo_upcoming', 'twitch_series/index'].map(path => get(`${path}.json`)));
      await Promise.all([...new Set(days)].flatMap(date => [get(`twitch_history_close/${date}.json`), get(`twitch_history/${date}.json`)]));
      await Promise.all(Object.entries(files['twitch_series/index.json']?.games ?? {}).flatMap(([id, record]: [string, any]) => (record.months ?? [])
        .flatMap((month: string) => [get(`twitch_series/${id}/${month}-heat.json`), get(`twitch_series/${id}/${month}.json`)])));
      return { files, now: new Date(now).toISOString() };
    }, day).catch(() => null);
    // The page moved on, or the test ended, while its list was being worked out: nobody waits for the answer.
    if (!served) return route.abort().catch(() => {});
    const { files, now } = served;
    let body: Buffer;
    try { body = published(files, now, dir => readFileSync(join(dir, name))); } catch { return route.fulfill({ status: 404, body: '{}' }); }
    await route.fulfill({ body, contentType: name.endsWith('.gz') ? 'application/gzip' : 'application/json' });
  });
}

import { test, expect, type Page } from '@playwright/test';

// 排程觀測 (2026-12-22, the owner's pick A): is anything wrong, what is new, how old the data is; four closed details.
const NOW = '2026-12-01T07:42:00Z'; // 15:42 Taipei
const check = (id: string, title: string, status: string) => ({ id, title, status });
const review = (statuses: string[]) => ({ schema_version: 1, generated_at: '2026-12-01T00:17:00Z', data_through: '2026-11-30T15:00:00Z',
  launches: 120, checks: [check('trial', '小遊戲試播標準', statuses[0]), check('forecast', '上市後預估（首 48 小時版）', statuses[1])] });
const event = (n: number, at: string) => ({ id: `event-${n}`, type: 'added', appid: 1000 + n, name: `News ${n}`, date: '2027-01-10', at });
const run = (id: number, slot: string, conclusion: string) => ({ id, head_repository: { full_name: 'danielet087/game-trend-radar-backend' }, path: '.github/workflows/steam-official-daily-catchup-250.yml',
  display_title: `Observed | slot=${slot} | source=cloudflare`, event: 'workflow_dispatch', status: 'completed', conclusion,
  created_at: slot.replace(':00:00Z', ':00:20Z'), run_started_at: slot.replace(':00:00Z', ':01:00Z'), updated_at: slot.replace(':00:00Z', ':08:00Z') });
const plan = { schema_version: 1, date_taipei: '2026-12-01', status: 'completed', checked_at: '2026-12-01T07:06:00Z', needed: true,
  planned_count: 763, completed_count: 12, remaining_count: 751, due_now_count: 745 };

function site() {
  const parked: Record<string, unknown>[] = [];
  return {
    parked, runs: [run(51, '2026-12-01T07:00:00Z', 'success')] as unknown[], issues: [] as unknown[], github: 200, requests: [] as string[],
    files: {
      'site-build.json': { schema_version: 1, built_at: '2026-12-01T07:33:00Z' },
      'twitch_collection_status.json': { completed_at: '2026-12-01T07:14:00Z', run_id: '77' },
      'nintendo_refresh_status.json': { committed_at: '2026-12-01T00:36:00Z', state_persisted: true },
      'description_refresh_status.json': { generated_at: '2026-12-01T05:31:00Z' },
      'growth.json': { games: [], collection: { at: '2026-11-30T17:28:00Z', status: 'completed', collection_complete: true } },
      'rule_status.json': review(['ok', 'ok']),
      'activity.json': { version: 1, events: [1, 2, 3, 4, 5, 6].map(n => event(n, `2026-12-01T0${7 - n}:04:00Z`.replace('T01', 'T00'))) },
      get 'scheduler_queue_status.json'() { return { schema_version: 1, generated_at: '2026-12-01T07:06:00Z', today_taipei: '2026-12-01',
        summary: { normal_pending: 25, twitch_priority_pending: 0, ready_pending: 25, parked: parked.length, total_pending: 25 + parked.length,
          priority_pending: 5, cold_pending: 20, today_attempts: 42, today_successes: 42, today_429: 0 },
        source: { wishlist_rank_status: 'ok', wishlist_rank_fetched_at: '2026-11-30T16:00:00Z', last_official_success_at: '2026-12-01T07:05:00Z', eligible_screened_at: '2026-11-30T17:13:00Z' },
        source_status: { status: 'current_day_prefilter_complete' }, follower_recheck_plan: plan,
        batch: { last_updated_at: '2026-12-01T07:05:30Z', request_limit: 7, run_id: '51' },
        queue: Array.from({ length: 25 }, (_, i) => ({ position: i + 1, appid: 1000 + i, name: `Game ${i + 1}`, release_date: '2027-01-10',
          priority: false, cold: i >= 5, group_id64: String(103582791400000000n + BigInt(i)) })),
        parked, events: [], cooldown: {} }; },
    } as Record<string, unknown>,
  };
}
async function serve(page: Page, state: ReturnType<typeof site>) {
  await page.route('**/*', route => {
    const url = new URL(route.request().url()), file = url.pathname.split('/').pop()!;
    if (url.hostname === 'api.github.com') {
      state.requests.push(url.pathname);
      if (state.github !== 200) return route.fulfill({ status: state.github, json: {} });
      return route.fulfill({ json: url.pathname.endsWith('/issues') ? state.issues : { workflow_runs: url.pathname.includes('game-trend-radar-backend/') ? state.runs : [] } });
    }
    if (url.hostname !== '127.0.0.1') return route.abort();
    if (file in state.files) { const json = state.files[file]; return json ? route.fulfill({ json }) : route.fulfill({ status: 404, body: '' }); }
    return route.continue();
  });
}
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

for (const width of [1440, 390]) {
  const phone = width === 390;
  test(`all fresh: one green card, the news, the data's age and the queue, details closed, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.install({ time: new Date(NOW) });
    const state = site(), errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await serve(page, state);
    await page.goto('scheduler.html');
    await expect(page.locator('#statusBar')).toHaveClass(/is-ok/);
    await expect(page.locator('#statusSummary')).toHaveText('一切正常');
    await expect(page.locator('#siteUpdated')).toHaveText('15:33');
    await expect(page.locator('#siteNext')).toHaveText('16:33');
    // Phones fold the six kinds of data into one line while all is well.
    const rows = page.locator('#freshRows .fresh-row');
    await expect(rows).toHaveCount(7);
    await expect(rows.first()).toBeVisible({ visible: !phone });
    if (phone) await page.locator('#freshToggle').click();
    await expect(rows.first()).toContainText('Twitch 觀看人數');
    await expect(rows.last()).toContainText('健康檢查沒有警示');
    // The news marks nothing on a first visit.
    await expect(page.locator('#newsList .news-row')).toHaveCount(5);
    await expect(page.locator('#newsUnseen')).toBeHidden();
    await expect(page.locator('#newsList .is-new')).toHaveCount(0);
    // The whole row opens the game, not only its name.
    expect(await page.locator('#newsList .news-day').first().evaluate(element => { const box = element.getBoundingClientRect();
      return document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.closest('a')?.textContent; })).toBe('News 1');
    await expect(page.locator('#followersHeadline')).toHaveText('重要的還剩 5 款，16:00 查完');
    await expect(page.locator('#followersToday')).toHaveText('今天查了 42 款');
    await expect(page.locator('#followersDaily')).toHaveText('一天最多 147');
    await page.locator('#findGame').fill('game 25');
    await expect(page.locator('#foundGames')).toContainText('冷門，有空檔才查（排第 25）');
    // By the name the site shows, which the queue's files do not have.
    await page.locator('#findGame').fill('鬼武者');
    await expect(page.locator('#foundGames')).toContainText(/鬼武者 Way of the Sword .*查過，[\d,]+ 人/);
    for (const id of ['timeline', 'queue', 'review', 'sources']) await expect(page.locator('#' + id)).toBeHidden();
    // Nothing opened: GitHub is asked once, for the alert.
    expect(state.requests).toEqual(['/repos/danielet087/game-trend-radar-twitch-backend/issues']);
    expect(await noSideScroll(page)).toBe(true);

    // One detail at a time; the timeline reads the runs only now.
    await page.locator('[data-panel="timeline"]').click();
    await expect(page.locator('#scheduleTimeline .lane:not(.lane-hours)')).toHaveCount(14);
    await expect(page.locator('#scheduleTimeline a.cell.is-done')).toHaveAttribute('href', /actions\/runs\/51$/);
    await expect(page.locator('#recheckNote')).toHaveText('要回查的清單：今天需回查 763 款，已完成 12 · 尚待 751。');
    expect(state.requests.filter(path => path.endsWith('/runs'))).toHaveLength(3);
    expect(await noSideScroll(page)).toBe(true);
    await page.locator('[data-panel="queue"]').click();
    await expect(page.locator('#timeline')).toBeHidden();
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(20);
    await expect(page.locator('#pendingQueue tr.queue-row td:last-child').first()).toHaveText('今天 16:00');
    await expect(page.locator('#pendingQueue tr.queue-row td:nth-child(3)').first()).toHaveText('2027/01/10');
    await page.locator('#queueMore').click();
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(25);
    await page.locator('#pendingQueue tr.queue-row').first().locator('td').nth(2).click();
    await expect(page.locator('#queue-row-1000')).toContainText('AppID 1000');
    await page.locator('#queueFilter').selectOption('first');
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(5);
    expect(await noSideScroll(page)).toBe(true);
    await page.locator('[data-panel="review"]').click();
    const rules = page.locator('#reviewChecks .review-check');
    await expect(rules).toHaveCount(2);
    await expect(rules.first()).toHaveText('小遊戲試播標準正常');
    await page.locator('[data-panel="review"]').click();
    await expect(page.locator('#review')).toBeHidden();
    expect(errors).toEqual([]);
  });

  test(`data that stopped is red with a report to copy, on top of its card, at ${width}px`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.setViewportSize({ width, height: 900 });
    await page.clock.install({ time: new Date(NOW) });
    const state = site();
    state.files['twitch_collection_status.json'] = { completed_at: '2026-12-01T04:14:00Z', run_id: '77' };
    state.files['rule_status.json'] = review(['ok', 'watch']);
    state.parked.push({ appid: 77, name: 'Paused Game', reason: 'missing_official_group_id' });
    state.issues = [{ html_url: 'https://github.com/danielet087/game-trend-radar-twitch-backend/issues/9', created_at: '2026-12-01T07:17:00Z',
      body: '<!-- radar-watchdog keys=["receipt:a"] -->\n1 項異常：\n\n- Twitch 每小時收集：超過 3 小時沒有更新\n' }];
    await serve(page, state);
    await page.goto('scheduler.html');
    await expect(page.locator('#statusBar')).toHaveClass(/is-stopped/);
    await expect(page.locator('#statusSummary')).toHaveText('有 1 件事要處理');
    await expect(page.locator('.status-stop h3')).toHaveText('Twitch 觀看人數停在 12:14，3 個多小時沒換新');
    await expect(page.locator('.status-stop a')).toHaveAttribute('href', /issues\/9$/);
    await page.locator('[data-copy]').click();
    await expect(page.locator('[data-copy] span')).toHaveText('已複製');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('請幫我查原因，要改東西前先跟我說。');
    // Opened by itself on phones too, the stopped one first; its row opens its day.
    const first = page.locator('#freshRows .fresh-row').first();
    await expect(first).toBeVisible();
    await expect(first).toContainText('停了 3 個多小時');
    await first.locator('button').click();
    await expect(first.locator('.day-cells .cell')).toHaveCount(24);
    await expect(first).toContainText('超過 3 小時沒換新，這裡會變紅');
    // Paused games and a rule to watch are the orange lines, each opening its detail.
    await expect(page.locator('.status-note')).toHaveCount(2);
    await page.locator('.status-note a[data-open="queue"]').click();
    await expect(page.locator('#queueFilter')).toHaveValue('paused');
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(1);
    await page.locator('.status-note a[data-open="review"]').click();
    await expect(page.locator('#review')).toBeVisible();
    expect(await noSideScroll(page)).toBe(true);
  });
}

test('a 429 from Steam is one orange line with when and how the queue goes on', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.clock.install({ time: new Date(NOW) });
  const state = site(), queue = state.files['scheduler_queue_status.json'] as object;
  Object.defineProperty(state.files, 'scheduler_queue_status.json', { value: { ...queue, cooldown: { active: true, until: '2026-12-01T19:00:00Z', reason: 'steam_http_429' },
    follower_limit: { per_run: 7, workflow_per_run: 8, quiet_since: null, block: { since: '2026-12-01T07:05:00Z', job: 'queue', per_run: 8, failed_days: 0 } } } });
  state.issues = [{ html_url: 'https://github.com/danielet087/game-trend-radar-twitch-backend/issues/9', created_at: '2026-12-01T07:17:00Z',
    body: '<!-- radar-watchdog keys=["followers:blocked"] -->\n1 項異常：\n\n- Steam Followers：被 Steam 擋下，先停到 2026-12-02 03:00\n' }];
  await serve(page, state);
  await page.goto('scheduler.html');
  await expect(page.locator('#statusBar')).toHaveClass(/is-late/);
  await expect(page.locator('#statusSummary')).toHaveText('大致正常，有 1 件先知道就好');
  await expect(page.locator('.status-note')).toHaveCount(1);
  await expect(page.locator('.status-note')).toContainText('Steam 擋下 Followers，停到明天 03:00');
  await expect(page.locator('.status-note')).toContainText('過了改成每小時 7 款（原本 8 款）。會自己恢復，不用處理。');
  await expect(page.locator('#followersHeadline')).toHaveText('被 Steam 擋下，明天 03:00 先查 1 款');
  await expect(page.locator('.is-upkeep')).toContainText('健康檢查有 1 個警示');
  await expect(page.locator('#freshRows .state-icon.is-stopped')).toHaveCount(0);
  await page.locator('#freshToggle').click();
  await page.locator('[data-source="followers"]').click();
  await expect(page.locator('.fresh-detail')).toContainText('超過 6 小時沒換新，這裡會變紅，被 Steam 擋下的時間不算。');
  expect(await noSideScroll(page)).toBe(true);
});

test('GitHub refusing every request changes only what is read from it', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  const state = site();
  state.github = 403;
  await serve(page, state);
  await page.goto('scheduler.html');
  await expect(page.locator('#statusSummary')).toHaveText('一切正常');
  await expect(page.locator('#freshRows .fresh-row').last()).toContainText('健康檢查的警示讀不到');
  await page.locator('[data-panel="timeline"]').click();
  await expect(page.locator('#scheduleTimeline')).toContainText('執行紀錄讀不到');
  await expect(page.locator('#scheduleTimeline')).not.toContainText('今天沒有排程');
});

test('a receipt that cannot be read is not called fine', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  const state = site();
  state.files['description_refresh_status.json'] = null;
  await serve(page, state);
  await page.goto('scheduler.html');
  await expect(page.locator('#statusSummary')).toHaveText('有 1 種資料讀不到');
  await expect(page.locator('#freshRows .fresh-row').first()).toContainText('讀不到');
  // It is tried again a minute later.
  state.files['description_refresh_status.json'] = { generated_at: '2026-12-01T05:31:00Z' };
  await page.clock.runFor(61_000);
  await expect(page.locator('#statusSummary')).toHaveText('一切正常');
});

test('nothing readable is one line about the connection, and never fine', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await page.clock.install({ time: new Date(NOW) });
  const state = site();
  state.files = Object.fromEntries(Object.keys(state.files).map(file => [file, null]));
  await serve(page, state);
  await page.goto('scheduler.html');
  await expect(page.locator('#statusBar')).toHaveClass(/is-unknown/);
  await expect(page.locator('#statusSummary')).toHaveText('有 7 種資料讀不到');
  await expect(page.locator('.status-note')).toHaveCount(1);
  await expect(page.locator('.status-note')).toContainText('多半是網路或網站暫時連不上');
  await expect(page.locator('.status-times')).toContainText('網站 讀不到 更新時間，', { useInnerText: true });
  await expect(page.locator('#reviewSummary')).toHaveText('讀不到');
});

test('the second visit marks only what came since, and the marks stay for that visit', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  const state = site();
  await serve(page, state);
  await page.goto('scheduler.html');
  await expect(page.locator('#newsList .news-row')).toHaveCount(5);
  await page.waitForLoadState('networkidle');
  await page.clock.runFor(6_000);
  expect(await page.evaluate(() => localStorage.getItem('game-trend-radar:scheduler-news'))).toContain('event-6');
  // Older than the visit, but it reached the site after it.
  const old = state.files['activity.json'] as { events: unknown[] };
  state.files['activity.json'] = { version: 1, events: [event(9, '2026-12-01T07:20:00Z'), ...old.events] };
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator('#newsUnseen')).toHaveText('1 筆沒看過');
  await expect(page.locator('#newsList .is-new')).toHaveCount(1);
  await expect(page.locator('#newsList .news-divider')).toContainText('你上次看到這裡（今天 15:42）');
  await page.clock.runFor(6_000);
  await expect(page.locator('#newsList .is-new')).toHaveCount(1);
  await page.locator('#newsAll').click();
  await expect(page.locator('#activityList li')).toHaveCount(7);
  await expect(page.locator('#activityList li.is-new')).toHaveCount(1);
  await page.locator('#activityClose').click();
  await page.reload();
  await expect(page.locator('#newsList .news-row')).toHaveCount(5);
  await expect(page.locator('#newsUnseen')).toBeHidden();
});

test('each minute only the small build record is read, until the site was built again', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  const state = site(), read: string[] = [];
  state.files['content_refresh_status.json'] = {};
  page.on('request', request => read.push(new URL(request.url()).pathname.split('/').pop()!));
  await serve(page, state);
  await page.goto('scheduler.html');
  await expect(page.locator('#statusSummary')).toHaveText('一切正常');
  await page.waitForLoadState('networkidle');
  expect(read.filter(file => file === 'activity.json')).toHaveLength(1);
  read.length = 0;
  await page.clock.runFor(60_000);
  await expect.poll(() => read).toEqual(['site-build.json']);
  await expect(page.locator('#refreshButton')).toBeEnabled();
  state.files['site-build.json'] = { schema_version: 1, built_at: '2026-12-01T07:43:00Z' };
  await page.clock.runFor(60_000);
  await expect(page.locator('#siteUpdated')).toHaveText('15:43');
  await expect.poll(() => read).toContain('growth.json');
  await expect.poll(() => read).toContain('activity.json');
  await page.waitForLoadState('networkidle');
});

test('addresses open their detail, the old ones too', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) });
  await serve(page, site());
  for (const [hash, panel] of [['timeline', 'timeline'], ['events', 'timeline'], ['queue', 'queue'], ['review', 'review'], ['sources', 'sources']]) {
    await page.goto('about:blank');
    await page.goto('scheduler.html#' + hash);
    await expect(page.locator('#' + panel)).toBeVisible();
    await expect(page.locator('.detail-panel:visible')).toHaveCount(1);
  }
  await expect(page.locator('#judgeLimits')).toContainText('Twitch 3 小時');
});

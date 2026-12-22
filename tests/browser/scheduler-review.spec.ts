import { test, expect } from '@playwright/test';

const check = (id: string, title: string, status: string) => ({ id, title, status, rule: `${title}的規則`,
  summary: `${title}這次的結果`, baseline: `11-25：${title}驗證時的結果`, advice: `${title}何時重看` });
const review = (generated_at: string, statuses: string[]) => ({ schema_version: 1, generated_at, data_through: '2026-11-30T15:00:00Z',
  launches: 120, attention: statuses.filter(status => status === 'watch').length,
  checks: [check('trial', '小遊戲試播標準', statuses[0]), check('forecast', '上市後預估（首 48 小時版）', statuses[1])] });
const runAt = (id: number, slot: string, conclusion: string) => ({ id, head_repository: { full_name: 'danielet087/game-trend-radar-backend' }, path: '.github/workflows/steam-official-daily-catchup-250.yml',
  display_title: `Observed | slot=${slot} | source=cloudflare`, event: 'workflow_dispatch', status: 'completed', conclusion,
  created_at: slot.replace(':00:00Z', ':00:20Z'), run_started_at: slot.replace(':00:00Z', ':01:00Z'), updated_at: slot.replace(':00:00Z', ':08:00Z') });

// 2026-12-21, the owner: open on what matters (status, Followers queue, today's jobs); details fold away.
for (const width of [1440, 390]) {
  test(`the page opens on the status, the queue card and today's jobs, with details folded, at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.install({ time: new Date('2026-12-01T07:30:00Z') });
    let current: Record<string, unknown> | null = review('2026-12-01T00:17:00Z', ['ok', 'ok']);
    let runs: Record<string, unknown>[] = [runAt(51, '2026-12-01T07:00:00Z', 'success')];
    let parked: Record<string, unknown>[] = [];
    const errors: string[] = [], hosts: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => hosts.push(new URL(request.url()).hostname));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/scheduler_queue_status.json')) return route.fulfill({ json: {
        schema_version: 1, generated_at: '2026-12-01T07:25:00Z', today_taipei: '2026-12-01',
        summary: { normal_pending: 25, twitch_priority_pending: 0, ready_pending: 25, parked: parked.length, total_pending: 25 + parked.length,
          priority_pending: 5, cold_pending: 20, today_attempts: 42, today_successes: 42, today_429: 0 },
        source: { wishlist_rank_status: 'ok', wishlist_rank_fetched_at: '2026-11-30T16:00:00Z' },
        queue: Array.from({ length: 25 }, (_, i) => ({ position: i + 1, appid: 1000 + i, name: `Game ${i + 1}`, release_date: '2027-01-10',
          priority: false, cold: i >= 5, group_id64: String(103582791400000000n + BigInt(i)) })),
        parked, events: [], cooldown: { next_eligible_slot: '2026-12-01T08:00:00Z' },
      } });
      if (url.pathname.endsWith('/rule_review.json')) return current ? route.fulfill({ json: current }) : route.fulfill({ status: 404, body: '' });
      if (url.hostname === 'api.github.com') return route.fulfill({ json: { workflow_runs: url.pathname.includes('game-trend-radar-backend/') ? runs : [] } });
      if (url.hostname !== '127.0.0.1') return route.abort();
      return route.continue();
    });
    await page.goto('scheduler.html');
    expect(hosts).not.toContain('raw.githubusercontent.com');
    const bar = page.locator('#statusBar');
    await expect(bar).toHaveClass(/is-ok/);
    await expect(page.locator('#statusSummary')).toHaveText('一切正常');
    await expect(page.locator('#statusLine')).toHaveText('今天 14 項工作都照排程跑，沒有要處理的事。');
    await expect(page.locator('#statusSmall')).toContainText('每月重算 12/01：2 項規則都正常');
    await expect(page.locator('#statusIssues')).toBeHidden();
    // The queue card.
    await expect(page.locator('#totalRemaining')).toHaveText('25');
    await expect(page.locator('#followersSplit')).toHaveText('其中優先 5 款、冷門 20 款');
    await expect(page.locator('#todayAttempts')).toHaveText('今天已查 42 / 120');
    await expect(page.locator('#todayResult')).toHaveText('成功 42 次 · 被擋（429）0 次');
    await expect(page.locator('#nextGame')).toHaveText('下一款 Game 1（上市 2027-01-10）');
    await expect(page.locator('#nextRun')).toHaveText('下一輪 16:00');
    // Today's jobs: 14 chips in two groups; one opens a line under them, again closes it.
    await expect(page.locator('#jobChips .job-chip')).toHaveCount(14);
    const followers = page.locator('.job-chip[data-job="steam_catchup"]');
    await expect(followers).toHaveClass(/is-success/);
    await followers.click();
    await expect(page.locator('#jobDetail')).toBeVisible();
    await expect(page.locator('#jobDetail')).toContainText('今天跑 1 次');
    await expect(page.locator('#jobDetail a[href*="/actions/workflows/steam-official-daily-catchup-250.yml"]')).toHaveCount(1);
    await followers.click();
    await expect(page.locator('#jobDetail')).toBeHidden();
    // Every detail row starts folded; its summary says what is inside.
    for (const id of ['timeline', 'events', 'queue', 'review', 'sources']) await expect(page.locator('#' + id)).not.toHaveAttribute('open', '');
    await expect(page.locator('#queueSummary')).toHaveText('25 款 · 可搜尋、可篩選');
    await expect(page.locator('#reviewSummary')).toHaveText('12/01 · 2 項規則都正常');
    await expect(page.locator('#sourceFreshness')).toContainText('網站快照');
    if (width === 1440) {
      // The first screen holds the status, the queue card and the jobs; the page stays short.
      const jobsBottom = await page.locator('.jobs-card').evaluate(el => el.getBoundingClientRect().bottom);
      expect(jobsBottom).toBeLessThan(900);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThan(1400);
    }
    // The queue opens from the card, as a 20-row table with more on demand; a row opens its IDs.
    await page.locator('.followers-card a[data-open="queue"]').click();
    await expect(page.locator('#queue')).toHaveAttribute('open', '');
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(20);
    await page.locator('#queueMore').click();
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(25);
    await expect(page.locator('#queueMore')).toBeHidden();
    await page.locator('#pendingQueue tr.queue-row').first().locator('.row-toggle').click();
    await expect(page.locator('#queue-row-1000')).toBeVisible();
    await expect(page.locator('#queue-row-1000')).toContainText('AppID 1000');
    // Rule cells open their facts on click.
    await page.locator('#review > summary').click();
    const cells = page.locator('#reviewChecks .review-check');
    await expect(cells).toHaveCount(2);
    await expect(cells.first().locator('dd').first()).toBeHidden();
    await cells.first().locator('summary').click();
    await expect(cells.first().locator('dd').first()).toHaveText('小遊戲試播標準這次的結果');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);

    // An interrupted run, paused games and a rule to watch turn the bar orange, one line each.
    runs = [runAt(52, '2026-12-01T07:00:00Z', 'cancelled')];
    parked = [{ appid: 77, name: 'Paused Game', reason: 'missing_official_group_id' }];
    current = review('2026-12-01T00:17:00Z', ['ok', 'watch']);
    // Actions runs are cached for the tab; start over.
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(bar).toHaveClass(/is-watch/);
    await expect(page.locator('#statusSummary')).toHaveText('有 3 件事要看');
    const issues = page.locator('#statusIssues .issue');
    await expect(issues).toHaveCount(3);
    await expect(issues.nth(0)).toContainText('中斷');
    await expect(issues.nth(1)).toContainText('1 款遊戲暫停處理');
    await expect(issues.nth(2)).toContainText('上市後預估（首 48 小時版）');
    await expect(page.locator('.job-chip[data-job="steam_catchup"] small')).toHaveText('15:01 中斷');
    await issues.nth(0).locator('a').click();
    await expect(page.locator('#timeline')).toHaveAttribute('open', '');
    await issues.nth(1).locator('a').click();
    await expect(page.locator('#queue')).toHaveAttribute('open', '');
    await expect(page.locator('#queueFilter')).toHaveValue('paused');
    await expect(page.locator('#pendingQueue tr.queue-row')).toHaveCount(1);
    await issues.nth(2).locator('a').click();
    await expect(page.locator('#review')).toHaveAttribute('open', '');
    // A failed run turns it red.
    runs = [runAt(53, '2026-12-01T07:00:00Z', 'failure')];
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(bar).toHaveClass(/is-failed/);
    await expect(issues.first()).toContainText('失敗');
    // Addresses open their row.
    await page.goto('scheduler.html#sources');
    await expect(page.locator('#sources')).toHaveAttribute('open', '');
    // Before the first review the row says so.
    current = null;
    await page.reload();
    await expect(page.locator('#reviewSummary')).toHaveText('尚未重算');
    expect(errors).toEqual([]);
  });
}

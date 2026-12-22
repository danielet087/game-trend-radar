import { element as $, node, detailLink } from '../catalog/dom';
import type { CatalogAPI, CatalogGame, CatalogState } from '../catalog/types';
import type { FilterState } from '../catalog/filter-state';
import type { EarlyEvent } from '../catalog/early-play';
import { isDemoEvent, type DemoEvent } from '../catalog/demo';
import { demoDayDetail, earlyDayDetail, earlyStoreNames } from '../detail/store.js';
import { daysBetween } from '../home/dates';

// Versions less than this apart are one launch: stores open on different days.
const NEW_PLATFORM_DAYS = 7;

export function createCalendarFeature(D: CatalogAPI, filters: FilterState, state: CatalogState, motion: { enabled: boolean }) {
  const today = filters.today;
  const number = new Intl.NumberFormat('zh-TW');
  /** Under the month: only the marks its days really have. */
  function renderLegend(marks: Set<string>, unconfirmed: { family: string; label: string } | null) {
    const help = document.getElementById("calendarHelp");
    if (!help) return;
    help.hidden = !marks.size;
    for (const item of help.querySelectorAll<HTMLElement>("[data-legend]")) {
      item.hidden = !marks.has(item.dataset.legend!);
      if (item.dataset.legend !== "unconfirmed" || !unconfirmed) continue;
      const chip = item.querySelector("b")!;
      chip.className = `day-platform is-${unconfirmed.family} is-unconfirmed`;
      chip.textContent = unconfirmed.label;
    }
  }
  function renderCalendar(games: CatalogGame[]) {
    const [year, month] = filters.state.month.split("-").map(Number);
    $("monthLabel").textContent = `${year}.${String(month).padStart(2, "0")}`;
    $("monthLabel").setAttribute("aria-label", `${year} 年 ${month} 月`);
    const first = new Date(Date.UTC(year, month - 1, 1, 12));
    const dayOffset = first.getUTCDay();
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const count = Math.ceil((dayOffset + days) / 7) * 7;
    const byDate = new Map<string, CatalogGame[]>();
    games.forEach((game) => {
      if (!byDate.has(game.date)) byDate.set(game.date, []);
      byDate.get(game.date)!.push(game);
    });
    byDate.forEach((list) => list.sort(D.popularityCompare));
    const fragment = document.createDocumentFragment();
    const marks = new Set<string>();
    let unconfirmed: { family: string; label: string } | null = null;
    for (let i = 0; i < count; i++) {
      const day = new Date(first.getTime() + (i - dayOffset) * 86400000)
        .toISOString()
        .slice(0, 10);
      const inMonth = day.startsWith(filters.state.month);
      const cell = node(
        "div",
        "calendar-day" +
          (!inMonth ? " other-month" : "") +
          (day === today ? " today" : ""),
      );
      const dayGames = inMonth ? byDate.get(day) || [] : [];
      if (dayGames.length) cell.classList.add("has-games");
      const link = node("a", "date-link", Number(day.slice(-2))) as HTMLAnchorElement;
      link.href = `./date.html?date=${day}`;
      link.setAttribute("aria-label", `${day} 發售遊戲完整清單`);
      if (day === today) {
        link.setAttribute("aria-current", "date");
        link.append(node("b", "", "今天"));
      }
      cell.append(link);
      // Releases come first; a demo going up (demo.ts) takes a place left over.
      const demos = dayGames.filter(isDemoEvent);
      const featured = [...D.calendarFeatured(dayGames.filter(game => !isDemoEvent(game))), ...demos].slice(0, 2);
      featured.forEach((game: CatalogGame, rank: number) => {
        const releasePlatforms = game.releasePlatforms || [game.source === "nintendo" ? game.platformShort : "Steam"];
        const display = D.releaseCardNames?.(game, releasePlatforms) || { name: game.name, nameEn: game.nameEn, edition: "" };
        const tag = detailLink(game, D, "day-game" + (rank ? " second" : ""), display.name);
        // The chip names what releases on this day: one platform, or the first and a count.
        const platforms = D.cardPlatformChips(game, releasePlatforms);
        const released = platforms.chips.filter((chip: any) => chip.released);
        const lead = released[0] || platforms.chips[0];
        tag.classList.add("day-game-platform", "day-game-" + lead.family);
        if (lead.exclusive) tag.classList.add("is-exclusive");
        // A game already out elsewhere is drawn light: a new platform, not its launch.
        // A console-only day that is not a Taiwan day gets an asterisk; beside a
        // Steam day the console caveat stays in the hover text. Names keep their room.
        const others = D.otherPlatformReleases?.(game, releasePlatforms, today) || [];
        const otherText = (D.otherPlatformPhrases?.(others, day) || []).join("；");
        const evidence = D.dayEvidence?.((game.dateReleases || []).filter((row: any) => releasePlatforms.includes(row.platform))) || null;
        // A Steam version on the day its edition opens (early-play.ts) says 提前玩
        // in place of the platform, and a demo going up (demo.ts) Demo, which
        // leaves the name its room.
        const moved = (game as { early?: EarlyEvent }).early;
        const demo = (game as { demo?: DemoEvent }).demo;
        const platform = demo ? node("span", "day-platform is-demo", "Demo") : moved ? node("span", "day-platform is-early", "提前玩")
          : node("span", `day-platform is-${lead.family}${evidence && !evidence.mixed ? " is-unconfirmed" : ""}`,
            released.length > 1 ? `${lead.label} +${released.length - 1}` : lead.label);
        if (!moved && !demo && others.some((entry: any) => entry.date && daysBetween(entry.date, day) >= NEW_PLATFORM_DAYS))
          tag.classList.add("is-new-platform");
        if (demo) marks.add("demo");
        else if (moved) marks.add("early");
        else {
          if (tag.classList.contains("is-new-platform")) marks.add("new-platform");
          if (evidence && !evidence.mixed) { marks.add("unconfirmed"); unconfirmed ||= lead; }
        }
        platform.title = demo ? `${demoDayDetail(demo)}。正式上市日在遊戲頁。`
          : (moved ? `本日開放提前玩：${earlyStoreNames(moved)}（${earlyDayDetail(moved)}）` : `本日發售：${(released.length ? released.map((chip: any) => chip.label) : releasePlatforms).join("／")}` +
          `${evidence ? `（${evidence.detail}）` : ""}`) + `。${otherText ? `其他平台：${otherText}。` : ""}${platforms.scope}`;
        tag.append(platform, node("span", "day-game-name", display.name));
        const interest = D.consoleInterest(game);
        tag.title = `${display.name}${display.nameEn && display.nameEn !== display.name ? ` · ${display.nameEn}` : ""}${display.edition ? ` · ${display.edition}` : ""} · ${platform.title}${interest ? ` · ${interest.text}` : ""}${Number.isFinite(game.followers) ? ` · ${number.format(game.followers)} 人關注` : ""}`;
        cell.append(tag);
      });
      if (dayGames.length > featured.length) {
        // What is left: new games, then demos going up.
        const launches = dayGames.length - demos.length - featured.filter(game => !isDemoEvent(game)).length;
        const left = demos.length - featured.filter(isDemoEvent).length;
        const text = [launches ? `${launches} 款新作` : "", left ? `${left} 個 Demo` : ""].filter(Boolean).join("・");
        const more = node("a", "day-more", `+${text}`) as HTMLAnchorElement;
        more.href = link.href;
        more.setAttribute("aria-label", `${day} 尚有 ${text}，查看全部`);
        cell.append(more);
      }
      cell.addEventListener("click", (event) => {
        if (!(event.target as Element).closest("a,button")) location.href = link.href;
      });
      fragment.append(cell);
    }
    $("calendarGrid").replaceChildren(fragment);
    renderLegend(marks, unconfirmed);
    if (motion.enabled && !state.loading && $("calendarGrid").animate)
      $("calendarGrid").animate(
        [
          { opacity: 0.35, transform: "translateY(6px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 230, easing: "ease-out" },
      );
  }
  return { render: renderCalendar };
}

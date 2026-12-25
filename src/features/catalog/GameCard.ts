import { createApp, defineComponent, h, onBeforeUnmount, onMounted, ref, type App, type PropType } from 'vue';
import { NATIVE_PLATFORMS } from './selectors';
import { catalogCardDate, catalogEntity } from './boundary';
import type { GameEntity } from '../../domain/contracts';
import type { CatalogAPI, CatalogDomainModel, CatalogGame, CatalogMode, TagFilters } from './types';
import { artShape } from '../../shared/artwork.js';
import { demoDayDetail, earlyChip, earlyChipDetail, earlyDayDetail, earlyDayLead, earlyStartTitle, taipeiClock } from '../detail/store.js';
import type { EarlyEvent, EarlyPlayInfo } from './early-play';
import type { DemoEvent } from './demo';

export interface CardOptions { eager?: boolean; priority?: boolean; event?: boolean }
export interface CardEnvironment {
  domain: CatalogAPI; discovery: CatalogAPI; mode: CatalogMode; today: string;
  model?: () => CatalogDomainModel | null;
  tags: () => TagFilters; isSaved: (game: CatalogGame, entity?: GameEntity | null) => boolean;
  subscribeSaved: (listener: () => void) => () => void;
  artwork: { load: (image: HTMLImageElement, game: CatalogGame, options: any) => void };
  /** Steam Advance Access still ahead or open (early-play.ts); reactive, so cards add it when the file arrives. */
  earlyPlay?: (game: CatalogGame) => EarlyPlayInfo | null;
  /** 月曆's list and 每日發售: the platforms whose free demo can be played now (demo.ts); reactive too. */
  playableDemos?: (game: CatalogGame) => string[];
  /** 我的收藏: what 開台選題 says today of a game that is out, in place of 已上市 (favorites/saved-games.ts); reactive too. */
  todayLabel?: (game: CatalogGame) => { group: string; text: string } | null;
}

/** The one language a card names, the best it has; nothing when none is known. */
const LANGUAGES: Array<[string, string]> = [['traditional', '繁中'], ['simplified', '簡中'], ['chinese', '中文'], ['english', '英文'], ['japanese', '日文']];
function bestLanguage(badges: any[] = []) {
  for (const [status, label] of LANGUAGES) {
    const badge = badges.find(item => item.status === status);
    if (badge) return { status, label, title: badge.title || badge.label };
  }
  return null;
}
/** About how wide a text is, a little over: a Chinese character is as wide as its size. */
const textWidth = (text: string, size: number) => Math.ceil([...text].reduce((sum, letter) => sum + (letter > '\u2e7f' ? 1 : letter === ' ' || letter === ',' ? .35 : .64), 0) * size);
const chipWidth = (label: string) => textWidth(label, 12) + 12;

/** Shared Vue card for every catalog view, including platform-specific release events. */
export const GameCard = defineComponent({
  name: 'GameCard',
  props: {
    game: { type: Object as PropType<CatalogGame>, required: true },
    options: { type: Object as PropType<CardOptions>, default: () => ({}) },
    environment: { type: Object as PropType<CardEnvironment>, required: true },
  },
  setup(props) {
    const image = ref<HTMLImageElement | null>(null), loaded = ref(false), exhausted = ref(false);
    const shape = ref({ whole: false, backdrop: '' });
    const savedRevision = ref(0);
    const unsubscribe = props.environment.subscribeSaved(() => savedRevision.value++);
    onBeforeUnmount(unsubscribe);
    onMounted(() => {
      if (image.value && props.game.art) props.environment.artwork.load(image.value, props.game, {
        onLoad: () => { loaded.value = true; shape.value = artShape(image.value); },
        onExhausted: () => { exhausted.value = true; loaded.value = false; },
      });
    });
    return () => {
      const game = props.game, options = props.options, env = props.environment;
      const D = env.domain, R = env.discovery;
      void savedRevision.value;
      // The card names the game, as its page does; the edition this release
      // sells (a bundle, Deluxe) is the small line under the names.
      const display = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name, nameEn: game.nameEn, edition: '' };
      const event = options.event ?? env.mode === 'date';
      const model = env.model?.() || null;
      const entity = catalogEntity(game, model);
      // Without a day there is no countdown, and the estimate stands in its place: Steam's for a game listed for
      // its free demo (2026-12-07, the owner's approach A), IGDB's for one saved on 我的收藏, or none.
      const undated = !game.date, listing = undated ? game.demoListing || null : null;
      const estimate = listing ? `${listing.end ? '預計 ' : ''}${D.estimateText(listing)}` : undated ? game.estimate || '' : '';
      const displayedDate = undated ? '' : catalogCardDate(game, D, event, model);
      // 每日發售 names the day once, at the top: its cards keep the hour.
      const dayKnown = env.mode === 'date' && event && !undated && displayedDate === game.date;
      const days = Math.round((Date.parse(displayedDate + 'T12:00:00Z') - Date.parse(env.today + 'T12:00:00Z')) / 86400000);
      // Which tracked platforms this date is for, and where the others stand, so a
      // later or earlier version is never read as releasing on this day.
      const shownPlatforms: string[] = event ? game.releasePlatforms || [] : D.platformsOnDate?.(game, displayedDate) || [];
      const others = D.otherPlatformReleases?.(game, shownPlatforms, env.today) || [];
      const otherPhrases: string[] = D.otherPlatformPhrases?.(others, displayedDate) || [];
      const versionPrefix = others.length && shownPlatforms.length ? `${shownPlatforms.join('、')} 版` : '';
      const dayRows = (Array.isArray(game.releases) ? game.releases : [])
        .filter((row: any) => row?.date === displayedDate && shownPlatforms.includes(row.platform));
      // Whose day it is when a version has no Taiwan date yet; a clock time only for a single version.
      const unconfirmed = D.dayEvidence?.(dayRows) || null;
      // A Steam version the calendar moved to the day its edition opens (early-play.ts):
      // that hour, and the launch it comes before.
      const moved = (game as { early?: EarlyEvent }).early || null;
      // A demo going up (demo.ts): the hour it went up, Demo before the day; no launch.
      const demo = (game as { demo?: DemoEvent }).demo || null;
      const clock = demo ? { time: taipeiClock(demo.releasedAt).slice(6), utc: new Date(demo.releasedAt).toISOString(), source: 'demo' }
        : moved ? { time: taipeiClock(moved.startsAt).slice(6), utc: new Date(moved.startsAt).toISOString(), source: 'early' }
        : days >= 0 && shownPlatforms.length === 1 ? dayRows.map((row: any) => D.releaseClock?.(row)).find(Boolean) : null;
      // No store gives this day's versions a time (2026-12-22): 約 N 天後, and how the day was worked out on hover.
      const about = !demo && !moved && !!D.estimatedDay?.(dayRows);
      const dateBasis = unconfirmed ? unconfirmed.mixed ? `${unconfirmed.confirmed.join('、')} 為台灣時間；${unconfirmed.detail}` : unconfirmed.detail
        : clock ? `台灣時間 ${clock.time}${clock.source === 'steam' ? '，Steam 預定' : ''}` : about ? D.releaseEvidence(dayRows[0]).title : '台灣時間';
      const dateTitle = undated ? listing ? 'Steam 公布的預計時間；公布確定日期後才放上月曆' : 'IGDB 的預計時間'
        : demo ? `${demo.platform || 'Steam'} 免費 Demo 上架（${dateBasis}）` : moved ? earlyStartTitle(moved, dateBasis)
        : `${versionPrefix ? `${versionPrefix}發售日` : event ? '本次平台發售日期' : '最早發售日期'}（${dateBasis}）`;
      // Steam's edition that plays early (or the PS5 one's, 2026-12-05). A card holds
      // one date, its own: on that store's day its chip says how early, on another
      // day only that the store has it.
      const early = moved || demo ? null : env.earlyPlay?.(game) ?? null;
      const store = early?.platform || 'Steam';
      // A demo's own day already says whose it is; a game listed for its demo too.
      const demos = listing ? [] : (env.playableDemos?.(game) || []).filter(platform => !demo || platform !== (demo.platform || 'Steam'));
      const steamDay = shownPlatforms.length ? shownPlatforms.includes(store) : store === 'Steam' && game.source !== 'nintendo';
      const nativePlatforms = (game.releasePlatforms || []).filter(platform => NATIVE_PLATFORMS.includes(platform));
      const nativeEvent = event && nativePlatforms.length > 0 && !game.releasePlatforms?.includes('Steam');
      const nativeLanguages = nativeEvent || game.source === 'nintendo';
      const support = nativeEvent ? (D.nativeCardLanguages || D.nintendoCardLanguages)?.(game.platformLanguages || {}, nativePlatforms) ||
        { languageBadges: [{ label: '語言支援待確認', status: 'unknown', title: '此主機版本語言支援待確認' }] } : game;
      const nativeLabel = nativePlatforms.includes('PS5') ? nativePlatforms.length === 1 ? 'PS5' : '主機' : 'Nintendo';
      const multiplayer = D.cardMultiplayerBadge?.(game, event);
      const originalName = display.nameEn && display.nameEn !== display.name ? display.nameEn : '';
      const detailAttributes = { href: D.detailURL(game), 'aria-label': `查看 ${display.name} 的遊戲資訊` };
      const language = bestLanguage(support.languageBadges);
      const languages = [
        multiplayer ? h('span', { class: 'card-multiplayer', title: multiplayer.title, 'aria-label': `多人遊戲；${multiplayer.title}` }, multiplayer.label) : null,
        language ? h('span', { class: `card-language language-${language.status}`, title: nativeLanguages ? language.title :
          `${language.title}。Steam 版本公布的遊戲語言支援；介面、字幕及配音的詳細項目請以商店為準` }, language.label) : null,
      ].filter(Boolean);
      const selected = env.tags().include;
      const tags = env.mode === 'explore' && game.tags?.length ? h('div', { class: 'explorer-card-tags' }, [...game.tags].sort((a, b) =>
        Number(selected.some(tag => R.key(tag) === R.key(b))) - Number(selected.some(tag => R.key(tag) === R.key(a))))
        .slice(0, 2).map(tag => h('span', { title: tag }, R.label(tag)))) : null;
      // One number a card: the followers, else the console interest.
      const ranked = Number.isFinite(game.followers) ? null : D.consoleInterest(game);
      const metric = Number.isFinite(game.followers) ? new Intl.NumberFormat('zh-TW').format(game.followers) : ranked?.value;
      // The platforms of the card's day are filled; the others stay, faded, and
      // say when they launch (2026-11-30, the owner's ask).
      const platforms = D.cardPlatformChips(game, shownPlatforms.length ? shownPlatforms : null), active = env.isSaved(game, entity);
      // The day's platforms come first. Phones keep those and count the rest as 「＋3」.
      const chips = [...platforms.chips].sort((a: any, b: any) => Number(b.released) - Number(a.released));
      const releasedChips = platforms.chips.filter((chip: any) => chip.released).map((chip: any) => chip.label);
      const elsewhere = (chip: any) => {
        if (!releasedChips.length || chip.released || chip.exclusive) return null;
        const entry = others.find((other: any) => other.platform === chip.code);
        const phrase = entry && entry.state !== 'unlisted' ? D.otherPlatformPhrases?.([entry], displayedDate)?.[0] : '';
        if (!phrase) return `${chip.label}：這個平台的上市日沒有收錄`;
        return ['upcoming', 'undated'].includes(entry.state) ? `還沒上市：${phrase}` : phrase;
      };
      const chip = (item: any) => {
        const note = elsewhere(item);
        return h('span', { class: ['platform-chip', 'is-' + item.family, item.released && 'is-released', item.exclusive && 'is-exclusive',
          note && 'is-elsewhere'], title: note || undefined }, item.label);
      };
      const leading = Math.max(1, releasedChips.length), rest = chips.slice(leading);
      const more = (count: number) => count ? h('span', { class: 'platform-more', 'aria-hidden': 'true' }, `＋${count}`) : null;
      const live = !!moved && days < 0 && Date.now() < moved.releaseAt;
      const word = undated ? '日期未定' : demo ? days === 0 ? '今天上架' : days > 0 ? `${days} 天後上架` : '可以試玩'
        : moved ? days === 0 ? '今天提前玩' : days > 0 ? `${days} 天後提前玩` : live ? '提前玩中' : '已上市'
        : days === 0 ? '今日登場' : days > 0 ? `${about ? '約 ' : ''}${days} 天後登場` : '已上市';
      // Phones put the moved card's 提前玩 (or Demo) in front of it: 「提前玩 1 天後」.
      const shortWord = undated ? '日期未定' : demo ? days === 0 ? '今天' : days > 0 ? `${days} 天後` : '可試玩'
        : moved ? days === 0 ? '今天' : days > 0 ? `${days} 天後` : live ? '已開放' : '已上市'
        : days === 0 ? '今天' : days > 0 ? `${about ? '約 ' : ''}${days} 天後` : '已上市';
      const gap = days > 0 ? ' ' : '', source = about ? dateTitle : undefined;
      const countdown = versionPrefix ? `${versionPrefix}${gap}${word}` : word;
      const shortCountdown = versionPrefix ? `${versionPrefix}${gap}${shortWord}` : shortWord;
      const label = days < 0 && !demo && !moved ? env.todayLabel?.(game) ?? null : null;
      /** The countdown, over the art and beside the date; for a game that is out, today's label when it has one. */
      const state = (name: string, text: string) => label
        ? h('span', { class: [name, 'card-verdict'], 'data-group': label.group, title: '開台選題今天的結論' }, label.text)
        : h('span', { class: [name, days < 0 && 'released', undated && 'undated'], title: source }, text);
      // How wide a phone row's last line gets, for cards.css to choose what fits:
      // every platform of the day, or the first and a count; 「人關注」 or 「人」.
      const number = metric ? 6 + textWidth(metric, 14) + 27 : 0, badge = language ? 6 + chipWidth(language.label) : 0;
      const line = (labels: string[]) => labels.reduce((sum, label) => sum + chipWidth(label) + 3, -3) + badge + number;
      const count = (left: number) => left ? [`＋${left}`] : [];
      const all = line([...chips.slice(0, leading).map((item: any) => item.label), ...count(rest.length)]);
      const few = leading > 1 ? line([chips[0].label, ...count(chips.length - 1)]) : all;
      return h('article', { class: 'game-card', style: { '--line-all': `${all}px`, '--line-few': `${few}px` },
        'data-appid': game.appid, 'data-game-key': D.gameKey(game), 'data-source': game.source || 'steam' }, [
        h('div', { class: ['cover-link', shape.value.whole && 'art-whole'],
          style: shape.value.backdrop ? { '--art-backdrop': shape.value.backdrop } : undefined }, [
          h('span', { class: 'cover-placeholder', 'aria-hidden': 'true', hidden: loaded.value }),
          game.art && !exhausted.value ? h('img', { ref: image, alt: '', loading: options.eager ? 'eager' : 'lazy', decoding: 'async',
            fetchpriority: options.priority ? 'high' : 'auto', width: 616, height: 353, class: loaded.value ? 'art-loaded' : '' }) : null,
          state('countdown', countdown),
        ]),
        h('div', { class: 'card-body' }, [
          h('a', { class: 'card-names', ...detailAttributes }, [
            h('h3', { class: 'card-title', title: display.name }, display.name),
            // Without an original name the edition takes that line, so no gap opens.
            originalName || !display.edition ? h('p', { class: 'card-english', title: originalName || undefined,
              'aria-hidden': originalName ? undefined : 'true' }, originalName) : null,
            display.edition ? h('p', { class: 'card-edition', title: `這次發售的版本：${display.edition}` }, display.edition) : null,
          ]), tags,
          game.darkHorse ? h('span', { class: 'dark-horse', title: '沒有預告就直接上市，首週很快累積起關注' }, '近期黑馬') : null,
          languages.length ? h('div', { class: 'card-languages', 'aria-label': nativeLanguages ? `${nativeLabel} 版本遊戲支援語言` : 'Steam 版本遊戲支援語言',
            title: !nativeLanguages && (game.hasNativePlatforms || game.hasNintendo) ? '此處標籤為 Steam 版本語言支援；主機各版本請進入遊戲頁查看' : undefined }, languages) : null,
          h('div', { class: 'card-meta' }, [
            h('div', { class: 'card-release-dates' }, [
              h('div', { class: 'card-release-date' }, [
                demo ? h('span', { class: 'card-early-tag card-demo-tag', title: demoDayDetail(demo) }, 'Demo')
                  : moved ? h('span', { class: 'card-early-tag', title: earlyDayDetail(moved) }, '提前玩') : null,
                undated ? estimate ? h('time', { title: dateTitle }, estimate) : null
                  : dayKnown && !clock ? null : h('time', { datetime: clock?.utc || displayedDate, title: dateTitle },
                    dayKnown ? clock!.time : displayedDate.replaceAll('-', '/') + (clock ? ` ${clock.time}` : '')),
                unconfirmed ? h('span', { class: 'card-release-basis', title: unconfirmed.detail }, unconfirmed.chip) : null,
                // Phones show the countdown here instead of over the small art.
                state('card-countdown', shortCountdown)]),
              early ? h('span', { class: ['card-early', early.open && 'is-open'], title: earlyChipDetail(early, !steamDay, env.today.slice(0, 4)) },
                earlyChip(early, !steamDay)) : null,
              moved ? h('span', { class: 'card-early-lead', title: earlyDayDetail(moved) }, earlyDayLead(moved)) : null,
              demo ? h('span', { class: 'card-early-lead card-demo-lead', title: demoDayDetail(demo) }, `${demo.platform || 'Steam'} 免費試玩版`) : null,
              demos.length ? h('span', { class: 'card-demos', title: `${demos.join('、')} 有免費 Demo，現在就能試玩。其他平台有沒有 Demo 還查不到` },
                ['Demo 試玩', ...demos.map(platform => h('b', platform))]) : null,
              listing ? h('span', { class: 'card-early-lead card-demo-lead', title: 'Steam 已經推出免費 Demo，現在就能試玩' }, '有免費 Demo 可以玩') : null,
            ]),
            metric ? h('div', { class: 'card-interest' }, [h('span', { class: 'card-followers', title: ranked?.title }, ranked
              ? [h('small', null, '熱度'), metric] : [metric, h('small', null, ['人', h('i', '關注')])])]) : null,
          ]),
          h('div', { class: 'card-footer' }, [
            // The other platforms' days are only in the titles (2026-12-01, the owner:
            // one date a card); a faded chip names its own, the row all of them.
            h('div', { class: 'card-platforms', title: platforms.title + (otherPhrases.length ? `其他平台：${otherPhrases.join('；')}。` : ''),
              'aria-label': `平台：${platforms.chips.map((chip: any) => chip.label).join('、')}${
              releasedChips.length ? `；本次發售：${releasedChips.join('、')}` : ''}${otherPhrases.length ? `；其他平台：${otherPhrases.join('；')}` : ''}` },
              [chip(chips[0]),
                h('span', { class: ['platform-rest', leading > 1 && 'may-shrink'] }, [...chips.slice(1, leading).map(chip), ...rest.map(chip), more(rest.length)]),
                leading > 1 ? h('span', { class: 'platform-few' }, [more(chips.length - 1)]) : null]),
          ]),
        ]),
        h('a', { class: 'card-detail-link', tabindex: -1, ...detailAttributes }),
        h('button', { class: 'save-button', type: 'button', 'data-save': game.appid, 'data-name': display.name,
          'aria-label': `${active ? '取消收藏' : '收藏'} ${display.name}`, 'aria-pressed': String(active), title: active ? '取消收藏' : '加入我的收藏' }, [
          h('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }, [h('path', { d: 'M20.8 4.8a5.6 5.6 0 0 0-7.9 0L12 5.7l-.9-.9a5.6 5.6 0 0 0-7.9 7.9L12 21l8.8-8.3a5.6 5.6 0 0 0 0-7.9Z' })]),
        ]),
      ]);
    };
  },
});

/** Incremental Vue mounting keeps existing grid DOM and returns the real article. */
export function createCardFactory(environment: CardEnvironment) {
  const made = new WeakMap<Element, { game: CatalogGame; event?: boolean }>(), applications = new Map<HTMLElement, App>();
  return {
    create(game: CatalogGame, options: CardOptions = {}) {
      const host = document.createElement('div');
      const app = createApp(GameCard, { game, options, environment });
      app.mount(host);
      const card = host.firstElementChild as HTMLElement;
      made.set(card, { game, event: options.event }); applications.set(card, app);
      return card;
    },
    gameFor: (card: Element | null | undefined) => card ? made.get(card)?.game : undefined,
    /** Whether a card shows that game, and as its day's release or not (cardsByDay). */
    shows: (card: Element, game: CatalogGame, event: boolean) => made.get(card)?.game === game && made.get(card)?.event === event,
    dispose(card: HTMLElement) { applications.get(card)?.unmount(); applications.delete(card); },
    disposeAll() { for (const app of applications.values()) app.unmount(); applications.clear(); },
  };
}

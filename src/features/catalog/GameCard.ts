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
}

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
      // Listed for its free demo with only Steam's estimate (2026-12-07, the owner's
      // approach A): the estimate in place of a day, and no countdown.
      const estimate = !game.date && game.demoListing ? game.demoListing : null;
      const displayedDate = estimate ? '' : catalogCardDate(game, D, event, model);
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
      const dateBasis = unconfirmed ? unconfirmed.mixed ? `${unconfirmed.confirmed.join('、')} 為台灣時間；${unconfirmed.detail}` : unconfirmed.detail
        : clock ? `台灣時間 ${clock.time}${clock.source === 'steam' ? '，Steam 預定' : ''}` : '台灣時間';
      const dateTitle = estimate ? 'Steam 公布的預計時間；公布確定日期後才放上月曆'
        : demo ? `${demo.platform || 'Steam'} 免費 Demo 上架（${dateBasis}）` : moved ? earlyStartTitle(moved, dateBasis)
        : `${versionPrefix ? `${versionPrefix}發售日` : event ? '本次平台發售日期' : '最早發售日期'}（${dateBasis}）`;
      // Steam's edition that plays early (or the PS5 one's, 2026-12-05). A card holds
      // one date, its own: on that store's day its chip says how early, on another
      // day only that the store has it.
      const early = moved || demo ? null : env.earlyPlay?.(game) ?? null;
      const store = early?.platform || 'Steam';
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
      const languages = [
        multiplayer ? h('span', { class: 'card-multiplayer', title: multiplayer.title, 'aria-label': `多人遊戲；${multiplayer.title}` }, multiplayer.label) : null,
        support.languageBadges?.length ? h('div', { class: 'card-language-badges' }, support.languageBadges.map((badge: any) =>
          h('span', { class: `card-language language-${badge.status}`, title: nativeLanguages ? badge.title || '此主機版本語言支援待確認' :
            'Steam 版本公布的遊戲語言支援；介面、字幕及配音的詳細項目請以商店為準' }, badge.label))) : null,
      ].filter(Boolean);
      const selected = env.tags().include;
      const tags = ['explore', 'all'].includes(env.mode) && game.tags?.length ? h('div', { class: 'explorer-card-tags' }, [...game.tags].sort((a, b) =>
        Number(selected.some(tag => R.key(tag) === R.key(b))) - Number(selected.some(tag => R.key(tag) === R.key(a))))
        .slice(0, 2).map(tag => h('span', { title: tag }, R.label(tag)))) : null;
      const interest = D.consoleInterest(game);
      const metrics: Array<{ value: string; unit: string; title?: string }> = [
        ...(Number.isFinite(game.followers) ? [{ value: new Intl.NumberFormat('zh-TW').format(game.followers), unit: '人關注' }] : []),
        ...(interest ? [interest] : []),
      ];
      const merchant = nativeEvent && nativePlatforms.length === 1 ? game.platformLinks?.[nativePlatforms[0]] : null;
      const merchantURL = merchant && D.platformURL?.(merchant.url, nativePlatforms[0]);
      const storeGame = merchantURL ? { ...game, source: 'nintendo', link: merchantURL, linkLabel: merchant.label } : game;
      const storeName = game.source === 'nintendo' && display.edition ? `${display.name}（${display.edition}）` : game.name;
      // The platforms of the card's day are filled; the others stay, faded, and
      // say when they launch (2026-11-30, the owner's ask).
      const platforms = D.cardPlatformChips(game, shownPlatforms.length ? shownPlatforms : null), active = env.isSaved(game, entity);
      const releasedChips = platforms.chips.filter((chip: any) => chip.released).map((chip: any) => chip.label);
      const elsewhere = (chip: any) => {
        if (!releasedChips.length || chip.released || chip.exclusive) return null;
        const entry = others.find((other: any) => other.platform === chip.code);
        const phrase = entry && entry.state !== 'unlisted' ? D.otherPlatformPhrases?.([entry], displayedDate)?.[0] : '';
        if (!phrase) return `${chip.label}：這個平台的上市日沒有收錄`;
        return ['upcoming', 'undated'].includes(entry.state) ? `還沒上市：${phrase}` : phrase;
      };
      const live = !!moved && days < 0 && Date.now() < moved.releaseAt;
      const word = estimate ? '日期未定' : demo ? days === 0 ? '今天上架' : days > 0 ? `${days} 天後上架` : '可以試玩'
        : moved ? days === 0 ? '今天提前玩' : days > 0 ? `${days} 天後提前玩` : live ? '提前玩中' : '已上市'
        : days === 0 ? '今日登場' : days > 0 ? `${days} 天後登場` : '已上市';
      // Phones put the moved card's 提前玩 (or Demo) in front of it: 「提前玩 1 天後」.
      const shortWord = estimate ? '日期未定' : demo ? days === 0 ? '今天' : days > 0 ? `${days} 天後` : '可試玩'
        : moved ? days === 0 ? '今天' : days > 0 ? `${days} 天後` : live ? '已開放' : '已上市'
        : days === 0 ? '今天' : days > 0 ? `${days} 天後` : '已上市';
      const countdown = versionPrefix ? `${versionPrefix}${days > 0 ? ' ' : ''}${word}` : word;
      const shortCountdown = versionPrefix ? `${versionPrefix}${days > 0 ? ' ' : ''}${shortWord}` : shortWord;
      return h('article', { class: 'game-card', 'data-appid': game.appid, 'data-game-key': D.gameKey(game), 'data-source': game.source || 'steam' }, [
        h('div', { class: ['cover-link', shape.value.whole && 'art-whole'],
          style: shape.value.backdrop ? { '--art-backdrop': shape.value.backdrop } : undefined }, [
          h('span', { class: 'cover-placeholder', 'aria-hidden': 'true', hidden: loaded.value }),
          game.art && !exhausted.value ? h('img', { ref: image, alt: '', loading: options.eager ? 'eager' : 'lazy', decoding: 'async',
            fetchpriority: options.priority ? 'high' : 'auto', width: 616, height: 353, class: loaded.value ? 'art-loaded' : '' }) : null,
          h('span', { class: ['countdown', days < 0 && 'released', estimate && 'undated'] }, countdown),
        ]),
        h('div', { class: 'card-body' }, [
          h('a', { class: 'card-names', ...detailAttributes }, [
            h('h3', { class: 'card-title', title: display.name }, display.name),
            // Without an original name the edition takes that line, so no gap opens.
            originalName || !display.edition ? h('p', { class: 'card-english', title: originalName || undefined,
              'aria-hidden': originalName ? undefined : 'true' }, originalName) : null,
            display.edition ? h('p', { class: 'card-edition', title: `這次發售的版本：${display.edition}` }, display.edition) : null,
          ]), tags,
          game.darkHorse ? h('span', { class: 'dark-horse', title: '直接上市，並於發售首週內確認超過 3,000 人關注' }, '近期黑馬') : null,
          languages.length ? h('div', { class: 'card-languages', 'aria-label': nativeLanguages ? `${nativeLabel} 版本遊戲支援語言` : 'Steam 版本遊戲支援語言',
            title: !nativeLanguages && (game.hasNativePlatforms || game.hasNintendo) ? '此處標籤為 Steam 版本語言支援；主機各版本請進入遊戲頁查看' : undefined }, languages) : null,
          h('div', { class: 'card-meta' }, [
            h('div', { class: 'card-release-dates' }, [
              h('div', { class: 'card-release-date' }, [
                demo ? h('span', { class: 'card-early-tag card-demo-tag', title: demoDayDetail(demo) }, 'Demo')
                  : moved ? h('span', { class: 'card-early-tag', title: earlyDayDetail(moved) }, '提前玩') : null,
                estimate ? h('time', { title: dateTitle }, estimate.end ? `預計 ${D.estimateText(estimate)}` : D.estimateText(estimate))
                  : h('time', { datetime: clock?.utc || displayedDate, title: dateTitle },
                    displayedDate.replaceAll('-', '/') + (clock ? ` ${clock.time}` : '')),
                unconfirmed ? h('span', { class: 'card-release-basis', title: unconfirmed.detail }, unconfirmed.chip) : null,
                // Phones show the countdown here instead of over the small art.
                h('span', { class: ['card-countdown', days < 0 && 'released', estimate && 'undated'] }, shortCountdown)]),
              early ? h('span', { class: ['card-early', early.open && 'is-open'], title: earlyChipDetail(early, !steamDay, env.today.slice(0, 4)) },
                earlyChip(early, !steamDay)) : null,
              moved ? h('span', { class: 'card-early-lead', title: earlyDayDetail(moved) }, earlyDayLead(moved)) : null,
              demo ? h('span', { class: 'card-early-lead card-demo-lead', title: demoDayDetail(demo) }, `${demo.platform || 'Steam'} 免費試玩版`) : null,
              estimate ? h('span', { class: 'card-early-lead card-demo-lead', title: 'Steam 已經推出免費 Demo，現在就能試玩' }, '有免費 Demo 可以玩') : null,
            ]),
            h('div', { class: 'card-interest' }, metrics.map(metric => h('span', { class: 'card-followers', title: metric.title }, [
              metric.value, h('small', null, metric.unit),
            ])).concat(game.twitchAdmission && !Number.isFinite(game.followers) ? [
              h('span', { class: 'card-followers', title: 'Steam Followers 尚未取得；已通過 Twitch 收錄資格' }, [
                '未取得', h('small', null, '收錄依據 Twitch'),
              ]),
            ] : [])),
          ]),
          h('div', { class: 'card-footer' }, [
            // The other platforms' days are only in the titles (2026-12-01, the owner:
            // one date a card); a faded chip names its own, the row all of them.
            h('div', { class: 'card-platforms', title: platforms.title + (otherPhrases.length ? `其他平台：${otherPhrases.join('；')}。` : ''),
              'aria-label': `平台：${platforms.chips.map((chip: any) => chip.label).join('、')}${
              releasedChips.length ? `；本次發售：${releasedChips.join('、')}` : ''}${otherPhrases.length ? `；其他平台：${otherPhrases.join('；')}` : ''}` },
              platforms.chips.map((chip: any) => {
              const note = elsewhere(chip);
              return h('span', { class: ['platform-chip', 'is-' + chip.family, chip.released && 'is-released', chip.exclusive && 'is-exclusive',
                note && 'is-elsewhere'], title: note || undefined }, chip.label);
            })),
            h('div', { class: 'card-footer-right' }, [h('a', { class: 'steam-store-link', href: storeGame.link, target: '_blank', rel: 'noopener noreferrer',
              'aria-label': `在 ${storeGame.source === 'nintendo' ? storeGame.linkLabel : 'Steam'} 開啟 ${storeName}（另開分頁）` }, [
              storeGame.source === 'nintendo' ? storeGame.linkLabel : 'Steam 商店', h('span', { 'aria-hidden': 'true' }, '↗'),
            ])]),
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
  const games = new WeakMap<Element, CatalogGame>(), applications = new Map<HTMLElement, App>();
  return {
    create(game: CatalogGame, options: CardOptions = {}) {
      const host = document.createElement('div');
      const app = createApp(GameCard, { game, options, environment });
      app.mount(host);
      const card = host.firstElementChild as HTMLElement;
      games.set(card, game); applications.set(card, app);
      return card;
    },
    gameFor: (card: Element | null | undefined) => card ? games.get(card) : undefined,
    dispose(card: HTMLElement) { applications.get(card)?.unmount(); applications.delete(card); },
    disposeAll() { for (const app of applications.values()) app.unmount(); applications.clear(); },
  };
}

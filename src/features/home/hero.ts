import { node } from '../catalog/dom';
import { arrive } from '../../shared/arrive.js';
import { picturesReady } from '../../shared/first-screen.js';
import { steamMedia } from '../detail/media.js';
import type { CatalogAPI, CatalogGame } from '../catalog/types';
import { daysBetween, dotDate, longDate } from './dates';

/** The top carousel: upcoming Steam games with Steam hero art, most followed first.
    It changes only when a visitor chooses another game (2026-12-22, the owner). */
export const HERO_SIZE = 5;
export const HERO_DAYS = 14;
export const HERO_FALLBACK_DAYS = 45;
const CANDIDATES = 8;
const number = new Intl.NumberFormat('zh-TW');

export interface HeroSlide { game: CatalogGame; hero: string; hero2x: string | null }
export interface HeroContext {
  D: CatalogAPI;
  loadMedia: (appid: number) => Promise<unknown>;
  artwork: { load: (image: HTMLImageElement, game: CatalogGame, options: any) => void };
  favorites: { isSaved: (target: any) => boolean; subscribeSaved: (listener: () => void) => () => void };
}

/**
 * Steam games releasing within two weeks (else 45 days), by followers. A game
 * is there once, on its Steam version's day: a console version a day apart is
 * a row of its own (merge.mjs), and the slide says Steam.
 */
export function heroCandidates(games: CatalogGame[], today: string): CatalogGame[] {
  const pick = (days: number) => {
    const seen = new Set<number>();
    return games.filter(game => game.source !== 'nintendo' && Number.isSafeInteger(Number(game.appid)) && Number(game.appid) > 0 &&
      (!game.releasePlatforms || game.releasePlatforms.includes('Steam')) &&
      Number.isFinite(game.followers) && game.date >= today && daysBetween(today, game.date) <= days)
      .sort((a, b) => b.followers - a.followers || a.date.localeCompare(b.date))
      .filter(game => { const id = Number(game.appid); if (seen.has(id)) return false; seen.add(id); return true; });
  };
  const near = pick(HERO_DAYS);
  return (near.length >= 3 ? near : pick(HERO_FALLBACK_DAYS)).slice(0, CANDIDATES);
}

/** Keeps the first five candidates whose media file has a Steam hero image. */
export async function heroSlides(candidates: CatalogGame[], loadMedia: HeroContext['loadMedia']): Promise<HeroSlide[]> {
  const media = await Promise.all(candidates.map(game => loadMedia(Number(game.appid))
    .then(value => steamMedia(value, Number(game.appid))).catch(() => null)));
  return candidates.flatMap((game, index) => media[index]?.hero ? [{ game, hero: media[index].hero, hero2x: media[index].hero2x }] : [])
    .slice(0, HERO_SIZE);
}

const svg = (paths: string[]) => {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    icon.append(path);
  }
  return icon;
};
const HEART = ['M20.8 4.8a5.6 5.6 0 0 0-7.9 0L12 5.7l-.9-.9a5.6 5.6 0 0 0-7.9 7.9L12 21l8.8-8.3a5.6 5.6 0 0 0 0-7.9Z'];

export function createHomeHero(root: HTMLElement, context: HeroContext, signal?: AbortSignal) {
  const { D, artwork, favorites } = context;
  let slides: HeroSlide[] = [], current = 0, today = D.todayInTaipei(), unsubscribe = () => {};
  const listen = { signal };

  function saveState() {
    for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-save]')) {
      const slide = slides[Number(button.dataset.index)];
      if (!slide) continue;
      const active = favorites.isSaved({ appid: slide.game.appid, savedAliases: slide.game.savedAliases });
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-label', `${active ? '取消收藏' : '收藏'} ${button.dataset.name}`);
    }
  }

  function show(index: number, moveFocus = false) {
    current = (index + slides.length) % slides.length;
    root.querySelectorAll<HTMLElement>('.home-hero-slide').forEach((slide, i) => { slide.hidden = i !== current; });
    root.querySelectorAll<HTMLButtonElement>('[role="tab"]').forEach((tab, i) => {
      tab.setAttribute('aria-selected', String(i === current));
      tab.tabIndex = i === current ? 0 : -1;
      if (i === current && moveFocus) tab.focus();
    });
    const count = root.querySelector('.home-hero-count');
    if (count) count.textContent = `${current + 1} / ${slides.length}`;
  }

  /** A finger's swipe turns to the game before or after, which comes in beside this one (2026-12-23, the owner). */
  function swipe(stage: HTMLElement) {
    const panels = [...stage.querySelectorAll<HTMLElement>('.home-hero-slide')];
    if (panels.length < 2) return;
    // side: 1 while the next game shows beside this one, -1 while the one before does.
    let start: PointerEvent | null = null, side = 0, beside = 0, moving: Animation[] = [];

    function follow(dx: number) {
      side = -Math.sign(dx);
      beside = (current + side + panels.length) % panels.length;
      panels.forEach((panel, i) => { panel.hidden = i !== current && i !== beside; });
      panels[beside].style.translate = `calc(${side * 100}% + ${dx}px)`;
      panels[current].style.translate = `${dx}px`;
    }
    async function settle(turn: boolean) {
      start = null;
      if (!side) return;
      const end = turn ? -side * 100 : 0;
      const options = { duration: window.RadarMotion?.enabled === false ? 0 : 200, easing: 'ease-out' };
      moving = [panels[current].animate({ translate: `${end}%` }, options),
        panels[beside].animate({ translate: `${end + side * 100}%` }, options)];
      await Promise.all(moving.map(animation => animation.finished));
      for (const panel of panels) panel.style.translate = '';
      side = 0;
      show(turn ? beside : current);
    }

    stage.addEventListener('pointerdown', event => {
      if (event.pointerType !== 'touch' || !event.isPrimary) return;
      for (const animation of moving) animation.finish(); // The next swipe need not wait for the last one.
      start = event;
    }, listen);
    const on = (type: 'pointermove' | 'pointerup' | 'pointercancel', act: (dx: number) => void) =>
      stage.addEventListener(type, event => { if (start && event.isPrimary) act(event.clientX - start.clientX); }, listen);
    on('pointermove', dx => { if (side || Math.abs(dx) > 10) follow(dx - Math.sign(dx) * 10); });
    on('pointerup', dx => settle(Math.abs(dx) >= 40));
    on('pointercancel', () => settle(false)); // The browser took it: up or down scrolls the page.
  }

  function slide(item: HeroSlide, index: number) {
    const { game } = item, days = daysBetween(today, game.date);
    const display = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name };
    const panel = node('div', 'home-hero-slide');
    panel.id = `homeHeroSlide${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', `homeHeroTab${index}`);
    panel.hidden = index !== 0;
    const image = node('img', 'home-hero-art') as HTMLImageElement;
    image.alt = '';
    image.decoding = 'async';
    if (index === 0) image.fetchPriority = 'high'; else image.loading = 'lazy';
    if (item.hero2x) image.srcset = `${item.hero} 1920w, ${item.hero2x} 3840w`;
    image.sizes = '100vw';
    // The art's place stays, so a slide without it is as tall as the others.
    image.addEventListener('error', () => image.replaceWith(node('span', 'home-hero-art')), { once: true });
    image.src = item.hero;
    const copy = node('div', 'home-hero-copy');
    const when = node('p', 'home-hero-when');
    when.append(node('span', 'home-hero-date', `${dotDate(game.date)}發售`),
      node('span', 'home-hero-countdown', days === 0 ? '今天發售' : `還有 ${days} 天`));
    const title = node('h2', 'home-hero-title', display.name);
    const meta = node('p', 'home-hero-meta', `Steam · ${number.format(game.followers)} 人關注`);
    const actions = node('div', 'home-hero-actions');
    const link = node('a', 'home-hero-link', '看遊戲資訊') as HTMLAnchorElement;
    link.href = D.detailURL(game);
    link.setAttribute('aria-label', `看 ${display.name} 的遊戲資訊`);
    const save = node('button', 'home-hero-save') as HTMLButtonElement;
    save.type = 'button';
    Object.assign(save.dataset, { save: String(game.appid), name: display.name, index: String(index) });
    save.append(svg(HEART));
    actions.append(link, save);
    copy.append(when, title, meta, actions);
    panel.append(image, copy);
    panel.setAttribute('aria-label', `${display.name}，${longDate(game.date)}發售`);
    return panel;
  }

  function tab(item: HeroSlide, index: number) {
    const { game } = item;
    const display = D.releaseCardNames?.(game, game.releasePlatforms) || { name: game.name };
    const button = node('button', 'home-hero-tab') as HTMLButtonElement;
    button.type = 'button';
    button.id = `homeHeroTab${index}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', `homeHeroSlide${index}`);
    const thumb = node('span', 'home-hero-thumb');
    thumb.setAttribute('aria-hidden', 'true');
    if (game.art) {
      const image = node('img') as HTMLImageElement;
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      artwork.load(image, game, { onExhausted: () => image.remove() });
      thumb.append(image);
    }
    const text = node('span', 'home-hero-tab-text');
    text.append(node('span', 'home-hero-tab-name', display.name), node('span', 'home-hero-tab-date', dotDate(game.date)));
    button.append(thumb, text);
    button.addEventListener('click', () => show(index), listen);
    return button;
  }

  let drawing = 0;
  async function render(items: HeroSlide[]) {
    const turn = ++drawing;
    slides = items;
    unsubscribe();
    const first = root.getAttribute('aria-busy') === 'true';
    if (!slides.length) { root.removeAttribute('aria-busy'); root.hidden = true; root.replaceChildren(); return; }
    const stage = node('div', 'home-hero-stage');
    const controls = node('div', 'home-hero-controls');
    controls.append(node('span', 'home-hero-count'));
    stage.append(...slides.map(slide), controls);
    swipe(stage);
    const tabs = node('div', 'home-hero-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', '焦點新作');
    tabs.append(...slides.map(tab));
    tabs.addEventListener('keydown', event => {
      const keys: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, Home: -current, End: slides.length - 1 - current };
      if (!(event.key in keys)) return;
      event.preventDefault();
      show(current + keys[event.key], true);
    }, listen);
    // What holds the place now (aria-busy gives it its height) stays until the first picture can be painted at once.
    await picturesReady([stage.querySelector('.home-hero-slide') as Element, tabs]);
    if (turn !== drawing) return;
    root.removeAttribute('aria-busy');
    root.replaceChildren(stage, tabs);
    root.hidden = false;
    show(0);
    saveState();
    unsubscribe = favorites.subscribeSaved(saveState);
    if (first) arrive(...stage.querySelectorAll('.home-hero-slide:not([hidden])'), ...tabs.children);
  }

  return {
    async load(games: CatalogGame[], day: string) {
      today = day;
      render(await heroSlides(heroCandidates(games, day), context.loadMedia));
    },
    render,
    get current() { return current; },
    dispose() { unsubscribe(); },
  };
}

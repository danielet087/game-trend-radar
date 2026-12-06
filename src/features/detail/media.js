// Steam hero art, screenshots and trailers (data/media/<appid>.json), or a
// console game's IGDB artwork, screenshots and YouTube trailers. Only Steam
// CDN, IGDB image and YouTube addresses built from IDs are used.
import { cancelArtwork } from '../../shared/artwork.js';
import { igdbImage, youtubePoster, youtubeURL } from '../../domain/console-profile.mjs';

const IMAGE_BASE = 'https://shared.akamai.steamstatic.com/store_item_assets/';
const VIDEO_BASE = 'https://video.akamai.steamstatic.com/store_trailers/';
// The HLS playlist type Safari plays by itself; other browsers load hls.js.
const HLS_TYPE = 'application/vnd.apple.mpegurl';
const MAX_SCREENSHOTS = 12;
const MAX_TRAILERS = 3;
const INITIAL_SHOTS = 6;
const safe = (value, base) => typeof value === 'string' && value.startsWith(base) && !/[\s"'<>\\]/.test(value) ? value : null;
const image = value => safe(value, IMAGE_BASE);
const video = value => safe(value, VIDEO_BASE);
// Steam sometimes sends invisible format characters (U+2060 and similar) as a
// whole entry; strip them first so they never render as an empty list item.
const names = value => (Array.isArray(value) ? value : [])
  .map(name => typeof name === 'string' ? name.replace(/\p{Cf}/gu, '').trim() : '')
  .filter(Boolean).map(name => name.slice(0, 120)).slice(0, 5);

export function steamMedia(value, appid) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.schema_version !== 1 ||
      !Number.isSafeInteger(appid) || Number(value.appid) !== appid) return null;
  const screenshots = (Array.isArray(value.screenshots) ? value.screenshots : [])
    .map(row => ({ thumb: image(row?.thumbnail), full: image(row?.full) }))
    .filter(row => row.thumb && row.full).slice(0, MAX_SCREENSHOTS);
  const trailers = (Array.isArray(value.trailers) ? value.trailers : []).map(row => ({
    name: typeof row?.name === 'string' ? row.name.trim().slice(0, 200) : '',
    poster: image(row?.poster), posterFull: image(row?.poster_full),
    hls: video(row?.hls), webm: video(row?.microtrailer_webm), mp4: video(row?.microtrailer_mp4),
  })).filter(row => row.poster && (row.hls || row.webm || row.mp4)).slice(0, MAX_TRAILERS);
  const updated = typeof value.updated_at === 'string' && Number.isFinite(Date.parse(value.updated_at)) ? value.updated_at : null;
  return { appid, hero: image(value.hero_image), hero2x: image(value.hero_image_2x), screenshots, trailers,
    developers: names(value.developers), publishers: names(value.publishers), franchises: names(value.franchises), updatedAt: updated };
}

/** A console game's IGDB media in the same shape, with its YouTube trailers as links. */
export function consoleMedia(game) {
  const media = game?.igdbMedia;
  if (!media) return null;
  const screenshots = media.screenshots.map(id => ({ thumb: igdbImage(id, 't_screenshot_med'), full: igdbImage(id, 't_1080p') }))
    .filter(row => row.thumb && row.full);
  const videos = media.videos.map(row => ({ name: row.name, poster: youtubePoster(row.id), url: youtubeURL(row.id) }))
    .filter(row => row.poster && row.url);
  const developers = game.developers || [], publishers = game.publishers || [], franchises = game.franchises || [];
  if (!screenshots.length && !videos.length && !media.artworks.length && !developers.length && !publishers.length && !franchises.length) return null;
  return { provider: 'IGDB', hero: igdbImage(media.artworks[0], 't_1080p') || null, hero2x: null, screenshots, trailers: [], videos,
    developers, publishers, franchises, updatedAt: game.updated || null };
}

const icon = (document, paths, size = 22) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
};

export function createDetailMedia(ctx) {
  const { $, node, document, window, on, isNativeConsole } = ctx;
  let current = null, key = '', expanded = false, gallery = [], position = 0, watcher = null, clip = null, stream = null;

  // Steam games show their wide key art, and so does a console game with an
  // IGDB artwork. Otherwise a console game has only a portrait cover, so it
  // becomes a blurred backdrop and the title card shows it whole; so does a
  // Steam game's Store capsule until its media is fetched (capsule).
  function renderHero(game, media, capsule = false) {
    const art = $('gameHeroArt'), img = $('gameHeroImage');
    const cover = (isNativeConsole(game) && !media?.hero) || capsule;
    const source = cover ? game.art || null : media?.hero;
    art.dataset.kind = cover ? 'cover' : 'banner';
    art.dataset.state = source ? 'loading' : 'empty';
    if (!source) { img.hidden = true; img.removeAttribute('src'); img.removeAttribute('srcset'); return; }
    if (img.getAttribute('src') === source) { art.dataset.state = img.hidden ? 'loading' : 'ready'; return; }
    img.hidden = true;
    img.alt = '';
    img.decoding = 'async';
    img.fetchPriority = 'high';
    img.onload = () => { img.hidden = false; art.dataset.state = 'ready'; };
    img.onerror = () => { img.hidden = true; art.dataset.state = 'empty'; };
    if (!cover && media.hero2x) img.setAttribute('srcset', `${source} 1920w, ${media.hero2x} 3840w`);
    else img.removeAttribute('srcset');
    if (cover) img.removeAttribute('sizes');
    else img.setAttribute('sizes', '100vw');
    img.src = source;
  }

  function shotButton(shot, index, total, name) {
    const button = node('button', 'game-shot');
    button.type = 'button';
    button.setAttribute('aria-label', `看 ${name} 的截圖 ${index + 1}／${total} 大圖`);
    const img = node('img');
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.width = 600;
    img.height = 338;
    img.src = shot.thumb;
    img.addEventListener('error', () => { img.remove(); button.classList.add('is-missing'); });
    button.append(img);
    button.addEventListener('click', () => openShot(index));
    return button;
  }

  function stopClip() {
    watcher?.disconnect?.();
    watcher = null;
    stream?.destroy?.();
    stream = null;
    if (clip) { clip.pause?.(); clip = null; }
  }

  // Nothing plays by itself (2026-12-06, the owner: 「B」): the button plays
  // Steam's full trailer in place, with sound and the browser's own controls.
  // A browser that plays HLS itself (Safari; newer Chrome too) gets the
  // playlist; elsewhere, or when that fails, hls.js is loaded only now.
  // Without a playlist, or when nothing plays it, the short trailer plays (silent).
  function playTrailer(figure, trailer, name) {
    stopClip();
    const player = node('video', 'game-trailer-video');
    player.controls = true;
    player.playsInline = true;
    player.setAttribute('playsinline', '');
    player.preload = 'auto';
    player.poster = trailer.poster;
    player.setAttribute('aria-label', `${name}的完整預告（有聲）`);
    figure.classList.add('is-playing');
    figure.querySelector?.('.game-trailer-poster')?.replaceWith(player);
    clip = player;
    const start = () => player.play?.()?.catch?.(() => {});
    const short = () => {
      if (clip !== player || player.dataset.short) return;
      stream?.destroy?.();
      stream = null;
      player.dataset.short = 'true';
      player.removeAttribute('src');
      player.muted = true;
      player.setAttribute('aria-label', `${name}的短預告（無聲）`);
      for (const [src, type] of [[trailer.webm, 'video/webm'], [trailer.mp4, 'video/mp4']]) {
        if (!src) continue;
        const option = node('source');
        option.src = src;
        option.type = type;
        player.append(option);
      }
      player.load?.();
      start();
    };
    const script = () => {
      if (clip !== player) return;
      player.removeAttribute('src');
      import('hls.js/light').then(({ default: Hls }) => {
        if (clip !== player) return;
        if (!Hls.isSupported()) { short(); return; }
        stream = new Hls();
        stream.on(Hls.Events.ERROR, (_event, data) => { if (data?.fatal) short(); });
        stream.loadSource(trailer.hls);
        stream.attachMedia(player);
        start();
      }, short);
    };
    if (!trailer.hls) short();
    else if (player.canPlayType?.(HLS_TYPE)) {
      player.addEventListener('error', script, { once: true });
      player.src = trailer.hls;
      start();
    } else script();
    // Paused once it scrolls out of view.
    if (typeof window?.IntersectionObserver === 'function') {
      watcher = new window.IntersectionObserver(entries => {
        if (entries.some(entry => !entry.isIntersecting)) player.pause?.();
      }, { threshold: [0] });
      watcher.observe(figure);
    }
    player.focus?.();
    return player;
  }

  function trailerFigure(game, trailer) {
    const figure = node('figure', 'game-trailer');
    const poster = node('div', 'game-trailer-poster');
    const still = node('img');
    still.alt = '';
    still.loading = 'lazy';
    still.decoding = 'async';
    still.src = trailer.poster;
    still.addEventListener('error', () => still.remove());
    const play = node('button', 'game-trailer-play');
    play.type = 'button';
    const name = trailer.name || game.name;
    play.setAttribute('aria-label', trailer.hls ? `播放預告：${name}（有聲）` : `播放短預告：${name}（無聲）`);
    play.append(icon(document, ['M8.5 5.5v13l10-6.5Z'], 30));
    play.addEventListener('click', () => playTrailer(figure, trailer, name));
    poster.append(still, play);
    const caption = node('figcaption', 'game-trailer-caption');
    const title = node('strong', '', trailer.name || '預告');
    if (/^[\x20-\x7e]+$/.test(trailer.name)) title.lang = 'en';
    caption.append(title, node('span', '', trailer.hls ? '完整預告・有聲・按下播放' : '短預告・無聲・完整預告請到 Steam 商店觀看'));
    figure.append(poster, caption);
    return figure;
  }

  // An official trailer on YouTube: its poster links out, nothing is embedded.
  function videoFigure(game, video) {
    const figure = node('figure', 'game-trailer is-youtube');
    const poster = node('a', 'game-trailer-poster');
    poster.href = video.url;
    poster.target = '_blank';
    poster.rel = 'noopener noreferrer';
    poster.setAttribute('aria-label', `在 YouTube 觀看預告：${video.name || game.name}（另開分頁）`);
    const still = node('img');
    still.alt = '';
    still.loading = 'lazy';
    still.decoding = 'async';
    still.src = video.poster;
    still.addEventListener('error', () => still.remove());
    const play = node('span', 'game-trailer-play');
    play.setAttribute('aria-hidden', 'true');
    play.append(icon(document, ['M8.5 5.5v13l10-6.5Z'], 30));
    poster.append(still, play);
    const caption = node('figcaption', 'game-trailer-caption');
    const title = node('strong', '', video.name || '預告');
    if (/^[\x20-\x7e]+$/.test(video.name)) title.lang = 'en';
    caption.append(title, node('span', '', '官方預告・在 YouTube 觀看 ↗'));
    figure.append(poster, caption);
    return figure;
  }

  function renderShots() {
    const total = gallery.length;
    const side = current?.trailers.length || current?.videos?.length ? gallery.slice(0, 2) : [];
    const rest = gallery.slice(side.length);
    const visible = expanded ? rest : rest.slice(0, Math.max(0, INITIAL_SHOTS - side.length));
    $('gameShots').replaceChildren(...visible.map((shot) => {
      const index = gallery.indexOf(shot);
      const item = node('li');
      item.append(shotButton(shot, index, total, current.name));
      return item;
    }));
    const hidden = rest.length - visible.length;
    $('gameShotsMore').hidden = hidden <= 0 && !expanded;
    $('gameShotsMore').textContent = expanded ? '收合截圖' : `看全部 ${total} 張截圖`;
    $('gameShotsMore').setAttribute('aria-expanded', String(expanded));
    return side;
  }

  function renderSection(game, media) {
    const igdb = media?.provider === 'IGDB';
    const videos = igdb ? media.videos : [];
    // Steam media belongs to a Steam version; a console game shows only its IGDB media.
    const usable = !!media && (igdb || !isNativeConsole(game)) && (media.trailers.length || media.screenshots.length || videos.length);
    const nextKey = usable ? `${game.appid}|${media.updatedAt}|${media.screenshots.length}|${media.trailers.length}|${videos.length}` : '';
    $('gameMedia').hidden = !usable;
    if (!usable) { stopClip(); key = ''; current = null; $('gameMediaStage').replaceChildren(); $('gameShots').replaceChildren(); return; }
    // Steam's full trailers are on its store page; a console game's are its YouTube trailers.
    $('gameMediaStore').hidden = igdb && !videos.length;
    $('gameMediaStore').href = igdb ? videos[0]?.url || game.link : game.link;
    $('gameMediaStore').setAttribute('aria-label', igdb ? `在 YouTube 看 ${game.name} 的預告（另開分頁）`
      : `在 Steam 商店看 ${game.name} 的完整預告（另開分頁）`);
    const label = $('gameMediaStoreText'), credit = $('gameMediaCredit');
    if (label) label.textContent = igdb ? '在 YouTube 看預告' : '在 Steam 看完整預告';
    if (credit) credit.textContent = igdb ? '點一下看大圖 · 圖片由 IGDB、影片由 YouTube 提供，版權屬各權利人'
      : '點一下看大圖 · 圖片與影片由 Steam 提供，版權屬各權利人';
    if (nextKey === key) return;
    stopClip();
    key = nextKey;
    expanded = false;
    current = { name: game.name, trailers: media.trailers, videos };
    gallery = media.screenshots;
    const side = renderShots();
    const stage = $('gameMediaStage');
    const lead = media.trailers.length || videos.length;
    stage.dataset.layout = lead ? (side.length ? 'trailer-shots' : 'trailer') : 'shots';
    const parts = [];
    if (media.trailers.length) parts.push(trailerFigure(game, media.trailers[0]));
    else if (videos.length) parts.push(videoFigure(game, videos[0]));
    if (side.length) {
      const column = node('div', 'game-media-side');
      column.append(...side.map(shot => shotButton(shot, gallery.indexOf(shot), gallery.length, game.name)));
      parts.push(column);
    }
    stage.replaceChildren(...parts);
    stage.hidden = !parts.length;
  }

  function showShot(index) {
    const shot = gallery[index];
    if (!shot) return;
    position = index;
    const img = $('artDialogImage');
    cancelArtwork(img);
    img.removeAttribute('srcset');
    img.src = shot.full;
    img.alt = `${current?.name || '遊戲'}的截圖 ${index + 1}`;
    $('artDialogCaption').textContent = current?.name || '';
    $('artDialogCount').textContent = `截圖 ${index + 1}／${gallery.length}`;
    $('artPrev').hidden = $('artNext').hidden = gallery.length < 2;
  }

  function openShot(index) {
    const dialog = $('artDialog');
    showShot(index);
    dialog.dataset.mode = 'gallery';
    if (!dialog.open) {
      dialog.showModal();
      document.documentElement.style.overflow = 'hidden';
    }
  }

  const step = delta => { if (gallery.length) showShot((position + delta + gallery.length) % gallery.length); };
  on($('artPrev'), 'click', () => step(-1));
  on($('artNext'), 'click', () => step(1));
  on($('artDialog'), 'keydown', event => {
    if ($('artDialog').dataset.mode !== 'gallery') return;
    if (event.key === 'ArrowLeft') { event.preventDefault?.(); step(-1); }
    if (event.key === 'ArrowRight') { event.preventDefault?.(); step(1); }
  });
  on($('gameShotsMore'), 'click', () => { expanded = !expanded; renderShots(); });

  return {
    render(game, media, capsule = false) { renderHero(game, media, capsule); renderSection(game, media); },
    destroy() { stopClip(); },
  };
}

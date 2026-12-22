import { detailCatalog } from '../../data/publication.mjs';
import { withLatestFollowers, followerHistory } from '../../domain/followers.mjs';
import { steamMedia } from './media.js';
import { storeFacts } from './store.js';
import { setCanonical } from '../../shared/canonical.js';
import { drawTogether, settle } from '../../shared/first-screen.js';
const validActivity = value => !!value && typeof value === 'object' && Array.isArray(value.events);
// A link keeps the day it was made with. When that game's day has changed since
// (2026-12-05, the owner: an old link said 「不在公開清單中」), the page shows the
// game on its day now, says the day changed, and the address follows.
function movedLink(window, url) {
  try { window?.history?.replaceState?.(window.history.state, '', url); } catch { /* The page stays. */ }
}
// catalog.json leaves out descriptions; a Steam game's own file brings them.
// Until it arrives the page holds the description's place.
const awaitsDescription = (catalog, appid) => {
  const row = catalog?.games?.find(entry => Number(entry?.appid) === Number(appid));
  return !!row && !['short_description', 'short_description_en'].some(field => Object.hasOwn(row, field));
};
/** Progressive hero loading: optional console/catalog failures do not block a known Steam game. */
export function createDetailLoader(ctx, render, favorites, related, twitch = null) {
  const { $, D, R, storage, location, document, window, today,
    appid, igdbId, requestedDate, nintendoRoute, twitchId, twitchRoute } = ctx;
  const { updateSaveControls } = favorites;
  function setStatus(title, message, retry = false) {
    $("detailRetry").hidden = !retry;
    $("detailPage").hidden = true;
    $("detailStatus").hidden = false;
    $("detailStatus").className = "game-profile-status"; // No longer is-loading.
    $("detailStatusTitle").textContent = title;
    $("detailStatusMessage").textContent = message;
    $("detailStatusBack").hidden = false;
  }
  function setBackLink() {
    try {
      const previous = new URL(document.referrer);
      if (previous.origin !== location.origin) return;
      if (previous.pathname.endsWith("/stream-planning.html") ||
          previous.pathname.endsWith("/twitch.html") && previous.searchParams.get("view") === "streamer") {
        const back = previous.pathname + previous.search + previous.hash;
        $("gameBack").href = $("detailStatusBack").href = back;
        $("gameBack").textContent = "← 返回開台選題";
        $("detailStatusBack").textContent = "返回開台選題";
        return;
      }
      if (/\/game(?:-(?:igdb-)?\d+)?\.html$/.test(previous.pathname)) {
        const stored = JSON.parse(window.sessionStorage.getItem("game-trend-radar:return:v1") || "null");
        if (stored && Date.now() - stored.at < 3600000) {
          const destination = new URL(stored.path, location.href);
          if (destination.origin === location.origin && /\/(?:index|games|upcoming|released|saved|date|explore|growth|analysis)\.html$/.test(destination.pathname))
            $("gameBack").href = destination.pathname + destination.search;
        }
      }
      if (
        /\/(?:index|games|upcoming|released|saved|date|explore|growth|analysis)\.html$/.test(
          previous.pathname,
        )
      ) {
        $("gameBack").href =
          previous.pathname + previous.search + previous.hash;
      }
    } catch {
      /* Direct entry returns to the calendar. */
    }
  }
  // Small optional files: the page renders without them and fills in when they arrive.
  const readActivity = force => Promise.resolve(storage.readJSON?.('./data/activity.json', validActivity, { force }))
    .then(value => validActivity(value) ? value : null);
  async function loadConsoleDetail(force, active) {
    let catalog = null, preview = null, references = null, followers = null, nintendo = null, activity = null, sourcesDone = false, shown = false;
    let moved = false;
    const drawing = drawTogether(draw), present = drawing.ask;
    function draw() {
      if (!active() || moved) return;
      if (!nintendo) return;
      const data = D.datasets(catalog, preview, nintendo, references, followers);
      if (!data) return;
      const enriched = R.enrich(data, catalog, preview, references);
      const same = [...enriched.games, ...enriched.recent].filter(entry =>
        entry.igdbId === igdbId || entry.igdbIds?.includes(igdbId));
      const matches = same.filter(entry => !requestedDate || entry.date === requestedDate);
      const pick = list => list.find(entry => entry.date >= today) || list[0];
      const game = pick(matches) || pick(same);
      if (!game) return;
      const movedFrom = !matches.length && requestedDate ? requestedDate : '';
      // A console game with a Steam version has one page, the Steam link kept on
      // this release's day: both links then show the same Followers, news and dates.
      if (game.source !== 'nintendo' && game.appid && typeof location?.replace === 'function') {
        moved = true;
        location.replace(D.detailURL(game));
        return;
      }
      // Its Steam version can still arrive with the Steam catalog; wait for it.
      if (game.steamAppid && !sourcesDone) return;
      if (movedFrom) movedLink(window, D.detailURL(game));
      render(game, enriched, !sourcesDone, { activity, movedFrom });
      setCanonical(`./game-igdb-${igdbId}.html`, document, location?.href);
      shown = true;
    }
    try {
      await Promise.all([
        storage.loadNintendo({ force }).then(result => { nintendo = result; present(); }),
        storage.loadSources({ force }).then(result => {
          catalog = result.catalog; preview = result.preview; references = result.references || null;
          followers = result.followers || null; sourcesDone = true; present();
        }),
        readActivity(force).then(result => { activity = result; if (activity) present(); })
          .catch(() => { /* The news list is optional. */ }),
      ]);
      drawing.finish();
      if (!active() || moved) return;
      if (!shown) setStatus(nintendo ? "這款遊戲目前不在公開清單中" : "IGDB 主機遊戲資料暫時無法讀取",
        nintendo ? "可能已調整平台、發售日期或未達收錄條件；請返回月曆看看其他遊戲。" : "請稍後再試，或返回遊戲清單。", !nintendo);
    } catch (error) {
      console.error("Unable to display IGDB console profile", error);
      if (!active()) return;
      if (!shown) setStatus("IGDB 主機遊戲資訊暫時無法呈現", "請稍後再試，或返回遊戲清單。", true);
    }
  }
  let generation = 0;
  async function load(force = false) {
    const requested = ++generation;
    const active = () => !ctx.disposed && generation === requested;
    await loadRoute(force, active);
    if (active()) settle();
  }
  async function loadRoute(force, active) {
    updateSaveControls();
    setBackLink();
    if (twitchRoute && twitch) {
      if (!twitchId) {
        setStatus("找不到這款遊戲", "連結沒有有效的 Twitch 分類 ID，請返回 Twitch 頁重新選擇。");
        return;
      }
      // A Twitch game whose IGDB lists one Steam page has that Steam version's page
      // (2026-12-08, the owner's 34 Twitch games: 舊網址 game.html?twitch=… 轉到新頁),
      // and a listed game Twitch admitted has its own (2026-12-09, Beetleball); the list wins.
      const page = (load, pages) => Promise.resolve(load?.({ force }))
        .then(value => pages?.(value)?.get(twitchId) || null).catch(() => null);
      const [listed, referenced] = await Promise.all([page(storage.loadCatalog, D.twitchCatalogPages),
        page(storage.loadSteamReferences, D.twitchReferencePages)]);
      const moved = listed || referenced;
      if (!active()) return;
      if (moved && typeof location?.replace === 'function') {
        location.replace(moved);
        return;
      }
      try {
        const shown = await twitch.load(twitchId, { force, active });
        if (active() && shown) setCanonical(`./game.html?twitch=${twitchId}`, document, location?.href);
        if (active() && !shown) setStatus("這款遊戲目前沒有資料",
          "雷達沒有這款遊戲的 Twitch 紀錄或 IGDB 資料；請稍後再試，或返回 Twitch 頁看看其他遊戲。", true);
      } catch (error) {
        console.error("Unable to display Twitch-only profile", error);
        if (active()) setStatus("遊戲資訊暫時無法呈現", "請稍後再試，或返回 Twitch 頁。", true);
      }
      return;
    }
    if (nintendoRoute) {
      if (!igdbId || (requestedDate !== null && !D.validDate(requestedDate))) {
        setStatus("找不到這款遊戲", "連結沒有有效的 IGDB ID 或發售日期，請返回遊戲清單重新選擇。");
        return;
      }
      await loadConsoleDetail(force, active);
      return;
    }
    if (!appid || (requestedDate !== null && !D.validDate(requestedDate))) {
      setStatus("找不到這款遊戲", "連結沒有有效的 Steam AppID 或發售日期，請返回遊戲清單重新選擇。");
      return;
    }
    let rawGame = null, catalog = null, preview = null, references = null, followers = null, nintendo = null, growth = null, media = null, activity = null, store = null;
    let mediaDone = false;
    let catalogDone = false, nintendoDone = false, gameDone = false, shown = false;
    // A listed game Steam has since moved to a later day or window keeps its
    // page; the calendar and the lists leave it out until a day is listed.
    function delayedGame(official) {
      const delayed = D.normalizeDelayed?.(rawGame || official?.games?.find(row => Number(row.appid) === appid), today);
      if (!delayed) return null;
      // The same tags, genres and description as a listed game.
      const game = R.enrich({ games: [delayed], recent: [] }, official, preview, references).games[0];
      const steam = store?.release;
      if (steam && D.todayInTaipei(new Date(steam.at)) === game.delayed.to)
        game.delayed = { ...game.delayed, precision: steam.precision };
      return game;
    }
    let inputs = null, official = null, data = null;
    const drawing = drawTogether(draw), present = drawing.ask;
    function draw() {
      if (!active()) return;
      if (!rawGame && !catalog && !preview) return;
      // The whole list is worked out again only when one of its own files changed;
      // price, media, growth and news only redraw the page.
      const next = [catalog, rawGame, preview, nintendo, references, followers];
      if (!inputs || next.some((value, index) => value !== inputs[index])) {
        inputs = next;
        official = detailCatalog(catalog, rawGame, appid);
        data = R.enrich(D.datasets(official, preview, nintendo, references, followers), official, preview, references);
      }
      if (!data) return;
      const same = [...data.games, ...data.recent].filter(entry => entry.appid === appid);
      const matches = same.filter(entry => !requestedDate || entry.date === requestedDate);
      const pick = list => list.find(entry => entry.dateReleases?.some(row => row.platform === "Steam")) || list[0];
      // A Twitch game's Steam version (2026-12-08, the owner's 34 Twitch games): a page
      // of its own that no list shows, with its console versions without a calendar day.
      const twitchReference = () => {
        const row = (data.pageOnly || []).find(entry => entry.appid === appid);
        return row ? R.enrich({ games: [row], recent: [] }, official, preview, references).games[0] : null;
      };
      // The link's day first; then the game on its day now; then a game Steam delayed.
      const game = pick(matches) || pick(same) || delayedGame(official) || twitchReference();
      const movedFrom = !matches.length && requestedDate && game && !game.delayed ? requestedDate : '';
      if (!game) {
        // The late catalog may remove an initially displayed old direct record.
        // Published recent/console references still pass through datasets above.
        // A console game's Steam version only exists once the console list arrives.
        const referenced = references?.games?.some(row => Number(row?.appid) === appid);
        if (catalogDone && catalog && (nintendoDone || !referenced)) {
          shown = false;
          related.showMessage('目前沒有其他符合條件的遊戲。');
          setStatus('這款遊戲目前不在公開清單中',
            '可能已調整發售日期或未達收錄條件；你仍可返回月曆看看其他遊戲。');
        }
        return;
      }
      const record = official?.games?.find(row => Number(row.appid) === appid);
      const history = growth?.games?.find(row => row?.appid === appid)?.history;
      if (movedFrom) movedLink(window, D.detailURL(game));
      // A console version without a day joins the versions here only (pageVersions).
      render(withLatestFollowers(D.withPageVersions?.(game) ?? game, record, history, today), data, !catalogDone, {
        media, mediaDone, activity, store, record: rawGame || record, history: followerHistory(record, history),
        descriptionPending: !gameDone && awaitsDescription(catalog, appid), movedFrom,
      });
      // Every listed game has its own page (scripts/seo_games.mjs).
      setCanonical(rawGame || same.length || data.demoListed?.some(entry => entry.appid === appid) ? `./game-${appid}.html` : `./game.html?appid=${appid}`, document, location?.href);
      shown = true;
      if (catalogDone && !catalog && !preview) {
        $("recommendationSummary").textContent = "相似遊戲暫時無法讀取";
        related.showMessage("這款遊戲仍可正常查看，稍後重新整理再試。");
        $("recommendationBasis").textContent = "";
      }
    }
    try {
      // Independent requests: the hero does not wait for the whole catalog.
      await Promise.all([
        storage.loadGame(appid, { force }).then(record => { rawGame = record; })
          .finally(() => { gameDone = true; present(); }),
        storage.loadSources({ force }).then(result => {
          catalog = result.catalog; preview = result.preview; references = result.references || null;
          followers = result.followers || null; catalogDone = true; present();
        }),
        storage.loadNintendo({ force }).then(result => { nintendo = result; nintendoDone = true; present(); })
          .catch(() => { nintendoDone = true; present(); /* Optional platform data must not block the Steam profile. */ }),
        Promise.resolve(storage.readJSON?.('./data/growth.json',
          value => value?.version === 1 && Array.isArray(value.games), { force }))
          .then(result => { growth = result; present(); })
          .catch(() => { /* Retain the catalog measurement when history is unavailable. */ }),
        // A missing media file settles too: the Store capsule then stands in.
        Promise.resolve(storage.loadMedia?.(appid, { force }))
          .then(result => { media = steamMedia(result, appid); mediaDone = true; present(); })
          .catch(() => { mediaDone = true; present(); }),
        Promise.resolve(storage.loadStoreFacts?.({ force }))
          .then(result => { store = storeFacts(result, appid); if (store) present(); })
          .catch(() => { /* Price, rating and Steam Deck rows are optional. */ }),
        readActivity(force).then(result => { activity = result; if (activity) present(); })
          .catch(() => { /* The news list is optional. */ }),
      ]);
      drawing.finish();
      if (!active()) return;
      if (!shown) {
        if (!rawGame && !catalog && !preview)
          setStatus("遊戲資料暫時無法讀取", "請稍後再試，或返回遊戲清單。", true);
        else
          setStatus("這款遊戲目前不在公開清單中", "可能已調整發售日期或未達收錄條件；你仍可返回月曆看看其他遊戲。");
      }
    } catch (error) {
      console.error("Unable to display game profile", error);
      if (!active()) return;
      if (!shown) setStatus("遊戲資訊暫時無法呈現", "請稍後再試，或返回遊戲清單。", true);
    }
  }
  return { load, setStatus };
}

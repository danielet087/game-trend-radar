// 值得開嗎, the line under the title card: each region's conclusion and why for
// 我的台, in the words of the game's card on 開台選題 (2026-12-22, the owner's
// pick). The deploy worked it out (twitch/verdict-file.js); nothing is judged here.
import { followerDay } from '../../domain/followers.mjs';
import { LABELS, REGIONS, REGION_NAMES, fitText } from '../twitch/fit-words.js';
import { MY_CHANNEL_KEY, channelFields, channelNote, hasMyChannel, readMyChannel, saveMyChannel } from '../twitch/my-channel.js';
import { channelResult, validVerdict, verdictPath } from '../twitch/verdict-file.js';
import { doorMark, doorWords } from '../twitch/prerelease-words.js';
import { adviceOf } from '../twitch/verdict-words.js';
import { showOwn } from '../../shared/first-screen.js';

const validIndex = value => !!value && typeof value === 'object' && !!value.games && typeof value.games === 'object' && !Array.isArray(value.games);
const fold = value => typeof value === 'string' ? value.trim().toLocaleLowerCase('en') : '';

/**
 * A game's Twitch record { id, entry } in data/twitch_series/index.json, or null.
 * Steam games match through the archive's own Steam AppIDs. Console games have
 * no shared ID, so only an unambiguous exact name match counts (Twitch
 * categories take their names from IGDB).
 */
export function twitchEntry(game, index) {
  const rows = Object.entries(index?.games || {}).map(([id, entry]) => ({ id, entry }))
    .filter(({ id, entry }) => /^[1-9][0-9]{0,15}$/.test(id) && entry && typeof entry === 'object');
  if (game?.source !== 'nintendo') {
    if (!Number.isSafeInteger(game?.appid)) return null;
    const appid = String(game.appid);
    // A Twitch game's Steam version names its Twitch game (2026-12-08: the 34 Twitch games' pages),
    // and so does a listed game's Twitch admission (2026-12-09: Beetleball, added after Twitch
    // stopped tracking it, so the archive never learned its Steam AppID).
    const admitted = game.twitchAdmission?.twitch_game_id;
    const named = [...(Array.isArray(game.referenceTwitchIds) ? game.referenceTwitchIds : []),
      ...(admitted != null ? [String(admitted)] : [])];
    return rows.filter(({ id, entry }) => named.includes(id) ||
      (Array.isArray(entry.steam_appids) && entry.steam_appids.map(String).includes(appid)))
      .sort((a, b) => named.includes(b.id) - named.includes(a.id) ||
        (b.entry.peak_viewer_count || 0) - (a.entry.peak_viewer_count || 0))[0] || null;
  }
  const names = new Set([game.nameEn, game.name].map(fold).filter(Boolean));
  const found = rows.filter(({ entry }) => [entry.name, ...(Array.isArray(entry.aliases) ? entry.aliases : [])]
    .some(name => names.has(fold(name))));
  return found.length === 1 ? found[0] : null;
}

/** The day a game's hourly record stopped, or '' while it goes on. */
export const stoppedDay = entry => entry?.tracking_status === 'active' ? '' : followerDay(entry?.last_hour) || '';

/** Each region's { group, label, why } for a 我的台, as on the game's 開台選題 card. */
export function verdictLines(file, channel) {
  const { fit, slot, early } = channelResult(file, channel);
  return Object.fromEntries(REGIONS.map(region => {
    const [label] = fit[region], verdict = label === 'pre' ? file.pre?.[region] : null;
    return [region, verdict ? { group: verdict.pulse ? 'watch' : verdict.group, label: adviceOf(verdict), why: verdict.label || '' }
      : { group: label, label: LABELS[label], why: fitText(fit[region], { ahead: slot[region]?.ahead, early }) }];
  }));
}

export function createDetailVerdict(ctx) {
  const { $, node, document, window, storage, today, on } = ctx;
  // The deploy writes the Twitch game and the day its record stopped into the page with
  // its first screen (scripts/first_screens.mjs), '' for a game without one; an address
  // without them (game.html?…) finds them in the archive's index.
  const page = document.body.dataset;
  const given = page.twitchGame === undefined ? null : { id: page.twitchGame, stopped: page.twitchStopped || '' };
  let index, indexRequest = null, currentGame = null, found = given, file = null, requested = '', work = Promise.resolve();
  const selects = ['gameChannelViewers', 'gameChannelStart', 'gameChannelEnd'].map($), fields = channelFields(selects);

  function cells(lines) {
    return REGIONS.map(region => {
      const { group, label, why } = lines?.[region] || {}, cell = node('p', 'game-verdict-region');
      cell.dataset.region = region;
      cell.append(node('small', '', REGION_NAMES[region]));
      if (lines) {
        cell.dataset.group = group;
        cell.append(node('span', 'tw-verdict-chip', label), node('span', 'game-verdict-why', why));
      }
      return cell;
    });
  }

  // A game of 提前試玩: what can be streamed now, as on its card.
  function door() {
    if (!file.pre || !file.door) return [];
    const words = doorWords(file.door, today), line = node('p', 'game-verdict-door');
    line.append(doorMark(words, node), [words.stores, '還沒正式上市'].filter(Boolean).join('・'));
    return [line];
  }

  // Whose words these are: this visitor's 我的台, or the default one until it is set. It is changed in place, as
  // the file has the words for every one. A game of 提前試玩, or one without a conclusion, does not go by it.
  function drawChannel(channel) {
    const mine = hasMyChannel();
    $('gameChannel').hidden = Boolean(found.stopped || file === undefined || file?.pre);
    $('gameChannelText').textContent = channelNote(channel);
    $('gameChannelEdit').textContent = mine ? '改' : '設定';
  }

  function draw() {
    const box = $('gameVerdict'), body = $('gameVerdictBody'), channel = readMyChannel();
    box.hidden = !found?.id;
    if (box.hidden) { body.replaceChildren(); return; }
    $('gameVerdictLink').href = `./twitch-game.html?game=${found.id}`;
    fields.show(channel);
    if (found.stopped) {
      // Its file holds the last day's conclusion, which says nothing about now.
      const day = found.stopped.slice(0, 4) === today.slice(0, 4) ? found.stopped.slice(5) : found.stopped;
      body.replaceChildren(node('p', 'game-verdict-region is-note', `${day.replaceAll('-', '/')} 停止記錄，看不出現在的狀況`));
    } else if (file) { body.replaceChildren(...door(), ...cells(verdictLines(file, channel))); showOwn(); }
    else if (file === undefined) body.replaceChildren(node('p', 'game-verdict-region is-note', '結論暫時讀不到'));
    else if (body.children.length) return; // The words written in stay until the file is here.
    else body.replaceChildren(...cells(null));
    drawChannel(channel);
  }

  function read(force = false) {
    const id = found?.id;
    if (!id || found.stopped || (requested === id && !force)) return;
    if (requested !== id) file = null;
    requested = id;
    work = Promise.resolve(storage.readJSON?.(verdictPath(id), value => validVerdict(value, id), { force })).catch(() => null)
      .then(value => { if (ctx.disposed || requested !== id) return; file = validVerdict(value, id) ? value : file || undefined; draw(); });
  }

  function show(next) {
    found = next;
    page.twitchGame = next?.id || '';
    if (next?.stopped) page.twitchStopped = next.stopped; else delete page.twitchStopped;
    read();
    draw();
  }
  const match = () => {
    const row = twitchEntry(currentGame, index);
    show(row && { id: row.id, stopped: stoppedDay(row.entry) });
  };

  // 我的台 changed here, in another tab, or on 開台選題 before coming back here.
  const again = () => { if (file) draw(); };
  for (const select of selects) on(select, 'change', () => { saveMyChannel(fields.read()); again(); });
  on(window, 'storage', event => { if (event.key === MY_CHANNEL_KEY) again(); });
  on(window, 'pageshow', event => { if (event.persisted) again(); });

  return {
    /** Starts on the file the page names, beside the page's own files. */
    load(force = false) { read(force); },
    render(game) {
      currentGame = game;
      if (given) { draw(); return; }
      if (index) { match(); return; }
      indexRequest ||= Promise.resolve(storage.readJSON?.('./data/twitch_series/index.json', validIndex)).catch(() => null)
        .then(value => { index = validIndex(value) ? value : null; if (index && !ctx.disposed) match(); });
    },
    show,
    /** Resolves once the line has all it waits for. */
    async settled() { await indexRequest; await work; },
  };
}

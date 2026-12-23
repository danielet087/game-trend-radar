import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { drawTogether, openPlace, prepared, settle } from '../src/shared/first-screen.js';
import { beforePaint, withFirstScreen } from '../scripts/first_screens.mjs';
import { channelOf } from '../src/features/twitch/my-channel.js';

/** Frames and a document for one test, run by hand. */
function frames(t, hidden = false, dataset = {}) {
  const queue = [], before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document };
  globalThis.requestAnimationFrame = callback => queue.push(callback);
  globalThis.document = { hidden, documentElement: { dataset } };
  t.after(() => Object.assign(globalThis, before));
  return { queue, next: () => queue.splice(0).forEach(callback => callback()) };
}

test('files that land together draw once a frame', t => {
  const { queue, next } = frames(t);
  let draws = 0;
  const drawing = drawTogether(() => { draws++; });
  drawing.ask(); drawing.ask(); drawing.ask();
  assert.equal(draws, 0);
  assert.equal(queue.length, 1);
  next();
  assert.equal(draws, 1);
  drawing.ask();
  next();
  assert.equal(draws, 2);
});

test('the last files are drawn when all are in, not a frame later', t => {
  const { next } = frames(t);
  let draws = 0;
  const drawing = drawTogether(() => { draws++; });
  drawing.ask();
  drawing.finish();
  assert.equal(draws, 1);
  next(); // The frame already asked for has nothing left to draw.
  drawing.finish();
  assert.equal(draws, 1);
});

test('a drawing that fails is tried again with the next file, and its error is not lost', t => {
  const { next } = frames(t);
  let draws = 0, broken = true;
  const drawing = drawTogether(() => { draws++; if (broken) throw new Error('bad file'); });
  drawing.ask();
  assert.throws(next, /bad file/);
  drawing.ask();
  assert.throws(next, /bad file/);
  assert.equal(draws, 2);
  assert.throws(() => drawing.finish(), /bad file/); // Here the page can say so.
  broken = false;
  drawing.finish();
  drawing.finish();
  assert.equal(draws, 4);
});

test('a page in a background tab, or without frames, still draws', async t => {
  frames(t, true);
  let draws = 0;
  drawTogether(() => { draws++; }).ask();
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(draws, 1);
  delete globalThis.requestAnimationFrame;
  drawTogether(() => { draws++; }).ask();
  assert.equal(draws, 2);
});

test('a page that came with its first screen draws once, when every file is in', t => {
  const dataset = { firstScreen: '1' }, { queue } = frames(t, false, dataset);
  let draws = 0;
  const drawing = drawTogether(() => { draws++; });
  assert.equal(prepared(), true);
  drawing.ask(); drawing.ask();
  assert.equal(queue.length, 0);
  assert.equal(draws, 0);
  drawing.finish();
  assert.equal(draws, 1);
  settle();
  assert.equal(prepared(), false);
  assert.deepEqual(dataset, { firstScreen: '0', contentReady: '1' });
});

test('settling a plain page only says its content stands', t => {
  const dataset = {};
  frames(t, false, dataset);
  openPlace();
  settle();
  assert.deepEqual(dataset, { contentReady: '1' });
});

test('a place kept empty for the visitor opens when the page fills it in as it goes, or once its content stands', t => {
  const dataset = { firstScreen: 'off' };
  frames(t, false, dataset);
  openPlace();
  assert.deepEqual(dataset, { firstScreen: '0' });
  Object.assign(dataset, { firstScreen: '1', own: 'set channel', otherDay: '' });
  openPlace();
  assert.equal(prepared(), true);
  settle();
  assert.deepEqual(dataset, { firstScreen: '0', contentReady: '1' });
});

const page = `<!doctype html><html lang="zh-Hant-TW"><head><title>Game</title></head>
  <body data-page="game"><div id="siteHeader"></div><main class="shell" id="mainContent"><p>Loading</p></main><div id="siteFooter"></div></body></html>`;

test('the first screen goes into the page, and what surrounds it stays', () => {
  const html = withFirstScreen(page, { header: '<header>Bar $1</header>', footer: '<footer>Foot</footer>', main: "<h1>$& Game</h1>",
    data: { page: 'game', gameTheme: 'a"b<c' }, day: '2026-10-20' }, '/site/first.js');
  assert.match(html, /<html data-first-screen="1" data-first-day="2026-10-20" lang="zh-Hant-TW">/);
  assert.match(html, /<title>Game<\/title><link rel="expect" href="#siteFooter" blocking="render" \/><script src="\/site\/first.js"><\/script><\/head>/);
  assert.match(html, /<body data-page="game" data-game-theme="a&quot;b&lt;c">/);
  assert.match(html, /<div id="siteHeader"><header>Bar \$1<\/header><\/div><main class="shell" id="mainContent"><h1>\$& Game<\/h1><\/main>/);
  assert.match(html, /<div id="siteFooter"><footer>Foot<\/footer><\/div>/);
});

test('a page that shows something else for each address gets its bar and foot only', () => {
  const html = withFirstScreen(page, { header: '<header>Bar</header>', footer: '<footer>Foot</footer>' }, '/site/first.js');
  assert.match(html, /<header>Bar<\/header>/);
  assert.match(html, /<p>Loading<\/p>/);
  assert.doesNotMatch(html, /data-first-screen|first\.js/);
  assert.throws(() => withFirstScreen('<html></html>', { header: '', footer: '' }, ''), /no place/);
});

/** What the small script before the first paint leaves on <html>, for one address and one visitor. */
function visit(address, { dataset = { firstScreen: '1' }, saved = null, channel = null, settings = null, storage = true } = {}) {
  const url = new URL(address, 'https://example.test/game-trend-radar/'), style = {};
  const root = { dataset: { ...dataset }, style: { setProperty: (name, value) => { style[name] = value; } } };
  vm.runInNewContext(`(${beforePaint})(${JSON.stringify(JSON.stringify(channelOf()))})`, { document: { documentElement: root }, location: url, URLSearchParams, JSON, Math,
    localStorage: { getItem: key => {
      if (!storage) throw new Error('blocked');
      const value = key.includes('my-channel') ? channel : key.includes('settings') ? settings : saved;
      return value && JSON.stringify(value);
    } } });
  return { ...root.dataset, ...style };
}

test('the first screen steps aside where this visitor sees something else', () => {
  assert.deepEqual(visit('games.html'), { firstScreen: '1' });
  assert.deepEqual(visit('games.html', { saved: [1, 2] }), { firstScreen: '1' });
  assert.deepEqual(visit('games.html', { storage: false }), { firstScreen: '1' });
  assert.deepEqual(visit('games.html?q=star'), { firstScreen: 'off' });
  assert.deepEqual(visit('saved.html', { saved: [] }), { firstScreen: '1', '--saved-rows': 0 });
  assert.deepEqual(visit('saved.html', { saved: [1, 2, 3, 4, 5] }), { firstScreen: 'off', '--saved-rows': 2 });
  assert.deepEqual(visit('games.html?q=star', { dataset: {} }), {});
});

test('開台選題 and a game page keep back what is judged for a visitor with a 我的台 of their own, and do not ask for it', () => {
  const channel = { viewers: 100, start: 20, end: 24 }, game = { firstScreen: '1', firstDay: '2026-10-20' };
  assert.deepEqual(visit('stream-planning.html'), { firstScreen: '1' });
  assert.deepEqual(visit('stream-planning.html', { channel }), { firstScreen: '1', own: 'set channel' });
  // The default one kept on purpose: the page as it was written in, without the question.
  assert.deepEqual(visit('stream-planning.html', { channel: channelOf() }), { firstScreen: '1', own: 'set' });
  assert.deepEqual(visit('stream-planning.html?view=archive', { channel }), { firstScreen: 'off', own: 'set' });
  assert.deepEqual(visit('game-42.html', { channel, dataset: game }), { ...game, own: 'set channel' });
  assert.deepEqual(visit('game-42.html', { channel: channelOf(), dataset: game }), { ...game, own: 'set' });
  assert.deepEqual(visit('games.html', { channel }), { firstScreen: '1' });
});

test('開台選題 keeps its list back for a visitor who keeps one region, and still asks for 我的台', () => {
  const settings = { region: 'zh' }, channel = { viewers: 100, start: 20, end: 24 };
  assert.deepEqual(visit('stream-planning.html', { settings }), { firstScreen: '1', own: 'region' });
  assert.deepEqual(visit('stream-planning.html', { settings, channel }), { firstScreen: '1', own: 'set channel region' });
  assert.deepEqual(visit('stream-planning.html?q=star', { settings }), { firstScreen: 'off', own: 'region' });
  for (const drawn of [{ region: 'both' }, {}]) assert.deepEqual(visit('stream-planning.html', { settings: drawn }), { firstScreen: '1' });
  // A game page shows both regions whatever is kept.
  const game = { firstScreen: '1', firstDay: '2026-10-20' };
  assert.deepEqual(visit('game-42.html', { settings, dataset: game }), game);
});

test('the lists step aside for a visitor with a language or platforms of their own; the calendar is not drawn in', () => {
  for (const page of ['games.html', 'upcoming.html', 'released.html', 'explore.html']) {
    for (const settings of [{ language: 'tchinese' }, { platforms: ['PS5'] }]) assert.deepEqual(visit(page, { settings }), { firstScreen: 'off', own: 'terms' }, page);
    for (const settings of [{ language: '', platforms: [] }, { price: '500', region: 'zh' }]) assert.deepEqual(visit(page, { settings }), { firstScreen: '1' }, page);
  }
  const settings = { language: 'tchinese', platforms: ['PS5'] }, game = { firstScreen: '1', firstDay: '2026-10-20' };
  for (const page of ['index.html', '', 'growth.html', 'analysis.html']) assert.deepEqual(visit(page, { settings }), { firstScreen: '1' }, page);
  assert.deepEqual(visit('saved.html', { settings }), { firstScreen: '1', '--saved-rows': 0 });
  assert.deepEqual(visit('game-42.html', { settings, dataset: game }), game);
});

test('開台選題 keeps its list back for a visitor with 我的條件, and a place for the games nobody can tell of', () => {
  const own = settings => visit('stream-planning.html', { settings }).own;
  assert.equal(own({ language: 'tchinese' }), 'terms unsure');
  assert.equal(own({ price: '0', region: 'zh' }), 'region terms unsure');
  // The platforms of a followed game are known.
  assert.equal(own({ platforms: ['PS5'] }), 'terms');
  for (const none of [{ language: '', price: '', platforms: [] }, { unsure: true }, {}]) assert.equal(own(none), undefined);
});

test("another of a game's release days changes the day's box only", () => {
  const dataset = { firstScreen: '1', firstDay: '2026-10-20' };
  assert.deepEqual(visit('game-42.html', { dataset }), dataset);
  assert.deepEqual(visit('game-42.html?date=2026-10-20', { dataset }), dataset);
  assert.deepEqual(visit('game-42.html?date=2026-11-01', { dataset }), { ...dataset, otherDay: '' });
  assert.deepEqual(visit('game-42.html?date=2026-11-01', { dataset, channel: { viewers: 30, start: 20, end: 24 } }),
    { ...dataset, otherDay: '', own: 'set channel' });
});

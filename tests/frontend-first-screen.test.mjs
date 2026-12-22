import test from 'node:test';
import assert from 'node:assert/strict';
import { drawTogether } from '../src/shared/first-screen.js';

/** Frames and a document for one test, run by hand. */
function frames(t, hidden = false) {
  const queue = [], before = { requestAnimationFrame: globalThis.requestAnimationFrame, document: globalThis.document };
  globalThis.requestAnimationFrame = callback => queue.push(callback);
  globalThis.document = { hidden };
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

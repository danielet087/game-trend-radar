import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initSchedulerPage } from '../src/features/scheduler/index.js';

class Element extends EventTarget {
  value = ''; dataset = {}; attributes = new Map(); children = [];
  setAttribute(key,value) { this.attributes.set(key,String(value)); }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  remove() { this.removed = true; }
}
test('page controllers initialize once, release bindings, and ignore responses after destroy', async () => {
  const originals = {};
  const keys = ['window','document','location','history','fetch','localStorage','setInterval','clearInterval'];
  for (const key of keys) originals[key] = globalThis[key];
  const elements = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id,new Element()); return elements.get(id); };
  const document = new EventTarget();
  document.getElementById = get; document.querySelectorAll = () => []; document.querySelector = () => new Element();
  document.createElement = () => new Element(); document.createDocumentFragment = () => new Element();
  const window = new EventTarget(); window.localStorage = {getItem:() => '[]',setItem:() => {}};
  const intervals = new Set(); let id = 0;
  globalThis.window = window; globalThis.document = document;
  globalThis.location = {search:'',href:'https://example.com/game-trend-radar/scheduler.html'};
  globalThis.history = {replaceState() {}};
  globalThis.localStorage = window.localStorage;
  globalThis.fetch = async () => { throw new Error('offline'); };
  globalThis.setInterval = () => {const current = ++id;intervals.add(current);return current;};
  globalThis.clearInterval = current => { intervals.delete(current); };
  try {
    const scheduler = initSchedulerPage();
    assert.equal(initSchedulerPage(),scheduler); assert.equal(intervals.size,1);
    scheduler.destroy(); assert.equal(intervals.size,0);
    const another = initSchedulerPage(); assert.notEqual(another,scheduler);
    another.destroy(); assert.equal(intervals.size,0);
    await new Promise(resolve => setTimeout(resolve,10));
  } finally {
    for (const key of keys) {
      if (originals[key] === undefined) delete globalThis[key]; else globalThis[key] = originals[key];
    }
  }
});

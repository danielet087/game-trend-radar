import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerOf } from '../src/features/twitch/plan-terms.js';
import { platformsAmong, speaks } from '../src/shared/terms.js';

// 我的條件 on 開台選題 and the lists (2026-12-23): what a game answers when a language, a price or a platform is asked for.
const NONE = { language: '', price: '', platforms: [] };

test('a game answers yes, no, or what nobody lists of it', () => {
  const game = { languages: ['tchinese', 'chinese', 'english'], price: 448, platforms: ['PC', 'PS5'] };
  const ask = (asked, terms = game) => answerOf(terms, { ...NONE, ...asked });
  assert.equal(ask({}), 'yes');
  assert.deepEqual(['tchinese', 'chinese', 'schinese', 'japanese'].map(language => ask({ language })), ['yes', 'yes', 'no', 'no']);
  assert.deepEqual(['0', '200', '500', '1000'].map(price => ask({ price })), ['no', 'no', 'yes', 'yes']);
  // Up to a price has that price in it, and what is free.
  assert.deepEqual([500, 501, 0].map(price => ask({ price: '500' }, { price })), ['yes', 'no', 'yes']);
  assert.equal(ask({ price: '0' }, { price: 0 }), 'yes');
  // One of the platforms is enough.
  assert.deepEqual([['PS5'], ['NS2', 'PS5'], ['NS2', 'NS']].map(platforms => ask({ platforms })), ['yes', 'yes', 'no']);
  assert.equal(ask({ language: 'english', price: '500', platforms: ['PC'] }), 'yes');
  assert.equal(ask({ language: 'english', price: '200', platforms: ['PC'] }), 'no');
});

test('what nobody lists is no answer; a no to anything else stands', () => {
  const asked = { language: 'tchinese', price: '500', platforms: ['PS5'] };
  assert.deepEqual(answerOf(undefined, asked), ['語言', '價格', '平台']);
  assert.deepEqual(answerOf({ platforms: ['PS5'], languages: ['tchinese'] }, asked), ['價格']);
  assert.equal(answerOf({ platforms: ['PC'] }, asked), 'no');
  assert.equal(answerOf({ price: 990 }, asked), 'no');
  // No language of these, or on no platform of these, is known: a no.
  assert.equal(answerOf({ languages: [], price: 0, platforms: ['PS5'] }, asked), 'no');
  assert.equal(answerOf({ languages: ['tchinese'], price: 0, platforms: [] }, asked), 'no');
  assert.equal(answerOf({}, NONE), 'yes');
});

test('languages are read as the badges of a card are made, platforms as its chips', () => {
  const steam = { languages: { tchinese: true, schinese: false, english: true }, languageBadges: [{ status: 'traditional' }] };
  assert.deepEqual(['tchinese', 'chinese', 'schinese', 'english', 'japanese'].map(code => speaks(steam, code)), [true, true, false, true, false]);
  // Nintendo tells of Chinese without which: 有中文 only.
  const chinese = { languages: { chinese: true }, languageBadges: [{ status: 'chinese' }] };
  assert.deepEqual(['tchinese', 'chinese', 'schinese'].map(code => speaks(chinese, code)), [false, true, false]);
  // Two console versions, one with Traditional Chinese and one nobody tells of: the card says 繁中.
  const one = { languages: { tchinese: null, schinese: null }, languageBadges: [{ label: 'NS2 支援繁中', status: 'traditional' }, { label: 'PS5 語言支援待確認', status: 'unknown' }] };
  assert.deepEqual(['tchinese', 'chinese', 'schinese', 'english'].map(code => speaks(one, code)), [true, true, false, false]);
  assert.equal(speaks({ languageBadges: [{ status: 'simplified' }] }, 'schinese'), true);
  assert.equal(speaks({ languageBadges: [{ status: 'unknown' }] }, 'chinese'), false);
  assert.deepEqual(platformsAmong(['Steam', 'PS5', 'Xbox']), ['PC', 'PS5']);
  assert.deepEqual(platformsAmong(['PC', 'NS', 'NS2']), ['PC', 'NS2', 'NS']);
  assert.deepEqual(platformsAmong(['mobile']), []);
});

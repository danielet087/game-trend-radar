import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EARLY_SOON, buyText, earlyChip, earlyChipDetail, earlyDayChip, earlyDayDetail, earlyEditions, earlyHeroText, earlyPlay, earlySoon, earlyWindow,
  launchWord, openingWords, taipeiDate, taipeiDay, taipeiDayWeek, taipeiHour } from '../src/features/detail/store.js';
import { earlySentence } from '../src/features/detail/early-ticker.js';
import { gameEarlyPlay } from '../src/features/catalog/early-play.ts';

// Steam Advance Access on the cards, the game page and the page-top reminders
// (2026-11-30): 進擊的巨人３ 數位豪華版 opens 12/07 09:00 Taiwan time, three
// days before the 12/10 09:00 launch.
const startsAt = Date.parse('2026-12-07T01:00:00Z'), releaseAt = Date.parse('2026-12-10T01:00:00Z');
const access = { startsAt, editions: ['進擊的巨人３ 數位豪華版 with Pre-purchase Bonus'] };
const names = ['進擊的巨人３', 'Attack on Titan 3 / A.O.T. 3'];
const tonight = Date.parse('2026-11-30T21:00:00+08:00');

test('early play counts only while the launch is ahead and the edition opens before it', () => {
  const play = earlyPlay(access, releaseAt, names, tonight);
  assert.deepEqual(play, { startsAt, releaseAt, open: false, lead: '3 天', edition: '數位豪華版' });
  assert.equal(earlyPlay(access, releaseAt, names, startsAt).open, true);
  assert.equal(earlyPlay(access, releaseAt, names, releaseAt), null);
  assert.equal(earlyPlay({ ...access, startsAt: releaseAt }, releaseAt, names, tonight), null);
  assert.equal(earlyPlay(access, NaN, names, tonight), null);
  assert.equal(earlyPlay(null, releaseAt, names, tonight), null);
  // The calendar keeps the window after the launch.
  assert.deepEqual(earlyWindow(access, releaseAt, names), { startsAt, releaseAt, lead: '3 天', edition: '數位豪華版' });
  assert.equal(earlyWindow({ ...access, startsAt: releaseAt }, releaseAt, names), null);
  // Several editions once each, without the game's name; none named: ''.
  assert.equal(earlyEditions({ editions: ['FINAL FANTASY VII REVELATION Premium Edition', 'FINAL FANTASY VII REVELATION Premium Plus Edition',
    'FINAL FANTASY VII REVELATION Premium Edition'] }, ['FINAL FANTASY VII REVELATION']), 'Premium Edition 或 Premium Plus Edition');
  assert.equal(earlyEditions({ editions: ['Tomb Raider: Legacy of Atlantis - Deluxe Edition'] }, ['《古墓奇兵：亞特蘭提斯遺跡》', 'Tomb Raider: Legacy of Atlantis']), 'Deluxe Edition');
  assert.equal(earlyEditions({ editions: [] }, names), '');
});

test('the reminders group what opens within a week or is open now', () => {
  const play = earlyPlay(access, releaseAt, names, tonight);
  assert.equal(earlySoon(play, tonight), true);
  assert.equal(earlySoon(play, startsAt - EARLY_SOON), true);
  assert.equal(earlySoon(play, startsAt - EARLY_SOON - 60_000), false);
  assert.equal(earlySoon(earlyPlay(access, releaseAt, names, startsAt + 1), startsAt + 1), true);
  assert.equal(earlySoon(null, tonight), false);
});

test('the words on a card, under the game page date and in a reminder', () => {
  const ahead = earlyPlay(access, releaseAt, names, tonight), open = earlyPlay(access, releaseAt, names, startsAt + 1);
  assert.equal(taipeiDay(releaseAt), '12/10');
  assert.equal(earlyChip(ahead), '提前玩 12/07');
  assert.equal(earlyChip(open), '提前玩已開放');
  assert.equal(earlyChipDetail(ahead), '買 Steam 數位豪華版，12/07 09:00 起可以提前玩，比正式上市早 3 天；主機版沒有這項');
  assert.equal(earlyChipDetail(open), 'Steam 數位豪華版 已開放提前玩（12/07 09:00 起），比正式上市早 3 天；主機版沒有這項');
  assert.equal(earlyChipDetail({ ...ahead, edition: '' }), '買 Steam 高級版，12/07 09:00 起可以提前玩，比正式上市早 3 天；主機版沒有這項');
  assert.equal(earlyHeroText(ahead), '數位豪華版 12/7 09:00 起可提前玩（早 3 天）');
  assert.equal(earlyHeroText(open, 'Steam '), 'Steam 數位豪華版 已開放提前玩（12/7 09:00 起，早 3 天）');
  assert.equal(earlyHeroText({ ...ahead, edition: '', lead: '5 小時' }), '豪華版 12/7 09:00 起可提前玩（早 5 小時）');
  // The calendar's Steam version on the day its edition opens.
  assert.equal(earlyDayChip(ahead), '提前玩・12/10 上市');
  assert.equal(earlyDayDetail(ahead), '買 Steam 數位豪華版，12/07 09:00 起可以提前玩，比 12/10 正式上市早 3 天；主機版沒有這項');
});

test('a ticker line holds one date, named; once open, the launch', () => {
  // The owner, 11-30 22:43: with both dates on a line, which is the one to play on?
  const ahead = earlyPlay(access, releaseAt, names, tonight), open = earlyPlay(access, releaseAt, names, startsAt + 1);
  assert.equal(taipeiDate(startsAt), '2026-12-07');
  assert.equal(taipeiHour(startsAt), '09:00');
  assert.equal(taipeiDayWeek(startsAt), '12/07（一）');
  assert.equal(taipeiDayWeek(Date.parse('2027-01-19T18:00:00Z'), '2026'), '2027/01/20（三）');
  assert.equal(buyText('數位豪華版'), '買數位豪華版');
  assert.equal(buyText('Commander Edition'), '買 Commander Edition');
  assert.equal(buyText(''), '買高級版');
  assert.equal(launchWord('上市'), '正式上市');
  assert.equal(launchWord('開始搶先體驗'), '開始搶先體驗');
  assert.equal(earlySentence({ name: '進擊的巨人３', play: ahead, now: tonight }), '進擊的巨人３：買數位豪華版，12/07（一）09:00 起可以玩，比正式上市早 3 天');
  assert.equal(earlySentence({ name: '進擊的巨人３', play: open, now: startsAt + 1 }), '進擊的巨人３：買數位豪華版，現在就能玩，12/10（四）正式上市');
  assert.equal(earlySentence({ name: '進擊的巨人３', play: ahead, verb: '播', launch: '開始搶先體驗', extra: '還沒人播', now: tonight }),
    '進擊的巨人３：買數位豪華版，12/07（一）09:00 起可以播，比開始搶先體驗早 3 天・還沒人播');
  // A window next year carries its year.
  assert.equal(earlySentence({ name: '神鬼寓言', play: { ...ahead, startsAt: Date.parse('2027-02-18T16:00:00Z'), edition: 'Premium Edition', lead: '5 天' }, now: tonight }),
    '神鬼寓言：買 Premium Edition，2027/02/19（五）00:00 起可以玩，比正式上市早 5 天');
  // The list's pill counts Taiwan days.
  assert.equal(openingWords(startsAt, Date.parse('2026-12-07T08:00:00+08:00')), '今天開放');
  assert.equal(openingWords(startsAt, Date.parse('2026-12-06T23:59:00+08:00')), '明天開放');
  assert.equal(openingWords(startsAt, Date.parse('2026-12-01T12:00:00+08:00')), '6 天後開放');
});

test('a catalog card reads its Steam game in store_facts.json, by the catalog day first', () => {
  const D = { releaseCardNames: game => ({ name: game.name, nameEn: game.nameEn, edition: '' }) };
  const facts = { schema_version: 1, games: { 2916700: { checked_at: '2026-11-30T12:00:00Z',
    advance_access: { starts_at: '2026-12-07T01:00:00Z', editions: access.editions }, release: { at: '2026-12-10T02:00:00Z', display: 'date_full' } } } };
  const game = { appid: 2916700, name: '進擊的巨人３', nameEn: 'Attack on Titan 3 / A.O.T. 3', source: 'steam',
    releases: [{ platform: 'Steam', date: '2026-12-10', time_utc: '2026-12-10T01:00:00Z' }] };
  assert.deepEqual(gameEarlyPlay(facts, game, D, tonight), { startsAt, releaseAt, open: false, lead: '3 天', edition: '數位豪華版' });
  // No Steam row in the catalog: Steam's own time from the store facts.
  assert.equal(gameEarlyPlay(facts, { ...game, releases: [] }, D, tonight).releaseAt, Date.parse('2026-12-10T02:00:00Z'));
  assert.equal(gameEarlyPlay(facts, { ...game, appid: 1 }, D, tonight), null);
  assert.equal(gameEarlyPlay(facts, { ...game, source: 'nintendo' }, D, tonight), null);
  assert.equal(gameEarlyPlay(null, game, D, tonight), null);
  assert.equal(gameEarlyPlay(facts, game, D, releaseAt), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createSSRApp } from 'vue';
import { renderToString } from '@vue/server-renderer';
import { readFileSync } from 'node:fs';
import { RadarData as D } from '../src/domain/index.mjs';
import { RadarDiscovery as R } from '../src/features/discovery/index.js';
import { FilterState, PAGE_SIZE } from '../src/features/catalog/filter-state.ts';
import { cardDate, otherMonths, selectCatalog } from '../src/features/catalog/selectors.ts';
import { GameCard } from '../src/features/catalog/GameCard.ts';
import { normalizeCatalog, catalogEntity, catalogCardDate } from '../src/features/catalog/boundary.ts';
import { artShape } from '../src/shared/artwork.js';
import { earlyEvents } from '../src/features/catalog/early-play.ts';
import { demoEvents, isDemoEvent } from '../src/features/catalog/demo.ts';

const TODAY = '2026-10-08';
function filters(mode = 'all', search = '') {
  const result = new FilterState(mode, TODAY, D, R, new URLSearchParams(search));
  result.configure({minimum:['0','5000','10000'],sort:['date','followers','name','newest'],period:['','future','past'],language:['','tchinese','schinese']});
  result.restore(new URLSearchParams(search));
  return result;
}
const raw = (overrides = {}) => ({appid:42,name:'Example',display_name:'遊戲範例',followers:6000,
  release_start:'2026-10-10',language_support:{tchinese:true,schinese:true},...overrides});
const native = (overrides = {}) => ({schema_version:1,games:[{id:'igdb:99',igdb_id:99,name_en:'Example',name_zh_tw:'遊戲範例',hypes:40,
  sexual_content_screened:true,platform_data_complete:true,platforms:[{id:167,code:'PS5'}],known_platforms:[{id:167,code:'PS5'},{id:6,name:'PC'}],
  releases:[{date:'2026-10-18',platform:'PS5',precision:'day',source:'IGDB',date_basis:'igdb_calendar_day',time_zone:'Asia/Taipei',
    timezone_status:'date_only',source_date:'2026-10-18',region:'worldwide',source_region:'worldwide',taiwan_release_confirmed:false}],
  websites:[{url:'https://store.steampowered.com/app/42/'}],url:'https://www.igdb.com/games/example',...overrides}]});
function dataset(...games) { return D.datasets({games}, null, null); }

test('FilterState validates restored controls and retains query aliases, repeated tags, and unrelated params', () => {
  const f=filters('explore','q= 火焰 &min=unknown&sort=unknown&tag=RPG&tag=Action&exclude=Horror&match=any&language=tchinese&appid=42');
  assert.equal(f.state.minimum,'0'); assert.equal(f.state.sort,'date');
  assert.deepEqual(f.state.tags.include,['RPG','Action']); assert.deepEqual(f.state.tags.exclude,['Horror']);
  f.state.term='火焰'; f.state.minimum='5000'; f.state.sort='followers';
  const url=f.url('https://radar.test/game-trend-radar/explore.html?appid=42&tag=Old');
  assert.equal(url.searchParams.get('appid'),'42');
  assert.deepEqual(url.searchParams.getAll('tag'),['RPG','Action']);
  assert.equal(url.searchParams.get('min'),'5000'); assert.equal(url.searchParams.get('q'),'火焰');
  assert.equal(url.searchParams.get('match'),'any');
  f.reset(); assert.equal(f.active,false); assert.equal(f.state.sort,'followers');
});

test('filter selectors use state without a DOM and find Taiwanese, original simplified, aliases, tags, and IDs', () => {
  const data=R.enrich(dataset(raw()), {games:[{...raw(),tags:['RPG']}]},null);
  for (const game of [...data.games,...data.recent]) { game.nameOriginalCn='游戏范例'; game.nameSearchAliases=['別稱']; }
  for (const term of ['遊戲範例','Example','游戏范例','別稱','角色扮演','42']) {
    const f=filters(); f.state.term=term;
    assert.equal(selectCatalog(data,f,D,R,new Set()).items.length,1,term);
  }
  const f=filters(); f.state.term='不存在';
  assert.equal(selectCatalog(data,f,D,R,new Set()).items.length,0);
});

test('one combined game remains distinct calendar events and summary date uses earliest platform release', () => {
  const data=D.datasets({games:[raw()]},null,native());
  const all=selectCatalog(data,filters(),D,R,new Set());
  assert.equal(all.items.length,1); assert.equal(all.events.length,2);
  assert.equal(cardDate(all.items[0],D),'2026-10-10');
  const home=selectCatalog(data,filters('home','month=2026-10'),D,R,new Set());
  assert.equal(home.items.length,2);
  const day=selectCatalog(data,filters('date','date=2026-10-18'),D,R,new Set());
  assert.equal(day.items.length,1); assert.equal(cardDate(day.items[0],D,true),'2026-10-18');
  assert.deepEqual(day.items[0].releasePlatforms,['PS5']);
});

test('Steam followers filter never treats IGDB hypes as followers and unknown languages do not count as supported', () => {
  const n=native({websites:[],name_en:'Other',name_zh_tw:'另一款',hypes:100000});
  const data=D.datasets({games:[raw()]},null,n);
  const f=filters();
  assert.equal(selectCatalog(data,f,D,R,new Set()).items.length,2);
  f.state.minimum='5000'; assert.equal(selectCatalog(data,f,D,R,new Set()).items.length,1);
  f.state.minimum='0'; f.state.language='tchinese'; assert.equal(selectCatalog(data,f,D,R,new Set()).items.length,1);
});

test('alias collections, past/future, invalid dates and sorting preserve catalog scope', () => {
  const data=D.datasets({games:[raw(),raw({appid:43,name:'Second',release_start:'2026-10-09',followers:12000}),
    raw({appid:44,name:'Released',release_start:'2026-10-01'})]},null,native());
  const f=filters(); f.state.savedOnly=true;
  assert.equal(selectCatalog(data,f,D,R,new Set(['igdb:99'])).items[0].appid,42);
  f.state.savedOnly=false; f.state.period='past'; assert.deepEqual(selectCatalog(data,f,D,R,new Set()).items.map(g=>g.appid),[44]);
  f.state.period='future'; f.state.sort='followers'; assert.equal(selectCatalog(data,f,D,R,new Set()).items[0].appid,43);
  assert.equal(filters('date','date=2026-02-30').state.date,null);
  assert.equal(selectCatalog(data,filters('date','date=2026-02-30'),D,R,new Set()).items.length,0);
  assert.equal(PAGE_SIZE,36);
});

/** TAG 探索 with its switch's three buttons. */
function explorer(search = '') {
  const result = new FilterState('explore', TODAY, D, R, new URLSearchParams(search));
  result.configure({minimum:['0','5000'],sort:['date','followers','name'],period:['future','past','all'],language:['','tchinese']});
  result.restore(new URLSearchParams(search));
  return result;
}

test('TAG 探索 opens on what is still to come; its switch is in the address, is no filter, and outlives 清除篩選', () => {
  const at=search=>explorer(search).url('https://radar.test/explore.html?period=old').searchParams.get('period');
  assert.equal(new FilterState('explore',TODAY,D,R).state.period,'future');
  assert.equal(new FilterState('all',TODAY,D,R).state.period,'');
  assert.deepEqual(['','period=past','period=all','period=future','period=never'].map(at),[null,'past','all',null,null]);
  const f=explorer('period=past');
  assert.equal(f.active,false);
  f.state.tags.include=['RPG']; assert.equal(f.active,true);
  f.reset(); assert.equal(f.state.period,'past'); assert.deepEqual(f.state.tags.include,[]);
  const all=filters('all','period=past');
  assert.equal(all.url('https://radar.test/games.html').searchParams.get('period'),'past');
  all.reset(); assert.equal(all.state.period,'');
});

test('TAG 探索 lists the games to come, those that are out or all, and says how many each has', () => {
  const rows=[raw({appid:1,name:'Next',release_start:'2026-10-20'}),raw({appid:2,name:'Today',release_start:TODAY}),
    raw({appid:3,name:'Yesterday',release_start:'2026-10-07'}),raw({appid:4,name:'Last month',release_start:'2026-09-10'}),
    raw({appid:5,name:'Other',release_start:'2026-09-20'}),raw({appid:42,release_start:'2026-10-01'})];
  const tags=appid=>appid===5?['Puzzle']:['Horror'];
  // 42 is out on Steam and comes to PS5 on 10/18: its card says it is out, and it is counted once.
  // 6 is only among the preview's recent games, which are part of the site too.
  const recent={...raw({appid:6,name:'Recent only',release_start:'2026-10-02'}),tags:['Horror']};
  const data=R.enrich(D.datasets({games:rows},null,native()),{games:rows.map(row=>({...row,tags:tags(row.appid)}))},null);
  data.recent.push({...R.enrich(D.datasets({games:[recent]},null),{games:[recent]},null).games[0],recent:true});
  const pick=search=>selectCatalog(data,explorer(search),D,R,new Set()), ids=result=>result.items.map(game=>game.appid);
  assert.deepEqual(ids(pick('')),[2,1]);
  assert.deepEqual(ids(pick('period=past')),[3,6,42,5,4]);
  // From today both ways: the next ones first, then those that came, the latest first.
  assert.deepEqual(ids(pick('period=all')),[2,1,3,6,42,5,4]);
  for (const period of ['future','past','all']) {
    const page=pick(`tag=Horror&period=${period}`);
    assert.deepEqual(page.periods,{future:2,past:4,all:6},period);
    assert.equal(page.items.length,page.periods[period],period);
    // Before the filters: the games of that side, which the TAGs' numbers count.
    const counts=Object.fromEntries(R.catalog(page.source).map(entry=>[entry.tag,entry.count]));
    assert.deepEqual(counts,{future:{Horror:2},past:{Horror:4,Puzzle:1},all:{Horror:6,Puzzle:1}}[period]);
  }
  // The other filters count on the switch too; the other sorts take no side.
  assert.deepEqual(pick('q=遊戲範例&tag=Puzzle').periods,{future:0,past:1,all:1});
  assert.equal(pick('period=all&sort=name').items.length,7);
  assert.equal(selectCatalog(data,filters('all'),D,R,new Set()).periods,undefined);
});

test("the calendar's search counts the other months' games: once each, none that this month has, from today both ways", () => {
  const game=(appid,date,identityKey=`game:${appid}`)=>({appid,identityKey,date});
  const october=[game(2,TODAY),game(3,'2026-10-20')];
  const every=[game(1,'2026-09-03'),...october,game(4,'2026-09-28'),game(5,'2027-03-05'),game(5,'2027-01-28'),game(6,'2026-12-01'),game(7,'2026-09-01','game:3')];
  assert.deepEqual(otherMonths(every,october,TODAY).map(row=>[row.appid,row.date]),
    [[6,'2026-12-01'],[5,'2027-01-28'],[4,'2026-09-28'],[1,'2026-09-03']]);
  assert.deepEqual(otherMonths(every,every,TODAY),[]);
  // Asked for no month, the calendar's own rules give the matches of every month.
  const rows=[raw({appid:1,name:'Alpha',release_start:'2026-10-20'}),raw({appid:2,name:'Alpha Two',release_start:'2026-12-20'}),
    raw({appid:3,name:'Beta',release_start:'2026-12-21'}),raw({appid:4,name:'Alpha Zero',release_start:'2026-09-20'})];
  const data=D.datasets({games:rows},null), pick=month=>selectCatalog(data,filters('home','month=2026-10&q=alpha'),D,R,new Set(),null,month).items;
  assert.deepEqual(pick(undefined).map(row=>row.appid),[1]);
  assert.deepEqual(otherMonths(pick(''),pick(undefined),TODAY).map(row=>row.appid),[2,4]);
});

test('a TAG finds a collection by the TAGs on its card, as the numbers count it', () => {
  const versions=[{appid:7,identityKey:'collection:1',date:'2026-10-20',name:'First',tags:['RPG'],releases:[]},
    {appid:8,identityKey:'collection:1',date:'2026-10-21',name:'Second',tags:['RPG','Hack and Slash'],releases:[]}];
  const pick=search=>selectCatalog({games:versions,recent:[]},explorer(search),D,R,new Set());
  assert.equal(pick('tag=RPG').items.length,1);
  assert.equal(pick('tag=Hack+and+Slash').items.length,0);
  assert.deepEqual(R.catalog(pick('').source).map(entry=>[entry.tag,entry.count]),[['RPG',1]]);
  // One already out on another platform goes by the day its card shows, not by its next version's.
  const next={appid:9,identityKey:'game:9',date:'2026-10-20',name:'Later on Steam',tags:['RPG'],
    releases:[{platform:'PS5',precision:'day',date:'2026-09-01'},{platform:'Steam',precision:'day',date:'2026-10-20'}]};
  assert.deepEqual(selectCatalog({games:[...versions,next],recent:[]},explorer('period=past'),D,R,new Set()).items.map(game=>game.appid),[9]);
});

test('the latest official count replaces an older catalog count on cards, sorting and the followers metric only', async () => {
  const checked='2026-10-08T01:00:00Z', latest='2026-10-08T04:00:00Z';
  const rows=[raw({follower_checked_at:checked}),
    raw({appid:43,name:'Second',release_start:'2026-10-09',followers:12000,follower_checked_at:checked}),
    raw({appid:44,name:'Third',release_start:'2026-10-11',followers:7000,follower_checked_at:'2026-10-08T05:00:00Z'})];
  const followers={schema_version:1,as_of:latest,games:{
    '42':[13000,latest],
    // Newer and below 5,000: shown, and the game stays listed because the catalog admitted it.
    '43':[4800,latest],
    // Older than the catalog's own measurement: ignored.
    '44':[9000,latest],
    '45':[1,latest], x:[1,latest], '46':[-1,latest], '47':[5,'yesterday'], '48':{followers:5}}};
  const original=structuredClone(rows);
  const data=D.datasets({games:rows},null,null,null,followers);
  const byId=new Map(data.games.map(game=>[game.appid,game]));
  assert.deepEqual([...byId.keys()].sort(),[42,43,44]);
  assert.deepEqual([42,43,44].map(id=>[byId.get(id).followers,byId.get(id).followersCheckedAt]),
    [[13000,latest],[4800,latest],[7000,'2026-10-08T05:00:00Z']]);
  assert.deepEqual(rows,original,'published rows stay unchanged');
  const f=filters(); f.state.sort='followers';
  assert.deepEqual(selectCatalog(data,f,D,R,new Set()).items.map(g=>g.appid),[42,44,43]);
  assert.match(await renderCard(D.cardGames(data.games).find(game=>game.appid===42)),/13,000<small>人<i>關注<\/i><\/small>/);
  const {model}=normalizeCatalog({official:{games:rows},preview:null,native:null,references:null,followers},'all',R);
  const metric=model.entities.get('steam:42').metrics.find(item=>item.kind==='followers');
  assert.equal(metric.value,13000); assert.equal(metric.provenance.checkedAt,latest);
  // No file, or an unknown version of it: the catalog counts as before.
  for (const other of [null,{schema_version:2,games:followers.games},{schema_version:1,games:[]}])
    assert.equal(D.datasets({games:rows},null,null,null,other).games.find(g=>g.appid===42).followers,6000);
});

async function renderCard(game, options = {}, mode = 'all', model = null, earlyPlay = undefined) {
  return renderToString(createSSRApp(GameCard,{game,options,environment:{domain:D,discovery:R,mode,today:TODAY,
    model:()=>model,tags:()=>({include:[],exclude:[],match:'all'}),isSaved:()=>false,subscribeSaved:()=>()=>{},artwork:{load(){}},earlyPlay}}));
}
test('Vue card names every known platform, and keeps accessibility, title metadata, and separate measured metrics', async () => {
  const data=D.datasets({games:[raw()]},null,native());
  const html=await renderCard(D.cardGames(data.games)[0]);
  assert.match(html,/class="game-card"[^>]*data-appid="42"/);
  // The card's day is Steam's: Steam filled, PS5 kept but faded with its day (2026-11-30).
  assert.match(html,/<span class="platform-chip is-steam is-released">Steam<\/span><span class="platform-rest"><span class="platform-chip is-playstation is-elsewhere" title="還沒上市：PS5 10\/18 發售">PS5<\/span>/);
  assert.match(html,/class="card-platforms" title="本次發售：Steam。已確認平台：PC（Steam）／PS5。[^"]*之後可能增加[^"]*其他平台：PS5 10\/18 發售。" aria-label="平台：Steam、PS5；本次發售：Steam；其他平台：PS5 10\/18 發售"/);
  assert.match(html,/class="card-title" title="遊戲範例"/);
  assert.match(html,/class="card-english" title="Example"/);
  assert.match(html,/6,000<small>人<i>關注<\/i><\/small>/);
  // One number a card (2026-12-22): the hypes are on the game page.
  assert.equal((html.match(/class="card-followers"/g)||[]).length,1);
  assert.equal((html.match(/<time /g)||[]).length,1);
  assert.match(html,/datetime="2026-10-10"/);
  // The summary date is the Steam day; the later PS5 day is named apart, as a worldwide IGDB day.
  assert.match(html,/>Steam 版 2 天後登場<\/span>/);
  // The later PS5 day is named only on hover (2026-12-01): its chip and the platform row.
  assert.doesNotMatch(html,/card-release-platform/);
  assert.match(html,/title="還沒上市：PS5 10\/18 發售">PS5<\/span>/);
  assert.doesNotMatch(html,/class="card-release-basis"/);
  assert.match(html,/aria-label="收藏 遊戲範例" aria-pressed="false"/);
  assert.match(html,/class="card-detail-link" tabindex="-1" href="\.\/game-42\.html\?date=/);
});

test('Vue event card honors the selected platform date and multiplayer language evidence', async () => {
  const data=D.datasets({games:[raw({categories:[{id:2}],categories_source:'Steam Store appdetails cc=TW categories',categories_checked_at:'2026-10-08T09:00:00Z'})]},
    null,native({multiplayer_modes:[{platform:{id:167},onlinemax:4}]}));
  const early=data.games.find(game=>game.date==='2026-10-10'),late=data.games.find(game=>game.date==='2026-10-18');
  const steam=await renderCard(early,{event:true},'date'), ps5=await renderCard(late,{event:true},'date');
  assert.doesNotMatch(steam,/class="card-multiplayer"/);
  assert.match(ps5,/class="card-multiplayer"/); assert.match(ps5,/多人遊戲；PS5/);
  // No store gives this version a time: the day alone, 約 N 天後, and where the day comes from on
  // hover (2026-12-22); the Steam day stays separate.
  assert.doesNotMatch(ps5,/<time |12:00/);
  assert.match(ps5,/<span class="countdown" title="PS5 版發售日（IGDB 的美國日期 2026\/10\/18，商店還沒公布開賣時間）">PS5 版 約 10 天後登場<\/span>/);
  assert.match(ps5,/>PS5 版 約 10 天後<\/span>/); assert.doesNotMatch(steam,/約/); assert.doesNotMatch(ps5,/class="card-release-basis"/);
  // Another region's IGDB day still says whose day it is, without a time.
  const europe=D.datasets({games:[raw()]},null,native({releases:[{...native().games[0].releases[0],region:'europe',source_region:'europe'}]}))
    .games.find(game=>game.date==='2026-10-18');
  const european=await renderCard(europe,{event:true},'date');
  assert.doesNotMatch(european,/<time /); assert.match(european,/class="card-release-basis"[^>]*>歐洲時間<\/span>/);
  assert.match(ps5,/aria-label="平台：Steam、PS5；本次發售：PS5；其他平台：Steam 10\/10 發售"/);
  assert.match(steam,/>Steam 版 2 天後登場<\/span>/); assert.doesNotMatch(steam,/class="card-release-basis"/);
  assert.match(steam,/aria-label="平台：Steam、PS5；本次發售：Steam；其他平台：PS5 10\/18 發售"/);
  assert.match(ps5,/<span class="platform-chip is-playstation is-released">PS5<\/span><span class="platform-rest"><span class="platform-chip is-steam is-elsewhere" title="還沒上市：Steam 10\/10 發售">Steam<\/span>/);
  assert.match(steam,/<span class="platform-chip is-steam is-released">Steam<\/span><span class="platform-rest"><span class="platform-chip is-playstation is-elsewhere" title="還沒上市：PS5 10\/18 發售">PS5<\/span>/);
  assert.doesNotMatch(ps5,/繁中/);
});

// 2026-11-30 evening, the owner's ask: the Steam version of a game whose
// edition plays early sits on that day in 月曆, its list and 每日發售; the
// consoles keep their own day. 豪華版 opens 10/09 09:00, Steam launches 10/10 09:00.
const EARLY_FACTS = {schema_version:1,games:{42:{checked_at:'2026-10-08T00:00:00Z',
  advance_access:{starts_at:'2026-10-09T01:00:00Z',editions:['遊戲範例 豪華版']}}}};
test('the calendar puts a Steam version on the day its edition opens, and the consoles keep their day', async () => {
  const data=D.datasets({games:[raw({release_time_utc:'2026-10-10T01:00:00Z'})]},null,native());
  const shift=games=>earlyEvents(games,EARLY_FACTS,D,TODAY), shifted=shift(data.games);
  // The link still opens the game page on the listed day.
  assert.deepEqual(shifted.map(g=>[g.date,g.releasePlatforms,g.early?.from??null,D.detailURL(g)]),
    [['2026-10-09',['Steam'],'2026-10-10','./game-42.html?date=2026-10-10'],['2026-10-18',['PS5'],null,'./game-42.html?date=2026-10-18']]);
  // A day the Steam version shared with PS5 splits; PS5 stays.
  const together=D.datasets({games:[raw({release_time_utc:'2026-10-10T01:00:00Z'})]},null,
    native({releases:[{...native().games[0].releases[0],date:'2026-10-10',source_date:'2026-10-10'}]}));
  assert.deepEqual(together.games.map(g=>[g.date,g.releasePlatforms]),[['2026-10-10',['Steam','PS5']]]);
  assert.deepEqual(shift(together.games).map(g=>[g.date,g.releasePlatforms,!!g.early]),[['2026-10-09',['Steam'],true],['2026-10-10',['PS5'],false]]);
  // On its launch day it is back there as any release (2026-12-06 20:30, the owner: 「正式出了以後
  // 提前玩 跟 DEMO 幫我從月曆上拿掉」); the day before it is still moved.
  assert.deepEqual(earlyEvents(data.games,EARLY_FACTS,D,'2026-10-09').map(g=>[g.date,!!g.early]),[['2026-10-09',true],['2026-10-18',false]]);
  assert.deepEqual(earlyEvents(data.games,EARLY_FACTS,D,'2026-10-10').map(g=>[g.date,g.releasePlatforms,!!g.early]),
    [['2026-10-10',['Steam'],false],['2026-10-18',['PS5'],false]]);
  // Nothing moves without the store file or for an edition opening on the launch day.
  assert.equal(earlyEvents(data.games,null,D,TODAY),data.games);
  const sameDay={schema_version:1,games:{42:{...EARLY_FACTS.games[42],advance_access:{starts_at:'2026-10-10T00:00:00Z',editions:[]}}}};
  assert.deepEqual(earlyEvents(data.games,sameDay,D,TODAY).map(g=>g.date),['2026-10-10','2026-10-18']);
  // 每日發售 picks by the moved day; 月曆 has it there once.
  const day=date=>filters('date',`date=${date}`);
  assert.deepEqual(selectCatalog(data,day('2026-10-09'),D,R,new Set(),shift).items.map(g=>[g.date,g.releasePlatforms]),[['2026-10-09',['Steam']]]);
  assert.deepEqual(selectCatalog(data,day('2026-10-10'),D,R,new Set(),shift).items,[]);
  assert.deepEqual(selectCatalog(data,filters('home','month=2026-10'),D,R,new Set(),shift).events.map(g=>g.date),['2026-10-09','2026-10-18']);
  // The card holds its one date (the owner, 12-01): 提前玩 before the hour it
  // opens, how early under it, and PS5 kept but faded. No launch day.
  const card=await renderCard(shifted[0],{event:true},'date');
  const detail='買 Steam 豪華版，這天 09:00 起就能玩，比正式上市早 1 天';
  assert.match(card,new RegExp(`<span class="card-early-tag" title="${detail}">提前玩</span><time datetime="2026-10-09T01:00:00.000Z" title="Steam 提前玩開始（台灣時間 09:00）">09:00</time>`));
  assert.match(card,/<span class="countdown">Steam 版 1 天後提前玩<\/span>/);
  assert.match(card,new RegExp(`<span class="card-early-lead" title="${detail}">比正式上市早 1 天</span>`));
  assert.doesNotMatch(card,/class="card-early"|10\/10/);
  assert.match(card,/<span class="platform-chip is-steam is-released">Steam<\/span><span class="platform-rest"><span class="platform-chip is-playstation is-elsewhere" title="還沒上市：PS5 10\/18 發售">PS5<\/span>/);
});

// 2026-12-05, the owner: 進擊的巨人３ was two cards on 12/07, Steam's edition at 09:00
// and the PS5 one at 00:00. Stores opening the same day are one event there.
const PS5_EARLY = (startsAt, releaseAt = '2026-10-09T16:00:00Z') => ({PS5:{edition:'數位豪華版',title:'遊戲範例 數位豪華版',
  url:'https://store.playstation.com/zh-hant-tw/product/JP0000-PPSA00000_00-EXAMPLEDELUXE000',starts_at:startsAt,
  release_time_utc:releaseAt,source:'PlayStation Store 台灣',checked_at:'2026-10-08T00:00:00Z'}});
test('stores whose editions open the same day are one event there, at the earliest hour', async () => {
  const day=native().games[0].releases[0];
  const both=startsAt=>D.datasets({games:[raw({release_time_utc:'2026-10-10T01:00:00Z'})]},null,
    native({releases:[{...day,date:'2026-10-10',source_date:'2026-10-10'}],platform_early_access:PS5_EARLY(startsAt)}));
  // Steam 10/09 09:00 and PS5 10/09 00:00: one event on 10/09, both stores, PS5's hour first.
  const [moved,...rest]=earlyEvents(both('2026-10-08T16:00:00Z').games,EARLY_FACTS,D,TODAY);
  assert.equal(rest.length,0);
  assert.deepEqual([moved.date,moved.releasePlatforms,moved.early.from,moved.early.platform,moved.early.stores.map(s=>s.platform)],
    ['2026-10-09',['Steam','PS5'],'2026-10-10','PS5',['PS5','Steam']]);
  assert.equal(moved.early.startsAt,Date.parse('2026-10-08T16:00:00Z'));
  assert.deepEqual(selectCatalog(both('2026-10-08T16:00:00Z'),filters('date','date=2026-10-09'),D,R,new Set(),
    games=>earlyEvents(games,EARLY_FACTS,D,TODAY)).items.length,1);
  const card=await renderCard(moved,{event:true},'date');
  const detail='買 PS5 數位豪華版，這天 00:00 起就能玩，比正式上市早 1 天；買 Steam 豪華版，這天 09:00 起就能玩，比正式上市早 1 天';
  assert.match(card,new RegExp(`<span class="card-early-tag" title="${detail}">提前玩</span><time datetime="2026-10-08T16:00:00.000Z" title="提前玩開始（台灣時間 PS5 00:00、Steam 09:00）">00:00</time>`));
  assert.match(card,/<span class="platform-chip is-steam is-released">Steam<\/span><span class="platform-rest may-shrink"><span class="platform-chip is-playstation is-released">PS5<\/span>/);
  // On different days each store keeps its own day.
  const apart=earlyEvents(both('2026-10-07T16:00:00Z').games,EARLY_FACTS,D,TODAY);
  assert.deepEqual(apart.map(g=>[g.date,g.releasePlatforms,g.early?.stores??null]),[['2026-10-09',['Steam'],null],['2026-10-08',['PS5'],null]]);
});

// 2026-12-04, the owner's ask: a Steam game whose demo is out also sits on
// the day the demo went up in 月曆, its list and 每日發售; the launch keeps its
// day. The demo went up 10/02 09:00; Steam launches 10/10 09:00, PS5 10/18.
const DEMO_FACTS = {schema_version:1,games:{42:{checked_at:'2026-10-08T00:00:00Z',demo:{appid:4242,released_at:'2026-10-02T01:00:00Z'}}}};
test('the calendar adds the day a Steam demo went up, tagged Demo, and the launch keeps its day', async () => {
  const data=D.datasets({games:[raw({release_time_utc:'2026-10-10T01:00:00Z'})]},null,native());
  const added=demoEvents(data.games,DEMO_FACTS,D,TODAY);
  // The link opens the game page on the listed day.
  assert.deepEqual(added.map(g=>[g.date,g.releasePlatforms,g.demo,isDemoEvent(g),D.detailURL(g)]),
    [['2026-10-02',['Steam'],{appid:4242,releasedAt:Date.parse('2026-10-02T01:00:00Z')},true,'./game-42.html?date=2026-10-10']]);
  assert.equal(data.games.some(isDemoEvent),false);
  // Only until the Steam version's launch day (2026-12-06 20:30, the owner: 「讓月曆乾淨一點」).
  assert.equal(demoEvents(data.games,DEMO_FACTS,D,'2026-10-09').length,1);
  assert.deepEqual(demoEvents(data.games,DEMO_FACTS,D,'2026-10-10'),[]);
  // None without the store file, for a demo that went up on the launch day, or for a console game's day.
  assert.deepEqual(demoEvents(data.games,null,D,TODAY),[]);
  const sameDay={schema_version:1,games:{42:{...DEMO_FACTS.games[42],demo:{appid:4242,released_at:'2026-10-10T00:00:00Z'}}}};
  assert.deepEqual(demoEvents(data.games,sameDay,D,TODAY),[]);
  assert.deepEqual(demoEvents(data.games.filter(g=>!g.releasePlatforms.includes('Steam')),DEMO_FACTS,D,TODAY),[]);
  // 月曆 has the demo day besides both launches; 每日發售 picks it by its day.
  const both=games=>[...earlyEvents(games,DEMO_FACTS,D,TODAY),...demoEvents(games,DEMO_FACTS,D,TODAY)];
  assert.deepEqual(selectCatalog(data,filters('home','month=2026-10'),D,R,new Set(),both).items.map(g=>[g.date,g.releasePlatforms,isDemoEvent(g)]),
    [['2026-10-02',['Steam'],true],['2026-10-10',['Steam'],false],['2026-10-18',['PS5'],false]]);
  const day=date=>filters('date',`date=${date}`);
  assert.deepEqual(selectCatalog(data,day('2026-10-02'),D,R,new Set(),both).items.map(g=>[g.date,isDemoEvent(g)]),[['2026-10-02',true]]);
  assert.deepEqual(selectCatalog(data,day('2026-10-10'),D,R,new Set(),both).items.map(g=>[g.date,isDemoEvent(g)]),[['2026-10-10',false]]);
  // The card holds its one date: Demo before the hour it went up, no launch day.
  const card=await renderCard(added[0],{event:true},'date');
  const detail='Steam 免費 Demo 這天 09:00 上架，現在就能試玩';
  assert.match(card,new RegExp(`<span class="card-early-tag card-demo-tag" title="${detail}">Demo</span><time datetime="2026-10-02T01:00:00.000Z" title="Steam 免費 Demo 上架（台灣時間 09:00）">09:00</time>`));
  assert.match(card,/<span class="countdown released">Steam 版可以試玩<\/span>/);
  assert.match(card,new RegExp(`<span class="card-early-lead card-demo-lead" title="${detail}">Steam 免費試玩版</span>`));
  assert.doesNotMatch(card,/class="card-early"|10\/10|提前玩/);
});

test('a card on the Steam day says how early, one on a console day only that Steam has it', async () => {
  // The owner, 12-01: one date a card. 豪華版 opens 10/09 09:00, a day before Steam's 10/10.
  const data=D.datasets({games:[raw({release_time_utc:'2026-10-10T01:00:00Z'})]},null,native());
  const play={startsAt:Date.parse('2026-10-09T01:00:00Z'),releaseAt:Date.parse('2026-10-10T01:00:00Z'),open:false,lead:'1 天',edition:'豪華版'};
  const [steam,ps5]=data.games;
  assert.deepEqual([steam.releasePlatforms,ps5.releasePlatforms],[['Steam'],['PS5']]);
  const steamCard=await renderCard(steam,{event:true},'date',null,()=>play);
  assert.match(steamCard,/<span class="card-early" title="買 Steam 豪華版，10\/09（五）09:00 起就能玩">可提前 1 天玩<\/span>/);
  const ps5Card=await renderCard(ps5,{event:true},'date',null,()=>play);
  assert.match(ps5Card,/<span class="card-early" title="Steam 版買豪華版，10\/09（五）09:00 起就能玩">Steam 可提前玩<\/span>/);
  // Open: filled, still no second date.
  const open=await renderCard(steam,{event:true},'date',null,()=>({...play,open:true}));
  assert.match(open,/<span class="card-early is-open" title="買 Steam 豪華版，現在就能玩（10\/09（五）09:00 起）">提前玩中<\/span>/);
  for(const html of [steamCard,ps5Card,open]) assert.doesNotMatch(html,/card-early-tag|card-early-lead/);
});

test('Vue card shows the IGDB PopScore rank instead of a low hypes count for NS/NS2 games admitted by it', async () => {
  const ns2=[{id:508,code:'NS2'}], release={...native().games[0].releases[0],platform:'NS2'};
  const data=D.datasets(null,null,native({websites:[],hypes:7,popularity_basis:'igdb_popscore',
    popscore:{visits:0.001,want_to_play:0.002,top_percent:8},platforms:ns2,known_platforms:ns2,releases:[release]}));
  const html=await renderCard(data.games[0]);
  assert.match(html,/<span class="card-followers" title="IGDB 頁面瀏覽或「想玩」在 NS／NS2 遊戲中排名前 8%"><small>熱度<\/small>前 8%<\/span>/);
  assert.doesNotMatch(html,/IGDB hypes/);
});

test('Vue card reserves the blank English row and omits missing metrics while retaining measured zero', async () => {
  const game=D.normalize(raw()); game.nameEn=game.name; game.followers=0; game.hypes=null;
  const html=await renderCard(game);
  assert.match(html,/class="card-english" aria-hidden="true"><\/p>/);
  assert.match(html,/0<small>人<i>關注<\/i><\/small>/); assert.doesNotMatch(html,/IGDB hypes/);
});

test('current public JSON uses canonical indexes while catalog view models and Vue card output stay identical', async () => {
  const read = name => JSON.parse(readFileSync(new URL(`./fixtures/site-data/${name}`, import.meta.url),'utf8'));
  const input = {official:read('steam_upcoming.json'),preview:read('steam_preview.json'),native:read('nintendo_upcoming.json')};
  const normalized=normalizeCatalog(input,'all');
  const baseline=R.enrich(D.datasets(input.official,input.preview,input.native),input.official,input.preview);
  assert.deepEqual(normalized.viewModel,baseline);
  assert.ok(normalized.model.entities.size>0); assert.ok(normalized.model.versions.size>0); assert.ok(normalized.model.releaseEvents.size>0);
  const rows=D.unique([...normalized.viewModel.games,...normalized.viewModel.recent]);
  for (const game of rows) {
    const entity=catalogEntity(game,normalized.model);
    assert.equal(entity.id,game.identityKey);
    for (const id of entity.releaseEventIds) {
      const event=normalized.model.releaseEvents.get(id);
      assert.equal(event.gameId,entity.id); assert.ok(normalized.model.versions.has(event.versionId));
    }
    for (const event of [false,true]) {
      assert.equal(catalogCardDate(game,D,event,normalized.model),cardDate(game,D,event),`${game.identityKey} event=${event}`);
      assert.equal(await renderCard(game,{event},'all',normalized.model),await renderCard(game,{event},'all'),`${game.identityKey} Vue output event=${event}`);
    }
  }
  for (const mode of ['home','all','upcoming','released','date','explore','saved']) {
    const f=filters(mode,'month=2026-10&date=2026-10-10');
    assert.deepEqual(selectCatalog(normalized.viewModel,f,D,R,new Set()),selectCatalog(baseline,f,D,R,new Set()));
  }
});

test('card art keeps its whole picture when its shape is not a Steam capsule', () => {
  const art = (width, height, src = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg') =>
    artShape({ naturalWidth: width, naturalHeight: height, currentSrc: src });
  // 616×353 capsules and 16:9 art fill the box.
  assert.deepEqual(art(616, 353), { whole: false, backdrop: '' });
  assert.deepEqual(art(1280, 720), { whole: false, backdrop: '' });
  // IGDB portrait covers and 460×215 Steam headers sit over a blurred copy.
  assert.deepEqual(art(264, 374), { whole: true, backdrop: 'url("https://images.igdb.com/igdb/image/upload/t_cover_big/co1.jpg")' });
  assert.equal(art(460, 215).whole, true);
  // Only plain https URLs reach CSS; an image that has not loaded changes nothing.
  assert.deepEqual(art(264, 374, 'https://x.test/a"),url(b.jpg'), { whole: true, backdrop: '' });
  assert.deepEqual(art(264, 374, 'http://images.igdb.com/a.jpg'), { whole: true, backdrop: '' });
  assert.deepEqual(art(0, 0), { whole: false, backdrop: '' });
  assert.deepEqual(artShape(null), { whole: false, backdrop: '' });
});

// 2026-12-05, the owner (Coral Island): a console version out before the calendar keeps its day for the game page.
test('a console version out before the calendar keeps its day, merged with Steam or not', () => {
  const ps5 = {date:'2023-11-14',platform:'PS5',precision:'day',source:'IGDB',date_basis:'igdb_calendar_day',time_zone:'Asia/Taipei',
    timezone_status:'date_only',source_date:'2023-11-14',region:'worldwide',source_region:'worldwide',taiwan_release_confirmed:false};
  const ns2 = {...native().games[0].releases[0],platform:'NS2',date:'2026-12-08',source_date:'2026-12-08'};
  const rows = native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'}],releases:[ns2],earlier_releases:[ps5]});
  const merged = D.datasets({games:[raw({release_time_utc:'2023-11-14T01:00:00Z',release_start:'2023-11-14'})]},null,rows).games;
  const game = merged.find(row => row.releasePlatforms?.includes('NS2'));
  assert.deepEqual(game.earlierReleases.map(row => [row.platform,row.date]), [['PS5','2023-11-14']]);
  assert.equal(merged.some(row => row.date === '2023-11-14' && row.releasePlatforms?.includes('PS5')), false);
  // Not one that fails the audit, or that the version's calendar day already gives.
  const forged = native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'}],releases:[ns2],earlier_releases:[{...ps5,source:'Steam'}]});
  assert.deepEqual(D.datasets({games:[]},null,forged).games[0].earlierReleases, []);
  const dated = native({releases:[native().games[0].releases[0]],earlier_releases:[ps5]});
  assert.deepEqual(D.datasets({games:[]},null,dated).games[0].earlierReleases, []);
});

// 2026-12-06 16:02, the owner: 「PS5版月曆不出現 只出現在遊戲頁那邊」 — a console game whose only
// version its store lists without a day, with a Steam version (the backend's undated_games).
test('a Steam game whose console version has no day keeps it for its page, not the cards or the calendar', () => {
  const undated = {platform:'PS5',precision:'undated',region:'taiwan',source:'official_registry',date_basis:'taiwan_store_undated',
    store_release_type:'COMING_SOON',official_source_url:'https://store.playstation.com/zh-hant-tw/concept/10008772',
    official_source_name:'PlayStation Store 台灣',official_verified_at:'2026-10-01T00:00:00Z',official_product_id:null,official_concept_id:'10008772'};
  const console = native({releases:[],undated_releases:[undated],platform_urls:{PS5:undated.official_source_url}});
  const payload = {...console,games:[],undated_games:console.games};
  const steam = raw({release_time_utc:'2027-01-28T16:00:00Z',release_start:'2027-01-29'});
  const [game, ...rest] = D.datasets({games:[steam]},null,payload).games;
  assert.equal(rest.length, 0);
  // The lists and the calendar: the Steam version alone.
  assert.deepEqual(game.platforms, ['Steam']);
  assert.deepEqual(D.otherPlatformReleases(game, ['Steam'], '2026-12-06'), []);
  assert.deepEqual(D.releaseStatusGroups(game, '2026-12-06'), [{state:'upcoming',platforms:['Steam']}]);
  // Its page: the PS5 version, 日期未定, with its shop.
  const page = D.withPageVersions(game);
  assert.deepEqual(page.platforms, ['Steam','PS5']);
  assert.deepEqual(page.undatedPlatforms, ['PS5']);
  assert.equal(page.platformLinks.PS5.url, undated.official_source_url);
  assert.deepEqual(page.platformBadges.map(badge => badge.label), ['Steam','PS5']);
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases(page, ['Steam'], '2026-12-06'), '2027-01-29'), ['PS5 日期未定']);
  assert.equal(D.withPageVersions(steam), steam);
  // Without its Steam game nothing shows; nor in games, where a game without a day has no rows.
  assert.deepEqual(D.datasets({games:[]},null,payload).games, []);
  assert.deepEqual(D.datasets({games:[steam]},null,{...console,undated_games:[]}).games[0].pageVersions, undefined);
  // Not without the store's own word.
  const forged = {...console,games:[],undated_games:native({releases:[],undated_releases:[{...undated,source:'IGDB'}]}).games};
  assert.equal(D.datasets({games:[steam]},null,forged).games[0].pageVersions, undefined);
});

// 2026-12-07, the owner: 「如果有主機頁 但主機頁沒有 公布日期 就表示日期未定」 — NS/NS2 under Nintendo Taiwan's 發售日未定.
test('an NS or NS2 version Nintendo Taiwan lists without a day is 日期未定 too', () => {
  const undated = {platform:'NS2',precision:'undated',region:'taiwan',source:'official_registry',date_basis:'taiwan_official_undated',
    store_release_type:'TBD',official_source_url:'https://www.nintendo.com/tw/search?k=Example',
    official_source_name:'任天堂台灣官網',official_verified_at:'2026-10-01T00:00:00Z',official_product_id:null,official_concept_id:null};
  const ps5 = native().games[0].releases[0];
  const rows = native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'},{id:130,code:'NS'}],releases:[ps5],
    undated_releases:[undated,{...undated,platform:'NS'}]});
  const game = D.datasets({games:[]},null,rows).games[0];
  assert.deepEqual(game.undatedPlatforms, ['NS','NS2']);
  assert.deepEqual(D.releaseStatusGroups(game, '2026-10-01'), [{state:'upcoming',platforms:['PS5']},{state:'undated',platforms:['NS','NS2']}]);
  // Not under another source's name, nor PlayStation's for a Nintendo version.
  for (const forged of [{...undated,official_source_name:'PlayStation Store 台灣'},{...undated,official_source_url:'https://example.com/'}])
    assert.deepEqual(D.datasets({games:[]},null,native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'}],releases:[ps5],
      undated_releases:[forged]})).games[0].undatedPlatforms, []);
});

// 2026-12-08: the IGDB backend lists the games the owner asked for (REQUESTED_GAMES) and says so.
test('a game listed at the owner\'s request shows whatever its interest, only when the backend says so', () => {
  const asked = {hypes:6,popularity_basis:'owner_request',listed_on_request:true};
  const game = D.datasets({games:[]},null,native(asked)).games[0];
  assert.equal(game.popularityBasis, 'owner_request');
  assert.equal(game.hypes, 6);
  for (const changes of [{listed_on_request:undefined},{listed_on_request:'yes'},{popularity_basis:null},{hypes:-1}])
    assert.deepEqual(D.datasets({games:[]},null,native({...asked,...changes})).games, []);
  // A day after the calendar's window shows, as the backend lists it.
  const later = {...native().games[0].releases[0],date:'2028-01-20',source_date:'2028-01-20'};
  assert.equal(D.datasets({games:[]},null,native({...asked,releases:[later]})).games[0].date, '2028-01-20');
});

// 2026-12-06, the owner: 「PS商店頁 沒寫日期 那就是日期未定」 — the backend's mark, merged with Steam or not.
test('a PS5 version its Taiwan store lists without a day is 日期未定 on cards and the calendar, merged with Steam or not', () => {
  const undated = {platform:'PS5',precision:'undated',region:'taiwan',source:'official_registry',date_basis:'taiwan_store_undated',
    store_release_type:'COMING_SOON',official_source_url:'https://store.playstation.com/zh-hant-tw/concept/10008772',
    official_source_name:'PlayStation Store 台灣',official_verified_at:'2026-10-01T00:00:00Z',official_product_id:null,official_concept_id:'10008772'};
  const ns2 = {...native().games[0].releases[0],platform:'NS2',date:'2027-04-22',source_date:'2027-04-22'};
  const rows = native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'}],releases:[ns2],undated_releases:[undated]});
  const alone = D.datasets({games:[]},null,rows).games[0];
  assert.deepEqual(alone.undatedPlatforms, ['PS5']);
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases(alone, ['NS2'], '2026-12-06'), '2027-04-22'), ['PS5 日期未定']);
  assert.deepEqual(D.releaseStatusGroups(alone, '2026-12-06'), [{state:'upcoming',platforms:['NS2']},{state:'undated',platforms:['PS5']}]);
  const merged = D.datasets({games:[raw({release_time_utc:'2027-04-22T01:00:00Z',release_start:'2027-04-22'})]},null,rows).games
    .find(row => row.releasePlatforms?.includes('NS2'));
  assert.deepEqual(merged.undatedPlatforms, ['PS5']);
  assert.deepEqual(D.otherPlatformPhrases(D.otherPlatformReleases(merged, ['Steam','NS2'], '2026-12-06'), '2027-04-22'), ['PS5 日期未定']);
  // Not a forged mark, nor one beside a PS5 day.
  for (const forged of [{...undated,official_source_name:'IGDB'},{...undated,region:'worldwide'},{...undated,official_source_url:'https://example.com/'}])
    assert.deepEqual(D.datasets({games:[]},null,native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'}],releases:[ns2],undated_releases:[forged]})).games[0].undatedPlatforms, []);
  const both = native({platforms:[{id:167,code:'PS5'},{id:508,code:'NS2'}],releases:[ns2,{...ns2,platform:'PS5'}],undated_releases:[undated]});
  assert.deepEqual(D.datasets({games:[]},null,both).games[0].undatedPlatforms, []);
});

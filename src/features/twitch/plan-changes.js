// 比昨天 (開台選題): what changed since the list as it stood at the end of
// yesterday (its trends through the day before), so a returning viewer reads
// only what moved: new verdicts, warnings, first judgements, games that
// started streaming before their launch or launched, and games that joined or
// left the list. Small label changes inside a group (零星有熱度 → 熱度偏低,
// 回到高檔 → 還很熱) are left out.

// A verdict's place for this comparison: its group, with the labels that
// matter on their own (a warning, a rise, waiting for a first day).
const STATUS = Object.freeze({
  開始降溫: 'cooling', 回到高檔: 'back', 熱度回升: 'back', 延燒中: 'burning', 等首日數據: 'waiting', '第 3 天後再確認': 'waiting',
});
export const statusOf = verdict => !verdict || verdict.group === 'unknown' ? 'unknown' : STATUS[verdict.label] ?? verdict.group;

export const CHANGE_BADGES = Object.freeze({
  hot: '值得開', back: '熱度回來了', horse: '黑馬候選', burning: '延燒中', trial: '值得試播', cooling: '開始降溫',
  cooled: '確認退燒', skip: '先不用排', judged: '判斷出來了', pre: '上市前有人播', launched: '上市了',
});
// The verdict group a line is colored by.
const TONES = Object.freeze({ back: 'hot', burning: 'horse', waiting: 'trial', cooling: 'warn', judged: 'skip', launched: 'trial' });
const ORDER = ['hot', 'back', 'horse', 'burning', 'trial', 'waiting', 'cooling', 'cooled', 'skip'];
const NAMES_SHOWN = 3;

/**
 * One region's change between yesterday's verdict and today's, or null when
 * it needs no line: unchanged, now without data, or the end of a rise that is
 * still hot. A first verdict is 判斷出來了 worldwide; in the Chinese region
 * only a first verdict that is already hot is listed.
 */
export function verdictChange(before, after, region) {
  const from = statusOf(before), to = statusOf(after);
  if (from === to || to === 'unknown' || (from === 'back' && to === 'hot')) return null;
  if (from === 'unknown') {
    if (region === 'global') return { kind: 'judged', from: before.label, to: after.label };
    return ['hot', 'back'].includes(to) ? { kind: to, from: before.label, to: after.label } : null;
  }
  return { kind: to, from: before.label, to: after.label };
}

/**
 * The lines of 比昨天, most useful first: changes of the saved games, then the
 * list region's verdicts, the other region's, 上市前有人播, launches, first
 * judgements, then the games that joined and left.
 *
 * games: [{ id, name, saved, before, after }], before/after { global, zh,
 * pre } (the two verdicts, and whether the game was in 上市前就有人在播);
 * before is null for a game without records yesterday.
 * listed: { yesterday, today } sets of tracked ids (yesterday null when its
 * closing snapshot is unavailable). removed: [{ id, name, ended }] for games
 * listed yesterday and gone today.
 */
export function dailyChanges({ games, listed, removed = [], region = 'global' }) {
  const regions = region === 'zh' ? ['zh', 'global'] : ['global', 'zh'];
  const before = new Set(games.filter(game => game.before?.pre).map(game => game.id));
  const shownYesterday = id => listed.yesterday?.has(id) || before.has(id);
  const lines = new Map();
  const add = (key, line, game) => {
    if (!lines.has(key)) lines.set(key, { ...line, games: [] });
    lines.get(key).games.push({ id: game.id, name: game.name, saved: Boolean(game.saved) });
  };
  const added = [];
  for (const game of games) {
    const { before, after } = game;
    if (after.pre) {
      if (!before?.pre) add('pre', { kind: 'pre', rank: 20 }, game);
      continue;
    }
    if (listed.yesterday && !shownYesterday(game.id)) { if (listed.today.has(game.id)) added.push(game); continue; }
    if (!before) continue;
    if (before.pre) { add(`launched|${after.global.label}`, { kind: 'launched', region: 'global', from: '上市前有人播', to: after.global.label, rank: 21 }, game); continue; }
    regions.forEach((key, order) => {
      const change = verdictChange(before[key], after[key], key);
      if (!change) return;
      const rank = change.kind === 'judged' ? 22 : order * 10 + ORDER.indexOf(change.kind);
      add(`${key}|${change.kind}|${change.from}|${change.to}`, { ...change, region: key, rank }, game);
    });
  }
  const result = [...lines.values()].map(line => ({ ...line, badge: badgeOf(line), tone: TONES[line.kind] ?? line.kind }));
  if (added.length) result.push({ kind: 'added', badge: `新加入 ${added.length} 款`, tone: 'skip', rank: 30,
    games: added.map(game => ({ id: game.id, name: game.name, saved: Boolean(game.saved) })) });
  if (removed.length) result.push({ kind: 'removed', badge: `不再列出 ${removed.length} 款`, tone: 'skip', rank: 31,
    ended: removed.every(game => game.ended), games: removed.map(game => ({ id: game.id, name: game.name, saved: Boolean(game.saved) })) });
  const saved = line => line.games.some(game => game.saved);
  return result.sort((a, b) => Number(saved(b)) - Number(saved(a)) || a.rank - b.rank)
    .map(line => ({ ...line, games: [...line.games].sort((a, b) => Number(b.saved) - Number(a.saved)) }));
}

function badgeOf(line) {
  const badge = CHANGE_BADGES[line.kind] ?? line.to;
  return ['judged', 'launched'].includes(line.kind) ? badge : `${badge} +${line.games.length}`;
}

/** Up to three names and how many more: "A、B、C 等 5 款". */
export function namesText(games) {
  const names = games.slice(0, NAMES_SHOWN).map(game => game.name).join('、');
  return games.length > NAMES_SHOWN ? `${names} 等 ${games.length} 款` : names;
}

// The modules that hold the judging rules and their numbers, by name in
// src/features/twitch/. The deploy runs them (scripts/build_twitch_*.mjs) and
// publishes the results; no page may load one (the owner, 2026-12-22:
// 網頁只拿算好的結果). vite.config.mjs stops a build that bundles one.
export const RULE_MODULES = Object.freeze(['launch-model', 'launch-advice', 'cooldown-model', 'stream-heat-model', 'trend-verdict', 'channel-fit',
  'plan-list', 'plan-game', 'plan-analysis', 'plan-prerelease', 'plan-tags', 'game-result']);

/** The rule modules among these module ids (file paths). */
export const ruleModules = ids => [...ids].map(id => /\/src\/features\/twitch\/([^/?]+)\.js(?:\?|$)/.exec(id.replaceAll('\\', '/'))?.[1])
  .filter(name => RULE_MODULES.includes(name)).sort();

/** The names of a published file's fields that belong to a rule, not to its result. */
export const RULE_FIELDS = Object.freeze(['settings', 'threshold', 'thresholds', 'minimumHits', 'hits', 'thresholdHits', 'minPeak', 'share', 'samples', 'checkpoints',
  'backtest', 'forecast', 'typical']);
export function ruleFields(value, found = new Set()) {
  if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) {
    if (!Array.isArray(value) && RULE_FIELDS.includes(key)) found.add(key);
    ruleFields(item, found);
  }
  return [...found].sort();
}

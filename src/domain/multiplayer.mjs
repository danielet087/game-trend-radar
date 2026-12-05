// Verified player-mode evidence, scoped to the actual platform or game.
import { awareTime } from './dates.mjs';
import { nativePlatformIDs } from './constants.mjs';
import { nintendoJapanProduct, playstationProduct } from './storefronts.mjs';

export const steamMultiplayerCategories = new Map([
  [1, "多人"], [9, "合作"], [20, "大型多人"], [24, "共用／分割螢幕"],
  [27, "跨平台多人"], [36, "線上 PvP"], [37, "共用／分割螢幕 PvP"],
  [38, "線上合作"], [39, "共用／分割螢幕合作"], [47, "區域網路 PvP"],
  [48, "區域網路合作"], [49, "PvP"],
]);

export const igdbMultiplayerNames = new Map([
  // The same words as Steam's categories, so both sources read alike.
  ["Multiplayer", "多人"], ["Co-operative", "合作"], ["Split screen", "共用／分割螢幕"],
  ["Massively Multiplayer Online (MMO)", "大型多人"], ["Battle Royale", "大逃殺"],
]);

// The game's own traits behind 單人／多人／大型多人 (the owner, 2026-12-06): an MMO
// (Steam category 20, IGDB's MMO game mode) and a single-player mode (Steam
// category 2, IGDB's Single player), from whichever source says so.
const playTraits = (mmo, singleMode) => ({ ...(mmo ? { mmo: true } : {}), ...(singleMode ? { singleMode: true } : {}) });

export const multiplayerFlags = ["campaigncoop", "dropin", "lancoop", "offlinecoop", "onlinecoop", "splitscreen", "splitscreenonline"];

export const multiplayerCounts = ["offlinecoopmax", "offlinemax", "onlinecoopmax", "onlinemax"];

export const unknownMultiplayer = source => ({ status: "unknown", source, scope: "platform", modes: [] });

export function steamMultiplayer(record) {
  const verified = ["Steam IStoreBrowseService/GetItems supported_player_categoryids", "Steam Store appdetails cc=TW categories"]
    .includes(record?.categories_source) && awareTime(record?.categories_checked_at) !== null;
  const rows = verified && Array.isArray(record?.categories)
    ? record.categories.filter(row => Number.isSafeInteger(row?.id)) : [];
  const modes = [...new Set(rows.map(row => steamMultiplayerCategories.get(row.id)).filter(Boolean))];
  return { status: modes.length ? "multiplayer" : rows.some(row => row.id === 2) ? "single" : "unknown",
    source: "Steam", scope: "platform", modes, ...playTraits(rows.some(row => row.id === 20), rows.some(row => row.id === 2)) };
}

// A console version's play mode as its store lists the players: the PS5
// version's Taiwan PlayStation Store product (on the console and online; the
// owner, 2026-12-05: Coral Island's PS5 version shows 「多人」 though IGDB lists
// single player only), a Switch version's Nintendo Japan eShop product (on one
// console, by local wireless and online; the owner, 23:44 the same night). It
// comes first.
const storePlayModes = {
  PS5: { source: "PlayStation Store 台灣", url: value => playstationProduct(value, "taiwan")?.url || "",
    counts: ["local_players", "online_players"] },
  NS: { source: "Nintendo 日本 eShop", url: nintendoJapanProduct,
    counts: ["local_players", "wireless_players", "online_players"] },
};
storePlayModes.NS2 = storePlayModes.NS;

export function storeMultiplayer(raw, platform) {
  const row = raw?.platform_play_modes?.[platform];
  const kind = Object.hasOwn(storePlayModes, platform) ? storePlayModes[platform] : null;
  const count = value => value === null || (Number.isSafeInteger(value) && value >= 1 && value <= 99);
  const url = kind && row ? kind.url(row.source_url) : "";
  if (!url || !["multiplayer", "single"].includes(row.status) || row.source !== kind.source ||
    awareTime(row.checked_at) === null || !kind.counts.every(field => count(row[field]))) return null;
  const many = kind.counts.some(field => (row[field] || 0) > 1);
  if ((row.status === "multiplayer") !== many || (row.status === "single" && row.local_players !== 1)) return null;
  return { status: row.status, source: row.source, scope: "platform", modes: [], url,
    players: Object.fromEntries(kind.counts.map(field => [field.replace("_players", ""), row[field]])) };
}

export function nativeMultiplayer(raw, platforms) {
  const rows = (Array.isArray(raw.game_modes) ? raw.game_modes : [])
    .filter(row => Number.isSafeInteger(row?.id) && row.id > 0);
  const modes = [...new Set(rows.map(row => igdbMultiplayerNames.get(row.name)).filter(Boolean))];
  const single = rows.some(row => row.name === "Single player");
  const traits = playTraits(rows.some(row => row.name === "Massively Multiplayer Online (MMO)"), single);
  const general = { status: modes.length ? "multiplayer" : single ? "single" : "unknown",
    source: "IGDB", scope: "game", modes, ...traits };
  return Object.fromEntries(platforms.map(platform => {
    const store = storeMultiplayer(raw, platform);
    if (store) return [platform, { ...store, ...traits }];
    const rows = (Array.isArray(raw.multiplayer_modes) ? raw.multiplayer_modes : [])
      .filter(row => Number.isSafeInteger(row?.platform?.id) && row.platform.id === nativePlatformIDs[platform]);
    if (!rows.length) return [platform, { ...general }];
    const evidence = [...new Set(rows.flatMap(row => [
      ...multiplayerFlags.filter(field => row[field] === true).map(field => field),
      ...multiplayerCounts.filter(field => Number.isSafeInteger(row[field]) && row[field] > 1).map(field => `${field}=${row[field]}`),
    ]))];
    const completeSingle = rows.every(row => multiplayerFlags.every(field => row[field] === false) &&
      multiplayerCounts.every(field => Number.isSafeInteger(row[field]) && row[field] >= 0 && row[field] <= 1));
    return [platform, { status: evidence.length ? "multiplayer" : completeSingle ? "single" : "unknown",
      source: "IGDB", scope: "platform", modes: evidence, ...traits }];
  }));
}

export function mergeMultiplayerEvidence(sources, platform) {
  const rows = sources.map(game => game.platformMultiplayer?.[platform]).filter(Boolean);
  // The game's traits hold whichever row they come from, even where the rows disagree.
  const traits = playTraits(rows.some(row => row.mmo), rows.some(row => row.singleMode));
  if (!rows.length || rows.some(row => row.status !== rows[0].status))
    return { ...unknownMultiplayer(platform === "Steam" ? "Steam" : "IGDB"), ...traits };
  return { ...rows[0], scope: rows.every(row => row.scope === "platform") ? "platform" : "game",
    modes: [...new Set(rows.flatMap(row => row.modes || []))], ...traits };
}

export function cardMultiplayerBadge(game, event = false) {
  const scope = event ? game?.releasePlatforms || [] : game?.platforms || [];
  const supported = scope.flatMap(platform => {
    const mode = game?.platformMultiplayer?.[platform];
    return mode?.status === "multiplayer" ? [{ platform, ...mode }] : [];
  });
  if (!supported.length) return null;
  return { label: "多人", title: supported.map(mode =>
    `${mode.platform}：${mode.source}${mode.scope === "game" ? " 遊戲模式資料（未提供各平台細分）" : " 平台模式資料"}` +
    ((mode.modes.length && mode.scope === "game") || mode.source === "Steam" ? `・${mode.modes.join("／")}` : "")
  ).join("；") };
}

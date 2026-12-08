// Allowed product URLs preserve storefront region and exact product identity.

export function nintendoURL(value, kind = "link") {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value.startsWith("//") ? "https:" + value : value);
    const allowed = /(^|\.)(igdb\.com|nintendo\.com|nintendo\.com\.hk|nintendo\.co\.jp)$/.test(url.hostname);
    return url.protocol === "https:" && !url.username && !url.password && allowed ? url.href : "";
  } catch { return ""; }
}

export const playstationProductID = /^[A-Z]{2}[0-9]{4}-[A-Z0-9]{9}_[A-Z0-9]{2}-[A-Z0-9]{16}$/;

export const playstationRegionLocales = {
  taiwan: ["zh-hant-tw", "en-tw"], hong_kong: ["zh-hant-hk", "en-hk"],
  north_america: ["en-us"], japan: ["ja-jp"], united_kingdom: ["en-gb"],
  europe: ["en-gb"], australia: ["en-au"], asia: ["en-sg"],
};

export function playstationProduct(value, region = null) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "store.playstation.com" ||
      url.username || url.password || url.port || url.hash || url.search) return null;
    const match = /^\/([a-z]{2}(?:-[a-z]+)?-[a-z]{2})\/(product|concept)\/([^/]+)\/?$/.exec(url.pathname);
    if (!match || (region && !(playstationRegionLocales[region] || []).includes(match[1])) ||
      !(match[2] === "product" ? playstationProductID.test(match[3]) : /^[1-9][0-9]*$/.test(match[3]))) return null;
    return { url: url.href, kind: match[2], id: match[3], locale: match[1] };
  } catch { return null; }
}

export function platformURL(value, platform, region = null) {
  if (platform !== "PS5") return ["NS", "NS2"].includes(platform)
    ? region ? nintendoLanguageURL(value, region) : nintendoURL(value) : "";
  const product = playstationProduct(value, region);
  if (product) return product.url;
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.hostname !== "www.playstation.com" ||
      url.username || url.password || url.port || url.hash || url.search) return "";
    const match = /^\/([a-z]{2}(?:-[a-z]+)?-[a-z]{2})\/games\/[a-z0-9-]+\/?$/.exec(url.pathname);
    if (!match || (region && !(playstationRegionLocales[region] || []).includes(match[1]))) return "";
    return url.href;
  } catch { return ""; }
}

// The store a console version's link opens: the Taiwan PlayStation Store, the
// Hong Kong Nintendo eShop (Taiwan has no eShop of its own), Nintendo Japan's
// eShop when neither Taiwan nor Hong Kong sells it (2026-12-05), the US stores
// when none of those does (2026-12-08, the owner: 「NS、PS5 都補美國頁」), or an
// official site.
export function storeLabel(url, platform) {
  let parsed;
  try { parsed = new URL(url); } catch { return ""; }
  if (platform === "PS5") return parsed.hostname !== "store.playstation.com" ? "PlayStation 官網"
    : parsed.pathname.startsWith("/en-us/") ? "PlayStation 商店（美國）" : "PlayStation 商店";
  if (!["NS", "NS2"].includes(platform)) return "";
  if (parsed.hostname === "store-jp.nintendo.com" && /^\/item\/software\/D7001\d{10}$/.test(parsed.pathname))
    return "任天堂 eShop（日本）";
  if (["www.nintendo.com", "nintendo.com"].includes(parsed.hostname) && parsed.pathname.startsWith("/us/store/products/"))
    return "任天堂 eShop（美國）";
  return parsed.hostname === "ec.nintendo.com" && parsed.pathname.startsWith("/HK/") ? "任天堂 eShop（香港）" : "Nintendo 官網";
}

// A product page on Nintendo Japan's eShop (D and its nsuid), and nothing else.
export function nintendoJapanProduct(value) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "store-jp.nintendo.com" && !url.username && !url.password &&
      !url.port && !url.hash && !url.search && /^\/item\/software\/D7001\d{10}$/.test(url.pathname) ? url.href : "";
  } catch { return ""; }
}

export const officialLanguageHosts = new Set(["www.nintendo.com", "www.nintendo.co.jp", "www.nintendo.com.hk",
  "ec.nintendo.com", "asia.sega.com", "www.konami.com", "www.playtombraider.com", "www.layton.jp"]);

export function nintendoLanguageURL(value, region = null) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    // Nintendo Japan's eShop page lists a product's languages (2026-12-05), for a
    // version nothing else gives: a Japan source only.
    if (url.hostname === "store-jp.nintendo.com")
      return url.protocol === "https:" && !url.username && !url.password && !url.port && !url.hash && !url.search &&
        /^\/item\/software\/D7001\d{10}$/.test(url.pathname) && (!region || region === "japan") ? url.href : "";
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash ||
      !officialLanguageHosts.has(url.hostname)) return "";
    if (region) {
      if (region === "australia" && !["www.nintendo.com", "ec.nintendo.com"].includes(url.hostname)) return "";
      if (url.hostname === "www.nintendo.com" && !url.pathname.startsWith(
        { taiwan: "/tw/", north_america: "/us/", united_kingdom: "/en-gb/", europe: "/en-gb/", australia: "/au/" }[region] || "\0")) return "";
      if (url.hostname === "www.nintendo.co.jp" && region !== "japan") return "";
      if (url.hostname === "www.nintendo.com.hk" && region !== "hong_kong") return "";
      if (url.hostname === "ec.nintendo.com" && !url.pathname.startsWith(
        { taiwan: "/TW/", hong_kong: "/HK/", japan: "/JP/", australia: "/AU/" }[region] || "\0")) return "";
    }
    return url.href;
  } catch { return ""; }
}

// Nintendo Japan's own release day (2026-12-05): the product's Japan eShop
// page, or Nintendo Japan's schedule for a game the eShop does not list yet.
export function nintendoJapanDateURL(value) {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value);
    const rawPath = /^https:\/\/[^/?#]+([^?#]*)/i.exec(value)?.[1] || "";
    const decodedPath = decodeURIComponent(rawPath);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.search ||
      /^https:\/\/[^/?#]+:[0-9]+(?:[/?#]|$)/i.test(value) || decodedPath.includes("\\") ||
      decodedPath.split("/").some(part => [".", ".."].includes(part))) return "";
    return (url.hostname === "store-jp.nintendo.com" && /^\/item\/software\/D7001\d{10}$/.test(url.pathname) ||
      url.hostname === "www.nintendo.com" && url.pathname === "/jp/schedule/") ? url.href : "";
  } catch { return ""; }
}

export function nintendoHongKongDateURL(value) {
  if (typeof value !== "string" || value.length > 2000) return "";
  try {
    const url = new URL(value);
    const rawPath = /^https:\/\/[^/?#]+([^?#]*)/i.exec(value)?.[1] || "";
    const decodedPath = decodeURIComponent(rawPath);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || url.search ||
      /^https:\/\/[^/?#]+:[0-9]+(?:[/?#]|$)/i.test(value) || decodedPath.includes("\\") ||
      decodedPath.split("/").some(part => [".", ".."].includes(part))) return "";
    const hongKongHost = ["nintendo.com.hk", "www.nintendo.com.hk", "store.nintendo.com.hk"].includes(url.hostname);
    return (hongKongHost && !["/", "/index.html", "/index.htm"].includes(url.pathname) ||
      url.hostname === "www.nintendo.com" && url.pathname.startsWith("/hk/") &&
      !["", "index.html", "index.htm"].includes(url.pathname.slice(4))) ? url.href : "";
  } catch { return ""; }
}

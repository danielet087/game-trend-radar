/** The one address search engines should list for what this page shows now. */
export function setCanonical(path, document = globalThis.document, base = globalThis.location?.href) {
  if (!document?.head || !base) return;
  let link = document.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.rel = 'canonical';
    document.head.append(link);
  }
  link.href = new URL(path, base).href;
}

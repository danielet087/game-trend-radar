/** Fades content in where its placeholder stood (0.2s); at once when motion is off. */
export function arrive(...elements) {
  if (globalThis.window?.RadarMotion?.enabled === false) return;
  for (const element of elements) element?.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 200, easing: 'ease' });
}

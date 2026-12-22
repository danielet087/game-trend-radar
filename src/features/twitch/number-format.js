// Viewer and channel counts on the Twitch pages are mostly medians, so half a
// viewer can show up (1,149,646.5). From 100 up the decimal tells nothing and
// is rounded away; smaller counts keep one decimal.
const decimal = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 1 });
const whole = new Intl.NumberFormat('zh-TW', { maximumFractionDigits: 0 });

export function formatCount(value) {
  return Math.abs(value) >= 100 ? whole.format(value) : decimal.format(value);
}

/** Two significant figures, in 萬 from 10,000: 57 萬, 3.6 萬, 2,200, 170, 28. */
export function compactCount(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value < 100) return formatCount(Math.round(value));
  const step = 10 ** (Math.floor(Math.log10(value)) - 1);
  const rounded = Math.round(value / step) * step;
  return rounded >= 10000 ? `${formatCount(rounded / 10000)} 萬` : formatCount(rounded);
}

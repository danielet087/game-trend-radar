// Small line icons for 平台版本's gold bar and the title card (2026-12-06): the
// crown of an edition that plays early, and the clock of its countdown.
const SVG = 'http://www.w3.org/2000/svg';
const CROWN = [['path', { d: 'M3 8l5 4 4-7 4 7 5-4-2 11H5z' }]];
const CLOCK = [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]];

function icon(document, shapes, size, width) {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [name, value] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }))
    svg.setAttribute(name, String(value));
  for (const [tag, attributes] of shapes) {
    const shape = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, String(value));
    svg.append(shape);
  }
  return svg;
}

export const crownIcon = (document, size = 20, width = 2) => icon(document, CROWN, size, width);
export const clockIcon = (document, size = 14) => icon(document, CLOCK, size, 2.2);

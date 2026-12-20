// thumbnail.ts — a small picture of a look, drawn from the theme data as SVG (no map engine, no
// downloads): the floor with a few rooms, walls, the route with its casing and dashes, the "you are
// here" dot, the destination pin and the bottom panel with its main button. Used by the Studio's theme
// list and the phone's Display & accessibility grid.
import type { Theme } from '../theme';

const W = 120;
const H = 90;

/** Escapes a value for an SVG attribute. */
const attr = (v: string | number) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The look as an SVG document (120 × 90). */
export function themeThumbnailSvg(theme: Theme): string {
  const t = theme.rooms.types;
  const room = (x: number, y: number, w: number, h: number, s: { fill: string; outline: string }) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="1.5" fill="${attr(s.fill)}" stroke="${attr(s.outline)}" stroke-width="${Math.min(2, Math.max(0.6, theme.rooms.outlineWidthPx * 0.6))}"/>`;
  const label = (x: number, y: number, w: number) =>
    `<rect x="${x}" y="${y}" width="${w}" height="2.6" rx="1.3" fill="${attr(theme.labels.color)}" stroke="${attr(theme.labels.haloColor)}" stroke-width="1.2" paint-order="stroke"/>`;
  const r = theme.route;
  const routePath = 'M 22 58 L 22 40 L 86 40 L 86 22';
  const scale = 0.42; // route widths in px → thumbnail units
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`,
    `<rect width="${W}" height="${H}" fill="${attr(theme.map.background)}"/>`,
    // The floor slab.
    `<rect x="6" y="6" width="108" height="60" rx="3" fill="${attr(theme.map.floor)}" stroke="${attr(theme.map.floorOutline)}" stroke-width="1"/>`,
    room(10, 10, 26, 24, t.classroom),
    room(38, 10, 22, 24, t.lab),
    room(62, 10, 18, 24, t.office),
    room(28, 46, 26, 16, t.library),
    room(56, 46, 18, 16, t.restroom),
    room(92, 10, 18, 24, t.hall),
    room(76, 46, 34, 16, t.canteen),
    label(15, 21, 14),
    label(42, 21, 12),
    label(33, 53, 14),
    label(82, 53, 16),
    // Walls along the corridor.
    `<path d="M 10 35.5 H 90 M 26 44.5 H 110" stroke="${attr(theme.walls.color)}" stroke-width="${Math.min(1.6, Math.max(0.6, theme.walls.width2dPx * 0.5))}" fill="none"/>`,
    // The route: casing, line, moving dashes.
    `<path d="${routePath}" fill="none" stroke="${attr(r.casingColor)}" stroke-width="${Math.max(2.5, r.casingWidthPx * scale)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path d="${routePath}" fill="none" stroke="${attr(r.color)}" stroke-opacity="${Math.max(0.6, r.opacity)}" stroke-width="${Math.max(1.6, r.widthPx * scale)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    `<path d="${routePath}" fill="none" stroke="${attr(r.flowColor)}" stroke-width="${Math.max(0.6, r.flowWidthPx * scale)}" stroke-dasharray="${r.flowDash[0] * 1.6} ${r.flowDash[1] * 1.6}" stroke-linecap="round"/>`,
    // Destination pin and "you are here".
    `<circle cx="86" cy="22" r="${Math.max(2.8, r.destinationRadiusPx * 0.45)}" fill="${attr(r.destinationColor)}" stroke="${attr(r.destinationStroke)}" stroke-width="1.2"/>`,
    `<circle cx="22" cy="58" r="${Math.max(3, theme.marker.dotSizePx * 0.2)}" fill="${attr(theme.marker.color)}" stroke="${attr(theme.marker.ringColor)}" stroke-width="${Math.max(1, theme.marker.ringWidthPx * 0.45)}"/>`,
    // The bottom panel: a line of text and the main button.
    `<rect x="0" y="70" width="${W}" height="20" fill="${attr(theme.ui.sheet)}"/>`,
    `<rect x="0" y="70" width="${W}" height="0.8" fill="${attr(theme.ui.border)}"/>`,
    `<rect x="8" y="75" width="44" height="3.2" rx="1.6" fill="${attr(theme.ui.text)}"/>`,
    `<rect x="8" y="81" width="30" height="2.6" rx="1.3" fill="${attr(theme.ui.textMuted)}"/>`,
    `<rect x="74" y="74" width="38" height="12" rx="${Math.min(6, theme.ui.buttonRadiusPx * 0.35)}" fill="${attr(theme.ui.primary)}"/>`,
    `<rect x="83" y="78.8" width="20" height="2.4" rx="1.2" fill="${attr(theme.ui.primaryText)}"/>`,
    `</svg>`,
  ];
  return parts.join('');
}

/** The thumbnail as a data: URL for an <img> (cached per theme object). */
const urls = new WeakMap<Theme, string>();
export function themeThumbnailUrl(theme: Theme): string {
  let url = urls.get(theme);
  if (!url) urls.set(theme, (url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(themeThumbnailSvg(theme))}`));
  return url;
}

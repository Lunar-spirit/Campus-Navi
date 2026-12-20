// readability.ts — plain-English warnings for a theme that would be hard to read on a phone in a
// corridor, each with an automatic fix ("Fix for me"). Pure: a theme in, issues out.
import { colorDistance, contrastRatio, ensureContrast, flattenOver, mixColors, parseColor } from '../colors';
import type { Theme } from '../theme';
import type { Decor } from '../schema';
import { decorLook, decorName } from '../decor';

export const TEXT_CONTRAST = 4.5; // WCAG AA for normal text
export const SHAPE_CONTRAST = 3; // WCAG AA for icons, lines and shapes
export const MIN_LABEL_PX = 11;
export const MIN_INSTRUCTION_PX = 16;
export const MIN_ROUTE_DISTANCE = 25; // ΔE between the route and room colours
export const MIN_FADE_OPACITY = 0.1;

export interface ReadabilityIssue {
  id: string;
  group: string; // which control group to open (see fields.ts)
  message: string;
  fix: (theme: Theme) => Theme;
}

const ratio = (n: number) => `${n.toFixed(1)}:1`;
const rgbString = (c: { r: number; g: number; b: number }) => `rgb(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)})`;

/** A room or decoration colour as it really appears: its fill (with its opacity) over the floor. */
function shownFill(theme: Theme, fill: string, opacity = theme.rooms.fillOpacity): string {
  const c = parseColor(fill);
  if (!c) return fill;
  const flat = flattenOver(`rgba(${c.r}, ${c.g}, ${c.b}, ${c.a * opacity})`, theme.map.floor);
  return flat ? rgbString(flat) : fill;
}

/** Every background a route or label is drawn on: the floor, each room colour and each decoration preset. */
function mapBackgrounds(theme: Theme): { name: string; color: string }[] {
  const out = [{ name: 'the floor', color: theme.map.floor }];
  const seen = new Set<string>([theme.map.floor.toLowerCase()]);
  for (const [type, style] of Object.entries(theme.rooms.types)) {
    const color = shownFill(theme, style.fill);
    if (seen.has(color.toLowerCase())) continue;
    seen.add(color.toLowerCase());
    out.push({ name: `${style.name ?? type} rooms`, color });
  }
  for (const style of Object.values(theme.decor.presets)) {
    const color = shownFill(theme, style.fill, style.opacity);
    if (seen.has(color.toLowerCase())) continue;
    seen.add(color.toLowerCase());
    out.push({ name: `“${style.name}” decoration`, color });
  }
  return out;
}

/** Contrast of map labels on a colour (they sit on their halo when it's thick enough). */
function labelContrastOn(theme: Theme, color: string): number {
  const halo = theme.labels.haloWidthPx >= 1.5 ? flattenOver(theme.labels.haloColor, color) : null;
  const behind = halo ? rgbString(halo) : color;
  return contrastRatio(theme.labels.color, behind, behind);
}

/**
 * A block that uses its own colour instead of its preset's: is the route, or the block's label, hard
 * to see on it? (Preset colours are checked with the theme.) A plain-English message, or null.
 */
export function decorColourProblem(theme: Theme, d: Decor): string | null {
  if (d.fill === undefined && d.opacity === undefined) return null;
  const look = decorLook(theme, d);
  const color = shownFill(theme, look.fill, look.opacity);
  const name = decorName(theme, d).replace(/^a /, 'A ');
  if (colorDistance(theme.route.color, color, theme.map.floor) < MIN_ROUTE_DISTANCE) return `${name}: its colour is too close to the route colour, so the route can get lost on it. Pick another colour.`;
  const c = labelContrastOn(theme, color);
  if (d.label && c < TEXT_CONTRAST) return `${name}: its label is hard to read on this colour (contrast ${ratio(c)}, needs ${ratio(TEXT_CONTRAST)}). Pick another colour.`;
  return null;
}

/** Lowest contrast of room labels over any room colour (labels sit on their halo when it's thick enough). */
function labelContrast(theme: Theme): { value: number; worst: string } {
  let value = Infinity;
  let worst = '';
  for (const bg of mapBackgrounds(theme)) {
    const c = labelContrastOn(theme, bg.color);
    if (c < value) {
      value = c;
      worst = bg.name;
    }
  }
  return { value, worst };
}

/** A route colour that stands out from every room and the floor (keeps the old one if it's fine). */
const ROUTE_CANDIDATES = ['#2563eb', '#4f46e5', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#0891b2', '#059669', '#111827', '#ffd400', '#22d3ee', '#f8fafc'];
function routeSeparation(theme: Theme, color: string): number {
  return Math.min(...mapBackgrounds(theme).map((bg) => colorDistance(color, bg.color, theme.map.floor)));
}
function routeVisible(theme: Theme, color: string): boolean {
  const r = theme.route;
  const lineOk = contrastRatio(color, theme.map.floor) >= SHAPE_CONTRAST;
  const casingOk = r.casingWidthPx >= r.widthPx + 2 && contrastRatio(r.casingColor, theme.map.floor) >= SHAPE_CONTRAST && contrastRatio(color, r.casingColor) >= SHAPE_CONTRAST;
  return lineOk || casingOk;
}
function bestRouteColor(theme: Theme): string {
  let best = theme.route.color;
  let bestScore = -Infinity;
  for (const c of ROUTE_CANDIDATES) {
    const score = routeSeparation(theme, c) + (routeVisible(theme, c) ? 100 : 0) - colorDistance(c, theme.route.color) * 0.2;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

/** Contrast check between a text colour and its background, fixed by nudging the text colour. */
function textIssue(
  theme: Theme,
  id: string,
  group: string,
  what: string,
  get: (t: Theme) => [string, string],
  set: (t: Theme, value: string) => Theme,
  needed = TEXT_CONTRAST,
  adjust: 'text' | 'background' = 'text',
): ReadabilityIssue | null {
  const [fg, bg] = get(theme);
  const c = contrastRatio(fg, bg);
  if (c >= needed) return null;
  return {
    id,
    group,
    message: `Hard to read: ${what} (contrast ${ratio(c)}, needs at least ${ratio(needed)}).`,
    fix: (t) => {
      const [f, b] = get(t);
      return set(t, adjust === 'text' ? ensureContrast(f, b, needed) : ensureContrast(b, f, needed));
    },
  };
}

export function checkReadability(theme: Theme): ReadabilityIssue[] {
  const issues: (ReadabilityIssue | null)[] = [];
  const ui = (t: Theme, patch: Partial<Theme['ui']>): Theme => ({ ...t, ui: { ...t.ui, ...patch } });

  issues.push(textIssue(theme, 'ui-text', 'ui', 'text on the panels', (t) => [t.ui.text, t.ui.sheet], (t, v) => ui(t, { text: v })));
  issues.push(textIssue(theme, 'ui-muted', 'ui', 'grey text on the panels', (t) => [t.ui.textMuted, t.ui.sheet], (t, v) => ui(t, { textMuted: v })));
  issues.push(textIssue(theme, 'ui-primary-text', 'ui', 'text on the main buttons', (t) => [t.ui.primaryText, t.ui.primary], (t, v) => ui(t, { primaryText: v })));
  issues.push(
    textIssue(theme, 'ui-primary-soft', 'ui', 'room numbers in the search list', (t) => [t.ui.primary, t.ui.primarySoft], (t, v) => ui(t, { primarySoft: v }), TEXT_CONTRAST, 'background'),
  );
  issues.push(textIssue(theme, 'ui-success', 'ui', 'the “You have arrived” message', (t) => [t.ui.successText, t.ui.successSoft], (t, v) => ui(t, { successText: v })));
  issues.push(textIssue(theme, 'ui-warning', 'ui', 'warning notes', (t) => [t.ui.warningText, t.ui.warning], (t, v) => ui(t, { warningText: v })));

  // Room labels over every room colour.
  const lc = labelContrast(theme);
  if (lc.value < TEXT_CONTRAST) {
    issues.push({
      id: 'labels-contrast',
      group: 'labels',
      message: `Room numbers are hard to read on ${lc.worst} (contrast ${ratio(lc.value)}, needs ${ratio(TEXT_CONTRAST)}).`,
      fix: (t) => {
        // Give labels a solid halo in the opposite brightness, then make sure the text stands out on it.
        const dark = contrastRatio(t.labels.color, '#ffffff') > contrastRatio(t.labels.color, '#000000');
        const haloColor = dark ? 'rgba(255,255,255,0.92)' : 'rgba(10,14,26,0.9)';
        let next: Theme = { ...t, labels: { ...t.labels, haloColor, haloWidthPx: Math.max(2.5, t.labels.haloWidthPx) } };
        let guard = 0;
        while (labelContrast(next).value < TEXT_CONTRAST && guard++ < 30) {
          next = { ...next, labels: { ...next.labels, color: mixColors(next.labels.color, dark ? '#000000' : '#ffffff', 0.25) } };
        }
        return next;
      },
    });
  }

  // Tiny text.
  if (theme.labels.fontSizePx < MIN_LABEL_PX) {
    issues.push({
      id: 'labels-size',
      group: 'labels',
      message: `Room numbers are tiny (${theme.labels.fontSizePx}px). Use at least ${MIN_LABEL_PX}px so people can read them while walking.`,
      fix: (t) => ({ ...t, labels: { ...t.labels, fontSizePx: 12 } }),
    });
  }
  if (theme.ui.instructionSizePx < MIN_INSTRUCTION_PX) {
    issues.push({
      id: 'instruction-size',
      group: 'ui',
      message: `Directions text is small (${theme.ui.instructionSizePx}px). Use at least ${MIN_INSTRUCTION_PX}px.`,
      fix: (t) => ui(t, { instructionSizePx: 19 }),
    });
  }

  // The route must stand out from the rooms and the floor.
  const sep = mapBackgrounds(theme)
    .map((bg) => ({ bg, d: colorDistance(theme.route.color, bg.color, theme.map.floor) }))
    .sort((a, b) => a.d - b.d)[0];
  const visible = routeVisible(theme, theme.route.color);
  if (sep.d < MIN_ROUTE_DISTANCE || !visible) {
    issues.push({
      id: 'route-colour',
      group: 'route',
      message: !visible
        ? 'The route line hardly shows on the floor. Pick a stronger colour or a contrasting casing.'
        : `The route colour is too close to ${sep.bg.name}, so the route can get lost on the map.`,
      fix: (t) => {
        const color = bestRouteColor(t);
        const stepColor = mixColors(color, contrastRatio(color, '#000000') > contrastRatio(color, '#ffffff') ? '#000000' : '#ffffff', 0.25);
        const next: Theme = { ...t, route: { ...t.route, color, stepColor, flowColor: ensureContrast(t.route.flowColor, color, SHAPE_CONTRAST) } };
        if (routeVisible(next, color)) return next;
        const casingColor = ensureContrast(t.route.casingColor, t.map.floor, SHAPE_CONTRAST);
        return { ...next, route: { ...next.route, casingColor, casingWidthPx: Math.max(next.route.casingWidthPx, next.route.widthPx + 4) } };
      },
    });
  }

  // Destination pin vs the route.
  if (colorDistance(theme.route.destinationColor, theme.route.color) < MIN_ROUTE_DISTANCE) {
    issues.push({
      id: 'destination-colour',
      group: 'route',
      message: 'The destination pin is the same colour as the route, so the end of the route is hard to spot.',
      fix: (t) => {
        const options = ['#ef4444', '#e11d48', '#f97316', '#111827', '#22c55e'];
        const best = options.sort((a, b) => colorDistance(b, t.route.color) - colorDistance(a, t.route.color))[0];
        return { ...t, route: { ...t.route, destinationColor: best } };
      },
    });
  }

  // "You are here" marker on the floor.
  const markerOk =
    contrastRatio(theme.marker.color, theme.map.floor) >= SHAPE_CONTRAST ||
    (theme.marker.ringWidthPx >= 2 && contrastRatio(theme.marker.ringColor, theme.map.floor) >= SHAPE_CONTRAST);
  if (!markerOk) {
    issues.push({
      id: 'marker-contrast',
      group: 'marker',
      message: `The “you are here” dot blends into the floor (contrast ${ratio(contrastRatio(theme.marker.color, theme.map.floor))}).`,
      fix: (t) => {
        const color = ensureContrast(t.marker.color, t.map.floor, SHAPE_CONTRAST + 0.5);
        return { ...t, marker: { ...t.marker, color, coneColor: color } };
      },
    });
  }

  // Far rooms fading away completely.
  if (theme.fading.opacity < MIN_FADE_OPACITY) {
    issues.push({
      id: 'fade-too-strong',
      group: 'fading',
      message: 'Far-away rooms fade out almost completely, so people lose track of where they are.',
      fix: (t) => ({ ...t, fading: { ...t.fading, opacity: 0.2 } }),
    });
  }

  return issues.filter((i): i is ReadabilityIssue => i !== null);
}

/** Applies every fix (a few rounds, as one fix can affect another check). */
export function fixAllReadability(theme: Theme): Theme {
  let t = theme;
  for (let round = 0; round < 4; round++) {
    const issues = checkReadability(t);
    if (!issues.length) break;
    for (const issue of issues) t = issue.fix(t);
  }
  return t;
}

/**
 * The lowest contrast of any text in the look: the panel texts, button and note texts, and room
 * numbers over every room colour. AA needs 4.5:1, AAA (the high-contrast looks) 7:1.
 */
export function lowestTextContrast(theme: Theme): { value: number; what: string } {
  const u = theme.ui;
  const pairs: [string, string, string][] = [
    ['panel text', u.text, u.sheet],
    ['grey panel text', u.textMuted, u.sheet],
    ['button text', u.primaryText, u.primary],
    ['search list numbers', u.primary, u.primarySoft],
    ['arrived message', u.successText, u.successSoft],
    ['warning notes', u.warningText, u.warning],
  ];
  let best = { value: Infinity, what: '' };
  for (const [what, fg, bg] of pairs) {
    const c = contrastRatio(fg, bg);
    if (c < best.value) best = { value: c, what };
  }
  const labels = labelContrast(theme);
  if (labels.value < best.value) best = { value: labels.value, what: `room numbers on ${labels.worst}` };
  return best;
}

/** Lowest ΔE between the route and the floor, any room colour or decoration preset (MIN_ROUTE_DISTANCE is enough). */
export function routeSeparationFromRooms(theme: Theme, see: (color: string) => string = (c) => c): number {
  return Math.min(...mapBackgrounds(theme).map((bg) => colorDistance(see(flattenHex(theme.route.color, theme.map.floor)), see(flattenHex(bg.color, theme.map.floor)))));
}

function flattenHex(color: string, over: string): string {
  const c = flattenOver(color, over);
  return c ? rgbString(c) : color;
}

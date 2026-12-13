// decor.ts — decoration blocks (lawns, pillars, parking...): their outline, their look from the
// theme, and how a "Show in search" block becomes a place to walk to. Decoration is never part of the
// routing graph: a searchable block only borrows the nearest existing path point.
import type { Decor, DecorShape, Floor, Point, Room } from './schema';
import { decorPresetStyle, type Theme } from './theme';
import { distance } from './graph';
import { distanceToPolygon, distanceToSegment, polygonCenter, segmentInsidePolygon } from './geometry';

/** A shape with every point moved by `f` (and lengths scaled, e.g. when the plan is calibrated). */
export function mapDecorShape(shape: DecorShape, f: (p: Point) => Point, scale = 1): DecorShape {
  if (shape.kind === 'circle') return { ...shape, center: f(shape.center), radiusM: shape.radiusM * scale };
  if (shape.kind === 'line') return { ...shape, points: shape.points.map(f), widthM: shape.widthM * scale };
  return { ...shape, points: shape.points.map(f) };
}

const CIRCLE_SIDES = 32;
const MITER_LIMIT = 3; // sharp bends in a line don't stick out further than this × half its width

/** The block's outline as a polygon: circles get many sides, lines become a band. */
export function decorPolygon(shape: DecorShape, circleSides = CIRCLE_SIDES): Point[] {
  if (shape.kind === 'circle') {
    return Array.from({ length: circleSides }, (_, i) => {
      const a = (i / circleSides) * 2 * Math.PI;
      return { x: shape.center.x + shape.radiusM * Math.cos(a), y: shape.center.y + shape.radiusM * Math.sin(a) };
    });
  }
  if (shape.kind !== 'line') return shape.points;
  const pts = shape.points.filter((p, i) => i === 0 || distance(p, shape.points[i - 1]) > 1e-6);
  if (pts.length < 2) return [];
  const half = shape.widthM / 2;
  const normals = pts.slice(1).map((b, i) => {
    const a = pts[i];
    const len = distance(a, b);
    return { x: -(b.y - a.y) / len, y: (b.x - a.x) / len };
  });
  const left: Point[] = [];
  const right: Point[] = [];
  pts.forEach((p, i) => {
    const n1 = normals[Math.max(0, i - 1)];
    const n2 = normals[Math.min(normals.length - 1, i)];
    const sum = { x: n1.x + n2.x, y: n1.y + n2.y };
    const size = Math.hypot(sum.x, sum.y);
    const n = size < 1e-6 ? n2 : { x: sum.x / size, y: sum.y / size }; // straight back: keep one side's normal
    const reach = half * Math.min(MITER_LIMIT, 1 / Math.max(1e-6, n.x * n2.x + n.y * n2.y));
    left.push({ x: p.x + n.x * reach, y: p.y + n.y * reach });
    right.push({ x: p.x - n.x * reach, y: p.y - n.y * reach });
  });
  return [...left, ...right.reverse()];
}

/** The middle of a block (where its label goes). For a line: halfway along it. */
export function decorCenter(shape: DecorShape): Point {
  if (shape.kind === 'circle') return shape.center;
  if (shape.kind !== 'line') return polygonCenter(shape.points);
  const total = shape.points.slice(1).reduce((s, p, i) => s + distance(shape.points[i], p), 0);
  let left = total / 2;
  for (let i = 1; i < shape.points.length; i++) {
    const a = shape.points[i - 1];
    const b = shape.points[i];
    const len = distance(a, b);
    if (len > 0 && left <= len) return { x: a.x + ((b.x - a.x) * left) / len, y: a.y + ((b.y - a.y) * left) / len };
    left -= len;
  }
  return shape.points[0];
}

// ─── Look ────────────────────────────────────────────────

const THEME_REF = 'theme:';

/** A value that follows a theme colour, e.g. themeColorRef('decor.presets.lawn.fill'). */
export const themeColorRef = (path: string): string => THEME_REF + path;

/** A block's colour: a theme reference looked up, or the colour itself. A reference to nothing = fallback. */
export function resolveDecorColor(theme: Theme, value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  if (!value.startsWith(THEME_REF)) return value;
  const found = value
    .slice(THEME_REF.length)
    .split('.')
    .reduce<unknown>((v, key) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined), theme);
  return typeof found === 'string' ? found : fallback;
}

export interface DecorLook {
  fill: string;
  opacity: number;
  outline: string;
  outlineWidthPx: number;
  heightM: number;
  icon: string;
}

/** How a block is drawn: its own settings, the rest from its preset. */
export function decorLook(theme: Theme, d: Decor): DecorLook {
  const p = decorPresetStyle(theme, d.preset);
  return {
    fill: resolveDecorColor(theme, d.fill, p.fill),
    opacity: d.opacity ?? p.opacity,
    outline: resolveDecorColor(theme, d.outline, p.outline),
    outlineWidthPx: d.outlineWidthPx ?? p.outlineWidthPx,
    heightM: d.heightM ?? p.heightM,
    icon: d.icon ?? p.icon,
  };
}

/** The text on the map: icon and label ('' = nothing to write). */
export function decorMapLabel(theme: Theme, d: Decor): string {
  const icon = theme.labels.showIcons ? decorLook(theme, d).icon : '';
  return [icon, d.label].filter(Boolean).join(' ');
}

/** What a block is called in messages: “Main lawn”, or a “Pillar” block when it has no label. */
export function decorName(theme: Theme, d: Decor): string {
  return d.label ? `“${d.label}”` : `a “${decorPresetStyle(theme, d.preset).name}” block`;
}

/** Colours to offer first: the decoration presets, then the main colours of the map. No repeats. */
export function decorPalette(theme: Theme): Array<{ value: string; name: string; color: string }> {
  const all = [
    ...Object.entries(theme.decor.presets).map(([id, p]) => ({ path: `decor.presets.${id}.fill`, name: p.name, color: p.fill })),
    { path: 'map.floor', name: 'Floor', color: theme.map.floor },
    { path: 'map.floorOutline', name: 'Floor edge', color: theme.map.floorOutline },
    { path: 'walls.color', name: 'Walls', color: theme.walls.color },
    { path: 'outdoor.ground', name: 'Grounds', color: theme.outdoor.ground },
    { path: 'outdoor.path', name: 'Walkways', color: theme.outdoor.path },
    { path: 'outdoor.building', name: 'Buildings', color: theme.outdoor.building },
    { path: 'ui.primarySoft', name: 'Light main colour', color: theme.ui.primarySoft },
  ];
  const seen = new Set<string>();
  return all
    .filter(({ color }) => {
      const key = color.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((c) => ({ value: themeColorRef(c.path), name: c.name, color: c.color }));
}

// ─── Search ──────────────────────────────────────────────

/** The path point nearest to a block (0 m when it is inside the block). Room doors don't count. */
export function nearestPathNode(floor: Floor, d: Pick<Decor, 'shape'>): { nodeId: string; distanceM: number } | null {
  const ring = decorPolygon(d.shape);
  const joined = new Set(floor.edges.flatMap((e) => [e.from, e.to]));
  let best: { nodeId: string; distanceM: number } | null = null;
  for (const n of floor.nodes) {
    if (n.kind === 'door' || !joined.has(n.id)) continue;
    const distanceM = distanceToPolygon(n, ring);
    if (!best || distanceM < best.distanceM) best = { nodeId: n.id, distanceM };
  }
  return best;
}

/** How near any path line comes to an outline (0 m when it crosses it; Infinity without paths). Door stubs don't count. */
export function nearestPathLineM(floor: Floor, ring: Point[]): number {
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  let best = Infinity;
  for (const e of floor.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b || a.kind === 'door' || b.kind === 'door') continue;
    if (segmentInsidePolygon(a, b, ring)) return 0;
    best = Math.min(best, distanceToPolygon(a, ring), distanceToPolygon(b, ring), ...ring.map((p) => distanceToSegment(p, a, b)));
  }
  return best;
}

export const LANDMARK_ICON = '📍'; // stands in for the room number when a block has no icon

/**
 * Blocks with "Show in search", as places to pick: shaped like a room so search, favourites and links
 * work the same, with the nearest path point as the "door". The floor itself (and its routes) stays as it is.
 */
export function decorPlaces(floor: Floor, theme: Theme): Room[] {
  return floor.decor.flatMap((d) => {
    const near = d.searchable && d.label ? nearestPathNode(floor, d) : null;
    if (!near) return [];
    return [{ id: d.id, label: decorLook(theme, d).icon || LANDMARK_ICON, name: d.label, type: 'other', polygon: decorPolygon(d.shape), doorNodes: [near.nodeId], aliases: [], hidden: false }];
  });
}

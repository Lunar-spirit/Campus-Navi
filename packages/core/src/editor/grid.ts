// grid.ts — the measuring grid the Studio draws over a calibrated floor, and snapping to it.
// Everything is in meters; turning the grid is clockwise, like every bearing in this project.
import type { Point } from '../schema';
import { distance } from '../graph';
import { closestPointOnSegment } from '../geometry';
import { decorPolygon } from '../decor';
import { defaultGrid, type Grid, type StudioDoc } from './doc';
import { CORNER_SNAP_M, WALL_SNAP_M, snapCorner, snapTarget } from './ops';

/** The open floor's grid (the default one, hidden, until it is changed). */
export const gridOf = (doc: StudioDoc): Grid => doc.grid ?? defaultGrid;

export const setGrid = (doc: StudioDoc, patch: Partial<Grid>): StudioDoc => ({ ...doc, grid: { ...gridOf(doc), ...patch } });

/** A grid in meters only makes sense once the plan is to scale (or when drawing without a plan). */
export const gridReady = (doc: StudioDoc): boolean => !doc.calibration || doc.calibration.calibrated;

function axes(rotationDeg: number): { u: Point; v: Point } {
  const t = (rotationDeg * Math.PI) / 180;
  return { u: { x: Math.cos(t), y: -Math.sin(t) }, v: { x: Math.sin(t), y: Math.cos(t) } };
}

/** Map point → the grid's own along / across meters. */
function toGrid(p: Point, g: Grid): { a: number; b: number } {
  const { u, v } = axes(g.rotationDeg);
  const d = { x: p.x - g.origin.x, y: p.y - g.origin.y };
  return { a: d.x * u.x + d.y * u.y, b: d.x * v.x + d.y * v.y };
}

function fromGrid(a: number, b: number, g: Grid): Point {
  const { u, v } = axes(g.rotationDeg);
  const clean = (n: number) => Math.round(n * 1e6) / 1e6 + 0; // no 2.0000000004 (or -0) in the files
  return { x: clean(g.origin.x + a * u.x + b * v.x), y: clean(g.origin.y + a * u.y + b * v.y) };
}

/** The grid crossing nearest to a point. */
export function snapToGrid(p: Point, g: Grid): Point {
  const { a, b } = toGrid(p, g);
  return fromGrid(Math.round(a / g.spacingM) * g.spacingM, Math.round(b / g.spacingM) * g.spacingM, g);
}

export interface GridLine {
  from: Point;
  to: Point;
  major: boolean; // every 5th line, drawn stronger
}

/**
 * The grid lines covering a box. Zoomed far out, lines closer than minGapM are thinned (2×, 5×, 10×...)
 * so the map never fills with lines; the ones that stay are still true grid lines.
 */
export function gridLines(g: Grid, min: Point, max: Point, minGapM = 0): GridLine[] {
  const every = [1, 2, 5, 10, 20, 50, 100, 200, 500].find((k) => g.spacingM * k >= minGapM) ?? 1000;
  const step = g.spacingM * every;
  const corners = [min, max, { x: min.x, y: max.y }, { x: max.x, y: min.y }].map((p) => toGrid(p, g));
  const range = (key: 'a' | 'b') => [Math.floor(Math.min(...corners.map((c) => c[key])) / step), Math.ceil(Math.max(...corners.map((c) => c[key])) / step)] as const;
  const [a0, a1] = range('a');
  const [b0, b1] = range('b');
  const out: GridLine[] = [];
  for (let i = a0; i <= a1; i++) out.push({ from: fromGrid(i * step, b0 * step, g), to: fromGrid(i * step, b1 * step, g), major: i % 5 === 0 });
  for (let j = b0; j <= b1; j++) out.push({ from: fromGrid(a0 * step, j * step, g), to: fromGrid(a1 * step, j * step, g), major: j % 5 === 0 });
  return out;
}

/** Turns and shifts the grid so it lies along the longest side of an outline (e.g. a room on a tilted plan). */
export function alignGrid(g: Grid, outline: Point[]): Grid {
  let best = { len: 0, a: outline[0], b: outline[0] };
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length];
    if (distance(a, b) > best.len) best = { len: distance(a, b), a, b };
  });
  if (!best.len) return g;
  const clockwise = (-Math.atan2(best.b.y - best.a.y, best.b.x - best.a.x) * 180) / Math.PI;
  return { ...g, rotationDeg: tidyRotation(clockwise), origin: { x: best.a.x, y: best.a.y } };
}

/** A grid looks the same every quarter turn: keep the angle between −45 and 45. */
export function tidyRotation(deg: number): number {
  const r = ((((deg + 45) % 90) + 90) % 90) - 45;
  return Math.round(r * 100) / 100 + 0;
}

export type Snapped = 'corner' | 'wall' | 'grid' | 'square' | null;

export interface SnapOptions {
  previous?: Point[]; // corners placed so far (a new side is squared up with the last one)
  ignore?: boolean; // Alt is held: exactly where you click
  decor?: boolean; // also join the corners and sides of decoration blocks
}

/**
 * Where a drawing click lands. Existing corners win, then walls, then the grid (when snapping to it
 * is on), then squaring up with the previous side. Holding Alt switches all of it off.
 */
export function snapDrawing(doc: StudioDoc, at: Point, o: SnapOptions = {}): { point: Point; snapped: Snapped } {
  if (o.ignore) return { point: at, snapped: null };
  const room = snapCorner(doc, at);
  if (room.snapped === 'corner') return room;
  const rings = o.decor ? doc.floor.decor.filter((d) => d.shape.kind !== 'circle').map((d) => decorPolygon(d.shape)) : [];
  const corners = rings
    .flat()
    .map((p) => ({ point: { x: p.x, y: p.y }, d: distance(p, at) }))
    .filter((c) => c.d <= CORNER_SNAP_M)
    .sort((x, y) => x.d - y.d);
  if (corners.length) return { point: corners[0].point, snapped: 'corner' };
  if (room.snapped === 'wall') return room;
  const sides = rings
    .flatMap((ring) => ring.map((a, i) => closestPointOnSegment(at, a, ring[(i + 1) % ring.length])))
    .filter((c) => c.distance <= WALL_SNAP_M)
    .sort((x, y) => x.distance - y.distance);
  if (sides.length) return { point: sides[0].point, snapped: 'wall' };
  if (gridSnaps(doc)) return { point: snapToGrid(at, gridOf(doc)), snapped: 'grid' };
  return snapCorner(doc, at, o.previous);
}

const gridSnaps = (doc: StudioDoc) => gridOf(doc).snap && gridReady(doc);

/** Where a Path tool click goes: path points, lines and walls join as always; otherwise the grid, if snapping is on. */
export function snapPathPoint(doc: StudioDoc, at: Point, ignore = false): Point {
  if (ignore || !gridSnaps(doc) || snapTarget(doc, at) || snapCorner(doc, at).snapped) return at;
  return snapToGrid(at, gridOf(doc));
}

/** Where something dragged freely (a path point, a whole block) lands: on the grid, if snapping is on. */
export function snapDrag(doc: StudioDoc, at: Point, ignore = false): Point {
  return ignore || !gridSnaps(doc) ? at : snapToGrid(at, gridOf(doc));
}

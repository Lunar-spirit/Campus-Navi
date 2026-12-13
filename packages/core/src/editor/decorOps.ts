// decorOps.ts — Studio edits for decoration blocks. Like every edit: a document in, a new one out.
// None of these touch rooms, doors, paths or walls.
import type { Decor, DecorShape, Point } from '../schema';
import { decorPresetStyle, defaultTheme } from '../theme';
import { distance } from '../graph';
import { mapDecorShape } from '../decor';
import { nextId, type StudioDoc } from './doc';

const withDecor = (doc: StudioDoc, decor: Decor[]): StudioDoc => ({ ...doc, floor: { ...doc.floor, decor } });

export const LINE_WIDTH_M = 0.15; // a new line block (a painted floor marking)

/** The switches a new block of this preset starts with. */
function presetSwitches(doc: StudioDoc, preset: string): Pick<Decor, 'layer' | 'solid'> {
  const p = decorPresetStyle(doc.theme ?? defaultTheme, preset);
  return { layer: p.layer, solid: p.solid };
}

export function addDecor(doc: StudioDoc, shape: DecorShape, preset: string): { doc: StudioDoc; decorId: string } {
  const { id, doc: d } = nextId(doc, 'decor');
  return { doc: withDecor(d, [...d.floor.decor, { id, preset, shape, searchable: false, ...presetSwitches(doc, preset) }]), decorId: id };
}

/** Changes some settings of a block. A setting given as undefined goes back to the preset's. */
export function updateDecor(doc: StudioDoc, decorId: string, patch: Partial<Omit<Decor, 'id'>>): StudioDoc {
  const apply = (d: Decor) => Object.fromEntries(Object.entries({ ...d, ...patch }).filter(([, v]) => v !== undefined)) as Decor;
  return withDecor(doc, doc.floor.decor.map((d) => (d.id === decorId ? apply(d) : d)));
}

/** Another preset: its whole look and switches apply; shape, label and "Show in search" stay. */
export function setDecorPreset(doc: StudioDoc, decorId: string, preset: string): StudioDoc {
  return updateDecor(doc, decorId, { preset, fill: undefined, opacity: undefined, outline: undefined, outlineWidthPx: undefined, heightM: undefined, icon: undefined, ...presetSwitches(doc, preset) });
}

const shifted = (shape: DecorShape, dx: number, dy: number) => mapDecorShape(shape, (p) => ({ x: p.x + dx, y: p.y + dy }));

export function moveDecor(doc: StudioDoc, decorId: string, dx: number, dy: number): StudioDoc {
  const d = doc.floor.decor.find((x) => x.id === decorId);
  return d ? updateDecor(doc, decorId, { shape: shifted(d.shape, dx, dy) }) : doc;
}

export function deleteDecor(doc: StudioDoc, decorId: string): StudioDoc {
  return withDecor(doc, doc.floor.decor.filter((d) => d.id !== decorId));
}

/** Pastes a copied block on the open floor (any floor), shifted a little, with its own new ID. */
export function pasteDecor(doc: StudioDoc, copied: Decor, dx: number, dy: number): { doc: StudioDoc; decorId: string } {
  const { id, doc: d } = nextId(doc, 'decor');
  return { doc: withDecor(d, [...d.floor.decor, { ...copied, id, shape: shifted(copied.shape, dx, dy) }]), decorId: id };
}

/** Draws a block above ("front") or below ("back") the other blocks on its side of the rooms. */
export function reorderDecor(doc: StudioDoc, decorId: string, to: 'front' | 'back'): StudioDoc {
  const d = doc.floor.decor.find((x) => x.id === decorId);
  if (!d) return doc;
  const others = doc.floor.decor.filter((x) => x.id !== decorId);
  return withDecor(doc, to === 'front' ? [...others, d] : [d, ...others]);
}

// ─── Rectangles (may be turned, e.g. along a turned grid) ───

/** The rectangle between two opposite corners, with its sides along a direction (clockwise degrees). */
export function rectFromCorners(a: Point, c: Point, rotationDeg = 0): Point[] {
  const t = (rotationDeg * Math.PI) / 180;
  const u = { x: Math.cos(t), y: -Math.sin(t) };
  const along = (c.x - a.x) * u.x + (c.y - a.y) * u.y;
  const b = { x: a.x + u.x * along, y: a.y + u.y * along };
  return [{ x: a.x, y: a.y }, b, { x: c.x, y: c.y }, { x: a.x + c.x - b.x, y: a.y + c.y - b.y }];
}

/** How a rectangle is turned (clockwise degrees of its first side). */
export function rectRotation(points: Point[]): number {
  return (-Math.atan2(points[1].y - points[0].y, points[1].x - points[0].x) * 180) / Math.PI;
}

/** One corner dragged: the opposite corner stays, and it stays a rectangle turned the same way. */
export function dragRectCorner(points: Point[], index: number, to: Point): Point[] {
  const fixed = points[(index + 2) % 4];
  const next = (index + 1) % 4;
  // The corner after the dragged one lies along side index → next from it.
  const a = points[index];
  const len = distance(a, points[next]);
  const u = { x: (points[next].x - a.x) / len, y: (points[next].y - a.y) / len };
  const along = (fixed.x - to.x) * u.x + (fixed.y - to.y) * u.y;
  const b = { x: to.x + u.x * along, y: to.y + u.y * along };
  const out = [...points];
  out[index] = to;
  out[next] = b;
  out[(index + 3) % 4] = { x: to.x + fixed.x - b.x, y: to.y + fixed.y - b.y };
  return out;
}

/** Width and depth of a rectangle, in meters. */
export const rectSize = (points: Point[]) => ({ width: distance(points[0], points[1]), depth: distance(points[1], points[2]) });

/** A rectangle given an exact size (its first corner stays). */
export function resizeRect(points: Point[], width: number, depth: number): Point[] {
  const now = rectSize(points);
  if (!(width > 0) || !(depth > 0) || !now.width || !now.depth) return points;
  const [a, b, c] = points;
  const ab = { x: ((b.x - a.x) / now.width) * width, y: ((b.y - a.y) / now.width) * width };
  const bc = { x: ((c.x - b.x) / now.depth) * depth, y: ((c.y - b.y) / now.depth) * depth };
  return [a, { x: a.x + ab.x, y: a.y + ab.y }, { x: a.x + ab.x + bc.x, y: a.y + ab.y + bc.y }, { x: a.x + bc.x, y: a.y + bc.y }];
}

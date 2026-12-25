// transform.ts — moving, turning, mirroring, scaling, lining up and spacing out a selection. Everything
// selected moves as one: a room takes its doors and walls along, path lines follow their points, and a
// sticker's facing direction turns with it. Meters in, meters out; turns are clockwise degrees.
import type { Point, Wall } from '../schema';
import { closestPointOnSegment } from '../geometry';
import { distance } from '../graph';
import { decorPolygon, mapDecorShape } from '../decor';
import { idMaker, type StudioDoc } from './doc';
import { gridOf, gridReady, snapToGrid } from './grid';
import { CORNER_SNAP_M, WALL_SNAP_M } from './ops';
import { arrangeOf, boxCenter, boxOf, itemKey, itemShapes, selectionBox, type Bounds, type Item } from './selection';

export type Transform =
  | { do: 'move'; dx: number; dy: number }
  | { do: 'rotate'; deg: number; center: Point }
  | { do: 'flip'; axis: 'horizontal' | 'vertical'; center: Point } // horizontal = left and right swap
  | { do: 'scale'; factor: number; center: Point };

const clean = (n: number) => Math.round(n * 1e6) / 1e6 + 0; // no 2.0000000004 (or -0) in the files
const cleanBearing = (b: number) => clean(((b % 360) + 360) % 360) % 360;

/** Where a transform puts a point. */
export function transformPoint(t: Transform): (p: Point) => Point {
  if (t.do === 'move') return (p) => ({ x: clean(p.x + t.dx), y: clean(p.y + t.dy) });
  const c = t.center;
  if (t.do === 'flip') return t.axis === 'horizontal' ? (p) => ({ x: clean(2 * c.x - p.x), y: p.y }) : (p) => ({ x: p.x, y: clean(2 * c.y - p.y) });
  if (t.do === 'scale') return (p) => ({ x: clean(c.x + (p.x - c.x) * t.factor), y: clean(c.y + (p.y - c.y) * t.factor) });
  const a = (t.deg * Math.PI) / 180;
  const quarter = t.deg % 90 === 0; // exact quarter turns
  const cos = quarter ? Math.round(Math.cos(a)) : Math.cos(a);
  const sin = quarter ? Math.round(Math.sin(a)) : Math.sin(a);
  return (p) => ({ x: clean(c.x + (p.x - c.x) * cos + (p.y - c.y) * sin), y: clean(c.y - (p.x - c.x) * sin + (p.y - c.y) * cos) });
}

/** Which way something facing `bearing` faces afterwards. */
export function transformBearing(t: Transform, bearing: number): number {
  if (t.do === 'rotate') return cleanBearing(bearing + t.deg);
  if (t.do === 'flip') return cleanBearing(t.axis === 'horizontal' ? -bearing : 180 - bearing);
  return bearing;
}

/** The path points a selection takes along: the selected ones, rooms' doors, and the ends of lines selected on their own. */
export function nodesWith(doc: StudioDoc, items: Item[]): Set<string> {
  const ids = new Set(items.filter((i) => i.kind === 'node').map((i) => i.id));
  const rooms = new Set(items.filter((i) => i.kind === 'room').map((i) => i.id));
  for (const r of doc.floor.rooms) if (rooms.has(r.id)) for (const d of r.doorNodes) ids.add(d);
  if (!ids.size && !rooms.size) {
    const edges = new Set(items.filter((i) => i.kind === 'edge').map((i) => i.id));
    for (const e of doc.floor.edges) if (edges.has(e.id)) (ids.add(e.from), ids.add(e.to));
  }
  return ids;
}

const spotKey = (p: Point) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
export const lineKey = (a: Point, b: Point) => [spotKey(a), spotKey(b)].sort().join('|');

/** One part of a floor and how it moves (several parts can move differently in one edit). */
export interface Part {
  items: Item[];
  t: Transform;
}

const doesNothing = (t: Transform) => (t.do === 'move' && !t.dx && !t.dy) || (t.do === 'rotate' && t.deg % 360 === 0) || (t.do === 'scale' && (t.factor === 1 || !(t.factor > 0)));

/** Moves / turns / mirrors / scales everything selected, keeping every connection. */
export const transformItems = (doc: StudioDoc, items: Item[], t: Transform): StudioDoc => transformParts(doc, [{ items, t }]);

export function transformParts(doc: StudioDoc, all: Part[]): StudioDoc {
  const parts = all.filter((p) => p.items.length && !doesNothing(p.t)).map((p) => ({ ...p, at: transformPoint(p.t), scale: p.t.do === 'scale' ? p.t.factor : 1 }));
  if (!parts.length) return doc;
  type Moving = (typeof parts)[number];
  const f = doc.floor;
  const picked = new Map<string, Moving>();
  const nodes = new Map<string, Moving>();
  for (const p of parts) {
    for (const i of p.items) if (!picked.has(itemKey(i))) picked.set(itemKey(i), p);
    for (const id of nodesWith(doc, p.items)) if (!nodes.has(id)) nodes.set(id, p);
  }
  // Walls go with the rooms they outline. One shared with a room that moves differently (or stays) becomes
  // two: each side keeps its own, with its own door gaps.
  const ids = idMaker(doc);
  let walls = f.walls;
  if (walls.length) {
    const sides = new Map<string, Set<Moving | null>>();
    for (const r of f.rooms)
      r.polygon.forEach((p, i) => {
        const k = lineKey(p, r.polygon[(i + 1) % r.polygon.length]);
        if (!sides.has(k)) sides.set(k, new Set());
        sides.get(k)!.add(picked.get(`room:${r.id}`) ?? null);
      });
    walls = f.walls.flatMap((w): Wall[] => {
      const owners = new Set(sides.get(lineKey(w.start, w.end)));
      const own = picked.get(`wall:${w.id}`);
      if (own) owners.add(own);
      const list = [...owners].sort((a, b) => (a ? 1 : 0) - (b ? 1 : 0)); // the one that stays first: it keeps the wall's id
      if (!list.some(Boolean)) return [w];
      return list.map((p, n) => {
        const openings = list.length === 1 ? w.openings : w.openings.filter((o) => (nodes.get(o.doorNodeId) ?? null) === p);
        const wall = { ...w, id: n === 0 ? w.id : ids.next('wall'), openings };
        if (!p) return wall;
        return { ...wall, start: p.at(w.start), end: p.at(w.end), openings: p.scale === 1 ? openings : openings.map((o) => ({ ...o, startM: clean(o.startM * p.scale), endM: clean(o.endM * p.scale) })) };
      });
    });
  }
  /** Changes only the things that move; the rest stays the very same object. */
  const each = <T,>(list: T[], key: (x: T) => string, from: Map<string, Moving>, change: (x: T, p: Moving) => T): T[] => {
    let changed = false;
    const out = list.map((x) => {
      const p = from.get(key(x));
      if (!p) return x;
      changed = true;
      return change(x, p);
    });
    return changed ? out : list;
  };
  const floor = {
    ...f,
    rooms: each(f.rooms, (r) => `room:${r.id}`, picked, (r, p) => ({ ...r, polygon: r.polygon.map(p.at) })),
    nodes: each(f.nodes, (n) => n.id, nodes, (n, p) => ({ ...n, ...p.at(n) })),
    decor: each(f.decor, (d) => `decor:${d.id}`, picked, (d, p) => ({ ...d, shape: mapDecorShape(d.shape, p.at, p.scale) })),
    qrRecords: each(f.qrRecords, (q) => `sticker:${q.shortId}`, picked, (q, p) => ({ ...q, ...p.at(q), bearing: transformBearing(p.t, q.bearing) })),
    exits: each(f.exits, (x) => `exit:${x.id}`, picked, (x, p) => ({ ...x, ...p.at(x) })),
    walls,
  };
  return ids.apply({ ...doc, floor });
}

export const moveItems = (doc: StudioDoc, items: Item[], dx: number, dy: number): StudioDoc => transformItems(doc, items, { do: 'move', dx, dy });

export const pivotOf = (doc: StudioDoc, items: Item[]): Point | null => {
  const b = selectionBox(doc.floor, items);
  return b && boxCenter(b);
};

/** How far one press of an arrow key moves things: one grid square, or 10 with Shift. */
export const nudgeStep = (doc: StudioDoc, big: boolean): number => gridOf(doc).spacingM * (big ? 10 : 1);

// ─── Snapping a dragged selection ─────────────────────────────

const MAX_WALL_ANCHORS = 48; // corners of the selection tried against walls (all of them are tried against corners)

/**
 * Prepares dragging a selection: the returned function turns "moved by the mouse" into "moved, snapped":
 * a corner onto a corner of something that stays, else onto a wall, else the grid (when snapping to it
 * is on). Prepared once per drag, so it stays quick with hundreds of things selected.
 */
export function moveSnapper(doc: StudioDoc, items: Item[]): (dx: number, dy: number, ignore?: boolean) => { dx: number; dy: number; at: Point | null } {
  const picked = new Set(items.map(itemKey));
  const shape = itemShapes(doc.floor);
  const corners = items.filter((i) => i.kind === 'room' || i.kind === 'decor' || i.kind === 'wall').flatMap((i) => (i.kind === 'decor' && doc.floor.decor.find((d) => d.id === i.id)?.shape.kind === 'circle' ? [] : (shape(i)?.points ?? [])));
  const spots = items.flatMap((i) => (i.kind === 'edge' ? [] : (shape(i)?.points ?? [])));
  const grab: Point | undefined = corners[0] ?? spots[0]; // this one lands on the grid
  const wallAnchors = corners.slice(0, MAX_WALL_ANCHORS);
  const rings = [
    ...doc.floor.rooms.filter((r) => !picked.has(`room:${r.id}`)).map((r) => r.polygon),
    ...doc.floor.decor.filter((d) => !picked.has(`decor:${d.id}`) && d.shape.kind !== 'circle').map((d) => decorPolygon(d.shape)),
  ];
  const cell = (n: number) => Math.floor(n / CORNER_SNAP_M);
  const still = new Map<string, Point[]>();
  for (const p of rings.flat()) {
    const k = `${cell(p.x)},${cell(p.y)}`;
    still.set(k, [...(still.get(k) ?? []), p]);
  }
  const sides = rings.flatMap((ring) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const));
  const nearCorner = (p: Point) => {
    let best: { p: Point; d: number } | null = null;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const q of still.get(`${cell(p.x) + i},${cell(p.y) + j}`) ?? []) {
          const d = distance(p, q);
          if (d <= CORNER_SNAP_M && (!best || d < best.d)) best = { p: q, d };
        }
    return best;
  };
  const snapsToGrid = gridOf(doc).snap && gridReady(doc);
  return (dx, dy, ignore = false) => {
    if (ignore || !grab) return { dx, dy, at: null };
    let best: { from: Point; to: Point; d: number } | null = null;
    for (const c of corners) {
      const n = nearCorner({ x: c.x + dx, y: c.y + dy });
      if (n && (!best || n.d < best.d)) best = { from: c, to: n.p, d: n.d };
    }
    if (!best) {
      for (const c of wallAnchors) {
        const p = { x: c.x + dx, y: c.y + dy };
        for (const [a, b] of sides) {
          if (p.x < Math.min(a.x, b.x) - WALL_SNAP_M || p.x > Math.max(a.x, b.x) + WALL_SNAP_M || p.y < Math.min(a.y, b.y) - WALL_SNAP_M || p.y > Math.max(a.y, b.y) + WALL_SNAP_M) continue;
          const s = closestPointOnSegment(p, a, b);
          if (s.distance <= WALL_SNAP_M && (!best || s.distance < best.d)) best = { from: c, to: s.point, d: s.distance };
        }
      }
    }
    if (best) return { dx: best.to.x - best.from.x, dy: best.to.y - best.from.y, at: best.to };
    if (!snapsToGrid) return { dx, dy, at: null };
    const to = snapToGrid({ x: grab.x + dx, y: grab.y + dy }, gridOf(doc));
    return { dx: to.x - grab.x, dy: to.y - grab.y, at: null };
  };
}

// ─── Lining up and spacing out ────────────────────────────────

/**
 * What is lined up as one piece: a group, a room (with its doors and the stickers on its walls) or a
 * block. Path points, stickers and exits count only when no shapes are selected, so lining up rooms
 * doesn't squash the corridor beside them.
 */
export function alignUnits(doc: StudioDoc, items: Item[]): Item[][] {
  const units: Item[][] = [];
  const used = new Set<string>();
  const ids = new Set(items.map((i) => i.id));
  for (const g of arrangeOf(doc).groups) {
    if (g.items.length < 2 || !g.items.every((id) => ids.has(id))) continue;
    const members = items.filter((i) => g.items.includes(i.id));
    units.push(members);
    for (const m of members) used.add(itemKey(m));
  }
  const loose = items.filter((i) => !used.has(itemKey(i)));
  const shapes = loose.filter((i) => i.kind === 'room' || i.kind === 'decor');
  if (shapes.length || units.length) {
    const stickers = doc.floor.qrRecords.filter((q) => ids.has(q.shortId) && !used.has(`sticker:${q.shortId}`));
    const taken = new Set<string>();
    for (const s of shapes) {
      const room = s.kind === 'room' ? doc.floor.rooms.find((r) => r.id === s.id) : undefined;
      const on = room ? stickers.filter((q) => !taken.has(q.shortId) && room.polygon.some((p, i) => closestPointOnSegment(q, p, room.polygon[(i + 1) % room.polygon.length]).distance < 0.05)) : [];
      for (const q of on) taken.add(q.shortId);
      units.push([s, ...on.map((q) => ({ kind: 'sticker' as const, id: q.shortId }))]);
    }
    return units;
  }
  return loose.filter((i) => i.kind === 'node' || i.kind === 'sticker' || i.kind === 'exit').map((i) => [i]);
}

export type AlignTo = 'left' | 'right' | 'top' | 'bottom' | 'center-x' | 'center-y';

/** The units with their boxes: of a unit's shapes when it has any (a sticker sticking out doesn't count). */
function boxedUnits(doc: StudioDoc, items: Item[]): Array<{ unit: Item[]; box: Bounds }> {
  const shape = itemShapes(doc.floor);
  return alignUnits(doc, items).flatMap((unit) => {
    const shapes = unit.filter((i) => i.kind === 'room' || i.kind === 'decor');
    const box = boxOf((shapes.length ? shapes : unit).flatMap((i) => shape(i)?.points ?? []));
    return box ? [{ unit, box }] : [];
  });
}

export function alignItems(doc: StudioDoc, items: Item[], to: AlignTo): StudioDoc {
  const units = boxedUnits(doc, items);
  if (units.length < 2) return doc;
  const all = boxOf(units.flatMap((u) => [u.box.min, u.box.max]))!;
  const mid = boxCenter(all);
  const parts: Part[] = units.map(({ unit, box }) => {
    const c = boxCenter(box);
    const dx = to === 'left' ? all.min.x - box.min.x : to === 'right' ? all.max.x - box.max.x : to === 'center-x' ? mid.x - c.x : 0;
    const dy = to === 'top' ? all.max.y - box.max.y : to === 'bottom' ? all.min.y - box.min.y : to === 'center-y' ? mid.y - c.y : 0;
    return { items: unit, t: { do: 'move', dx, dy } };
  });
  return transformParts(doc, parts);
}

/** Equal gaps between neighbours along x or y; the first and last stay where they are. */
export function distributeItems(doc: StudioDoc, items: Item[], axis: 'x' | 'y'): StudioDoc {
  const units = boxedUnits(doc, items).sort((a, b) => boxCenter(a.box)[axis] - boxCenter(b.box)[axis]);
  if (units.length < 3) return doc;
  const size = (b: Bounds) => b.max[axis] - b.min[axis];
  const span = units[units.length - 1].box.max[axis] - units[0].box.min[axis];
  const gap = (span - units.reduce((s, u) => s + size(u.box), 0)) / (units.length - 1);
  const parts: Part[] = [];
  let next = units[0].box.min[axis];
  for (const { unit, box } of units) {
    const by = next - box.min[axis];
    parts.push({ items: unit, t: { do: 'move', dx: axis === 'x' ? by : 0, dy: axis === 'y' ? by : 0 } });
    next += size(box) + gap;
  }
  return transformParts(doc, parts);
}

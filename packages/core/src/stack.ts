// stack.ts — a building's floors drawn above each other: the floor change ("exploded" floors with the route
// climbing the stairs) and the X-ray view (walls peeled away, the route through every floor). Only maths: what
// to draw and where on the screen. The viewer paints it on a plain 2D canvas (src/effects/stackPaint.ts).
import { floorName, floorSlab, OUTDOOR_ID, type Campus } from './campus';
import type { Point } from './schema';
import { roomStyle, type Theme } from './theme';
import type { RouteTrack } from './track';
import { easeInOut } from './design/effects';

/** Between two floors when the stack is closed (meters): a normal storey. */
export const STOREY_M = 3.5;

export interface StackRoom {
  id: string;
  ring: Point[];
  fill: string;
  outline: string;
  heightM: number;
}
export interface StackFloor {
  floorId: string;
  name: string;
  level: number; // place in the stack, 0 = lowest
  slab: Point[];
  rooms: StackRoom[];
}
export interface StackPoint extends Point {
  level: number;
}
export interface Stack {
  floors: StackFloor[]; // bottom to top
  route: StackPoint[]; // the route's corners on these floors
  center: Point;
  radiusM: number; // from the centre to the furthest corner
  levels: number;
}

/** The floors a route passes, in the order it reaches them. */
export const routeFloors = (track: RouteTrack): string[] => [...new Set(track.floorIds)];

/** Lays the given floors out as a stack (floors of several buildings keep their own places side by side). */
export function buildStack(campus: Campus, theme: Theme, floorIds: string[], track: RouteTrack | null): Stack {
  const known = floorIds.filter((id) => campus.floors.has(id));
  const levelsUsed = [...new Set(known.map((id) => campus.info.get(id)!.level))].sort((a, b) => a - b);
  const levelOf = (id: string) => levelsUsed.indexOf(campus.info.get(id)!.level);
  const floors = known
    .map((id): StackFloor => ({
      floorId: id,
      name: floorName(campus, id),
      level: levelOf(id),
      slab: floorSlab(campus, id, id === OUTDOOR_ID ? 0 : theme.map.floorMarginM / 2),
      rooms: campus.floors.get(id)!.rooms.map((r) => {
        const s = roomStyle(theme, r.type);
        return { id: r.id, ring: r.polygon, fill: s.fill, outline: s.outline, heightM: s.heightM };
      }),
    }))
    .sort((a, b) => a.level - b.level || Number(b.floorId === OUTDOOR_ID) - Number(a.floorId === OUTDOOR_ID));
  const route = track ? track.points.flatMap((p, i) => (known.includes(track.floorIds[i]) ? [{ x: p.x, y: p.y, level: levelOf(track.floorIds[i]) }] : [])) : [];
  const pts = floors.flatMap((f) => (f.slab.length ? f.slab : f.rooms.flatMap((r) => r.ring)));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const center = pts.length ? { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 } : { x: 0, y: 0 };
  return { floors, route, center, radiusM: Math.max(1, ...pts.map((p) => Math.hypot(p.x - center.x, p.y - center.y))), levels: Math.max(1, levelsUsed.length) };
}

/** How the stack is looked at: turned, tilted, and at a size. */
export interface StackView {
  yawDeg: number;
  tiltDeg: number; // 0 = from the side, 90 = from above
  scale: number; // px per meter
  x: number; // where the stack's middle goes (px)
  y: number;
  gapM: number; // from one floor to the next
}

/** The height of a level above the middle of the stack, in meters. */
export const levelZ = (stack: Stack, view: Pick<StackView, 'gapM'>, level: number): number => (level - (stack.levels - 1) / 2) * view.gapM;

/** A point at a height (meters above the middle of the stack) on the screen; `depth` grows away from the viewer. */
export function projectStack(stack: Stack, v: StackView, p: Point, z: number): { x: number; y: number; depth: number } {
  const a = (v.yawDeg * Math.PI) / 180;
  const t = (v.tiltDeg * Math.PI) / 180;
  const dx = p.x - stack.center.x;
  const dy = p.y - stack.center.y;
  const rx = dx * Math.cos(a) - dy * Math.sin(a);
  const ry = dx * Math.sin(a) + dy * Math.cos(a);
  return { x: v.x + rx * v.scale, y: v.y - (ry * Math.sin(t) + z * Math.cos(t)) * v.scale, depth: ry };
}

/** The largest size at which the stack fits a box at any turn. */
export function fitStack(stack: Stack, box: { width: number; height: number }, tiltDeg: number, gapM: number, padPx: number): number {
  const t = (tiltDeg * Math.PI) / 180;
  const tall = 2 * stack.radiusM * Math.sin(t) + ((stack.levels - 1) * gapM + STOREY_M) * Math.cos(t);
  return Math.max(0.1, Math.min((box.width - 2 * padPx) / (2 * stack.radiusM), (box.height - 2 * padPx) / tall));
}

/** The sides of a block that face the viewer: edges whose outward direction points towards them. */
export function frontEdges(stack: Stack, v: StackView, ring: Point[]): Array<[Point, Point]> {
  const flat = ring.map((p) => projectStack(stack, { ...v, scale: 1, tiltDeg: 90 }, p, 0));
  let area = 0;
  for (let i = 0; i < flat.length; i++) {
    const q = flat[(i + 1) % flat.length];
    area += flat[i].x * q.y - q.x * flat[i].y;
  }
  return ring.flatMap((p, i): Array<[Point, Point]> => {
    const j = (i + 1) % ring.length;
    return (flat[i].x - flat[j].x) * Math.sign(area) > 1e-9 ? [[p, ring[j]]] : [];
  });
}

/** Blocks in the order to paint them: the furthest first. */
export const paintOrder = (stack: Stack, v: StackView, rooms: StackRoom[]): StackRoom[] => {
  const depth = new Map(rooms.map((r) => [r.id, r.ring.reduce((s, p) => s + projectStack(stack, v, p, 0).depth, 0) / Math.max(1, r.ring.length)]));
  return [...rooms].sort((a, b) => depth.get(b.id)! - depth.get(a.id)!);
};

/** The floor change at time t (0–1): floors part, the dot climbs, they close on the new floor. */
export function floorChangeFrame(t: number): { open: number; climb: number; old: number; veil: number } {
  const part = (from: number, to: number) => easeInOut((t - from) / (to - from));
  return {
    open: part(0.05, 0.35) - part(0.7, 0.95), // 0 closed, 1 apart
    climb: part(0.3, 0.72), // 0 on the old floor, 1 on the new one
    old: 1 - part(0.7, 0.92), // how solid the old floors still are
    veil: Math.min(1, t / 0.08) * (1 - Math.max(0, (t - 0.88) / 0.12)), // the whole picture over the map
  };
}

/** The piece of a route that changes from one floor to the next, with the last meters before and after it. */
export function changePath(track: RouteTrack, from: string, to: string): { at: Point; land: Point } | null {
  for (let i = 0; i < track.points.length - 1; i++) {
    const [a, b] = [track.floorIds[i], track.floorIds[i + 1]];
    if (a === from && b === to) return { at: track.points[i], land: track.points[i + 1] };
    if (a === to && b === from) return { at: track.points[i + 1], land: track.points[i] }; // walking back
  }
  return null;
}

/** The floors a change between two floors of one building shows (those in between too), or [] for an entrance. */
export function floorsBetween(campus: Campus, from: string, to: string): string[] {
  const [a, b] = [campus.info.get(from), campus.info.get(to)];
  if (!a || !b || a.outdoor || b.outdoor || a.buildingId !== b.buildingId || a.level === b.level) return [];
  const [lo, hi] = [Math.min(a.level, b.level), Math.max(a.level, b.level)];
  return campus.order.filter((id) => {
    const i = campus.info.get(id)!;
    return i.buildingId === a.buildingId && i.level >= lo && i.level <= hi;
  });
}

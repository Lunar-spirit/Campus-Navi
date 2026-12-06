// stickers.ts — where QR stickers go: on a wall, facing into the corridor (bearing set from the wall
// automatically), linked to the nearest path point, plus suggested spots at junctions, stairs,
// elevators, entrances and every 15–20 m along corridors.

import type { Floor, Node, Point, QrRecord } from './schema';
import { distance } from './graph';
import { closestPointOnSegment } from './geometry';
import { bearingDeg } from './track';
import { wallSegments } from './walls';

export const STICKER_WALL_SEARCH_M = 4; // a sticker snaps onto a wall this close to the click
export const STICKER_DEFAULT_HEIGHT_M = 1.4; // eye level for most adults, reachable from a wheelchair
export const STICKER_DEFAULT_SIZE_MM = 80; // scans from about 1 m away
export const STICKER_SPACING_M = { min: 15, max: 20 }; // along long corridors
const SHORT_ID_LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // no 0/o, 1/l/i look-alikes

/** A new random sticker id (6 letters/digits) not in `taken`. Never reused, never derived from the map. */
export function newShortId(taken: Set<string>, random: () => number = Math.random): string {
  for (;;) {
    let id = '';
    for (let i = 0; i < 6; i++) id += SHORT_ID_LETTERS[Math.floor(random() * SHORT_ID_LETTERS.length)];
    if (!taken.has(id)) return id;
  }
}

/** Every solid wall piece on a floor: drawn walls (door gaps cut out), or room outlines if there are none. */
export function wallPieces(floor: Floor): Array<[Point, Point]> {
  const drawn = floor.walls.flatMap((w) => wallSegments(w));
  if (drawn.length) return drawn;
  return floor.rooms.flatMap((r) => r.polygon.map((p, i) => [p, r.polygon[(i + 1) % r.polygon.length]] as [Point, Point]));
}

/** The path point a sticker leads to: an existing node, or a spot on a path line (split when placed). */
export type StickerNode = { kind: 'node'; nodeId: string; point: Point } | { kind: 'edge'; edgeId: string; point: Point };

/** Where the path is closest to a point (any node or path line; doors are skipped). */
export function nearestPathSpot(floor: Floor, at: Point, snapToNodeM = 1): StickerNode | null {
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  let bestNode: Node | null = null;
  for (const n of floor.nodes) {
    if (n.kind === 'door') continue;
    if (!bestNode || distance(n, at) < distance(bestNode, at)) bestNode = n;
  }
  let bestEdge: { edgeId: string; point: Point; d: number } | null = null;
  for (const e of floor.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b || a.kind === 'door' || b.kind === 'door') continue;
    const c = closestPointOnSegment(at, a, b);
    if (!bestEdge || c.distance < bestEdge.d) bestEdge = { edgeId: e.id, point: c.point, d: c.distance };
  }
  // A point off every line (or nearer than any line) is used as it is; otherwise the nearest spot on
  // the nearest line, snapped to that line's end point when it is within snapToNodeM along the path.
  if (bestNode && (!bestEdge || distance(bestNode, at) <= bestEdge.d)) return { kind: 'node', nodeId: bestNode.id, point: { x: bestNode.x, y: bestNode.y } };
  if (bestEdge) {
    // close to an end point of the line: use that point instead of splitting
    const ends = floor.edges.find((e) => e.id === bestEdge!.edgeId)!;
    for (const id of [ends.from, ends.to]) {
      const n = byId.get(id)!;
      if (distance(n, bestEdge.point) <= snapToNodeM) return { kind: 'node', nodeId: n.id, point: { x: n.x, y: n.y } };
    }
    return { kind: 'edge', edgeId: bestEdge.edgeId, point: bestEdge.point };
  }
  return null;
}

/** A sticker spot on a wall: its position, the way it faces, and the path point it leads to. */
export interface StickerPlacement {
  at: Point; // on the wall
  bearing: number; // facing away from the wall, towards the path
  node: StickerNode;
  wallDistanceM: number; // how far the click was from the wall
}

/**
 * Puts a sticker on the wall nearest to `at`, facing the corridor. Null when there is no wall within
 * reach or no path on the floor.
 */
export function placeStickerOnWall(floor: Floor, at: Point, searchM = STICKER_WALL_SEARCH_M): StickerPlacement | null {
  const pathSpot = nearestPathSpot(floor, at);
  if (!pathSpot) return null;
  let best: { point: Point; a: Point; b: Point; d: number } | null = null;
  for (const [a, b] of wallPieces(floor)) {
    const c = closestPointOnSegment(at, a, b);
    if (c.distance <= searchM && (!best || c.distance < best.d)) best = { point: c.point, a, b, d: c.distance };
  }
  if (!best) return null;
  return { at: best.point, bearing: faceAway(best.a, best.b, best.point, pathSpot.point, at), node: pathSpot, wallDistanceM: best.d };
}

/** Bearing of the wall's normal on the side where the path (or the click, if the path is on the line) is. */
function faceAway(a: Point, b: Point, onWall: Point, towards: Point, fallback: Point): number {
  const len = distance(a, b);
  const nx = -(b.y - a.y) / len; // one of the two normals
  const ny = (b.x - a.x) / len;
  let side = (towards.x - onWall.x) * nx + (towards.y - onWall.y) * ny;
  if (Math.abs(side) < 0.05) side = (fallback.x - onWall.x) * nx + (fallback.y - onWall.y) * ny;
  const sign = side >= 0 ? 1 : -1;
  return Math.round(bearingDeg(onWall, { x: onWall.x + sign * nx, y: onWall.y + sign * ny }) * 10) / 10 % 360;
}

/** A suggested sticker spot. */
export interface StickerSuggestion extends StickerPlacement {
  reason: 'junction' | 'stairs' | 'elevator' | 'entrance' | 'corridor';
  label: string; // "At the junction", "By the stairs", ...
}

/** Spots that need a sticker and don't have one yet (an existing sticker within 4 m counts). */
export function suggestStickerSpots(floor: Floor): StickerSuggestion[] {
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  const neighbours = new Map<string, Set<string>>();
  for (const e of floor.edges) {
    if (!neighbours.has(e.from)) neighbours.set(e.from, new Set());
    if (!neighbours.has(e.to)) neighbours.set(e.to, new Set());
    neighbours.get(e.from)!.add(e.to);
    neighbours.get(e.to)!.add(e.from);
  }
  const placed: Point[] = floor.qrRecords.map((q) => ({ x: q.x, y: q.y }));
  const near = (p: Point, m: number) => placed.some((q) => distance(p, q) < m);
  const out: StickerSuggestion[] = [];
  const add = (n: Point, reason: StickerSuggestion['reason'], label: string, nearM: number) => {
    if (near(n, nearM)) return;
    const spot = placeStickerOnWall(floor, n);
    if (!spot) return;
    out.push({ ...spot, reason, label });
    placed.push(spot.at);
  };

  // 1. Key places: stairs, elevators, entrances, junctions.
  const labels = { stairs: 'By the stairs', elevator: 'By the elevator', entrance: 'At the entrance' } as const;
  for (const n of floor.nodes) {
    if (n.kind === 'stairs' || n.kind === 'elevator' || n.kind === 'entrance') add(n, n.kind, labels[n.kind], 4);
  }
  for (const n of floor.nodes) {
    const corridorWays = [...(neighbours.get(n.id) ?? [])].filter((id) => byId.get(id)?.kind !== 'door').length;
    if (corridorWays >= 3) add(n, 'junction', 'At the junction', 4);
  }

  // 2. Long corridors: walk every path line and add one when the last sticker is too far behind.
  const seen = new Set<string>();
  for (const e of floor.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (!a || !b || a.kind === 'door' || b.kind === 'door' || seen.has(e.id)) continue;
    seen.add(e.id);
    const len = distance(a, b);
    for (let m = 0; m <= len; m += 1) {
      const p = { x: a.x + ((b.x - a.x) * m) / len, y: a.y + ((b.y - a.y) * m) / len };
      if (!near(p, STICKER_SPACING_M.max)) add(p, 'corridor', 'Along the corridor', STICKER_SPACING_M.min);
    }
  }
  return out;
}

/** A new sticker record (position and bearing from a placement). */
export function makeSticker(o: {
  shortId: string;
  campusId: string;
  floorId: string;
  nodeId: string;
  placement: StickerPlacement;
  heightM?: number;
  sizeMm?: number;
  label: string;
}): QrRecord {
  return {
    shortId: o.shortId,
    campusId: o.campusId,
    nodeId: o.nodeId,
    floorId: o.floorId,
    x: Math.round(o.placement.at.x * 100) / 100,
    y: Math.round(o.placement.at.y * 100) / 100,
    heightM: o.heightM ?? STICKER_DEFAULT_HEIGHT_M,
    bearing: o.placement.bearing,
    sizeMm: o.sizeMm ?? STICKER_DEFAULT_SIZE_MM,
    label: o.label,
  };
}

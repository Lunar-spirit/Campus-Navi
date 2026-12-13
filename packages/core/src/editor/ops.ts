// ops.ts — every Studio edit as a pure function: StudioDoc in, new StudioDoc out (nothing is mutated).
// Coordinates are always meters; the Studio converts clicks with its adapter before calling these.
import type { Edge, Landmark, Node, Point, Room, RoomTypeId, Wall } from '../schema';
import { distance } from '../graph';
import { closestPointOnSegment } from '../geometry';
import { mapDecorShape } from '../decor';
import { nextId, type StudioDoc } from './doc';

export const SNAP_M = 0.5; // clicks this close to a path point or path line join it
export const DOOR_SEARCH_M = 3; // doors are suggested only where a path runs this close to a room wall
export const DOOR_ON_WALL_M = 0.3; // a door this close to a room edge counts as "in" that wall
export const DOOR_WIDTH_M = 1; // opening cut into generated walls
export const LANDMARK_SNAP_M = 3;

export interface RoomDetails {
  label: string;
  name?: string;
  type: RoomTypeId;
  aliases: string[];
  hidden: boolean;
}

const withFloor = (doc: StudioDoc, patch: Partial<StudioDoc['floor']>): StudioDoc => ({ ...doc, floor: { ...doc.floor, ...patch } });

/** Removes repeated corners and a closing corner equal to the first. */
function cleanRing(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) if (!out.length || distance(out[out.length - 1], p) > 1e-6) out.push({ x: p.x, y: p.y });
  if (out.length > 1 && distance(out[0], out[out.length - 1]) < 1e-6) out.pop();
  return out;
}

// ─── Rooms ───────────────────────────────────────────────

export function addRoom(doc: StudioDoc, polygon: Point[], details: RoomDetails): { doc: StudioDoc; roomId: string } {
  const { id, doc: d } = nextId(doc, 'room');
  const room: Room = { id, polygon: cleanRing(polygon), doorNodes: [], ...cleanDetails(details) };
  return { doc: withFloor(d, { rooms: [...d.floor.rooms, room] }), roomId: id };
}

function cleanDetails(details: RoomDetails) {
  return {
    label: details.label.trim(),
    ...(details.name?.trim() ? { name: details.name.trim() } : {}),
    type: details.type,
    aliases: [...new Set(details.aliases.map((a) => a.trim()).filter(Boolean))],
    hidden: details.hidden,
  };
}

export function updateRoomDetails(doc: StudioDoc, roomId: string, details: RoomDetails): StudioDoc {
  return withFloor(doc, {
    rooms: doc.floor.rooms.map((r) => {
      if (r.id !== roomId) return r;
      const { name: _drop, ...rest } = r;
      return { ...rest, ...cleanDetails(details) };
    }),
  });
}

/** New outline for a room (corners moved or the room dragged). Its ID, details and doors stay. */
export function setRoomPolygon(doc: StudioDoc, roomId: string, polygon: Point[]): StudioDoc {
  return withFloor(doc, { rooms: doc.floor.rooms.map((r) => (r.id === roomId ? { ...r, polygon: cleanRing(polygon) } : r)) });
}

/** Deletes a room together with its door points and their path lines. */
export function deleteRoom(doc: StudioDoc, roomId: string): StudioDoc {
  const room = doc.floor.rooms.find((r) => r.id === roomId);
  if (!room) return doc;
  let d = withFloor(doc, { rooms: doc.floor.rooms.filter((r) => r.id !== roomId) });
  for (const door of room.doorNodes) {
    const usedElsewhere = d.floor.rooms.some((r) => r.doorNodes.includes(door));
    if (!usedElsewhere) d = deleteNode(d, door);
  }
  return d;
}

// ─── Paths (nodes + edges) ───────────────────────────────

function nodeById(doc: StudioDoc, id: string): Node | undefined {
  return doc.floor.nodes.find((n) => n.id === id);
}

function addNodeRaw(doc: StudioDoc, at: Point, kind: Node['kind']): { doc: StudioDoc; nodeId: string } {
  const { id, doc: d } = nextId(doc, 'node');
  return { doc: withFloor(d, { nodes: [...d.floor.nodes, { id, x: at.x, y: at.y, kind }] }), nodeId: id };
}

function hasEdge(doc: StudioDoc, a: string, b: string): boolean {
  return doc.floor.edges.some((e) => (e.from === a && e.to === b) || (e.from === b && e.to === a));
}

export function addEdge(doc: StudioDoc, a: string, b: string, flags: Partial<Pick<Edge, 'stepFree' | 'closed' | 'oneWay'>> = {}): StudioDoc {
  if (a === b || hasEdge(doc, a, b)) return doc;
  const { id, doc: d } = nextId(doc, 'edge');
  return withFloor(d, { edges: [...d.floor.edges, { id, from: a, to: b, stepFree: true, closed: false, oneWay: false, ...flags }] });
}

/** Splits an edge at a point on it: a new path point in the middle, two edges instead of one. */
export function splitEdge(doc: StudioDoc, edgeId: string, at: Point): { doc: StudioDoc; nodeId: string } {
  const edge = doc.floor.edges.find((e) => e.id === edgeId)!;
  const added = addNodeRaw(doc, at, 'corridor');
  let d = withFloor(added.doc, { edges: added.doc.floor.edges.filter((e) => e.id !== edgeId) });
  const flags = { stepFree: edge.stepFree, closed: edge.closed, oneWay: edge.oneWay };
  d = addEdge(d, edge.from, added.nodeId, flags);
  d = addEdge(d, added.nodeId, edge.to, flags);
  return { doc: d, nodeId: added.nodeId };
}

/** What a click at `at` would snap to: an existing path point, a point on a path line, or nothing. */
export function snapTarget(doc: StudioDoc, at: Point, snapM = SNAP_M, ignoreKinds: Node['kind'][] = []):
  | { kind: 'node'; nodeId: string; point: Point }
  | { kind: 'edge'; edgeId: string; point: Point }
  | null {
  let best: { kind: 'node'; nodeId: string; point: Point; d: number } | null = null;
  for (const n of doc.floor.nodes) {
    if (ignoreKinds.includes(n.kind)) continue;
    const d = distance(n, at);
    if (d <= snapM && (!best || d < best.d)) best = { kind: 'node', nodeId: n.id, point: { x: n.x, y: n.y }, d };
  }
  if (best) return { kind: best.kind, nodeId: best.nodeId, point: best.point };
  let bestEdge: { edgeId: string; point: Point; d: number } | null = null;
  for (const e of doc.floor.edges) {
    const a = nodeById(doc, e.from);
    const b = nodeById(doc, e.to);
    if (!a || !b || ignoreKinds.includes(a.kind) || ignoreKinds.includes(b.kind)) continue;
    const c = closestPointOnSegment(at, a, b);
    if (c.distance <= snapM && c.t > 0 && c.t < 1 && (!bestEdge || c.distance < bestEdge.d)) bestEdge = { edgeId: e.id, point: c.point, d: c.distance };
  }
  return bestEdge ? { kind: 'edge', edgeId: bestEdge.edgeId, point: bestEdge.point } : null;
}

/**
 * Path tool click: snaps to an existing point (or splits a line), otherwise places a new point, and
 * joins it to the previous click. Returns the point to continue the path from.
 */
export function addPathPoint(doc: StudioDoc, at: Point, previousNodeId: string | null, snapM = SNAP_M): { doc: StudioDoc; nodeId: string } {
  const target = snapTarget(doc, at, snapM, ['door']);
  let d = doc;
  let nodeId: string;
  if (target?.kind === 'node') nodeId = target.nodeId;
  else if (target?.kind === 'edge') ({ doc: d, nodeId } = splitEdge(d, target.edgeId, target.point));
  else ({ doc: d, nodeId } = addNodeRaw(d, at, 'corridor'));
  if (previousNodeId && nodeById(d, previousNodeId)) d = addEdge(d, previousNodeId, nodeId);
  return { doc: d, nodeId };
}

export function moveNode(doc: StudioDoc, nodeId: string, to: Point): StudioDoc {
  return withFloor(doc, { nodes: doc.floor.nodes.map((n) => (n.id === nodeId ? { ...n, x: to.x, y: to.y } : n)) });
}

export function setNodeKind(doc: StudioDoc, nodeId: string, kind: Node['kind']): StudioDoc {
  return withFloor(doc, { nodes: doc.floor.nodes.map((n) => (n.id === nodeId ? { ...n, kind } : n)) });
}

/** Deletes a point, its lines, and any door / landmark / wall-opening references to it. */
export function deleteNode(doc: StudioDoc, nodeId: string): StudioDoc {
  return withFloor(doc, {
    nodes: doc.floor.nodes.filter((n) => n.id !== nodeId),
    edges: doc.floor.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    rooms: doc.floor.rooms.map((r) => (r.doorNodes.includes(nodeId) ? { ...r, doorNodes: r.doorNodes.filter((d) => d !== nodeId) } : r)),
    landmarks: doc.floor.landmarks.filter((l) => l.nodeId !== nodeId),
    walls: doc.floor.walls.map((w) => ({ ...w, openings: w.openings.filter((o) => o.doorNodeId !== nodeId) })),
    qrRecords: doc.floor.qrRecords.filter((q) => q.nodeId !== nodeId), // a sticker needs its path point
  });
}

export function deleteEdge(doc: StudioDoc, edgeId: string): StudioDoc {
  return withFloor(doc, { edges: doc.floor.edges.filter((e) => e.id !== edgeId) });
}

export function setEdgeFlags(doc: StudioDoc, edgeId: string, flags: Partial<Pick<Edge, 'stepFree' | 'closed' | 'oneWay'>>): StudioDoc {
  return withFloor(doc, { edges: doc.floor.edges.map((e) => (e.id === edgeId ? { ...e, ...flags } : e)) });
}

// ─── Doors ───────────────────────────────────────────────

export interface DoorSuggestion {
  roomId: string;
  at: Point; // on the room's outline
  connect: { kind: 'node'; nodeId: string; point: Point } | { kind: 'edge'; edgeId: string; point: Point };
  distanceM: number; // door → path
}

/** Edges of a room outline as point pairs (closed). */
export function roomEdges(room: Room): Array<[Point, Point]> {
  return room.polygon.map((p, i) => [p, room.polygon[(i + 1) % room.polygon.length]] as [Point, Point]);
}

export const DOOR_CORNER_GAP_M = 0.6; // doors are never suggested closer than this to a room corner

/**
 * For each room without a door (or just the given room): the spot on its outline closest to a path,
 * if a path runs within DOOR_SEARCH_M of it. Spots near corners are skipped; on a wall running
 * along a corridor the middle of the wall wins.
 */
export function suggestDoors(doc: StudioDoc, roomId?: string): DoorSuggestion[] {
  const pathNodes = doc.floor.nodes.filter((n) => n.kind !== 'door');
  const pathEdges = doc.floor.edges
    .map((e) => ({ e, a: nodeById(doc, e.from), b: nodeById(doc, e.to) }))
    .filter((x): x is { e: Edge; a: Node; b: Node } => !!x.a && !!x.b && x.a.kind !== 'door' && x.b.kind !== 'door');
  const nearestPath = (p: Point): DoorSuggestion['connect'] & { d: number } | null => {
    let best: (DoorSuggestion['connect'] & { d: number }) | null = null;
    for (const n of pathNodes) {
      const d = distance(n, p);
      if (!best || d < best.d) best = { kind: 'node', nodeId: n.id, point: { x: n.x, y: n.y }, d };
    }
    for (const { e, a, b } of pathEdges) {
      const c = closestPointOnSegment(p, a, b);
      if (!best || c.distance < best.d - 1e-9) best = { kind: 'edge', edgeId: e.id, point: c.point, d: c.distance };
    }
    return best;
  };
  const out: DoorSuggestion[] = [];
  for (const room of doc.floor.rooms) {
    if (roomId ? room.id !== roomId : room.doorNodes.length > 0) continue;
    let best: DoorSuggestion | null = null;
    let bestCost = Infinity;
    for (const [w1, w2] of roomEdges(room)) {
      const len = distance(w1, w2);
      if (len < 2 * DOOR_CORNER_GAP_M) continue;
      // Sample the wall from its middle outwards (every 25 cm), away from the corners.
      const steps = Math.floor((len / 2 - DOOR_CORNER_GAP_M) / 0.25);
      for (let i = 0; i <= 2 * steps; i++) {
        const offset = (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 0.25;
        const t = 0.5 + offset / len;
        const at = { x: w1.x + (w2.x - w1.x) * t, y: w1.y + (w2.y - w1.y) * t };
        const near = nearestPath(at);
        if (!near || near.d > DOOR_SEARCH_M) continue;
        // Slight preference for the middle of the wall, so a sloping path doesn't drag doors to a corner.
        const cost = near.d + 0.03 * Math.abs(offset);
        if (!best || cost < bestCost - 1e-9) {
          bestCost = cost;
          const { d, ...connect } = near;
          // A path point within snapping distance of the join is used as it is.
          const snapped = connect.kind === 'edge' ? snapTarget(doc, connect.point, SNAP_M, ['door']) : null;
          best = { roomId: room.id, at, connect: snapped?.kind === 'node' ? snapped : connect, distanceM: d };
        }
      }
    }
    if (best) out.push(best);
  }
  return out;
}

/** A door placed by hand: on the room wall nearest the click, joined to the nearest path. */
export function doorAt(doc: StudioDoc, roomId: string, at: Point): DoorSuggestion | null {
  const room = doc.floor.rooms.find((r) => r.id === roomId);
  if (!room) return null;
  let onWall = { point: at, distance: Infinity };
  for (const [a, b] of roomEdges(room)) {
    const c = closestPointOnSegment(at, a, b);
    if (c.distance < onWall.distance) onWall = c;
  }
  let best: (DoorSuggestion['connect'] & { d: number }) | null = null;
  for (const n of doc.floor.nodes) {
    if (n.kind === 'door') continue;
    const d = distance(n, onWall.point);
    if (!best || d < best.d) best = { kind: 'node', nodeId: n.id, point: { x: n.x, y: n.y }, d };
  }
  for (const e of doc.floor.edges) {
    const a = nodeById(doc, e.from);
    const b = nodeById(doc, e.to);
    if (!a || !b || a.kind === 'door' || b.kind === 'door') continue;
    const c = closestPointOnSegment(onWall.point, a, b);
    if (c.t > 0 && c.t < 1 && (!best || c.distance < best.d - 1e-9)) best = { kind: 'edge', edgeId: e.id, point: c.point, d: c.distance };
  }
  if (!best) return null;
  const { d, ...connect } = best;
  return { roomId, at: onWall.point, connect, distanceM: d };
}

export const CORNER_SNAP_M = 0.4; // room corners this close to another room's corner join it
export const WALL_SNAP_M = 0.3; // ...or slide onto another room's wall
export const SQUARE_SNAP_DEG = 8; // a new wall within this many degrees of square is squared up

/**
 * Where a room corner click lands: on a nearby corner of another room, on a nearby wall, or squared up
 * (90° / 180°) with the previous wall. Keeps traced rooms tidy without typing coordinates.
 */
export function snapCorner(doc: StudioDoc, at: Point, previous: Point[] = []): { point: Point; snapped: 'corner' | 'wall' | 'square' | null } {
  let best: { point: Point; d: number } | null = null;
  for (const room of doc.floor.rooms) {
    for (const c of room.polygon) {
      const d = distance(c, at);
      if (d <= CORNER_SNAP_M && (!best || d < best.d)) best = { point: { x: c.x, y: c.y }, d };
    }
  }
  if (best) return { point: best.point, snapped: 'corner' };
  let wall: { point: Point; d: number } | null = null;
  for (const room of doc.floor.rooms) {
    for (const [a, b] of roomEdges(room)) {
      const c = closestPointOnSegment(at, a, b);
      if (c.distance <= WALL_SNAP_M && (!wall || c.distance < wall.d)) wall = { point: c.point, d: c.distance };
    }
  }
  if (wall) return { point: wall.point, snapped: 'wall' };
  if (previous.length >= 1) {
    const last = previous[previous.length - 1];
    const len = distance(last, at);
    const dir = previous.length >= 2 ? Math.atan2(last.y - previous[previous.length - 2].y, last.x - previous[previous.length - 2].x) : 0;
    const ang = Math.atan2(at.y - last.y, at.x - last.x);
    const step = Math.PI / 2;
    const rel = ang - dir;
    const squared = Math.round(rel / step) * step;
    if (len > 0.3 && Math.abs(rel - squared) <= (SQUARE_SNAP_DEG * Math.PI) / 180) {
      const a2 = dir + squared;
      return { point: { x: last.x + Math.cos(a2) * len, y: last.y + Math.sin(a2) * len }, snapped: 'square' };
    }
  }
  return { point: at, snapped: null };
}

/** Adds a door point on the room outline and joins it to the path (splitting a line if needed). */
export function acceptDoor(doc: StudioDoc, s: DoorSuggestion): { doc: StudioDoc; nodeId: string } {
  let d = doc;
  let pathNode: string;
  if (s.connect.kind === 'node') pathNode = s.connect.nodeId;
  else {
    const snapped = snapTarget(d, s.connect.point, 0.05, ['door']);
    if (snapped?.kind === 'node') pathNode = snapped.nodeId;
    // The line may have been split by another door accepted just before: use the part that is there now.
    else ({ doc: d, nodeId: pathNode } = splitEdge(d, snapped?.edgeId ?? s.connect.edgeId, s.connect.point));
  }
  const door = addNodeRaw(d, s.at, 'door');
  d = addEdge(door.doc, door.nodeId, pathNode);
  d = withFloor(d, { rooms: d.floor.rooms.map((r) => (r.id === s.roomId ? { ...r, doorNodes: [...r.doorNodes, door.nodeId] } : r)) });
  return { doc: d, nodeId: door.nodeId };
}

/** Moves a door; it snaps onto the nearest wall of its own room. Its path line stays attached. */
export function moveDoor(doc: StudioDoc, doorNodeId: string, to: Point): StudioDoc {
  const room = doc.floor.rooms.find((r) => r.doorNodes.includes(doorNodeId));
  if (!room) return moveNode(doc, doorNodeId, to);
  let best = { point: to, distance: Infinity };
  for (const [a, b] of roomEdges(room)) {
    const c = closestPointOnSegment(to, a, b);
    if (c.distance < best.distance) best = c;
  }
  return moveNode(doc, doorNodeId, best.point);
}

// ─── Landmarks ───────────────────────────────────────────

export function addLandmark(doc: StudioDoc, at: Point, name: string): { doc: StudioDoc; landmarkId: string } | { error: string } {
  const near = doc.floor.nodes
    .filter((n) => n.kind !== 'door')
    .map((n) => ({ n, d: distance(n, at) }))
    .sort((a, b) => a.d - b.d)[0];
  if (!near || near.d > LANDMARK_SNAP_M) return { error: `Put landmarks within ${LANDMARK_SNAP_M} m of a path point.` };
  const { id, doc: d } = nextId(doc, 'landmark');
  const landmark: Landmark = { id, nodeId: near.n.id, name: name.trim() };
  return { doc: withFloor(d, { landmarks: [...d.floor.landmarks, landmark] }), landmarkId: id };
}

export function deleteLandmark(doc: StudioDoc, landmarkId: string): StudioDoc {
  return withFloor(doc, { landmarks: doc.floor.landmarks.filter((l) => l.id !== landmarkId) });
}

// ─── Walls ───────────────────────────────────────────────

/**
 * Walls from room outlines, with a door-wide gap wherever a door point sits on the outline.
 * Edges shared by two rooms become one wall (with both rooms' openings).
 */
export function generateWalls(doc: StudioDoc): StudioDoc {
  let d = withFloor(doc, { walls: [] });
  const key = (a: Point, b: Point) => {
    const r = (v: number) => Math.round(v * 100) / 100;
    const s1 = `${r(a.x)},${r(a.y)}`;
    const s2 = `${r(b.x)},${r(b.y)}`;
    return s1 < s2 ? `${s1}|${s2}` : `${s2}|${s1}`;
  };
  const seen = new Map<string, Wall>();
  const walls: Wall[] = [];
  for (const room of doc.floor.rooms) {
    for (const [a, b] of roomEdges(room)) {
      const len = distance(a, b);
      if (len < 1e-6) continue;
      const k = key(a, b);
      let wall = seen.get(k);
      if (!wall) {
        const next = nextId(d, 'wall');
        d = next.doc;
        wall = { id: next.id, start: a, end: b, openings: [] };
        seen.set(k, wall);
        walls.push(wall);
      }
      for (const doorId of room.doorNodes) {
        const door = doc.floor.nodes.find((n) => n.id === doorId);
        if (!door || wall.openings.some((o) => o.doorNodeId === doorId)) continue;
        const c = closestPointOnSegment(door, wall.start, wall.end);
        if (c.distance > DOOR_ON_WALL_M) continue;
        const along = c.t * len;
        const half = Math.min(DOOR_WIDTH_M / 2, len / 2);
        const startM = Math.max(0, Math.min(len - 2 * half, along - half));
        wall.openings.push({ doorNodeId: doorId, startM: round(startM), endM: round(startM + 2 * half) });
      }
    }
  }
  return withFloor(d, { walls });
}

const round = (v: number) => Math.round(v * 1000) / 1000;

// ─── Calibration ─────────────────────────────────────────

/**
 * New scale from a line drawn over a wall of known length. Everything already drawn is scaled
 * with the plan (about the plan's corner), so it stays on top of the same walls.
 */
export function calibrate(doc: StudioDoc, lineLengthCurrentM: number, realLengthM: number, image: { widthPx: number; heightPx: number }): StudioDoc {
  const currentMpp = doc.calibration?.metersPerPixel ?? 1;
  const factor = realLengthM / lineLengthCurrentM;
  const metersPerPixel = currentMpp * factor;
  const scaled = scaleGeometry(doc, factor);
  return { ...scaled, calibration: { metersPerPixel, imageWidthPx: image.widthPx, imageHeightPx: image.heightPx, calibrated: true } };
}

export function scaleGeometry(doc: StudioDoc, factor: number): StudioDoc {
  if (factor === 1) return doc;
  const s = (p: Point): Point => ({ x: p.x * factor, y: p.y * factor });
  const scaled = withFloor(doc, {
    rooms: doc.floor.rooms.map((r) => ({ ...r, polygon: r.polygon.map(s) })),
    nodes: doc.floor.nodes.map((n) => ({ ...n, ...s(n) })),
    walls: doc.floor.walls.map((w) => ({
      ...w,
      start: s(w.start),
      end: s(w.end),
      openings: w.openings.map((o) => ({ ...o, startM: o.startM * factor, endM: o.endM * factor })),
    })),
    qrRecords: doc.floor.qrRecords.map((q) => ({ ...q, ...s(q) })),
    decor: doc.floor.decor.map((d) => ({ ...d, shape: mapDecorShape(d.shape, s, factor) })),
  });
  return doc.grid ? { ...scaled, grid: { ...doc.grid, origin: s(doc.grid.origin) } } : scaled;
}

export const PROVISIONAL_PLAN_WIDTH_M = 40; // an uploaded plan is shown this wide until calibrated

/** A newly uploaded plan image: shown at a rough size until it is calibrated. Drawings are kept. */
export function setPlanImage(doc: StudioDoc, image: { widthPx: number; heightPx: number }): StudioDoc {
  const metersPerPixel = doc.calibration?.calibrated ? doc.calibration.metersPerPixel : PROVISIONAL_PLAN_WIDTH_M / image.widthPx;
  return { ...doc, calibration: { metersPerPixel, imageWidthPx: image.widthPx, imageHeightPx: image.heightPx, calibrated: !!doc.calibration?.calibrated } };
}

/** Plan image size in meters (after calibration). */
export function planSizeM(doc: StudioDoc): { width: number; height: number } | null {
  const c = doc.calibration;
  return c ? { width: c.imageWidthPx * c.metersPerPixel, height: c.imageHeightPx * c.metersPerPixel } : null;
}

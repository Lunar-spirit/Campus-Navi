// campus.ts — a whole campus at once: every building's floors and the outdoor layer, placed in ONE
// coordinate system ("campus meters"), so routes can run across floors, buildings and outdoor paths.
//
// Each floor file is drawn in its building's own meters. A building's placement says where its
// (0,0) sits on the campus map and how far it is turned (degrees clockwise). The outdoor layer is
// drawn in campus meters already.

import type { Building, CampusManifest, Connection, Floor, Node, Point, QrRecord } from './schema';
import { distance, type Graph, type GraphEdge } from './graph';
import { decorPolygon, mapDecorShape } from './decor';

export const OUTDOOR_ID = 'outdoor'; // floor id and building id of the outdoor layer

/** Building placement: local meters → campus meters (turn clockwise, then shift). */
export function placePoint(p: Point, placement: Building['placement']): Point {
  const t = (placement.rotationDeg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  // y is up, so a clockwise turn is x' = x·cos + y·sin, y' = −x·sin + y·cos
  return { x: p.x * c + p.y * s + placement.offset.x, y: -p.x * s + p.y * c + placement.offset.y };
}

/** Campus meters → a building's local meters (the inverse of placePoint). */
export function unplacePoint(p: Point, placement: Building['placement']): Point {
  const t = (placement.rotationDeg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const x = p.x - placement.offset.x;
  const y = p.y - placement.offset.y;
  return { x: x * c - y * s, y: x * s + y * c };
}

/** A bearing drawn inside a building, as a bearing on the campus map. */
export function placeBearing(bearingDeg: number, placement: Building['placement']): number {
  return (((bearingDeg + placement.rotationDeg) % 360) + 360) % 360;
}

/** A whole floor moved into campus meters (rooms, walls, nodes, landmarks stay; stickers turn too). */
export function placeFloor(floor: Floor, placement: Building['placement']): Floor {
  if (placement.offset.x === 0 && placement.offset.y === 0 && placement.rotationDeg % 360 === 0) return floor;
  const pp = (p: Point) => placePoint(p, placement);
  return {
    ...floor,
    rooms: floor.rooms.map((r) => ({ ...r, polygon: r.polygon.map(pp) })),
    walls: floor.walls.map((w) => ({ ...w, start: pp(w.start), end: pp(w.end) })),
    nodes: floor.nodes.map((n) => ({ ...n, ...pp(n) })),
    qrRecords: floor.qrRecords.map((q) => ({ ...q, ...pp(q), bearing: placeBearing(q.bearing, placement) })),
    decor: floor.decor.map((d) => ({ ...d, shape: mapDecorShape(d.shape, pp) })),
    exits: floor.exits.map((x) => ({ ...x, ...pp(x) })),
  };
}

/** What we know about one floor of the campus. */
export interface CampusFloorInfo {
  floorId: string;
  buildingId: string; // "outdoor" for the outdoor layer
  buildingName: string; // "Outside" for the outdoor layer
  label: string; // "Floor 2", "Outside"
  elevationM: number;
  level: number; // 0 = lowest floor of its building, 1 = the one above, ...
  outdoor: boolean;
}

/** A loaded campus: the manifest plus every floor, all in campus meters. */
export interface Campus {
  manifest: CampusManifest;
  floors: Map<string, Floor>; // floorId → floor in campus meters
  info: Map<string, CampusFloorInfo>; // floorId → names and heights
  order: string[]; // floor ids: buildings in manifest order, floors bottom to top, outdoor last
  outlines: Map<string, Point[]>; // buildingId → footprint outline in campus meters (from its floors)
}

/** Floors given in their own (building) meters, keyed by floor id. */
export function buildCampus(manifest: CampusManifest, floorsById: Map<string, Floor> | Record<string, Floor>): Campus {
  const get = (id: string) => (floorsById instanceof Map ? floorsById.get(id) : floorsById[id]);
  const floors = new Map<string, Floor>();
  const info = new Map<string, CampusFloorInfo>();
  const order: string[] = [];
  const outlines = new Map<string, Point[]>();
  for (const b of manifest.buildings) {
    const sorted = [...b.floors].sort((x, y) => x.elevationM - y.elevationM);
    const local: Point[] = [];
    sorted.forEach((entry, level) => {
      const f = get(entry.id);
      if (!f) return; // listed but not loaded: routing just can't reach it
      floors.set(entry.id, placeFloor(f, b.placement));
      info.set(entry.id, { floorId: entry.id, buildingId: b.id, buildingName: b.name, label: entry.label, elevationM: entry.elevationM, level, outdoor: false });
      order.push(entry.id);
      local.push(...f.rooms.flatMap((r) => r.polygon), ...f.nodes, ...f.walls.flatMap((w) => [w.start, w.end]));
    });
    if (local.length) outlines.set(b.id, boxOutline(local, 0).map((p) => placePoint(p, b.placement)));
  }
  const outdoor = manifest.outdoor ? get(OUTDOOR_ID) : undefined;
  if (outdoor) {
    floors.set(OUTDOOR_ID, outdoor);
    info.set(OUTDOOR_ID, { floorId: OUTDOOR_ID, buildingId: OUTDOOR_ID, buildingName: 'Outside', label: 'Outside', elevationM: 0, level: 0, outdoor: true });
    order.push(OUTDOOR_ID);
  }
  return { manifest, floors, info, order, outlines };
}

/** The rectangle around some points (grown by a margin), corner by corner, in their own meters. */
export function boxOutline(points: Point[], marginM: number): Point[] {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs) - marginM;
  const minY = Math.min(...ys) - marginM;
  const maxX = Math.max(...xs) + marginM;
  const maxY = Math.max(...ys) + marginM;
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ];
}

/** The floor's slab (a rectangle in the building's own directions, so it turns with the building). */
export function floorSlab(campus: Campus, floorId: string, marginM: number): Point[] {
  const floor = campus.floors.get(floorId);
  if (!floor) return [];
  const info = campus.info.get(floorId);
  const building = campus.manifest.buildings.find((b) => b.id === info?.buildingId);
  const pts = [...floor.rooms.flatMap((r) => r.polygon), ...floor.nodes, ...floor.walls.flatMap((w) => [w.start, w.end])];
  if (info?.outdoor || !building) {
    const all = [...pts, ...floor.decor.flatMap((d) => decorPolygon(d.shape)), ...[...campus.outlines.values()].flat()]; // lawns widen the grounds
    return all.length ? boxOutline(all, marginM) : [];
  }
  if (!pts.length) pts.push(...floor.decor.flatMap((d) => decorPolygon(d.shape))); // nothing but decoration so far
  if (!pts.length) return [];
  const local = pts.map((p) => unplacePoint(p, building.placement));
  return boxOutline(local, marginM).map((p) => placePoint(p, building.placement));
}

// ─────────────────────────────────────────────────────────────
// Campus graph: every floor's nodes plus stairs / elevators / entrances between them
// ─────────────────────────────────────────────────────────────

/** "floorId|nodeId": a node anywhere on the campus. */
export function nodeKey(floorId: string, nodeId: string): string {
  return `${floorId}|${nodeId}`;
}

/** Splits a campus node key back into floor and node. */
export function splitKey(key: string): { floorId: string; nodeId: string } {
  const i = key.indexOf('|');
  return { floorId: key.slice(0, i), nodeId: key.slice(i + 1) };
}

export const WALK_SPEED_FOR_COST_MPS = 1.3; // turns seconds into "equivalent meters" for routing
export const DEFAULT_TIME_S = {
  stairsPerLevel: 15, // climbing one storey
  elevatorWait: 30, // waiting for the lift
  elevatorPerLevel: 5, // riding one storey
  entrance: 3, // through a door
};

/** How long a connection takes, in seconds (its own timeS, or a sensible default). */
export function connectionTimeS(c: Connection, campus: Campus): number {
  if (c.timeS !== undefined) return c.timeS;
  const levels = Math.max(1, Math.abs((campus.info.get(c.to.floorId)?.level ?? 0) - (campus.info.get(c.from.floorId)?.level ?? 0)));
  if (c.kind === 'stairs') return DEFAULT_TIME_S.stairsPerLevel * levels;
  if (c.kind === 'elevator') return DEFAULT_TIME_S.elevatorWait + DEFAULT_TIME_S.elevatorPerLevel * levels;
  return DEFAULT_TIME_S.entrance;
}

/** A graph edge in the campus graph: walking (length = meters) or a floor change. */
export interface CampusGraphEdge extends GraphEdge {
  connectionId?: string; // set for stairs / elevator / entrance links
}

export interface CampusGraph extends Graph {
  adjacency: Map<string, CampusGraphEdge[]>;
  floorOf: Map<string, string>; // node key → floor id
}

export interface CampusGraphOptions {
  stepFreeOnly?: boolean; // leave out stairs and edges with steps
  blocked?: { edges: Set<string>; connections: Set<string> }; // closures in force: "floorId|edgeId" and connection ids (extras.ts)
}

/** One graph for the whole campus. Node ids are "floorId|nodeId"; positions are campus meters. */
export function buildCampusGraph(campus: Campus, options: CampusGraphOptions = {}): CampusGraph {
  const nodes = new Map<string, Node>();
  const adjacency = new Map<string, CampusGraphEdge[]>();
  const floorOf = new Map<string, string>();
  for (const [floorId, floor] of campus.floors) {
    for (const n of floor.nodes) {
      const key = nodeKey(floorId, n.id);
      nodes.set(key, { ...n, id: key });
      adjacency.set(key, []);
      floorOf.set(key, floorId);
    }
    for (const e of floor.edges) {
      if (e.closed || (options.stepFreeOnly && !e.stepFree) || options.blocked?.edges.has(nodeKey(floorId, e.id))) continue;
      const a = nodes.get(nodeKey(floorId, e.from));
      const b = nodes.get(nodeKey(floorId, e.to));
      if (!a || !b) throw new Error(`Edge ${e.id} on ${floorId} points at a node that doesn't exist`);
      const length = distance(a, b);
      adjacency.get(a.id)!.push({ to: b.id, length, edgeId: e.id });
      if (!e.oneWay) adjacency.get(b.id)!.push({ to: a.id, length, edgeId: e.id });
    }
  }
  const height = (floorId: string) => campus.info.get(floorId)?.elevationM ?? 0;
  for (const c of campus.manifest.connections) {
    if (c.closed || (options.stepFreeOnly && !c.stepFree) || options.blocked?.connections.has(c.id)) continue;
    const a = nodes.get(nodeKey(c.from.floorId, c.from.nodeId));
    const b = nodes.get(nodeKey(c.to.floorId, c.to.nodeId));
    if (!a || !b) continue; // a floor that isn't loaded (or a stale link): skip it
    // Cost in "equivalent meters"; never shorter than the straight line, so A* stays exact.
    const length = Math.max(connectionTimeS(c, campus) * WALK_SPEED_FOR_COST_MPS, distance(a, b));
    // One-way stairs: only the direction that goes up (or down) is walkable.
    const allowed = (fromFloor: string, toFloor: string) =>
      !c.oneWay || (c.oneWay === 'up' ? height(toFloor) > height(fromFloor) : height(toFloor) < height(fromFloor));
    if (allowed(c.from.floorId, c.to.floorId)) adjacency.get(a.id)!.push({ to: b.id, length, edgeId: c.id, connectionId: c.id });
    if (allowed(c.to.floorId, c.from.floorId)) adjacency.get(b.id)!.push({ to: a.id, length, edgeId: c.id, connectionId: c.id });
  }
  return { nodes, adjacency, floorOf };
}

// ─────────────────────────────────────────────────────────────
// Campus routes, split into legs (one per floor)
// ─────────────────────────────────────────────────────────────

/** One floor's part of a route. */
export interface RouteLeg {
  floorId: string;
  nodeIds: string[]; // local node ids on that floor, in walking order
  lengthM: number; // walking meters on this floor
  /** How this leg is left (missing on the last leg). */
  exit?: { connection: Connection; toFloorId: string; up: boolean | null }; // up: null = same level (entrance)
}

export interface CampusRoute {
  keys: string[]; // every node as "floorId|nodeId", in walking order
  legs: RouteLeg[];
  walkM: number; // meters walked (floor changes not counted)
  timeS: number; // estimated time: walking + floor changes
}

/** Finds the best campus route (A* in campus meters; floor changes cost their time). */
export function findCampusRoute(campus: Campus, graph: CampusGraph, from: string, to: string): CampusRoute | null {
  const start = graph.nodes.get(from);
  const goal = graph.nodes.get(to);
  if (!start) throw new Error(`Unknown start node: ${from}`);
  if (!goal) throw new Error(`Unknown destination node: ${to}`);

  // A* with a simple binary heap (campus graphs have a few thousand nodes).
  const g = new Map<string, number>([[from, 0]]);
  const cameFrom = new Map<string, { key: string; edge: CampusGraphEdge }>();
  const heap = new MinHeap();
  heap.push(from, distance(start, goal));
  const done = new Set<string>();
  while (heap.size) {
    const current = heap.pop()!;
    if (done.has(current)) continue;
    if (current === to) break;
    done.add(current);
    for (const edge of graph.adjacency.get(current) ?? []) {
      const tentative = g.get(current)! + edge.length;
      if (tentative < (g.get(edge.to) ?? Infinity)) {
        g.set(edge.to, tentative);
        cameFrom.set(edge.to, { key: current, edge });
        heap.push(edge.to, tentative + distance(graph.nodes.get(edge.to)!, goal));
      }
    }
  }
  if (!g.has(to)) return null;

  const keys = [to];
  const via: Array<CampusGraphEdge | undefined> = [];
  for (let k = to; cameFrom.has(k); ) {
    const step = cameFrom.get(k)!;
    via.push(step.edge);
    keys.push(step.key);
    k = step.key;
  }
  keys.reverse();
  via.reverse(); // via[i] = the edge from keys[i] to keys[i + 1]

  const connections = new Map(campus.manifest.connections.map((c) => [c.id, c]));
  const legs: RouteLeg[] = [];
  let leg: RouteLeg = { floorId: graph.floorOf.get(keys[0])!, nodeIds: [splitKey(keys[0]).nodeId], lengthM: 0 };
  let walkM = 0;
  let timeS = 0;
  for (let i = 0; i < keys.length - 1; i++) {
    const edge = via[i]!;
    if (edge.connectionId) {
      const connection = connections.get(edge.connectionId)!;
      const toFloorId = graph.floorOf.get(keys[i + 1])!;
      const fromElevation = campus.info.get(leg.floorId)?.elevationM ?? 0;
      const toElevation = campus.info.get(toFloorId)?.elevationM ?? 0;
      leg.exit = { connection, toFloorId, up: connection.kind === 'entrance' || toElevation === fromElevation ? null : toElevation > fromElevation };
      legs.push(leg);
      timeS += connectionTimeS(connection, campus);
      leg = { floorId: toFloorId, nodeIds: [splitKey(keys[i + 1]).nodeId], lengthM: 0 };
    } else {
      leg.nodeIds.push(splitKey(keys[i + 1]).nodeId);
      leg.lengthM += edge.length;
      walkM += edge.length;
      timeS += edge.length / WALK_SPEED_FOR_COST_MPS;
    }
  }
  legs.push(leg);
  return { keys, legs, walkM, timeS };
}

/** A tiny binary min-heap of (key, priority). */
class MinHeap {
  private items: Array<{ key: string; p: number }> = [];
  get size(): number {
    return this.items.length;
  }
  push(key: string, p: number): void {
    const a = this.items;
    a.push({ key, p });
    let i = a.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (a[parent].p <= a[i].p) break;
      [a[parent], a[i]] = [a[i], a[parent]];
      i = parent;
    }
  }
  pop(): string | undefined {
    const a = this.items;
    if (!a.length) return undefined;
    const top = a[0].key;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l].p < a[m].p) m = l;
        if (r < a.length && a[r].p < a[m].p) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

// ─────────────────────────────────────────────────────────────
// Finding things anywhere on the campus
// ─────────────────────────────────────────────────────────────

/** A room and the floor it is on. */
export function findRoom(campus: Campus, roomId: string): { room: Floor['rooms'][number]; floorId: string } | null {
  for (const [floorId, f] of campus.floors) {
    const room = f.rooms.find((r) => r.id === roomId);
    if (room) return { room, floorId };
  }
  return null;
}

/** A sticker by its short id (in campus meters and bearings). */
export function findSticker(campus: Campus, shortId: string): QrRecord | null {
  const id = shortId.toLowerCase();
  for (const f of campus.floors.values()) {
    const q = f.qrRecords.find((r) => r.shortId === id);
    if (q) return q;
  }
  return null;
}

/** Every sticker on the campus. */
export function allStickers(campus: Campus): QrRecord[] {
  return [...campus.floors.values()].flatMap((f) => f.qrRecords);
}

/** "Main Block, Floor 2" (or just "Floor 2" on a one-building campus; "Outside" outdoors). */
export function floorName(campus: Campus, floorId: string): string {
  const info = campus.info.get(floorId);
  if (!info) return floorId;
  if (info.outdoor) return 'Outside';
  return campus.manifest.buildings.length > 1 ? `${info.buildingName}, ${info.label}` : info.label;
}

/** Floors of the same building (or just the outdoor layer), bottom to top. */
export function floorsOfBuilding(campus: Campus, floorId: string): string[] {
  const b = campus.info.get(floorId)?.buildingId;
  return campus.order.filter((id) => campus.info.get(id)?.buildingId === b);
}

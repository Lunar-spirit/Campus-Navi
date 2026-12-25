// selection.ts — what is selected on the open floor: picking, boxes and lassos, "select all rooms",
// searching, groups, and things locked or hidden so they can't be picked. Pure functions; no map library.
import type { Floor, Node, Point } from '../schema';
import { decorCenter, decorPolygon } from '../decor';
import { pointInPolygon, polygonCenter } from '../geometry';
import { distance } from '../graph';
import type { Arrange, LayerId, Layers, StudioDoc } from './doc';
import { projectFloorName, projectFloors } from './project';

export type ItemKind = 'room' | 'node' | 'edge' | 'wall' | 'landmark' | 'sticker' | 'decor' | 'exit';
/** One selected thing. Ids are unique on a floor (a sticker's id is its shortId). */
export interface Item {
  kind: ItemKind;
  id: string;
}

export const itemKey = (i: Item): string => `${i.kind}:${i.id}`;


/** Which layer of the Layers panel a kind of thing is on. */
export const LAYER_OF: Record<ItemKind, LayerId> = { room: 'rooms', node: 'paths', edge: 'paths', wall: 'walls', decor: 'decor', sticker: 'stickers', landmark: 'places', exit: 'places' };

const NO_ARRANGE: Arrange = { groups: [], locked: [], hidden: [] };
const NO_LAYERS: Layers = { hidden: [], locked: [] };
export const arrangeOf = (doc: StudioDoc): Arrange => doc.arrange ?? NO_ARRANGE;
export const layersOf = (doc: StudioDoc): Layers => doc.layers ?? NO_LAYERS;

/** Everything on a floor. Path points and lines come after the shapes. */
export function allItems(floor: Floor): Item[] {
  const of = (kind: ItemKind, list: Array<{ id: string }>) => list.map((x) => ({ kind, id: x.id }));
  return [
    ...of('room', floor.rooms),
    ...of('decor', floor.decor),
    ...of('wall', floor.walls),
    ...of('node', floor.nodes),
    ...of('edge', floor.edges),
    ...of('landmark', floor.landmarks),
    ...floor.qrRecords.map((q) => ({ kind: 'sticker' as const, id: q.shortId })),
    ...of('exit', floor.exits),
  ];
}

/** Can this be picked? Not when it, or its layer, is locked or hidden. */
export function pickable(doc: StudioDoc): (i: Item) => boolean {
  const { locked, hidden } = arrangeOf(doc);
  const layers = layersOf(doc);
  const off = new Set([...locked, ...hidden]);
  const offLayers = new Set([...layers.locked, ...layers.hidden]);
  return (i) => !off.has(i.id) && !offLayers.has(LAYER_OF[i.kind]);
}

export const pickableItems = (doc: StudioDoc): Item[] => allItems(doc.floor).filter(pickable(doc));

/** Is this shown in the Studio? */
export function shown(doc: StudioDoc): (i: Item) => boolean {
  const hidden = new Set(arrangeOf(doc).hidden);
  const layers = new Set(layersOf(doc).hidden);
  return (i) => !hidden.has(i.id) && !layers.has(LAYER_OF[i.kind]);
}

/** Drops things that no longer exist (deleted, undone, another floor) or can't be picked any more. */
export function pruneItems(doc: StudioDoc, items: Item[]): Item[] {
  if (!items.length) return items;
  const ok = new Set(pickableItems(doc).map(itemKey));
  const kept = items.filter((i) => ok.has(itemKey(i)));
  return kept.length === items.length ? items : kept;
}

// ─── Where things are ─────────────────────────────────────────

interface Shape {
  points: Point[];
  closed: boolean; // an outline (its inside counts too), not a line or a spot
}

/** The outline, line or spot of every thing on a floor. */
export function itemShapes(floor: Floor): (i: Item) => Shape | null {
  const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
  const maps = {
    room: new Map(floor.rooms.map((x) => [x.id, x])),
    decor: new Map(floor.decor.map((x) => [x.id, x])),
    wall: new Map(floor.walls.map((x) => [x.id, x])),
    edge: new Map(floor.edges.map((x) => [x.id, x])),
    landmark: new Map(floor.landmarks.map((x) => [x.id, x])),
    sticker: new Map(floor.qrRecords.map((x) => [x.shortId, x])),
    exit: new Map(floor.exits.map((x) => [x.id, x])),
  };
  const spot = (p: Point | undefined): Shape | null => (p ? { points: [{ x: p.x, y: p.y }], closed: false } : null);
  return (i) => {
    switch (i.kind) {
      case 'room': {
        const r = maps.room.get(i.id);
        return r ? { points: r.polygon, closed: true } : null;
      }
      case 'decor': {
        const d = maps.decor.get(i.id);
        return d ? { points: decorPolygon(d.shape), closed: true } : null;
      }
      case 'wall': {
        const w = maps.wall.get(i.id);
        return w ? { points: [w.start, w.end], closed: false } : null;
      }
      case 'edge': {
        const e = maps.edge.get(i.id);
        const [a, b] = [nodes.get(e?.from ?? ''), nodes.get(e?.to ?? '')];
        return a && b ? { points: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], closed: false } : null;
      }
      case 'node':
        return spot(nodes.get(i.id));
      case 'landmark':
        return spot(nodes.get(maps.landmark.get(i.id)?.nodeId ?? ''));
      case 'sticker':
        return spot(maps.sticker.get(i.id));
      case 'exit':
        return spot(maps.exit.get(i.id));
    }
  };
}

export interface Bounds {
  min: Point;
  max: Point;
}

export function boxOf(points: Point[]): Bounds | null {
  if (!points.length) return null;
  const min = { x: Infinity, y: Infinity };
  const max = { x: -Infinity, y: -Infinity };
  for (const p of points) {
    min.x = Math.min(min.x, p.x);
    min.y = Math.min(min.y, p.y);
    max.x = Math.max(max.x, p.x);
    max.y = Math.max(max.y, p.y);
  }
  return { min, max };
}

export const boxCenter = (b: Bounds): Point => ({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });

/** The box around a selection. */
export function selectionBox(floor: Floor, items: Item[]): Bounds | null {
  const shape = itemShapes(floor);
  return boxOf(items.flatMap((i) => shape(i)?.points ?? []));
}

/** The middle of one thing, to show it on the map. */
export function itemCenter(floor: Floor, item: Item): Point | null {
  if (item.kind === 'room') {
    const r = floor.rooms.find((x) => x.id === item.id);
    return r ? polygonCenter(r.polygon) : null;
  }
  if (item.kind === 'decor') {
    const d = floor.decor.find((x) => x.id === item.id);
    return d ? decorCenter(d.shape) : null;
  }
  const b = selectionBox(floor, [item]);
  return b && boxCenter(b);
}

// ─── Boxes and lassos ─────────────────────────────────────────

export const boxRing = (a: Point, b: Point): Point[] => [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];

const EDGE_EPS_M = 1e-6;

function onRing(p: Point, ring: Point[]): boolean {
  return ring.some((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const len = distance(a, b);
    return len > 0 && Math.abs(distance(a, p) + distance(p, b) - len) < EDGE_EPS_M;
  });
}

const side = (a: Point, b: Point, p: Point) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
const crosses = (a: Point, b: Point, c: Point, d: Point) => side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0 && (side(a, b, c) !== 0 || side(a, b, d) !== 0);

/**
 * Everything inside a drawn region (a box or a lasso). mode "inside": only what lies completely in it;
 * "touch": also what it only touches. Locked and hidden things are left out.
 */
export function selectRegion(doc: StudioDoc, ring: Point[], mode: 'inside' | 'touch' = 'inside'): Item[] {
  const box = boxOf(ring);
  if (!box || ring.length < 3) return [];
  const shape = itemShapes(doc.floor);
  const within = (p: Point) => p.x >= box.min.x - EDGE_EPS_M && p.x <= box.max.x + EDGE_EPS_M && p.y >= box.min.y - EDGE_EPS_M && p.y <= box.max.y + EDGE_EPS_M && (pointInPolygon(p, ring) || onRing(p, ring));
  const sides = ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const);
  const cut = (s: Shape) => {
    const last = s.closed ? s.points.length : s.points.length - 1;
    for (let i = 0; i < last; i++) {
      const [a, b] = [s.points[i], s.points[(i + 1) % s.points.length]];
      if (sides.some(([c, d]) => crosses(a, b, c, d))) return true;
    }
    return false;
  };
  return pickableItems(doc).filter((i) => {
    const s = shape(i);
    if (!s) return false;
    const b = boxOf(s.points)!;
    if (b.max.x < box.min.x - EDGE_EPS_M || b.min.x > box.max.x + EDGE_EPS_M || b.max.y < box.min.y - EDGE_EPS_M || b.min.y > box.max.y + EDGE_EPS_M) return false;
    if (mode === 'touch') return s.points.some(within) || cut(s) || (s.closed && pointInPolygon(ring[0], s.points));
    if (!s.points.every(within)) return false;
    return s.points.length < 2 || isConvexBox(ring) || !cutsThrough(s, sides); // a lasso may dip between two corners
  });
}

const isConvexBox = (ring: Point[]) => ring.length === 4 && ring[0].y === ring[1].y && ring[2].y === ring[3].y && ring[0].x === ring[3].x && ring[1].x === ring[2].x;

/** Does a side of the lasso run through the shape (strictly: touching its edge is fine)? */
function cutsThrough(s: Shape, sides: ReadonlyArray<readonly [Point, Point]>): boolean {
  const last = s.closed ? s.points.length : s.points.length - 1;
  for (let i = 0; i < last; i++) {
    const [a, b] = [s.points[i], s.points[(i + 1) % s.points.length]];
    if (sides.some(([c, d]) => side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0)) return true;
  }
  return false;
}

// ─── Select by kind ───────────────────────────────────────────

export type SelectAll = { kind: ItemKind } | { kind: 'room'; roomType: string } | { kind: 'door' } | { kind: 'path' } | { kind: 'everything' };

export function selectAll(doc: StudioDoc, what: SelectAll): Item[] {
  const items = pickableItems(doc);
  if (what.kind === 'everything') return items;
  if (what.kind === 'path') return items.filter((i) => i.kind === 'node' || i.kind === 'edge');
  if (what.kind === 'door') {
    const doors = new Set(doc.floor.nodes.filter((n) => n.kind === 'door').map((n) => n.id));
    return items.filter((i) => i.kind === 'node' && doors.has(i.id));
  }
  if ('roomType' in what) {
    const ids = new Set(doc.floor.rooms.filter((r) => r.type === what.roomType).map((r) => r.id));
    return items.filter((i) => i.kind === 'room' && ids.has(i.id));
  }
  return items.filter((i) => i.kind === what.kind);
}

/** Every path point and line linked to the selected ones (following lines through doors and junctions). */
export function connectedPath(doc: StudioDoc, items: Item[]): Item[] {
  const { nodes, edges, rooms } = doc.floor;
  const links = new Map<string, Array<{ edge: string; to: string }>>(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    links.get(e.from)?.push({ edge: e.id, to: e.to });
    links.get(e.to)?.push({ edge: e.id, to: e.from });
  }
  const ids = new Set(items.map((i) => i.id));
  const todo = [
    ...items.filter((i) => i.kind === 'node').map((i) => i.id),
    ...edges.filter((e) => ids.has(e.id)).map((e) => e.from),
    ...rooms.filter((r) => ids.has(r.id)).flatMap((r) => r.doorNodes),
  ].filter((id) => links.has(id));
  const seen = new Set(todo);
  const lines = new Set<string>();
  while (todo.length) {
    for (const l of links.get(todo.pop()!)!) {
      lines.add(l.edge);
      if (seen.has(l.to) || !links.has(l.to)) continue;
      seen.add(l.to);
      todo.push(l.to);
    }
  }
  const ok = pickable(doc);
  return [...nodes.filter((n) => seen.has(n.id)).map((n) => ({ kind: 'node' as const, id: n.id })), ...edges.filter((e) => lines.has(e.id)).map((e) => ({ kind: 'edge' as const, id: e.id }))].filter(ok);
}

/** Everything of the same sort as what is selected: same room type, point kind, block preset, line settings... */
export function sameAsSelected(doc: StudioDoc, items: Item[]): Item[] {
  const f = doc.floor;
  const sort = (i: Item): string => {
    switch (i.kind) {
      case 'room':
        return `room ${rooms.get(i.id)?.type}`;
      case 'node':
        return `node ${nodes.get(i.id)?.kind}`;
      case 'decor':
        return `decor ${decor.get(i.id)?.preset}`;
      case 'exit':
        return `exit ${exits.get(i.id)?.kind}`;
      case 'edge': {
        const e = edges.get(i.id);
        return `edge ${e?.stepFree} ${e?.closed} ${e?.oneWay}`;
      }
      default:
        return i.kind;
    }
  };
  const byId = <T extends { id: string }>(list: T[]) => new Map(list.map((x) => [x.id, x]));
  const [rooms, nodes, decor, exits, edges] = [byId(f.rooms), byId(f.nodes), byId(f.decor), byId(f.exits), byId(f.edges)];
  const wanted = new Set(items.map(sort));
  return pickableItems(doc).filter((i) => wanted.has(sort(i)));
}

export interface SelectionCount {
  what: 'room' | 'door' | 'path point' | 'path line' | 'wall' | 'landmark' | 'sticker' | 'decoration block' | 'exit';
  count: number;
}

/** How many of each kind are selected ("4 rooms, 4 doors, ..."). */
export function countSelection(floor: Floor, items: Item[]): SelectionCount[] {
  const kinds = new Map<string, Node['kind']>(floor.nodes.map((n) => [n.id, n.kind]));
  const names: Record<ItemKind, SelectionCount['what']> = { room: 'room', node: 'path point', edge: 'path line', wall: 'wall', landmark: 'landmark', sticker: 'sticker', decor: 'decoration block', exit: 'exit' };
  const out = new Map<SelectionCount['what'], number>();
  for (const i of items) {
    const what = i.kind === 'node' && kinds.get(i.id) === 'door' ? 'door' : names[i.kind];
    out.set(what, (out.get(what) ?? 0) + 1);
  }
  return [...out].map(([what, count]) => ({ what, count }));
}

/** "4 rooms, 1 door". */
export const describeSelection = (floor: Floor, items: Item[]): string =>
  countSelection(floor, items)
    .map((c) => `${c.count} ${c.what}${c.count === 1 ? '' : 's'}`)
    .join(', ');

/** What a thing is called, in words. */
export function itemName(floor: Floor, i: Item): string {
  switch (i.kind) {
    case 'room': {
      const r = floor.rooms.find((x) => x.id === i.id);
      return r ? `Room ${r.name && r.name !== r.label ? `${r.label} · ${r.name}` : r.label}` : i.id;
    }
    case 'node':
      return `${floor.nodes.find((n) => n.id === i.id)?.kind === 'door' ? 'Door' : 'Path point'} ${i.id}`;
    case 'edge':
      return `Path line ${i.id}`;
    case 'wall':
      return `Wall ${i.id}`;
    case 'landmark':
      return `Landmark ${floor.landmarks.find((l) => l.id === i.id)?.name ?? i.id}`;
    case 'sticker':
      return `Sticker ${i.id}`;
    case 'decor': {
      const d = floor.decor.find((x) => x.id === i.id);
      return d?.label || `${d?.preset ?? ''} block`.trim();
    }
    case 'exit':
      return floor.exits.find((x) => x.id === i.id)?.label || 'Exit';
  }
}

// ─── Find ─────────────────────────────────────────────────────

export interface Found {
  floorId: string;
  floorName: string;
  item: Item;
  text: string;
}

/** Finds things by label, name, alias or ID on every floor (the open floor first, exact matches first). */
export function findItems(doc: StudioDoc, query: string, limit = 50): Found[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const out: Array<Found & { rank: number }> = [];
  for (const f of projectFloors(doc)) {
    const name = projectFloorName(doc, f.floor.id);
    const add = (item: Item, text: string, words: Array<string | undefined>) => {
      let rank = Infinity;
      for (const w of words) {
        const at = w?.toLowerCase().indexOf(q) ?? -1;
        if (at >= 0) rank = Math.min(rank, w!.length === q.length ? 0 : at === 0 ? 1 : 2);
      }
      if (rank < Infinity) out.push({ floorId: f.floor.id, floorName: name, item, text, rank: rank + (f.active ? 0 : 3) });
    };
    for (const r of f.floor.rooms) add({ kind: 'room', id: r.id }, r.name ? `${r.label} · ${r.name}` : r.label, [r.label, r.name, ...r.aliases, r.id]);
    for (const d of f.floor.decor) add({ kind: 'decor', id: d.id }, d.label ?? `${d.preset} block`, [d.label, d.preset, d.id]);
    for (const l of f.floor.landmarks) add({ kind: 'landmark', id: l.id }, `★ ${l.name}`, [l.name, l.id]);
    for (const s of f.floor.qrRecords) add({ kind: 'sticker', id: s.shortId }, `Sticker ${s.shortId}`, [s.shortId, s.label]);
    for (const x of f.floor.exits) add({ kind: 'exit', id: x.id }, x.label ?? x.kind, [x.label, x.kind, x.id]);
    for (const n of f.floor.nodes) add({ kind: 'node', id: n.id }, `${n.kind === 'door' ? 'Door' : 'Path point'} ${n.id}`, [n.id]);
    for (const e of f.floor.edges) add({ kind: 'edge', id: e.id }, `Path line ${e.id}`, [e.id]);
  }
  return out
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit)
    .map(({ rank: _rank, ...x }) => x);
}

// ─── Groups, locking, hiding ──────────────────────────────────

const withArrange = (doc: StudioDoc, patch: Partial<Arrange>): StudioDoc => ({ ...doc, arrange: { ...arrangeOf(doc), ...patch } });

export const groupOf = (doc: StudioDoc, id: string) => arrangeOf(doc).groups.find((g) => g.items.includes(id)) ?? null;

/** Adds the rest of every group that is partly in the list (except the group being edited inside). */
export function withGroups(doc: StudioDoc, items: Item[], inside: string | null = null): Item[] {
  const groups = arrangeOf(doc).groups.filter((g) => g.id !== inside);
  if (!groups.length) return items;
  const ids = new Set(items.map((i) => i.id));
  const wanted = new Set(groups.filter((g) => g.items.some((id) => ids.has(id))).flatMap((g) => g.items));
  if (!wanted.size) return items;
  return [...items, ...pickableItems(doc).filter((i) => wanted.has(i.id) && !ids.has(i.id))];
}

/** Clicking or boxing things: they replace the selection, or (Shift) are added / taken out. */
export function pick(doc: StudioDoc, current: Item[], picked: Item[], o: { toggle?: boolean; add?: boolean; inside?: string | null } = {}): Item[] {
  const whole = withGroups(doc, picked, o.inside);
  if (!o.toggle && !o.add) return whole;
  const have = new Set(current.map(itemKey));
  if (o.toggle && whole.length && whole.every((i) => have.has(itemKey(i)))) {
    const gone = new Set(whole.map(itemKey));
    return current.filter((i) => !gone.has(itemKey(i)));
  }
  return [...current, ...whole.filter((i) => !have.has(itemKey(i)))];
}

/** Makes one group of the selection (things in another group move to the new one). */
export function groupItems(doc: StudioDoc, items: Item[]): StudioDoc {
  if (items.length < 2) return doc;
  const ids = new Set(items.map((i) => i.id));
  const { groups } = arrangeOf(doc);
  let n = 1;
  while (groups.some((g) => g.id === `G${n}`)) n++;
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((id) => !ids.has(id)) })).filter((g) => g.items.length > 1);
  return withArrange(doc, { groups: [...rest, { id: `G${n}`, items: [...ids] }] });
}

export function ungroupItems(doc: StudioDoc, items: Item[]): StudioDoc {
  const ids = new Set(items.map((i) => i.id));
  const { groups } = arrangeOf(doc);
  const rest = groups.filter((g) => !g.items.some((id) => ids.has(id)));
  return rest.length === groups.length ? doc : withArrange(doc, { groups: rest });
}

/** Locks or hides things (key "locked" / "hidden"), or frees them again. */
export function markItems(doc: StudioDoc, items: Item[], key: 'locked' | 'hidden', on: boolean): StudioDoc {
  const ids = new Set(items.map((i) => i.id));
  const rest = arrangeOf(doc)[key].filter((id) => !ids.has(id));
  return withArrange(doc, { [key]: on ? [...rest, ...ids] : rest });
}

export const clearMarks = (doc: StudioDoc, key: 'locked' | 'hidden'): StudioDoc => (arrangeOf(doc)[key].length ? withArrange(doc, { [key]: [] }) : doc);

/** Shows / hides or locks / unlocks a whole layer. */
export function setLayer(doc: StudioDoc, layer: LayerId, key: 'hidden' | 'locked', on: boolean): StudioDoc {
  const layers = layersOf(doc);
  const rest = layers[key].filter((l) => l !== layer);
  return { ...doc, layers: { ...layers, [key]: on ? [...rest, layer] : rest } };
}

/** Forgets groups, locks and hidden marks of deleted things. */
export function pruneArrange(doc: StudioDoc): StudioDoc {
  const a = doc.arrange;
  if (!a) return doc;
  const ids = new Set(allItems(doc.floor).map((i) => i.id));
  const keep = (list: string[]) => list.filter((id) => ids.has(id));
  return { ...doc, arrange: { groups: a.groups.map((g) => ({ ...g, items: keep(g.items) })).filter((g) => g.items.length > 1), locked: keep(a.locked), hidden: keep(a.hidden) } };
}

// ─── Deleting ─────────────────────────────────────────────────

/**
 * Deletes everything selected at once, with what can't exist without it: a room's doors (unless another
 * room uses them), the lines, landmarks and stickers of a deleted path point, and gaps for deleted doors.
 */
export function deleteItems(doc: StudioDoc, items: Item[]): StudioDoc {
  if (!items.length) return doc;
  const f = doc.floor;
  const gone = new Set(items.map(itemKey));
  const has = (kind: ItemKind, id: string) => gone.has(`${kind}:${id}`);
  const rooms = f.rooms.filter((r) => !has('room', r.id));
  const usedDoors = new Set(rooms.flatMap((r) => r.doorNodes));
  const noNodes = new Set(f.nodes.filter((n) => has('node', n.id)).map((n) => n.id));
  for (const r of f.rooms) if (has('room', r.id)) for (const d of r.doorNodes) if (!usedDoors.has(d)) noNodes.add(d);
  const floor: Floor = {
    ...f,
    rooms: rooms.map((r) => (r.doorNodes.some((d) => noNodes.has(d)) ? { ...r, doorNodes: r.doorNodes.filter((d) => !noNodes.has(d)) } : r)),
    nodes: f.nodes.filter((n) => !noNodes.has(n.id)),
    edges: f.edges.filter((e) => !has('edge', e.id) && !noNodes.has(e.from) && !noNodes.has(e.to)),
    walls: f.walls.filter((w) => !has('wall', w.id)).map((w) => (w.openings.some((o) => noNodes.has(o.doorNodeId)) ? { ...w, openings: w.openings.filter((o) => !noNodes.has(o.doorNodeId)) } : w)),
    landmarks: f.landmarks.filter((l) => !has('landmark', l.id) && !noNodes.has(l.nodeId)),
    qrRecords: f.qrRecords.filter((q) => !has('sticker', q.shortId) && !noNodes.has(q.nodeId)),
    decor: f.decor.filter((d) => !has('decor', d.id)),
    exits: f.exits.filter((x) => !has('exit', x.id)),
  };
  return pruneArrange({ ...doc, floor });
}



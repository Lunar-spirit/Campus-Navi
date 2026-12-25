// clipboard.ts — copy, cut, paste and duplicate for any selection. A copy is plain data (it also travels
// to other browser tabs), so pasting works on any floor or building. Pasted things always get new IDs and
// stickers new codes; only connections inside the copy are kept, and the ends of pasted paths join
// existing path points they land on. Stairs / lift links are never copied: a pasted staircase either is
// linked on purpose (it keeps its name) or gets a name of its own.
import { z } from 'zod';
import { DecorSchema, EdgeSchema, ExitSchema, IdSchema, LandmarkSchema, NodeSchema, PointSchema, QrRecordSchema, RoomSchema, WallSchema, type Point, type Room, type Wall } from '../schema';
import { distance } from '../graph';
import { nearestPathSpot, newShortId } from '../stickers';
import { mapDecorShape } from '../decor';
import { OUTDOOR_ID } from '../campus';
import { idMaker, type StudioDoc } from './doc';
import { LANDMARK_SNAP_M, SNAP_M, generateWalls, splitEdge } from './ops';
import { allShortIds, projectFloors } from './project';
import { isShaftRoom, shaftKey, shaftName } from './shafts';
import { allItems, arrangeOf, boxCenter, boxOf, itemKey, itemShapes, pruneArrange, type Item } from './selection';
import { lineKey, nodesWith, transformPoint } from './transform';

export const ClipSchema = z.object({
  app: z.literal('campus-studio'),
  version: z.literal(1),
  from: z.object({ campusId: IdSchema, buildingId: IdSchema, buildingName: z.string(), floorId: IdSchema, floorLabel: z.string() }),
  center: PointSchema, // the middle of the copy: goes to the cursor
  rooms: z.array(RoomSchema.extend({ doorNodes: z.array(IdSchema) })),
  nodes: z.array(NodeSchema),
  edges: z.array(EdgeSchema),
  walls: z.array(WallSchema),
  landmarks: z.array(LandmarkSchema.extend({ at: PointSchema })), // where its path point was
  stickers: z.array(QrRecordSchema),
  decor: z.array(DecorSchema),
  exits: z.array(ExitSchema),
  groups: z.array(z.array(IdSchema)),
  left: z.object({ edges: z.number(), doors: z.number() }), // connections to things outside the copy
});
export type Clip = z.infer<typeof ClipSchema>;

/** A copy of everything selected (null when nothing is). */
export function copyItems(doc: StudioDoc, items: Item[]): Clip | null {
  if (!items.length) return null;
  const f = doc.floor;
  const picked = new Set(items.map(itemKey));
  const has = (kind: Item['kind'], id: string) => picked.has(`${kind}:${id}`);
  const rooms = f.rooms.filter((r) => has('room', r.id));
  const nodeIds = nodesWith(doc, items);
  // A door whose only path goes to something outside the copy is left behind (it would lead nowhere).
  const doorIds = new Set(f.nodes.filter((n) => n.kind === 'door').map((n) => n.id));
  for (const r of f.rooms) for (const d of r.doorNodes) doorIds.add(d); // stairs and lift doors have their own kind
  const lines = new Map<string, { inside: number; outside: number }>([...nodeIds].map((id) => [id, { inside: 0, outside: 0 }]));
  for (const e of f.edges) {
    const both = nodeIds.has(e.from) && nodeIds.has(e.to);
    for (const id of [e.from, e.to]) {
      const l = lines.get(id);
      if (l) l[both ? 'inside' : 'outside']++;
    }
  }
  const nodes = f.nodes.filter((n) => nodeIds.has(n.id) && !(doorIds.has(n.id) && lines.get(n.id)!.outside > 0 && lines.get(n.id)!.inside === 0));
  const kept = new Set(nodes.map((n) => n.id));
  const edges = f.edges.filter((e) => kept.has(e.from) && kept.has(e.to));
  const leftDoors = nodeIds.size - kept.size;
  const at = new Map(f.nodes.map((n) => [n.id, { x: n.x, y: n.y }]));
  const landmarks = f.landmarks.filter((l) => has('landmark', l.id) && at.has(l.nodeId)).map((l) => ({ ...l, at: at.get(l.nodeId)! }));
  const outlines = new Set(rooms.flatMap((r) => r.polygon.map((p, i) => lineKey(p, r.polygon[(i + 1) % r.polygon.length]))));
  const walls = f.walls
    .filter((w) => has('wall', w.id) || outlines.has(lineKey(w.start, w.end)))
    .map((w) => ({ ...w, openings: w.openings.filter((o) => kept.has(o.doorNodeId)) }));
  const stickers = f.qrRecords.filter((q) => has('sticker', q.shortId));
  const decor = f.decor.filter((d) => has('decor', d.id));
  const exits = f.exits.filter((x) => has('exit', x.id));
  const shape = itemShapes(f);
  const box = boxOf([
    ...rooms.flatMap((r) => r.polygon),
    ...nodes,
    ...walls.flatMap((w) => [w.start, w.end]),
    ...landmarks.map((l) => l.at),
    ...stickers,
    ...exits,
    ...decor.flatMap((d) => shape({ kind: 'decor', id: d.id })!.points),
  ]);
  if (!box) return null;
  const ids = new Set([...rooms, ...nodes, ...edges, ...walls, ...landmarks, ...decor, ...exits].map((x) => x.id).concat(stickers.map((q) => q.shortId)));
  return {
    app: 'campus-studio',
    version: 1,
    from: { campusId: f.campusId, buildingId: f.buildingId, buildingName: doc.buildingName, floorId: f.id, floorLabel: doc.floorLabel },
    center: boxCenter(box),
    rooms: rooms.map((r) => ({ ...r, doorNodes: r.doorNodes.filter((d) => kept.has(d)) })),
    nodes,
    edges,
    walls,
    landmarks,
    stickers,
    decor,
    exits,
    groups: arrangeOf(doc)
      .groups.map((g) => g.items.filter((id) => ids.has(id)))
      .filter((g) => g.length > 1),
    left: { edges: f.edges.filter((e) => nodeIds.has(e.from) !== nodeIds.has(e.to) || (picked.has(`edge:${e.id}`) && !nodeIds.has(e.from) && !nodeIds.has(e.to))).length, doors: leftDoors },
  };
}

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** What the copy left behind, in words (null when nothing). */
export function clipNote(c: Clip): string | null {
  const parts = [...(c.left.edges ? [many(c.left.edges, 'path line')] : []), ...(c.left.doors ? [many(c.left.doors, 'door')] : [])];
  return parts.length ? `Not copied: ${parts.join(' and ')} joined to something outside the selection.` : null;
}

// ─── Room numbers ─────────────────────────────────────────────

/** "214" + 100 → "314", "B-214A" → "B-314A". Short numbers ("Lab 2") and results below zero stay as they are. */
export function renumberLabel(label: string, add: number): string {
  if (!add) return label;
  const runs = [...label.matchAll(/\d+/g)].sort((a, b) => b[0].length - a[0].length);
  const run = runs[0];
  if (!run || run[0].length < String(Math.abs(add)).length) return label;
  const n = Number(run[0]) + add;
  return n < 0 ? label : label.slice(0, run.index) + String(n).padStart(run[0].length, '0') + label.slice(run.index + run[0].length);
}

/** A room with its number changed, also where its name or aliases repeat it ("Room 214"). */
export function renumberRoom(room: Room, add: number): Room {
  const label = renumberLabel(room.label, add);
  if (label === room.label) return room;
  const old = [...room.label.matchAll(/\d+/g)].sort((a, b) => b[0].length - a[0].length)[0][0];
  const now = [...label.matchAll(/\d+/g)].sort((a, b) => b[0].length - a[0].length)[0][0];
  const word = new RegExp(`(?<!\\d)${old}(?!\\d)`, 'g');
  const swap = (s: string) => s.replace(word, now);
  return { ...room, label, ...(room.name ? { name: swap(room.name) } : {}), aliases: room.aliases.map(swap) };
}

/** The label, or with " copy" / " copy 2" added when it is taken. */
function freeText(text: string, taken: Set<string>): string {
  if (!taken.has(text.trim().toLowerCase())) return text;
  const base = text.replace(/ copy( \d+)?$/, ''); // a copy of "214 copy" is "214 copy 2"
  for (let n = 1; ; n++) {
    const t = `${base} copy${n > 1 ? ` ${n}` : ''}`;
    if (!taken.has(t.trim().toLowerCase())) return t;
  }
}

/** "Add 100 to room numbers" when pasting one floor up (−100 one floor down); 0 when it makes no sense here. */
export function suggestRenumber(doc: StudioDoc, clip: Clip): number {
  const floors = projectFloors(doc).filter((f) => f.buildingId === clip.from.buildingId);
  const [a, b] = [floors.findIndex((f) => f.floor.id === clip.from.floorId), floors.findIndex((f) => f.active)];
  const add = a < 0 || b < 0 || doc.floor.campusId !== clip.from.campusId ? 0 : (b - a) * 100;
  return add && clip.rooms.some((r) => renumberLabel(r.label, add) !== r.label) ? add : 0;
}

/** Staircases / lifts of the copy that could be "the same staircase" here: known in this building, missing on this floor. */
export function linkableShafts(doc: StudioDoc, clip: Clip): string[] {
  const b = doc.floor.buildingId;
  if (b === OUTDOOR_ID) return [];
  const keys = (rooms: Room[]) => new Set(rooms.filter(isShaftRoom).map((r) => shaftKey(b, r.type, shaftName(r))));
  const here = keys(doc.floor.rooms);
  const elsewhere = keys(projectFloors(doc).flatMap((f) => (f.buildingId === b && !f.active ? f.floor.rooms : [])));
  return [...new Set(clip.rooms.filter(isShaftRoom).filter((r) => elsewhere.has(shaftKey(b, r.type, shaftName(r))) && !here.has(shaftKey(b, r.type, shaftName(r)))).map(shaftName))];
}

// ─── Paste ────────────────────────────────────────────────────

export interface PasteOptions {
  at?: Point; // the middle of the copy goes here...
  move?: Point; // ... or it is shifted by this much (neither = the same position)
  addToNumbers?: number; // e.g. 100: room 214 becomes 314
  linkStairs?: boolean; // "Link as same staircase" (see linkableShafts)
  random?: () => number;
}

export interface Pasted {
  doc: StudioDoc;
  items: Item[]; // what was pasted, to select it
  notes: string[]; // what the person should know
  ids: Map<string, string>; // old ID → new ID
}

const SAME_SPOT_M = 0.05;
const STICKER_REACH_M = 10; // a sticker copied without its path joins the nearest path this close

/** Pastes a copy on the open floor. */
export function pasteItems(doc: StudioDoc, clip: Clip, o: PasteOptions = {}): Pasted {
  const dx = o.at ? o.at.x - clip.center.x : (o.move?.x ?? 0);
  const dy = o.at ? o.at.y - clip.center.y : (o.move?.y ?? 0);
  const at = transformPoint({ do: 'move', dx, dy });
  const here = doc.floor;
  const maker = idMaker(doc);
  const ids = new Map<string, string>();
  const notes: string[] = [];
  const items: Item[] = [];
  const fresh = (kind: 'room' | 'node' | 'edge' | 'wall' | 'landmark' | 'decor' | 'exit', old: string) => {
    const id = maker.next(kind);
    ids.set(old, id);
    items.push({ kind, id });
    return id;
  };

  // Path points: an end of a pasted path that lands on an existing point becomes that point.
  const doors = new Set([...clip.nodes.filter((n) => n.kind === 'door').map((n) => n.id), ...clip.rooms.flatMap((r) => r.doorNodes)]);
  const hereDoors = new Set([...here.nodes.filter((n) => n.kind === 'door').map((n) => n.id), ...here.rooms.flatMap((r) => r.doorNodes)]);
  const ways = new Map<string, number>();
  for (const e of clip.edges) if (!doors.has(e.from) && !doors.has(e.to)) for (const id of [e.from, e.to]) ways.set(id, (ways.get(id) ?? 0) + 1);
  const cell = (n: number) => Math.floor(n / SNAP_M);
  const spots = new Map<string, Array<Point & { id: string }>>();
  for (const n of here.nodes) if (!hereDoors.has(n.id)) spots.set(`${cell(n.x)},${cell(n.y)}`, [...(spots.get(`${cell(n.x)},${cell(n.y)}`) ?? []), n]);
  const landsOn = (p: Point, reach: number): string | null => {
    let best: { id: string; d: number } | null = null;
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const n of spots.get(`${cell(p.x) + i},${cell(p.y) + j}`) ?? []) {
          const d = distance(n, p);
          if (d <= reach && (!best || d < best.d)) best = { id: n.id, d };
        }
    return best?.id ?? null;
  };
  let joined = 0;
  const nodes = clip.nodes.flatMap((n) => {
    const p = at(n);
    const existing = doors.has(n.id) ? null : landsOn(p, (ways.get(n.id) ?? 0) <= 1 ? SNAP_M : SAME_SPOT_M);
    if (existing) {
      ids.set(n.id, existing);
      joined++;
      return [];
    }
    return [{ ...n, ...p, id: fresh('node', n.id) }];
  });
  if (joined) notes.push(`${many(joined, 'path point')} joined to the paths already here.`);

  const pair = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const have = new Set(here.edges.map((e) => pair(e.from, e.to)));
  const edges = clip.edges.flatMap((e) => {
    const [from, to] = [ids.get(e.from)!, ids.get(e.to)!];
    if (from === to || have.has(pair(from, to))) return [];
    have.add(pair(from, to));
    return [{ ...e, id: fresh('edge', e.id), from, to }];
  });

  // Rooms: new numbers, and staircases that are not silently joined to the originals.
  const b = here.buildingId;
  const linkable = new Set(o.linkStairs ? linkableShafts(doc, clip).map((s) => s.toLowerCase()) : []);
  const shaftNames = new Set(projectFloors(doc).flatMap((f) => (f.buildingId === b ? f.floor.rooms.filter(isShaftRoom).map((r) => shaftName(r).toLowerCase()) : [])));
  const labels = new Set(here.rooms.map((r) => r.label.trim().toLowerCase()));
  let renamed = 0;
  let renumbered = 0;
  const unlinked: string[] = [];
  const rooms = clip.rooms.map((old) => {
    let room: Room = { ...old, id: fresh('room', old.id), polygon: old.polygon.map(at), doorNodes: old.doorNodes.map((d) => ids.get(d)!) };
    const link = isShaftRoom(old) && linkable.has(shaftName(old).toLowerCase());
    if (o.addToNumbers && !(link && !old.name)) {
      const next = renumberRoom(room, o.addToNumbers);
      if (next !== room) renumbered++;
      room = isShaftRoom(old) && old.name ? { ...next, name: old.name } : next;
    }
    if (isShaftRoom(old) && !link && b !== OUTDOOR_ID && shaftNames.has(shaftName(room).toLowerCase())) {
      const name = freeText(shaftName(room), shaftNames);
      unlinked.push(name);
      room = room.name ? { ...room, name } : { ...room, label: name };
    }
    if (isShaftRoom(old)) shaftNames.add(shaftName(room).toLowerCase());
    const label = freeText(room.label, labels);
    if (label !== room.label) {
      // A linked staircase without a name keeps it as its name: that is what links it.
      room = { ...room, label, ...(link && !room.name ? { name: room.label } : {}) };
      renamed++;
    }
    labels.add(label.trim().toLowerCase());
    return room;
  });
  if (renumbered) notes.push(`${many(renumbered, 'room')} renumbered (${o.addToNumbers! > 0 ? '+' : ''}${o.addToNumbers}).`);
  if (renamed) notes.push(`${many(renamed, 'room label')} already used here, so “copy” was added.`);
  if (unlinked.length) notes.push(`Not linked to the original stairs / lift: named ${unlinked.map((n) => `“${n}”`).join(', ')}.`);

  let landmarksLost = 0;
  const landmarks = clip.landmarks.flatMap(({ at: spot, ...l }) => {
    let nodeId = ids.get(l.nodeId);
    if (!nodeId) {
      const p = at(spot);
      const near = [...here.nodes, ...nodes].filter((n) => n.kind !== 'door').sort((x, y) => distance(x, p) - distance(y, p))[0];
      if (near && distance(near, p) <= LANDMARK_SNAP_M) nodeId = near.id;
    }
    if (!nodeId) return landmarksLost++, [];
    return [{ ...l, id: fresh('landmark', l.id), nodeId }];
  });
  if (landmarksLost) notes.push(`${many(landmarksLost, 'landmark')} left out: no path point within ${LANDMARK_SNAP_M} m.`);
  const decor = clip.decor.map((d) => ({ ...d, id: fresh('decor', d.id), shape: mapDecorShape(d.shape, at) }));
  const exits = clip.exits.map((x) => ({ ...x, ...at(x), id: fresh('exit', x.id) }));

  // Walls: only where this floor is drawn with walls (or is still empty).
  let walls: Wall[] = [];
  if (here.walls.length || !here.rooms.length) {
    const from = clip.walls.length || !here.walls.length ? clip.walls : generateWalls({ ...doc, counters: { ...doc.counters, wall: 0 }, floor: { ...here, walls: [], rooms: clip.rooms, nodes: clip.nodes } }).floor.walls.map((w) => ({ ...w, id: `new ${w.id}` }));
    walls = from.map((w) => ({ ...w, id: fresh('wall', w.id), start: at(w.start), end: at(w.end), openings: w.openings.map((g) => ({ ...g, doorNodeId: ids.get(g.doorNodeId)! })) }));
  }

  let d: StudioDoc = maker.apply({
    ...doc,
    floor: {
      ...here,
      rooms: [...here.rooms, ...rooms],
      nodes: [...here.nodes, ...nodes],
      edges: [...here.edges, ...edges],
      walls: [...here.walls, ...walls],
      landmarks: [...here.landmarks, ...landmarks],
      decor: [...here.decor, ...decor],
      exits: [...here.exits, ...exits],
    },
  });

  // Stickers: new codes, on the copied path point or the nearest path here.
  const codes = allShortIds(doc);
  let stickersLost = 0;
  const relabel = (label: string) => {
    const swap = (s: string, from: string, to: string) => (from && from !== to ? s.replace(new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'g'), () => to) : s);
    return swap(swap(label, clip.from.floorLabel, doc.floorLabel), clip.from.buildingName, doc.buildingName);
  };
  const stickers = clip.stickers.flatMap((q) => {
    const p = at(q);
    let nodeId = ids.get(q.nodeId);
    if (!nodeId) {
      const near = nearestPathSpot(d.floor, p);
      if (!near || distance(near.point, p) > STICKER_REACH_M) return stickersLost++, [];
      if (near.kind === 'node') nodeId = near.nodeId;
      else ({ doc: d, nodeId } = splitEdge(d, near.edgeId, near.point));
    }
    const shortId = newShortId(codes, o.random);
    codes.add(shortId);
    ids.set(q.shortId, shortId);
    items.push({ kind: 'sticker', id: shortId });
    return [{ ...q, ...p, shortId, nodeId, campusId: here.campusId, floorId: here.id, label: relabel(q.label) }];
  });
  if (stickers.length) {
    d = { ...d, floor: { ...d.floor, qrRecords: [...d.floor.qrRecords, ...stickers] } };
    notes.push(`${many(stickers.length, 'sticker')} got ${stickers.length === 1 ? 'a new code' : 'new codes'}: print ${stickers.length === 1 ? 'it' : 'them'} from Campus → Print stickers.`);
  }
  if (stickersLost) notes.push(`${many(stickersLost, 'sticker')} left out: no path nearby.`);

  if (clip.groups.length) {
    const { groups } = arrangeOf(d);
    const used = new Set(groups.map((g) => g.id));
    let n = 0;
    const added = clip.groups.map((g) => {
      do n++;
      while (used.has(`G${n}`));
      return { id: `G${n}`, items: g.flatMap((id) => ids.get(id) ?? []) };
    });
    d = pruneArrange({ ...d, arrange: { ...arrangeOf(d), groups: [...groups, ...added] } });
  }
  const left = clipNote(clip);
  if (left) notes.push(left);
  const noDoor = rooms.filter((r) => !r.doorNodes.length).length;
  if (noDoor) notes.push(`${many(noDoor, 'pasted room')} ${noDoor === 1 ? 'needs' : 'need'} a door: choose the Door tool and accept the suggestions.`);
  return { doc: d, items, notes, ids };
}

/** Everything on the open floor as one copy. */
export const copyFloor = (doc: StudioDoc): Clip | null => copyItems(doc, allItems(doc.floor));

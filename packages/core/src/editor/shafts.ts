// shafts.ts — stairs and lifts linked by name. A room of type "stairs" or "elevator" called
// "Stairs A" on several floors of one building is one staircase: each copy gets a connection point
// at its door on the corridor, and neighbouring floors are linked automatically (syncShafts runs
// after every edit in the Studio). Options (one-way, closed, step-free) live on its links.
import { ConnectionSchema, type Connection, type Point, type Room } from '../schema';
import { distance } from '../graph';
import { polygonCenter } from '../geometry';
import { OUTDOOR_ID } from '../campus';
import type { LintIssue } from './lint';
import type { StudioDoc } from './doc';
import { acceptDoor, addRoom, setNodeKind, suggestDoors } from './ops';
import { projectFloors, projectOf } from './project';

export type ShaftKind = 'stairs' | 'elevator';
export const SHAFT_KINDS: readonly ShaftKind[] = ['stairs', 'elevator'];
export const SHAFT_MAX_OFFSET_M = 3; // same-name stairs further apart than this between floors are flagged
export const SHAFT_LINK_PREFIX = 'shaft-'; // ids of links made from names (others are kept as they are)

export const isShaftRoom = (r: Room): r is Room & { type: ShaftKind } => r.type === 'stairs' || r.type === 'elevator';

/** The staircase / lift a room belongs to: its name, or its label when it has no name. */
export function shaftName(room: Room): string {
  return (room.name?.trim() || room.label.trim()).replace(/\s+/g, ' ');
}

export function shaftKey(buildingId: string, kind: ShaftKind, name: string): string {
  return `${buildingId}|${kind}|${name.toLowerCase()}`;
}

export interface ShaftOptions {
  oneWay: 'up' | 'down' | null;
  closed: boolean;
  stepFree: boolean;
}

export interface ShaftFloor {
  floorId: string;
  floorLabel: string;
  elevationM: number;
  roomId: string;
  doorNodeId: string | null; // its connection point (null: no door on a path yet)
  center: Point; // middle of the room, in the building's meters
  active: boolean; // the floor being edited
}

export interface Shaft {
  key: string;
  kind: ShaftKind;
  name: string; // as typed on the first floor, e.g. "Stairs A"
  buildingId: string;
  buildingName: string;
  floors: ShaftFloor[]; // bottom to top
  gaps: Array<{ floorId: string; floorLabel: string }>; // building floors in between without it
  farApart: Array<{ lower: ShaftFloor; upper: ShaftFloor; distanceM: number }>;
  duplicates: Array<{ floorId: string; floorLabel: string; roomId: string }>; // a second room with the same name on one floor
  options: ShaftOptions;
  connectionIds: string[]; // the links between its floors
}

const defaultOptions = (kind: ShaftKind): ShaftOptions => ({ oneWay: null, closed: false, stepFree: kind === 'elevator' });

const joins = (c: Connection, a: { floorId: string; nodeId: string }, b: { floorId: string; nodeId: string }) =>
  (c.from.floorId === a.floorId && c.from.nodeId === a.nodeId && c.to.floorId === b.floorId && c.to.nodeId === b.nodeId) ||
  (c.from.floorId === b.floorId && c.from.nodeId === b.nodeId && c.to.floorId === a.floorId && c.to.nodeId === a.nodeId);

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'x';

/** Every staircase and lift of the campus, grouped by building, kind and name. */
export function listShafts(doc: StudioDoc): Shaft[] {
  const p = projectOf(doc);
  const floors = projectFloors(doc).filter((f) => f.buildingId !== OUTDOOR_ID);
  const groups = new Map<string, Shaft>();
  for (const f of floors) {
    const nodeIds = new Set(f.floor.nodes.map((n) => n.id));
    for (const room of f.floor.rooms) {
      if (!isShaftRoom(room)) continue;
      const name = shaftName(room);
      if (!name) continue;
      const key = shaftKey(f.buildingId, room.type, name);
      let g = groups.get(key);
      if (!g) {
        g = { key, kind: room.type, name, buildingId: f.buildingId, buildingName: f.buildingName, floors: [], gaps: [], farApart: [], duplicates: [], options: defaultOptions(room.type), connectionIds: [] };
        groups.set(key, g);
      }
      if (g.floors.some((x) => x.floorId === f.floor.id)) {
        g.duplicates.push({ floorId: f.floor.id, floorLabel: f.floorLabel, roomId: room.id });
        continue;
      }
      const door = room.doorNodes.find((id) => nodeIds.has(id)) ?? null;
      g.floors.push({ floorId: f.floor.id, floorLabel: f.floorLabel, elevationM: f.elevationM, roomId: room.id, doorNodeId: door, center: polygonCenter(room.polygon), active: f.active });
    }
  }
  for (const g of groups.values()) {
    g.floors.sort((a, b) => a.elevationM - b.elevationM);
    const building = floors.filter((f) => f.buildingId === g.buildingId);
    const lo = g.floors[0].elevationM;
    const hi = g.floors[g.floors.length - 1].elevationM;
    const have = new Set(g.floors.map((x) => x.floorId));
    g.gaps = building.filter((f) => f.elevationM > lo && f.elevationM < hi && !have.has(f.floor.id)).map((f) => ({ floorId: f.floor.id, floorLabel: f.floorLabel }));
    for (let i = 0; i + 1 < g.floors.length; i++) {
      const d = distance(g.floors[i].center, g.floors[i + 1].center);
      if (d > SHAFT_MAX_OFFSET_M) g.farApart.push({ lower: g.floors[i], upper: g.floors[i + 1], distanceM: d });
    }
    const ends = g.floors.filter((x) => x.doorNodeId).map((x) => ({ floorId: x.floorId, nodeId: x.doorNodeId! }));
    const linked = p.connections.filter((c) => c.kind === g.kind && ends.some((a) => ends.some((b) => a !== b && joins(c, a, b))));
    g.connectionIds = linked.map((c) => c.id);
    const first = linked[0];
    if (first) g.options = { oneWay: first.oneWay ?? null, closed: first.closed ?? false, stepFree: first.stepFree };
  }
  return [...groups.values()].sort((a, b) => a.buildingId.localeCompare(b.buildingId) || a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, undefined, { numeric: true }));
}

/** Runs an editing operation on any floor of the project (parked floors included). */
export function onFloor(doc: StudioDoc, floorId: string, fn: (d: StudioDoc) => StudioDoc): StudioDoc {
  if (doc.floor.id === floorId) return fn(doc);
  const p = projectOf(doc);
  const i = p.floors.findIndex((f) => f.floor.id === floorId);
  if (i < 0) return doc;
  const f = p.floors[i];
  const temp: StudioDoc = { ...doc, floor: f.floor, counters: f.counters, calibration: f.calibration, plan: f.plan, floorLabel: f.floorLabel, elevationM: f.elevationM, grid: f.grid, arrange: f.arrange, project: p };
  const out = fn(temp);
  if (out === temp) return doc;
  const floors = [...p.floors];
  floors[i] = { ...f, floor: out.floor, counters: out.counters, calibration: out.calibration, plan: out.plan, floorLabel: out.floorLabel, elevationM: out.elevationM };
  return { ...doc, project: { ...(out.project ?? p), floors } };
}

/**
 * Keeps stairs and lifts linked by name: every stairs / lift room gets a connection point at its door
 * on the corridor (a door is added where a path runs close, if it has none), and each pair of
 * neighbouring floors of the same staircase / lift is linked. Links made this way that no longer
 * match a room are removed; links drawn by hand are kept. Returns the same document when nothing changes.
 */
export function syncShafts(doc: StudioDoc): StudioDoc {
  let d = doc;
  // 1. A connection point at each stairs / lift door.
  for (const f of projectFloors(d)) {
    if (f.buildingId === OUTDOOR_ID) continue;
    for (const room of f.floor.rooms) {
      if (!isShaftRoom(room) || !shaftName(room)) continue;
      d = onFloor(d, f.floor.id, (x) => {
        const r = x.floor.rooms.find((y) => y.id === room.id)!;
        let doorId = r.doorNodes.find((id) => x.floor.nodes.some((n) => n.id === id));
        let out = x;
        if (!doorId) {
          const s = suggestDoors(x, r.id)[0];
          if (!s) return x; // no path near it yet
          ({ doc: out, nodeId: doorId } = acceptDoor(x, s));
        }
        const node = out.floor.nodes.find((n) => n.id === doorId)!;
        return node.kind === r.type ? out : setNodeKind(out, doorId, r.type as ShaftKind);
      });
    }
  }
  // 2. Links between neighbouring floors.
  const p = projectOf(d);
  const shafts = listShafts(d);
  const wanted: Connection[] = [];
  for (const g of shafts) {
    const ends = g.floors.filter((x) => x.doorNodeId);
    // Options come from the staircase's existing links (they survive adding a floor).
    const template =
      p.connections.find((c) => c.id.startsWith(SHAFT_LINK_PREFIX) && c.kind === g.kind && c.name?.toLowerCase() === g.name.toLowerCase()) ??
      p.connections.find((c) => g.connectionIds.includes(c.id));
    for (let i = 0; i + 1 < ends.length; i++) {
      const a = { floorId: ends[i].floorId, nodeId: ends[i].doorNodeId! };
      const b = { floorId: ends[i + 1].floorId, nodeId: ends[i + 1].doorNodeId! };
      if (p.connections.some((c) => !c.id.startsWith(SHAFT_LINK_PREFIX) && joins(c, a, b))) continue; // already linked by hand
      wanted.push(
        ConnectionSchema.parse({
          id: `${SHAFT_LINK_PREFIX}${g.kind}-${slug(g.name)}-${a.floorId}-${b.floorId}`,
          kind: g.kind,
          from: a,
          to: b,
          stepFree: template?.stepFree ?? g.kind === 'elevator',
          name: g.name,
          ...(template?.timeS !== undefined ? { timeS: template.timeS } : {}),
          ...(template?.oneWay ? { oneWay: template.oneWay } : {}),
          ...(template?.closed ? { closed: true } : {}),
        }),
      );
    }
  }
  const kept = p.connections.filter((c) => !c.id.startsWith(SHAFT_LINK_PREFIX));
  const next = [...kept, ...wanted];
  if (JSON.stringify(next) === JSON.stringify(p.connections)) return d;
  return { ...d, project: { ...p, connections: next } };
}

/** Changes a staircase's or lift's options on all its links. */
export function setShaftOptions(doc: StudioDoc, key: string, patch: Partial<ShaftOptions>): StudioDoc {
  const g = listShafts(doc).find((x) => x.key === key);
  if (!g || !g.connectionIds.length) return doc;
  const p = projectOf(doc);
  const ids = new Set(g.connectionIds);
  const connections = p.connections.map((c) => {
    if (!ids.has(c.id)) return c;
    const next: Connection = { ...c };
    if (patch.stepFree !== undefined) next.stepFree = patch.stepFree;
    if (patch.closed !== undefined) {
      if (patch.closed) next.closed = true;
      else delete next.closed;
    }
    if (patch.oneWay !== undefined) {
      if (patch.oneWay) next.oneWay = patch.oneWay;
      else delete next.oneWay;
    }
    return next;
  });
  return { ...doc, project: { ...p, connections } };
}

/**
 * Puts a copy of a stairs / lift room (same outline, same name) on every other floor of its building
 * that doesn't have it yet. The copies get their doors and links when a path runs past them.
 */
export function copyRoomToAllFloors(doc: StudioDoc, roomId: string): { doc: StudioDoc; floors: string[] } {
  const room = doc.floor.rooms.find((r) => r.id === roomId);
  if (!room || doc.floor.id === OUTDOOR_ID) return { doc, floors: [] };
  const key = isShaftRoom(room) ? shaftKey(doc.floor.buildingId, room.type, shaftName(room)) : null;
  let d = doc;
  const added: string[] = [];
  for (const f of projectFloors(doc)) {
    if (f.active || f.buildingId !== doc.floor.buildingId) continue;
    const has = f.floor.rooms.some((r) =>
      key ? isShaftRoom(r) && shaftKey(f.buildingId, r.type, shaftName(r)) === key : r.label.trim().toLowerCase() === room.label.trim().toLowerCase(),
    );
    if (has) continue;
    d = onFloor(d, f.floor.id, (x) => addRoom(x, room.polygon, { label: room.label, name: room.name, type: room.type, aliases: room.aliases, hidden: room.hidden }).doc);
    added.push(f.floorLabel);
  }
  return { doc: syncShafts(d), floors: added };
}

/** "Stairs A: G, 1, 2, 3" style list of a staircase's floors ("Floor 2" → "2"). */
export function shortFloorLabel(label: string): string {
  const m = /^(floor|level|storey)\s+(.+)$/i.exec(label.trim());
  return m ? m[2] : label;
}

/** Campus checks for stairs and lifts: only on one floor, gaps, far apart between floors, duplicates. */
export function lintShafts(doc: StudioDoc): LintIssue[] {
  const issues: LintIssue[] = [];
  const floorsOf = (b: string) => projectFloors(doc).filter((f) => f.buildingId === b).length;
  const what = (g: Shaft) => `${g.kind === 'stairs' ? 'Stairs' : 'Lift'} “${g.name}”`;
  for (const g of listShafts(doc)) {
    const first = g.floors[0];
    const target = (f: ShaftFloor) => ({ target: { kind: 'room' as const, id: f.roomId }, at: f.center, floorId: f.floorId });
    if (g.floors.length === 1 && floorsOf(g.buildingId) > 1)
      issues.push({
        id: `shaft-one-${g.key}`,
        severity: 'warning',
        message: `${what(g)} is only on ${first.floorLabel} of ${g.buildingName}, so it doesn't link to any other floor. Select it and click “Copy to all floors”, or draw a room with the same name on the other floors.`,
        ...target(first),
      });
    for (const gap of g.gaps)
      issues.push({
        id: `shaft-gap-${g.key}-${gap.floorId}`,
        severity: 'warning',
        message: `${what(g)} is missing on ${gap.floorLabel}, between its other floors. Draw it there too (“Copy to all floors”).`,
        fix: { do: 'copy-shaft', floorId: gap.floorId, fromFloorId: first.floorId, roomId: first.roomId, label: `Draw it on ${gap.floorLabel}` },
        ...target(first),
      });
    for (const far of g.farApart)
      issues.push({
        id: `shaft-far-${g.key}-${far.upper.floorId}`,
        severity: 'warning',
        message: `${what(g)} on ${far.upper.floorLabel} is ${far.distanceM.toFixed(1)} m away from the one on ${far.lower.floorLabel}. The same stairs or lift should be in the same spot on every floor: move it, or give it another name.`,
        ...target(far.upper),
      });
    for (const dup of g.duplicates)
      issues.push({
        id: `shaft-dup-${dup.roomId}`,
        severity: 'warning',
        message: `${dup.floorLabel} has two rooms called “${g.name}”. Give each staircase or lift its own name (e.g. “Stairs A”, “Stairs B”) so they link to the right floors.`,
        target: { kind: 'room', id: dup.roomId },
        at: g.floors.find((x) => x.floorId === dup.floorId)?.center ?? first.center,
        floorId: dup.floorId,
      });
    if (g.floors.length > 1)
      for (const f of g.floors.filter((x) => !x.doorNodeId))
        issues.push({
          id: `shaft-nodoor-${f.roomId}`,
          severity: 'warning',
          message: `${what(g)} on ${f.floorLabel} isn't on a path yet, so it can't be linked. Draw a path past its door (within 3 m) and it links by itself.`,
          ...target(f),
        });
  }
  return issues;
}

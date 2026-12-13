// diff.ts — what changed between two versions of a campus, for the reviewer's map: every room, door,
// path, landmark, sticker and decoration block that was added, removed or changed, with its shape
// before and after, and the campus-wide changes (buildings, links, look) as short sentences.
import type { Building, CampusManifest, Connection, Decor, Edge, Floor, Landmark, Node, Point, QrRecord, Room, Wall } from '../schema';
import type { StudioDoc } from '../editor/doc';
import { projectFloors, projectOf } from '../editor/project';
import { decorCenter, decorPolygon } from '../decor';
import { polygonCenter } from '../geometry';
import { OUTDOOR_ID } from '../campus';
import { defaultTheme, resolveTheme, type Theme } from '../theme';
import { stableJson } from './parts';

export type Change = 'added' | 'removed' | 'changed';
export type DiffKind = 'room' | 'door' | 'path' | 'place' | 'landmark' | 'sticker' | 'decor' | 'wall';
export type DiffShape = { type: 'area'; points: Point[] } | { type: 'line'; points: Point[] } | { type: 'point'; at: Point };

export interface DiffItem {
  key: string; // unique within the floor, e.g. "room:B1-F2-R014"
  kind: DiffKind;
  change: Change;
  label: string; // "Room 214 · Physics Lab"
  details: string[]; // "name: Physics → Physics Lab", "moved"
  before?: DiffShape;
  after?: DiffShape;
  at: Point; // where to zoom
}
export interface FloorDiff {
  floorId: string;
  name: string; // "Main Block, Floor 2"
  change: Change | 'same';
  items: DiffItem[];
  before: Floor | null;
  after: Floor | null;
}
export interface CampusDiff {
  floors: FloorDiff[]; // changed ones first, each in campus order
  campus: string[]; // "Science Block moved", "The look changed: rooms, route"
  total: number; // how many single changes
}

/** A whole campus in the form the comparison needs, from a Studio project or from published files. */
export interface CampusView {
  name: string;
  floors: Array<{ id: string; name: string; label: string; elevationM: number; floor: Floor }>;
  buildings: Array<Pick<Building, 'id' | 'name' | 'placement'>>;
  connections: Connection[];
  theme: Theme;
}

const drawn = (f: Floor) => f.rooms.length + f.nodes.length + f.decor.length + f.walls.length + f.qrRecords.length > 0;

export function viewOfProject(doc: StudioDoc): CampusView {
  const p = projectOf(doc);
  return {
    name: doc.campusName,
    floors: projectFloors(doc)
      .filter((f) => drawn(f.floor)) // an empty new floor isn't published either
      .map((f) => ({ id: f.floor.id, name: f.buildingId === OUTDOOR_ID ? 'Outside' : `${f.buildingName}, ${f.floorLabel}`, label: f.floorLabel, elevationM: f.elevationM, floor: f.floor })),
    buildings: p.buildings,
    connections: p.connections,
    theme: doc.theme ?? defaultTheme,
  };
}

/** floors: the published floor files; theme: the published theme file (an override), if any. */
export function viewOfPublished(m: CampusManifest, floors: Floor[], theme?: unknown): CampusView {
  const byId = new Map(floors.map((f) => [f.id, f]));
  const list = m.buildings.flatMap((b) => b.floors.map((f) => ({ id: f.id, name: `${b.name}, ${f.label}`, label: f.label, elevationM: f.elevationM })));
  if (m.outdoor) list.push({ id: OUTDOOR_ID, name: 'Outside', label: 'Outside', elevationM: 0 });
  return {
    name: m.name,
    floors: list.flatMap((f) => (byId.has(f.id) ? [{ ...f, floor: byId.get(f.id)! }] : [])),
    buildings: m.buildings,
    connections: m.connections,
    theme: resolveTheme(theme ?? m.theme),
  };
}

const MOVED_M = 0.01; // smaller differences are rounding
const near = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) <= MOVED_M;
const samePoints = (a: Point[], b: Point[]) => a.length === b.length && a.every((p, i) => near(p, b[i]));
const said = (v: unknown) => (v === undefined || v === '' ? 'nothing' : typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));
/** "type: office → lab" for every listed field that differs. */
function fieldChanges<T>(a: T, b: T, fields: Array<[keyof T, string]>): string[] {
  return fields.filter(([k]) => stableJson(a[k]) !== stableJson(b[k])).map(([k, name]) => `${name}: ${said(a[k])} → ${said(b[k])}`);
}

interface Thing {
  kind: DiffKind;
  label: string;
  shape: DiffShape;
  at: Point;
  raw: unknown;
  compare: (after: unknown) => string[]; // what differs (shape differences included)
}

const roomLabel = (r: Room) => `${/^\d/.test(r.label) ? `Room ${r.label}` : r.label}${r.name && r.name !== r.label ? ` · ${r.name}` : ''}`;
const decorTitle = (d: Decor) => d.label ?? `${d.preset[0].toUpperCase()}${d.preset.slice(1).replace(/-/g, ' ')}`;
const PLACE_NAMES: Partial<Record<Node['kind'], string>> = { stairs: 'Stairs', elevator: 'Lift', entrance: 'Entrance' };

function things(f: Floor | null): Map<string, Thing> {
  const out = new Map<string, Thing>();
  if (!f) return out;
  const add = <T>(kind: DiffKind, id: string, raw: T, label: string, shape: DiffShape, at: Point, compare: (after: T) => string[]) =>
    out.set(`${kind}:${id}`, { kind, label, shape, at, raw, compare: (after) => compare(after as T) });
  const point = (p: Point): DiffShape => ({ type: 'point', at: { x: p.x, y: p.y } });
  const middle = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const nodes = new Map(f.nodes.map((n) => [n.id, n]));
  const doorRoom = new Map(f.rooms.flatMap((r) => r.doorNodes.map((d) => [d, r] as const)));

  for (const r of f.rooms)
    add<Room>('room', r.id, r, roomLabel(r), { type: 'area', points: r.polygon }, polygonCenter(r.polygon), (b) => [
      ...fieldChanges(r, b, [['label', 'number'], ['name', 'name'], ['type', 'type'], ['hidden', 'hidden']]),
      ...(stableJson(r.aliases) !== stableJson(b.aliases) ? [`search words: ${r.aliases.join(', ') || 'none'} → ${b.aliases.join(', ') || 'none'}`] : []),
      ...(samePoints(r.polygon, b.polygon) ? [] : ['moved or reshaped']),
    ]);
  for (const n of f.nodes) {
    const room = doorRoom.get(n.id);
    const door = n.kind === 'door' || !!room;
    if (!door && !PLACE_NAMES[n.kind]) continue; // plain path points show as path changes
    add<Node>(door ? 'door' : 'place', n.id, n, door ? `Door of ${room ? roomLabel(room) : 'no room'}` : `${PLACE_NAMES[n.kind]} point`, point(n), n, (b) => [
      ...fieldChanges(n, b, [['kind', 'kind']]),
      ...(near(n, b) ? [] : ['moved']),
    ]);
  }
  for (const e of f.edges) {
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    if (!a || !b) continue;
    const points = [a, b].map(({ x, y }) => ({ x, y }));
    add<{ e: Edge; points: Point[] }>('path', e.id, { e, points }, 'Path', { type: 'line', points }, middle(a, b), (after) => [
      ...fieldChanges(e, after.e, [['closed', 'closed'], ['stepFree', 'step-free'], ['oneWay', 'one way']]),
      ...(samePoints(points, after.points) ? [] : ['moved']),
    ]);
  }
  for (const l of f.landmarks) {
    const n = nodes.get(l.nodeId);
    if (!n) continue;
    add<{ l: Landmark; at: Point }>('landmark', l.id, { l, at: n }, l.name, point(n), n, (b) => [...fieldChanges(l, b.l, [['name', 'name']]), ...(near(n, b.at) ? [] : ['moved'])]);
  }
  for (const q of f.qrRecords)
    add<QrRecord>('sticker', q.shortId, q, `Sticker ${q.shortId}`, point(q), q, (b) => [
      ...fieldChanges(q, b, [['label', 'label'], ['heightM', 'height (m)'], ['sizeMm', 'size (mm)'], ['nodeId', 'path point'], ['bearing', 'facing (°)']]),
      ...(near(q, b) ? [] : ['moved']),
    ]);
  for (const d of f.decor)
    add<Decor>('decor', d.id, d, decorTitle(d), { type: 'area', points: decorPolygon(d.shape) }, decorCenter(d.shape), (b) => [
      ...fieldChanges(d, b, [
        ['preset', 'kind'],
        ['label', 'label'],
        ['icon', 'icon'],
        ['fill', 'colour'],
        ['opacity', 'opacity'],
        ['outline', 'border colour'],
        ['outlineWidthPx', 'border width'],
        ['heightM', 'height (m)'],
        ['layer', 'layer'],
        ['searchable', 'show in search'],
        ['solid', 'solid'],
      ]),
      ...(d.shape.kind === b.shape.kind && samePoints(decorPolygon(d.shape), decorPolygon(b.shape)) ? [] : ['moved or reshaped']),
    ]);
  for (const w of f.walls)
    add<Wall>('wall', w.id, w, 'Wall', { type: 'line', points: [w.start, w.end] }, middle(w.start, w.end), (b) => [
      ...(samePoints([w.start, w.end], [b.start, b.end]) ? [] : ['moved']),
      ...(stableJson(w.openings) === stableJson(b.openings) ? [] : ['door gaps changed']),
    ]);
  return out;
}

const KIND_ORDER: DiffKind[] = ['room', 'door', 'path', 'place', 'landmark', 'sticker', 'decor', 'wall'];

/** Every difference on one floor (null = the floor doesn't exist in that version). */
export function diffFloor(before: Floor | null, after: Floor | null): DiffItem[] {
  if (before === after) return [];
  const a = things(before);
  const b = things(after);
  const items: DiffItem[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const x = a.get(key);
    const y = b.get(key);
    const now = (y ?? x)!;
    const base = { key, kind: now.kind, label: now.label, at: { x: now.at.x, y: now.at.y } };
    if (!x) items.push({ ...base, change: 'added', details: [], after: now.shape });
    else if (!y) items.push({ ...base, change: 'removed', details: [], before: x.shape });
    else {
      const details = x.compare(y.raw);
      if (details.length) items.push({ ...base, change: 'changed', details, before: x.shape, after: y.shape });
    }
  }
  return items.sort((p, q) => KIND_ORDER.indexOf(p.kind) - KIND_ORDER.indexOf(q.kind) || p.label.localeCompare(q.label, undefined, { numeric: true }));
}

const LOOK_NAMES: Record<string, string> = { ui: 'buttons and text', decor: 'decoration', outdoor: 'outside' };

function diffWhole(a: CampusView, b: CampusView): string[] {
  const out: string[] = [];
  if (a.name !== b.name) out.push(`Campus renamed: ${a.name} → ${b.name}`);
  const old = new Map(a.buildings.map((x) => [x.id, x]));
  for (const x of b.buildings) {
    const o = old.get(x.id);
    old.delete(x.id);
    if (!o) {
      if (b.floors.some((f) => f.floor.buildingId === x.id)) out.push(`New building: ${x.name}`);
      continue;
    }
    if (o.name !== x.name) out.push(`Building renamed: ${o.name} → ${x.name}`);
    if (!near(o.placement.offset, x.placement.offset) || o.placement.rotationDeg !== x.placement.rotationDeg) out.push(`${x.name} moved or turned on the site`);
  }
  for (const x of old.values()) out.push(`Building removed: ${x.name}`);
  const after = new Map(b.floors.map((f) => [f.id, f]));
  for (const f of a.floors) {
    const g = after.get(f.id);
    if (!g) continue;
    if (f.label !== g.label) out.push(`Floor renamed: ${f.name} → ${g.name}`);
    if (f.elevationM !== g.elevationM) out.push(`${g.name}: height ${f.elevationM} m → ${g.elevationM} m`);
  }
  const links = new Map(a.connections.map((c) => [c.id, c]));
  const what = (c: Connection) => c.name ?? PLACE_NAMES[c.kind]!;
  const place = (id: string) => (after.get(id) ?? a.floors.find((f) => f.id === id))?.name ?? id;
  const between = (c: Connection) => `${place(c.from.floorId)} ↔ ${place(c.to.floorId)}`;
  for (const c of b.connections) {
    const o = links.get(c.id);
    links.delete(c.id);
    if (!o) out.push(`New link: ${what(c)}, ${between(c)}`);
    else if (stableJson(o) !== stableJson(c)) {
      const d = fieldChanges(o, c, [['closed', 'closed'], ['oneWay', 'one way'], ['stepFree', 'step-free'], ['timeS', 'time (s)']]);
      out.push(`Link changed: ${what(c)}, ${between(c)}${d.length ? ` (${d.join(', ')})` : ''}`);
    }
  }
  for (const c of links.values()) out.push(`Link removed: ${what(c)}, ${between(c)}`);
  const look = (Object.keys(b.theme) as Array<keyof Theme>).filter((k) => stableJson(a.theme[k]) !== stableJson(b.theme[k]));
  if (look.length) out.push(`The look changed: ${look.map((k) => LOOK_NAMES[k] ?? k).join(', ')}`);
  return out;
}

/** before = null: nothing was published yet, so everything is new. */
export function diffCampus(before: CampusView | null, after: CampusView): CampusDiff {
  const a = new Map((before?.floors ?? []).map((f) => [f.id, f]));
  const b = new Map(after.floors.map((f) => [f.id, f]));
  const order = [...b.keys(), ...[...a.keys()].filter((id) => !b.has(id))];
  const floors = order.map((id): FloorDiff => {
    const x = a.get(id)?.floor ?? null;
    const y = b.get(id)?.floor ?? null;
    const items = diffFloor(x, y);
    return { floorId: id, name: (b.get(id) ?? a.get(id))!.name, change: !x ? 'added' : !y ? 'removed' : items.length ? 'changed' : 'same', items, before: x, after: y };
  });
  floors.sort((p, q) => Number(p.change === 'same') - Number(q.change === 'same')); // stable: campus order within each
  const campus = before ? diffWhole(before, after) : [];
  return { floors, campus, total: floors.reduce((n, f) => n + f.items.length, 0) + campus.length };
}

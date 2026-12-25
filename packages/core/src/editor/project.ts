// project.ts — a whole campus in the Studio: several buildings, each with floors (heights), the
// outdoor layer, stairs / elevator / entrance links, building placement, GPS points and stickers.
//
// The floor being edited stays in the document's top-level fields (floor, counters, calibration,
// plan, floorLabel, elevationM, buildingName), so every existing editing operation keeps working
// unchanged. The other floors are "parked" in doc.project.floors; switching floors swaps them.
// Undo/redo and autosave cover everything, because it is all one document.
import type { z } from 'zod';
import {
  ConnectionSchema,
  FloorSchema,
  GpsControlPointSchema,
  type Connection,
  type Floor,
  type Placement,
  type Point,
  type QrRecord,
} from '../schema';
import { ProjectSchema, type GpsDraft, type ParkedFloor, type Project, type ProjectBuilding, type StudioDoc } from './doc';
import { OUTDOOR_ID, boxOutline, placePoint, unplacePoint } from '../campus';
import { distance } from '../graph';
import { makeSticker, newShortId, placeStickerOnWall } from '../stickers';
import { splitEdge } from './ops';

const emptyPlan = { opacity: 0.5, visible: true };

/** The project part of a document (a one-floor document from before gets its building filled in). */
export function projectOf(doc: StudioDoc): Project {
  const p = doc.project ?? ProjectSchema.parse({});
  const id = doc.floor.buildingId;
  if (id === OUTDOOR_ID || p.buildings.some((b) => b.id === id)) return p;
  return { ...p, buildings: [...p.buildings, { id, name: doc.buildingName, placement: { offset: { x: 0, y: 0 }, rotationDeg: 0 } }] };
}

function park(doc: StudioDoc): ParkedFloor {
  return { floor: doc.floor, counters: doc.counters, calibration: doc.calibration, plan: doc.plan, floorLabel: doc.floorLabel, elevationM: doc.elevationM, ...(doc.grid ? { grid: doc.grid } : {}), ...(doc.arrange ? { arrange: doc.arrange } : {}) };
}

/** One floor of the project, wherever it is stored. */
export interface ProjectFloor extends ParkedFloor {
  active: boolean;
  buildingId: string;
  buildingName: string;
}

/** Every floor (the one being edited included): buildings in order, floors bottom to top, outdoor last. */
export function projectFloors(doc: StudioDoc): ProjectFloor[] {
  const p = projectOf(doc);
  const all = [{ ...park(doc), active: true }, ...p.floors.map((f) => ({ ...f, active: false }))];
  const name = (b: string) => (b === OUTDOOR_ID ? 'Outside' : (p.buildings.find((x) => x.id === b)?.name ?? b));
  const order = (b: string) => (b === OUTDOOR_ID ? Infinity : p.buildings.findIndex((x) => x.id === b));
  return all
    .map((f) => ({ ...f, buildingId: f.floor.buildingId, buildingName: name(f.floor.buildingId) }))
    .sort((a, b) => order(a.buildingId) - order(b.buildingId) || a.elevationM - b.elevationM);
}

/** "Main Block, Floor 2" / "Outside". */
export function projectFloorName(doc: StudioDoc, floorId: string): string {
  const f = projectFloors(doc).find((x) => x.floor.id === floorId);
  if (!f) return floorId;
  return f.buildingId === OUTDOOR_ID ? 'Outside' : `${f.buildingName}, ${f.floorLabel}`;
}

/** Edit another floor: the current one is parked, the chosen one comes out. */
export function switchFloor(doc: StudioDoc, floorId: string): StudioDoc {
  if (doc.floor.id === floorId) return doc;
  const p = projectOf(doc);
  const target = p.floors.find((f) => f.floor.id === floorId);
  if (!target) return doc;
  const building = p.buildings.find((b) => b.id === target.floor.buildingId);
  return {
    ...doc,
    grid: target.grid, // each floor has its own grid
    arrange: target.arrange, // ... and its own groups and locks
    floor: target.floor,
    counters: target.counters,
    calibration: target.calibration,
    plan: target.plan,
    floorLabel: target.floorLabel,
    elevationM: target.elevationM,
    buildingName: target.floor.buildingId === OUTDOOR_ID ? 'Outside' : (building?.name ?? doc.buildingName),
    project: { ...p, floors: [...p.floors.filter((f) => f.floor.id !== floorId), park(doc)] },
  };
}

export function withProject(doc: StudioDoc, p: Project): StudioDoc {
  return { ...doc, project: p };
}

export function emptyFloor(doc: StudioDoc, buildingId: string, id: string, label: string, elevationM: number): ParkedFloor {
  return {
    floor: FloorSchema.parse({ campusId: doc.floor.campusId, buildingId, id }),
    counters: { room: 0, node: 0, edge: 0, wall: 0, landmark: 0, decor: 0, exit: 0 },
    calibration: null,
    plan: emptyPlan,
    floorLabel: label,
    elevationM,
  };
}

/** Adds a floor to a building (above the top one unless told otherwise) and opens it. */
export function addFloor(doc: StudioDoc, buildingId: string, o: { label?: string; elevationM?: number } = {}): StudioDoc {
  const floors = projectFloors(doc).filter((f) => f.buildingId === buildingId);
  const taken = new Set(projectFloors(doc).map((f) => f.floor.id));
  let n = floors.length + 1;
  while (taken.has(`${buildingId}-F${n}`)) n++;
  const top = floors.length ? Math.max(...floors.map((f) => f.elevationM)) : -3.5;
  const parked = emptyFloor(doc, buildingId, `${buildingId}-F${n}`, o.label ?? `Floor ${floors.length + 1}`, o.elevationM ?? top + 3.5);
  const p = projectOf(doc);
  return switchFloor(withProject(doc, { ...p, floors: [...p.floors, parked] }), parked.floor.id);
}

/** Adds a building (with a ground floor), placed beside the others on the site, and opens it. */
export function addBuilding(doc: StudioDoc, name: string): StudioDoc {
  const p = projectOf(doc);
  let n = p.buildings.length + 1;
  while (p.buildings.some((b) => b.id === `B${n}`)) n++;
  const id = `B${n}`;
  // Put it to the right of everything drawn so far, so it doesn't land on top of another building.
  const outlines = p.buildings.map((b) => buildingOutline(doc, b.id)).flat();
  const right = outlines.length ? Math.max(...outlines.map((q) => q.x)) + 20 : 0;
  const building: ProjectBuilding = { id, name: name.trim() || `Building ${n}`, placement: { offset: { x: right, y: 0 }, rotationDeg: 0 } };
  const parked = emptyFloor(doc, id, `${id}-F1`, 'Floor 1', 0);
  return switchFloor(withProject(doc, { ...p, buildings: [...p.buildings, building], floors: [...p.floors, parked] }), parked.floor.id);
}

/** Opens the outdoor layer (created on first use; drawn in campus meters). */
export function openOutdoor(doc: StudioDoc): StudioDoc {
  if (doc.floor.id === OUTDOOR_ID) return doc;
  const p = projectOf(doc);
  if (p.floors.some((f) => f.floor.id === OUTDOOR_ID)) return switchFloor(doc, OUTDOOR_ID);
  const parked = emptyFloor(doc, OUTDOOR_ID, OUTDOOR_ID, 'Outside', 0);
  return switchFloor(withProject(doc, { ...p, floors: [...p.floors, parked] }), OUTDOOR_ID);
}

export function renameBuilding(doc: StudioDoc, buildingId: string, name: string): StudioDoc {
  const p = projectOf(doc);
  const d = withProject(doc, { ...p, buildings: p.buildings.map((b) => (b.id === buildingId ? { ...b, name } : b)) });
  return doc.floor.buildingId === buildingId ? { ...d, buildingName: name } : d;
}

export function setPlacement(doc: StudioDoc, buildingId: string, placement: Placement): StudioDoc {
  const p = projectOf(doc);
  return withProject(doc, { ...p, buildings: p.buildings.map((b) => (b.id === buildingId ? { ...b, placement } : b)) });
}

/** Renames a floor or changes its height above ground. */
export function setFloorDetails(doc: StudioDoc, floorId: string, details: { label?: string; elevationM?: number }): StudioDoc {
  if (doc.floor.id === floorId) return { ...doc, floorLabel: details.label ?? doc.floorLabel, elevationM: details.elevationM ?? doc.elevationM };
  const p = projectOf(doc);
  return withProject(doc, {
    ...p,
    floors: p.floors.map((f) => (f.floor.id === floorId ? { ...f, floorLabel: details.label ?? f.floorLabel, elevationM: details.elevationM ?? f.elevationM } : f)),
  });
}

/** Deletes a floor that isn't open (and its links). A building's last floor deletes the building. */
export function deleteFloor(doc: StudioDoc, floorId: string): StudioDoc {
  if (doc.floor.id === floorId) return doc; // open another floor first
  const p = projectOf(doc);
  const gone = p.floors.find((f) => f.floor.id === floorId);
  if (!gone) return doc;
  const floors = p.floors.filter((f) => f.floor.id !== floorId);
  const b = gone.floor.buildingId;
  const stillHas = b === doc.floor.buildingId || floors.some((f) => f.floor.buildingId === b);
  return withProject(doc, {
    ...p,
    floors,
    buildings: stillHas ? p.buildings : p.buildings.filter((x) => x.id !== b),
    connections: p.connections.filter((c) => c.from.floorId !== floorId && c.to.floorId !== floorId),
  });
}

// ─── Geometry across floors ───────────────────────────────────

function floorById(doc: StudioDoc, floorId: string): Floor | undefined {
  return floorId === doc.floor.id ? doc.floor : projectOf(doc).floors.find((f) => f.floor.id === floorId)?.floor;
}

/** A building's footprint (rectangle around everything drawn on its floors), in its own meters. */
export function buildingOutline(doc: StudioDoc, buildingId: string): Point[] {
  const pts = projectFloors(doc)
    .filter((f) => f.buildingId === buildingId)
    .flatMap((f) => [...f.floor.rooms.flatMap((r) => r.polygon), ...f.floor.nodes, ...f.floor.walls.flatMap((w) => [w.start, w.end])]);
  return pts.length ? boxOutline(pts, 1) : [];
}

/** Each building's footprint on the site (campus meters), for drawing on the outdoor layer. */
export function placedBuildings(doc: StudioDoc): Array<{ id: string; name: string; outline: Point[]; placement: Placement; entrances: Point[] }> {
  return projectOf(doc).buildings.map((b) => {
    const ground = projectFloors(doc).filter((f) => f.buildingId === b.id)[0];
    return {
      id: b.id,
      name: b.name,
      placement: b.placement,
      outline: buildingOutline(doc, b.id).map((q) => placePoint(q, b.placement)),
      entrances: (ground?.floor.nodes ?? []).filter((n) => n.kind === 'entrance').map((n) => placePoint(n, b.placement)),
    };
  });
}

/** Onion skin: the floor below the one being edited (or above, for the lowest floor), same building. */
export function ghostFloor(doc: StudioDoc): ProjectFloor | null {
  if (doc.floor.id === OUTDOOR_ID) return null;
  const same = projectFloors(doc).filter((f) => f.buildingId === doc.floor.buildingId);
  const i = same.findIndex((f) => f.active);
  return same[i - 1] ?? same[i + 1] ?? null;
}

// ─── Links between floors ─────────────────────────────────────

export function addConnection(doc: StudioDoc, c: Omit<Connection, 'id'> & { id?: string }): StudioDoc {
  const p = projectOf(doc);
  const exists = p.connections.some(
    (x) =>
      (x.from.floorId === c.from.floorId && x.from.nodeId === c.from.nodeId && x.to.floorId === c.to.floorId && x.to.nodeId === c.to.nodeId) ||
      (x.from.floorId === c.to.floorId && x.from.nodeId === c.to.nodeId && x.to.floorId === c.from.floorId && x.to.nodeId === c.from.nodeId),
  );
  if (exists) return doc;
  let n = p.connections.length + 1;
  while (p.connections.some((x) => x.id === `C${String(n).padStart(3, '0')}`)) n++;
  return withProject(doc, { ...p, connections: [...p.connections, ConnectionSchema.parse({ ...c, id: c.id ?? `C${String(n).padStart(3, '0')}` })] });
}

export function updateConnection(doc: StudioDoc, id: string, patch: Partial<Pick<Connection, 'stepFree' | 'timeS'>>): StudioDoc {
  const p = projectOf(doc);
  return withProject(doc, {
    ...p,
    connections: p.connections.map((c) => {
      if (c.id !== id) return c;
      const next = { ...c, ...patch };
      if (patch.timeS === undefined && 'timeS' in patch) delete next.timeS;
      return next;
    }),
  });
}

export function removeConnection(doc: StudioDoc, id: string): StudioDoc {
  const p = projectOf(doc);
  return withProject(doc, { ...p, connections: p.connections.filter((c) => c.id !== id) });
}

/** Links that point at a node that no longer exists (deleted on its floor). */
export function brokenConnections(doc: StudioDoc): Connection[] {
  return projectOf(doc).connections.filter((c) => [c.from, c.to].some((end) => !floorById(doc, end.floorId)?.nodes.some((n) => n.id === end.nodeId)));
}

export const AUTO_LINK_M = 3; // stairs / lifts this close on neighbouring floors are the same shaft
export const AUTO_ENTRANCE_M = 6; // an outdoor entrance point this close to a building's entrance

/**
 * Links stairs and elevators on neighbouring floors of each building (same spot, within 3 m), and
 * each building's ground-floor entrances to the nearest outdoor entrance point (within 6 m on the site).
 */
export function autoLinkConnections(doc: StudioDoc): { doc: StudioDoc; added: number } {
  const p = projectOf(doc);
  const before = p.connections.length;
  let d = doc;
  for (const b of p.buildings) {
    const floors = projectFloors(d).filter((f) => f.buildingId === b.id);
    for (let i = 0; i + 1 < floors.length; i++) {
      const lower = floors[i];
      const upper = floors[i + 1];
      for (const kind of ['stairs', 'elevator'] as const) {
        for (const a of lower.floor.nodes.filter((n) => n.kind === kind)) {
          const match = upper.floor.nodes.filter((n) => n.kind === kind).sort((x, y) => distance(x, a) - distance(y, a))[0];
          if (match && distance(match, a) <= AUTO_LINK_M)
            d = addConnection(d, { kind, from: { floorId: lower.floor.id, nodeId: a.id }, to: { floorId: upper.floor.id, nodeId: match.id }, stepFree: kind === 'elevator' });
        }
      }
    }
    const outdoor = floorById(d, OUTDOOR_ID);
    const ground = floors[0];
    if (outdoor && ground) {
      for (const e of ground.floor.nodes.filter((n) => n.kind === 'entrance')) {
        const at = placePoint(e, b.placement);
        const match = outdoor.nodes.filter((n) => n.kind === 'entrance').sort((x, y) => distance(x, at) - distance(y, at))[0];
        if (match && distance(match, at) <= AUTO_ENTRANCE_M)
          d = addConnection(d, { kind: 'entrance', from: { floorId: OUTDOOR_ID, nodeId: match.id }, to: { floorId: ground.floor.id, nodeId: e.id }, stepFree: true });
      }
    }
  }
  return { doc: d, added: projectOf(d).connections.length - before };
}

/** Nodes on other floors that a stairs / elevator / entrance node could link to (nearest first). */
export function linkCandidates(doc: StudioDoc, nodeId: string): Array<{ floorId: string; nodeId: string; label: string; distanceM: number }> {
  const node = doc.floor.nodes.find((n) => n.id === nodeId);
  if (!node || !['stairs', 'elevator', 'entrance'].includes(node.kind)) return [];
  const p = projectOf(doc);
  const here = doc.floor.id;
  const campusPos = (floorId: string, q: Point): Point => {
    if (floorId === OUTDOOR_ID) return q;
    const b = p.buildings.find((x) => x.id === floorById(doc, floorId)?.buildingId);
    return b ? placePoint(q, b.placement) : q;
  };
  const me = campusPos(here, node);
  const wanted = node.kind === 'entrance' ? 'entrance' : node.kind;
  return projectFloors(doc)
    .filter((f) => !f.active && (node.kind === 'entrance' ? true : f.buildingId === doc.floor.buildingId))
    .flatMap((f) =>
      f.floor.nodes
        .filter((n) => n.kind === wanted)
        .map((n) => ({ floorId: f.floor.id, nodeId: n.id, label: `${projectFloorName(doc, f.floor.id)} — ${wanted} ${n.id.split('-').pop()}`, distanceM: distance(me, campusPos(f.floor.id, n)) })),
    )
    .sort((a, b) => a.distanceM - b.distanceM);
}

// ─── GPS points ───────────────────────────────────────────────

export function setGpsPoint(doc: StudioDoc, index: number, patch: Partial<GpsDraft>): StudioDoc {
  const p = projectOf(doc);
  const gps = [0, 1, 2].map((i) => p.gps[i] ?? { map: null, lat: null, lng: null });
  gps[index] = { ...gps[index], ...patch };
  return withProject(doc, { ...p, gps });
}

/** The 3 GPS points, when all are complete. */
export function gpsControlPoints(doc: StudioDoc): z.infer<typeof GpsControlPointSchema>[] | null {
  const gps = projectOf(doc).gps;
  if (gps.length !== 3 || gps.some((x) => !x.map || x.lat === null || x.lng === null)) return null;
  return gps.map((x) => GpsControlPointSchema.parse({ map: x.map, lat: x.lat, lng: x.lng }));
}

// ─── Stickers ─────────────────────────────────────────────────

/** Every sticker id in the project (they must be unique across the whole campus). */
export function allShortIds(doc: StudioDoc): Set<string> {
  return new Set(projectFloors(doc).flatMap((f) => f.floor.qrRecords.map((q) => q.shortId)));
}

/**
 * Puts a sticker on the wall nearest to the click, facing the corridor, linked to the nearest path
 * point (a path line is split there if needed). Returns an error message when it can't.
 */
export function addStickerAt(
  doc: StudioDoc,
  at: Point,
  o: { heightM?: number; sizeMm?: number; label?: string; random?: () => number } = {},
): { doc: StudioDoc; shortId: string } | { error: string } {
  if (doc.floor.id === OUTDOOR_ID) return addOutdoorSticker(doc, at, o);
  const placement = placeStickerOnWall(doc.floor, at);
  if (!placement) {
    return { error: doc.floor.nodes.length ? 'Click on or near a wall (within 4 m) next to a path.' : 'Draw the corridor paths first; a sticker leads to the nearest path point.' };
  }
  let d = doc;
  let nodeId: string;
  if (placement.node.kind === 'node') nodeId = placement.node.nodeId;
  else {
    const split = splitEdge(d, placement.node.edgeId, placement.node.point);
    d = split.doc;
    nodeId = split.nodeId;
    d = { ...d, floor: { ...d.floor, nodes: d.floor.nodes.map((n) => (n.id === nodeId ? { ...n, kind: 'qr' as const } : n)) } };
  }
  const shortId = newShortId(allShortIds(doc), o.random);
  const label = o.label?.trim() || `${doc.buildingName}, ${doc.floorLabel}`;
  const sticker = makeSticker({ shortId, campusId: d.floor.campusId, floorId: d.floor.id, nodeId, placement, heightM: o.heightM, sizeMm: o.sizeMm, label });
  return { doc: { ...d, floor: { ...d.floor, qrRecords: [...d.floor.qrRecords, sticker] } }, shortId };
}

/** Outdoors there are no walls: the sticker goes on a post at the nearest path point, facing the path. */
function addOutdoorSticker(doc: StudioDoc, at: Point, o: { heightM?: number; sizeMm?: number; label?: string; random?: () => number }) {
  const nearest = doc.floor.nodes.filter((n) => n.kind !== 'door').sort((a, b) => distance(a, at) - distance(b, at))[0];
  if (!nearest) return { error: 'Draw the outdoor paths first.' };
  const away = distance(nearest, at) > 0.05 ? (Math.atan2(nearest.x - at.x, nearest.y - at.y) * 180) / Math.PI : 0;
  const shortId = newShortId(allShortIds(doc), o.random);
  const sticker = makeSticker({
    shortId,
    campusId: doc.floor.campusId,
    floorId: doc.floor.id,
    nodeId: nearest.id,
    placement: { at, bearing: Math.round((((away % 360) + 360) % 360) * 10) / 10 % 360, node: { kind: 'node', nodeId: nearest.id, point: nearest }, wallDistanceM: 0 },
    heightM: o.heightM,
    sizeMm: o.sizeMm,
    label: o.label?.trim() || 'Outside',
  });
  return { doc: { ...doc, floor: { ...doc.floor, qrRecords: [...doc.floor.qrRecords, sticker] } }, shortId };
}

export function updateSticker(doc: StudioDoc, shortId: string, patch: Partial<Pick<QrRecord, 'heightM' | 'sizeMm' | 'label'>>): StudioDoc {
  return { ...doc, floor: { ...doc.floor, qrRecords: doc.floor.qrRecords.map((q) => (q.shortId === shortId ? { ...q, ...patch } : q)) } };
}

/** Moves a sticker to another wall spot (bearing and path point are worked out again; its id stays). */
export function moveSticker(doc: StudioDoc, shortId: string, to: Point): StudioDoc {
  const q = doc.floor.qrRecords.find((x) => x.shortId === shortId);
  if (!q) return doc;
  const without = { ...doc, floor: { ...doc.floor, qrRecords: doc.floor.qrRecords.filter((x) => x.shortId !== shortId) } };
  const r = addStickerAt(without, to, { heightM: q.heightM, sizeMm: q.sizeMm, label: q.label, random: fixed(shortId) });
  if ('error' in r) return doc;
  return r.doc;
}

/** A "random" source that spells out an existing id, so a moved sticker keeps its printed code. */
function fixed(shortId: string): () => number {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const values = [...shortId].map((ch) => (letters.indexOf(ch) + 0.5) / letters.length);
  let i = 0;
  return () => values[i++ % values.length];
}

export function deleteSticker(doc: StudioDoc, shortId: string): StudioDoc {
  return { ...doc, floor: { ...doc.floor, qrRecords: doc.floor.qrRecords.filter((q) => q.shortId !== shortId) } };
}

/** A sticker on the active floor, in campus meters for a building floor (outdoor: as drawn). */
export function campusPoint(doc: StudioDoc, floorId: string, q: Point): Point {
  if (floorId === OUTDOOR_ID) return q;
  const b = projectOf(doc).buildings.find((x) => x.id === floorById(doc, floorId)?.buildingId);
  return b ? placePoint(q, b.placement) : q;
}

/** Campus meters → the building's own meters (for drawing the site on a building's floor). */
export function localPoint(doc: StudioDoc, buildingId: string, q: Point): Point {
  const b = projectOf(doc).buildings.find((x) => x.id === buildingId);
  return b ? unplacePoint(q, b.placement) : q;
}


// floors.ts — managing floors and buildings: order, heights, inserting, duplicating, moving, deleting.
// The order of floors is their height above ground, so reordering hands the same heights out differently.
// Floor IDs never change: links, stickers and closures keep pointing at the right floor.
import { OUTDOOR_ID } from '../campus';
import { addConnection, deleteFloor, emptyFloor, placedBuildings, projectFloors, projectOf, switchFloor, withProject, type ProjectFloor } from './project';
import type { ParkedFloor, ProjectBuilding, StudioDoc } from './doc';
import { copyFloor, pasteItems, renumberLabel } from './clipboard';
import { SHAFT_LINK_PREFIX } from './shafts';
import { arrangeOf, allItems, pruneArrange } from './selection';

export const FLOOR_HEIGHT_M = 3.5;

const round = (n: number) => Math.round(n * 100) / 100 + 0;

/** A building's floors, bottom to top. */
export const buildingFloors = (doc: StudioDoc, buildingId: string): ProjectFloor[] => projectFloors(doc).filter((f) => f.buildingId === buildingId);

/** The usual height from one floor to the next in a building. */
export function floorHeight(doc: StudioDoc, buildingId: string): number {
  const e = buildingFloors(doc, buildingId).map((f) => f.elevationM);
  const gaps = e.slice(1).map((x, i) => x - e[i]).filter((g) => g > 0.5).sort((a, b) => a - b);
  return gaps.length ? round(gaps[Math.floor(gaps.length / 2)]) : FLOOR_HEIGHT_M;
}

function setElevations(doc: StudioDoc, to: Map<string, number>): StudioDoc {
  const p = projectOf(doc);
  const own = to.get(doc.floor.id);
  return {
    ...doc,
    ...(own !== undefined ? { elevationM: round(own) } : {}),
    project: { ...p, floors: p.floors.map((f) => (to.has(f.floor.id) ? { ...f, elevationM: round(to.get(f.floor.id)!) } : f)) },
  };
}

/** Puts a building's floors in a new order (IDs, bottom to top): the heights stay, the floors swap them. */
export function reorderFloors(doc: StudioDoc, buildingId: string, ids: string[]): StudioDoc {
  const now = buildingFloors(doc, buildingId);
  if (ids.length !== now.length || now.some((f) => !ids.includes(f.floor.id)) || now.every((f, i) => f.floor.id === ids[i])) return doc;
  const height = floorHeight(doc, buildingId);
  const slots = now.map((f) => f.elevationM);
  for (let i = 1; i < slots.length; i++) if (slots[i] - slots[i - 1] < 0.01) slots[i] = slots[i - 1] + height; // two floors at one height have no order
  return setElevations(doc, new Map(ids.map((id, i) => [id, slots[i]])));
}

/** Moves one floor to a place in its building's order (0 = lowest). */
export function moveFloorTo(doc: StudioDoc, floorId: string, index: number): StudioDoc {
  const f = projectFloors(doc).find((x) => x.floor.id === floorId);
  if (!f) return doc;
  const ids = buildingFloors(doc, f.buildingId).map((x) => x.floor.id);
  const rest = ids.filter((id) => id !== floorId);
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, floorId);
  return reorderFloors(doc, f.buildingId, rest);
}

/** Heights worked out from one floor height; the ground floor (the one nearest to 0 m) stays where it is. */
export function autoElevations(doc: StudioDoc, buildingId: string, heightM: number): StudioDoc {
  const floors = buildingFloors(doc, buildingId);
  if (!floors.length || !(heightM > 0)) return doc;
  const ground = floors.reduce((best, f, i) => (Math.abs(f.elevationM) < Math.abs(floors[best].elevationM) ? i : best), 0);
  return setElevations(doc, new Map(floors.map((f, i) => [f.floor.id, floors[ground].elevationM + (i - ground) * heightM])));
}

function freeFloorId(doc: StudioDoc, buildingId: string): string {
  const taken = new Set(projectFloors(doc).map((f) => f.floor.id));
  let n = buildingFloors(doc, buildingId).length + 1;
  while (taken.has(`${buildingId}-F${n}`)) n++;
  return `${buildingId}-F${n}`;
}

function freeLabel(doc: StudioDoc, buildingId: string, wanted: string): string {
  const taken = new Set(buildingFloors(doc, buildingId).map((f) => f.floorLabel.toLowerCase()));
  let label = wanted;
  for (let n = 1; taken.has(label.toLowerCase()); n++) label = `${wanted} copy${n > 1 ? ` ${n}` : ''}`;
  return label;
}

/** Adds an empty floor directly above or below another one (floors above move up to make room) and opens it. */
export function insertFloor(doc: StudioDoc, floorId: string, where: 'above' | 'below', label?: string): StudioDoc {
  const next = projectFloors(doc).find((f) => f.floor.id === floorId);
  if (!next || next.buildingId === OUTDOOR_ID) return doc;
  const b = next.buildingId;
  const floors = buildingFloors(doc, b);
  const height = floorHeight(doc, b);
  const i = floors.findIndex((f) => f.floor.id === floorId);
  const under = where === 'above' ? floors[i] : floors[i - 1]; // undefined: a new lowest floor
  const elevation = under ? under.elevationM + height : floors[0].elevationM - height;
  const lifted = under ? floors.slice(floors.indexOf(under) + 1) : [];
  const room = lifted.length ? Math.max(0, elevation + height - lifted[0].elevationM) : 0;
  let d = setElevations(doc, new Map(lifted.map((f) => [f.floor.id, f.elevationM + room])));
  let n = floors.length + 1;
  const names = new Set(floors.map((f) => f.floorLabel.toLowerCase()));
  while (names.has(`floor ${n}`)) n++;
  const p = projectOf(d);
  const parked = emptyFloor(d, b, freeFloorId(d, b), label ?? `Floor ${n}`, round(elevation));
  d = withProject(d, { ...p, floors: [...p.floors, parked] });
  return switchFloor(d, parked.floor.id);
}

export interface FloorCopy {
  doc: StudioDoc;
  floorId: string | null; // the new floor (open), or null when nothing was copied
  notes: string[];
  plans: Array<{ from: string; to: string }>; // floors whose plan image goes along (kept outside the document)
}

/** Fills the open, empty floor with a copy of another one: drawing, scale, grid and groups. */
function fillFrom(doc: StudioDoc, sourceId: string, o: { addToNumbers?: number; linkStairs?: boolean; random?: () => number }): { doc: StudioDoc; notes: string[]; ids: Map<string, string> } {
  const source = switchFloor(doc, sourceId);
  const scaled: StudioDoc = { ...doc, calibration: source.calibration, plan: source.plan, ...(source.grid ? { grid: source.grid } : {}) };
  const clip = copyFloor(source);
  if (!clip) return { doc: scaled, notes: [], ids: new Map() };
  const r = pasteItems(scaled, clip, o);
  // Locked and hidden things stay so on the copy.
  const was = arrangeOf(source);
  const same = (list: string[]) => list.flatMap((id) => r.ids.get(id) ?? []);
  const marked = was.locked.length || was.hidden.length ? pruneArrange({ ...r.doc, arrange: { ...arrangeOf(r.doc), locked: same(was.locked), hidden: same(was.hidden) } }) : r.doc;
  return { doc: marked, notes: r.notes, ids: r.ids };
}

/** A copy of a floor with everything on it (new IDs, new sticker codes), directly above it. */
export function duplicateFloor(doc: StudioDoc, floorId: string, o: { addToNumbers?: number; linkStairs?: boolean; random?: () => number } = {}): FloorCopy {
  const source = projectFloors(doc).find((f) => f.floor.id === floorId);
  if (!source || source.buildingId === OUTDOOR_ID) return { doc, floorId: null, notes: [], plans: [] };
  const up = source.floorLabel.replace(/\d+(?!.*\d)/, (n) => String(Number(n) + 1)); // "Floor 2" → "Floor 3" when that is free
  const label = freeLabel(doc, source.buildingId, up) === up ? up : freeLabel(doc, source.buildingId, source.floorLabel);
  const d = insertFloor(doc, floorId, 'above', label);
  const r = fillFrom(d, floorId, o);
  return { doc: r.doc, floorId: d.floor.id, notes: r.notes, plans: [{ from: floorId, to: d.floor.id }] };
}

/** Moves a floor to another building (on top of its floors). Its ID, and so its stickers and closures, stay. */
export function moveFloorToBuilding(doc: StudioDoc, floorId: string, buildingId: string): StudioDoc {
  const p = projectOf(doc);
  const f = projectFloors(doc).find((x) => x.floor.id === floorId);
  const to = p.buildings.find((b) => b.id === buildingId);
  if (!f || !to || f.buildingId === buildingId || f.buildingId === OUTDOOR_ID) return doc;
  const there = buildingFloors(doc, buildingId);
  const elevationM = there.length ? round(there[there.length - 1].elevationM + floorHeight(doc, buildingId)) : 0;
  const floorLabel = freeLabel(doc, buildingId, f.floorLabel);
  if (f.active) return { ...doc, floor: { ...doc.floor, buildingId }, buildingName: to.name, elevationM, floorLabel, project: p };
  return withProject(doc, { ...p, floors: p.floors.map((x) => (x.floor.id === floorId ? { ...x, floor: { ...x.floor, buildingId }, elevationM, floorLabel } : x)) });
}

const withoutClosures = (doc: StudioDoc, floorIds: Set<string>): StudioDoc => {
  const p = projectOf(doc);
  if (!p.extras?.closures.some((c) => floorIds.has(c.floorId))) return doc;
  return withProject(doc, { ...p, extras: { ...p.extras, closures: p.extras.closures.filter((c) => !floorIds.has(c.floorId)) } });
};

/** Deletes a floor, also when it is open (the nearest other floor opens). The last floor of a project stays. */
export function removeFloor(doc: StudioDoc, floorId: string): StudioDoc {
  const all = projectFloors(doc);
  const f = all.find((x) => x.floor.id === floorId);
  if (!f || all.length < 2) return doc;
  let d = doc;
  if (f.active) {
    const same = buildingFloors(doc, f.buildingId);
    const i = same.indexOf(same.find((x) => x.active)!);
    d = switchFloor(doc, (same[i - 1] ?? same[i + 1] ?? all.find((x) => !x.active)!).floor.id);
  }
  return withoutClosures(deleteFloor(d, floorId), new Set([floorId]));
}

/** Is there a floor left when this building goes? */
export const canRemoveBuilding = (doc: StudioDoc, buildingId: string): boolean => projectFloors(doc).some((f) => f.buildingId !== buildingId);

export function removeBuilding(doc: StudioDoc, buildingId: string): StudioDoc {
  if (!canRemoveBuilding(doc, buildingId)) return doc;
  let d = doc;
  for (const f of buildingFloors(doc, buildingId)) d = removeFloorFrom(d, f.floor.id, buildingId);
  const p = projectOf(d);
  return withProject(d, { ...p, buildings: p.buildings.filter((b) => b.id !== buildingId) });
}

function removeFloorFrom(doc: StudioDoc, floorId: string, buildingId: string): StudioDoc {
  const other = projectFloors(doc).find((f) => f.buildingId !== buildingId)!;
  return removeFloor(doc.floor.id === floorId ? switchFloor(doc, other.floor.id) : doc, floorId);
}

/** Puts buildings in a new order (the order of the floor buttons and of the phone's building list). */
export function reorderBuildings(doc: StudioDoc, ids: string[]): StudioDoc {
  const p = projectOf(doc);
  if (ids.length !== p.buildings.length || p.buildings.some((b) => !ids.includes(b.id)) || p.buildings.every((b, i) => b.id === ids[i])) return doc;
  return withProject(doc, { ...p, buildings: ids.map((id) => p.buildings.find((b) => b.id === id)!) });
}

/** A copy of a whole building (new IDs, new sticker codes, stairs and lifts linked inside the copy), beside the others. */
export function duplicateBuilding(doc: StudioDoc, buildingId: string, o: { random?: () => number } = {}): FloorCopy {
  const p = projectOf(doc);
  const source = p.buildings.find((b) => b.id === buildingId);
  const floors = buildingFloors(doc, buildingId);
  if (!source || !floors.length) return { doc, floorId: null, notes: [], plans: [] };
  let n = p.buildings.length + 1;
  while (p.buildings.some((b) => b.id === `B${n}`) || projectFloors(doc).some((f) => f.floor.id.startsWith(`B${n}-`))) n++;
  const id = `B${n}`;
  const right = Math.max(0, ...placedBuildings(doc).flatMap((b) => b.outline.map((q) => q.x)));
  const names = new Set(p.buildings.map((b) => b.name));
  let name = `${source.name} copy`;
  for (let k = 2; names.has(name); k++) name = `${source.name} copy ${k}`;
  const building: ProjectBuilding = { id, name, placement: { offset: { x: round(right + 20), y: source.placement.offset.y }, rotationDeg: source.placement.rotationDeg } };
  let d = withProject(doc, { ...p, buildings: [...p.buildings.slice(0, p.buildings.indexOf(source) + 1), building, ...p.buildings.slice(p.buildings.indexOf(source) + 1)] });
  const nodeIds = new Map<string, { floorId: string; ids: Map<string, string> }>();
  const plans: FloorCopy['plans'] = [];
  let stickers = 0;
  floors.forEach((f, i) => {
    const parked: ParkedFloor = emptyFloor(d, id, `${id}-F${i + 1}`, f.floorLabel, f.elevationM);
    const q = projectOf(d);
    d = switchFloor(withProject(d, { ...q, floors: [...q.floors, parked] }), parked.floor.id);
    const r = fillFrom(d, f.floor.id, { linkStairs: true, random: o.random });
    d = r.doc;
    stickers += d.floor.qrRecords.length;
    nodeIds.set(f.floor.id, { floorId: parked.floor.id, ids: r.ids });
    plans.push({ from: f.floor.id, to: parked.floor.id });
  });
  for (const c of p.connections) {
    if (c.id.startsWith(SHAFT_LINK_PREFIX)) continue; // linked again by name
    const [a, b] = [nodeIds.get(c.from.floorId), nodeIds.get(c.to.floorId)];
    const [from, to] = [a?.ids.get(c.from.nodeId), b?.ids.get(c.to.nodeId)];
    if (!a || !b || !from || !to) continue; // an entrance: link the copy's own entrances outside
    const { id: _id, ...rest } = c;
    d = addConnection(d, { ...rest, from: { floorId: a.floorId, nodeId: from }, to: { floorId: b.floorId, nodeId: to } });
  }
  d = switchFloor(d, plans[0].to);
  return { doc: d, floorId: plans[0].to, notes: stickers ? [`${stickers} sticker${stickers === 1 ? '' : 's'} got new codes: print them from Campus → Print stickers.`] : [], plans };
}

/** Would adding this to the room numbers of a floor change anything? */
export const hasRoomNumbers = (doc: StudioDoc, floorId: string, add = 100): boolean =>
  !!projectFloors(doc)
    .find((f) => f.floor.id === floorId)
    ?.floor.rooms.some((r) => renumberLabel(r.label, add) !== r.label);

/** "12 rooms, 1 sticker ..." for the delete question. */
export function floorContents(doc: StudioDoc, floorId: string): { rooms: number; stickers: number; things: number } {
  const f = projectFloors(doc).find((x) => x.floor.id === floorId);
  return f ? { rooms: f.floor.rooms.length, stickers: f.floor.qrRecords.length, things: allItems(f.floor).length } : { rooms: 0, stickers: 0, things: 0 };
}

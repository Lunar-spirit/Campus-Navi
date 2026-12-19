// scene.ts — what the map draws for the floor being shown: that floor's rooms and walls on its slab,
// or outdoors the grounds, walkways and buildings (buildings are drawn and labelled like rooms).
// Inside, walkways and the other buildings show faintly around the building for orientation.
import {
  EXIT_NAMES,
  OUTDOOR_ID,
  boxOutline,
  closureArea,
  closureEdgeIds,
  decorCenter,
  decorLook,
  floorSlab,
  pointInPolygon,
  polygonCenter,
  roomStyle,
  type Campus,
  type CampusEvent,
  type Closure,
  type Decor,
  type Floor,
  type Point,
  type Room,
  type RoomStyle,
  type Theme,
} from '@campus-nav/core';

export const BUILDING_ROOM_PREFIX = 'building:';

export interface Scene {
  floorId: string;
  floor: Floor; // rooms to draw and label (outdoors: plus one "room" per building)
  slab: Point[]; // the floor slab, or the grounds outdoors
  outdoor: boolean;
  paths: Array<[Point, Point]>; // outdoor walkways
  context: Point[][]; // other buildings' outlines, drawn faintly from inside
  closures: { lines: Array<[Point, Point]>; areas: Point[][] }; // closed corridors in force on this floor
  pins: ScenePin[]; // exits, event places, tour stops (HTML labels)
}

/** A labelled spot on the map that isn't a room: an exit, an event place, a tour stop. */
export interface ScenePin {
  id: string;
  kind: 'exit' | 'event' | 'tour';
  point: Point;
  text: string;
  title: string; // the full name (exits: "Fire extinguisher — by the stairs")
}

/** What else the map shows on top of the floor. */
export interface SceneExtras {
  closures?: Closure[]; // closures in force now
  exits?: boolean; // show exits and safety equipment (the Exits view)
  events?: CampusEvent[]; // today's events: their places
  tourStops?: string[]; // a tour being followed: its rooms in order
}

const NO_CLOSURES = { lines: [], areas: [] };

/** A scene for one floor on its own (tests, the Design preview of a single floor). */
export function floorScene(floor: Floor, marginM: number): Scene {
  const pts = [...floor.rooms.flatMap((r) => r.polygon), ...floor.nodes];
  return { floorId: floor.id, floor, slab: pts.length ? boxOutline(pts, marginM) : [], outdoor: false, paths: [], context: [], closures: NO_CLOSURES, pins: [] };
}

function walkways(floor: Floor | undefined): Array<[Point, Point]> {
  if (!floor) return [];
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  return floor.edges.flatMap((e) => {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    return a && b && a.kind !== 'door' && b.kind !== 'door' ? [[a, b] as [Point, Point]] : [];
  });
}

/** The scene for a floor of the campus (or "outdoor"). */
export function sceneFor(campus: Campus, floorId: string, theme: Theme, extras: SceneExtras = {}): Scene {
  const floor = campus.floors.get(floorId)!;
  const closures = closuresOn(campus, floor, extras.closures ?? []);
  const pins = pinsOn(campus, floor, theme, extras);
  const info = campus.info.get(floorId);
  const outdoorFloor = campus.floors.get(OUTDOOR_ID);
  if (info?.outdoor) {
    const buildings: Room[] = campus.manifest.buildings
      .filter((b) => campus.outlines.has(b.id))
      .map((b) => ({ id: `${BUILDING_ROOM_PREFIX}${b.id}`, label: b.name, type: 'other', polygon: campus.outlines.get(b.id)!, doorNodes: [], aliases: [], hidden: false }));
    return {
      floorId,
      floor: { ...floor, rooms: [...buildings, ...floor.rooms] },
      slab: floorSlab(campus, floorId, theme.map.floorMarginM * 4),
      outdoor: true,
      paths: walkways(floor),
      context: [],
      closures,
      pins,
    };
  }
  const context = campus.manifest.buildings.filter((b) => b.id !== info?.buildingId && campus.outlines.has(b.id)).map((b) => campus.outlines.get(b.id)!);
  return { floorId, floor, slab: floorSlab(campus, floorId, theme.map.floorMarginM), outdoor: false, paths: walkways(outdoorFloor), context, closures, pins };
}

/** The closed path lines and areas on one floor. */
function closuresOn(campus: Campus, floor: Floor, closures: Closure[]): Scene['closures'] {
  const here = closures.filter((c) => c.floorId === floor.id);
  if (!here.length) return NO_CLOSURES;
  const byId = new Map(floor.nodes.map((n) => [n.id, n]));
  const edges = new Map(floor.edges.map((e) => [e.id, e]));
  const lines: Array<[Point, Point]> = [];
  const areas: Point[][] = [];
  for (const c of here) {
    const area = closureArea(campus, c);
    if (area) areas.push(area);
    for (const id of closureEdgeIds(floor, c, area)) {
      const e = edges.get(id);
      const a = e && byId.get(e.from);
      const b = e && byId.get(e.to);
      if (a && b) lines.push([a, b]);
    }
  }
  return { lines, areas };
}

/** Exits (when asked for), today's event places and the stops of the tour being followed, on one floor. */
function pinsOn(campus: Campus, floor: Floor, theme: Theme, extras: SceneExtras): ScenePin[] {
  const pins: ScenePin[] = [];
  const icon = (i: string, text: string) => (i ? `${i} ${text}` : text);
  if (extras.exits) {
    for (const x of floor.exits) {
      pins.push({ id: `exit:${x.id}`, kind: 'exit', point: x, text: icon(theme.extras.exitIcons[x.kind], x.kind === 'exit' ? 'Exit' : EXIT_NAMES[x.kind]), title: x.label ? `${EXIT_NAMES[x.kind]} — ${x.label}` : EXIT_NAMES[x.kind] });
    }
  }
  const room = (id: string) => floor.rooms.find((r) => r.id === id);
  for (const e of extras.events ?? []) {
    for (const place of e.places) {
      const r = room(place.roomId);
      if (r) pins.push({ id: `event:${e.id}:${r.id}`, kind: 'event', point: polygonCenter(r.polygon), text: icon(theme.extras.eventIcon, place.label ?? r.name ?? r.label), title: `${e.name}: ${place.label ?? r.name ?? r.label}` });
    }
  }
  (extras.tourStops ?? []).forEach((id, i) => {
    const r = room(id);
    if (r) pins.push({ id: `tour:${i}`, kind: 'tour', point: polygonCenter(r.polygon), text: `${i + 1}`, title: `Tour stop ${i + 1}: ${r.name ?? r.label}` });
  });
  void campus;
  return pins;
}

/**
 * Where a decoration block starts and ends in 3D. Blocks under the rooms stand on the floor; blocks
 * over them stand on top of the room block they are on (a stage in a hall), so they stay visible.
 */
export function decorHeights(floor: Floor, theme: Theme, d: Decor): { base: number; top: number } {
  const { heightM } = decorLook(theme, d);
  if (d.layer === 'under') return { base: 0, top: heightM };
  const center = decorCenter(d.shape);
  const room = floor.rooms.find((r) => pointInPolygon(center, r.polygon));
  const base = room ? sceneRoomStyle(theme, room).heightM : 0;
  return { base, top: base + Math.max(heightM, theme.decor.flatThicknessM) };
}

/** Colours and height of a room in a scene (buildings seen from outside use the outdoor look). */
export function sceneRoomStyle(theme: Theme, room: Room): RoomStyle {
  if (room.id.startsWith(BUILDING_ROOM_PREFIX)) return { fill: theme.outdoor.building, outline: theme.outdoor.buildingOutline, heightM: theme.outdoor.buildingHeightM, icon: '' };
  return roomStyle(theme, room.type);
}

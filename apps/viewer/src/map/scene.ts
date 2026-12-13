// scene.ts — what the map draws for the floor being shown: that floor's rooms and walls on its slab,
// or outdoors the grounds, walkways and buildings (buildings are drawn and labelled like rooms).
// Inside, walkways and the other buildings show faintly around the building for orientation.
import { OUTDOOR_ID, boxOutline, decorCenter, decorLook, floorSlab, pointInPolygon, roomStyle, type Campus, type Decor, type Floor, type Point, type Room, type RoomStyle, type Theme } from '@campus-nav/core';

export const BUILDING_ROOM_PREFIX = 'building:';

export interface Scene {
  floorId: string;
  floor: Floor; // rooms to draw and label (outdoors: plus one "room" per building)
  slab: Point[]; // the floor slab, or the grounds outdoors
  outdoor: boolean;
  paths: Array<[Point, Point]>; // outdoor walkways
  context: Point[][]; // other buildings' outlines, drawn faintly from inside
}

/** A scene for one floor on its own (tests, the Design preview of a single floor). */
export function floorScene(floor: Floor, marginM: number): Scene {
  const pts = [...floor.rooms.flatMap((r) => r.polygon), ...floor.nodes];
  return { floorId: floor.id, floor, slab: pts.length ? boxOutline(pts, marginM) : [], outdoor: false, paths: [], context: [] };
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
export function sceneFor(campus: Campus, floorId: string, theme: Theme): Scene {
  const floor = campus.floors.get(floorId)!;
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
    };
  }
  const context = campus.manifest.buildings.filter((b) => b.id !== info?.buildingId && campus.outlines.has(b.id)).map((b) => campus.outlines.get(b.id)!);
  return { floorId, floor, slab: floorSlab(campus, floorId, theme.map.floorMarginM), outdoor: false, paths: walkways(outdoorFloor), context };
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

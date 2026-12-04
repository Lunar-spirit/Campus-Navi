// floor.ts — loads the sample campus and floor once, checks them with the Zod schemas,
// resolves the campus theme and builds the routing graph.
import { CampusManifestSchema, FloorSchema, buildGraph, resolveTheme, type Floor, type Room, type Theme } from '@campus-nav/core';
import campusJson from '@campus-nav/core/samples/sample-campus.json';
import floorJson from '@campus-nav/core/samples/sample-floor.json';

export const campus = CampusManifestSchema.parse(campusJson);
export const floor: Floor = FloorSchema.parse(floorJson);
export const theme: Theme = resolveTheme(campus.theme); // default theme + this campus's override
export const graph = buildGraph(floor);

/** Rooms people can pick (hidden rooms like "Electrical" are left out). */
export const pickableRooms: Room[] = floor.rooms.filter((r) => !r.hidden);

/** How a room is shown in lists: "214 · Physics Lab", or just "201". */
export function roomTitle(room: Room): string {
  return room.name ? `${room.label} · ${room.name}` : room.label;
}

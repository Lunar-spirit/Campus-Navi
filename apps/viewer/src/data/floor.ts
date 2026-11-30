// floor.ts — loads the sample floor once, checks it with the Zod schema, and builds the routing graph.
// Later (phase 4/5) this will load the published JSON from public/maps instead.
import { FloorSchema, buildGraph, type Floor, type Room } from '@campus-nav/core';
import floorJson from '@campus-nav/core/samples/sample-floor.json';

export const floor: Floor = FloorSchema.parse(floorJson); // throws a clear error if the JSON is wrong
export const graph = buildGraph(floor); // the adjacency list A* walks on

/** Rooms people can pick (hidden rooms like "Electrical" are left out). */
export const pickableRooms: Room[] = floor.rooms.filter((r) => !r.hidden);

/** How a room is shown in lists: "214 · Physics Lab", or just "201". */
export function roomTitle(room: Room): string {
  return room.name ? `${room.label} · ${room.name}` : room.label;
}

// alias.ts — "add as alias" from the dashboard: a failed search term becomes another name of a room,
// on whichever floor of the project the room is (one undo step in the Studio).

import type { Room } from '../schema';
import type { StudioDoc } from '../editor/doc';
import { projectFloors, projectOf } from '../editor/project';
import { normalizeQuery } from '../search';

/** Every room of the project, all floors (for search checks and the room picker). */
export function projectRooms(doc: StudioDoc): Room[] {
  return projectFloors(doc).flatMap((f) => f.floor.rooms);
}

/** The document with `alias` added to the room (unchanged when the room already answers to it). */
export function addRoomAlias(doc: StudioDoc, roomId: string, alias: string): { doc: StudioDoc; added: boolean } {
  const a = alias.trim().replace(/\s+/g, ' ');
  const add = (r: Room): Room | null => {
    if (r.id !== roomId) return null;
    const known = [r.label, r.name ?? '', ...r.aliases].map(normalizeQuery);
    if (!normalizeQuery(a) || known.includes(normalizeQuery(a))) return r;
    return { ...r, aliases: [...r.aliases, a] };
  };
  const inFloor = <F extends { rooms: Room[] }>(f: F): F | null => {
    let hit: Room | null = null;
    const rooms = f.rooms.map((r) => (r.id === roomId ? (hit = add(r) ?? r) : r));
    return hit ? { ...f, rooms } : null;
  };
  const active = inFloor(doc.floor);
  if (active) return active.rooms.some((r, i) => r !== doc.floor.rooms[i]) && JSON.stringify(active) !== JSON.stringify(doc.floor) ? { doc: { ...doc, floor: active }, added: true } : { doc, added: false };
  const p = projectOf(doc);
  for (let i = 0; i < p.floors.length; i++) {
    const f = inFloor(p.floors[i].floor);
    if (!f) continue;
    if (JSON.stringify(f) === JSON.stringify(p.floors[i].floor)) return { doc, added: false };
    const floors = p.floors.map((pf, j) => (j === i ? { ...pf, floor: f } : pf));
    return { doc: { ...doc, project: { ...p, floors } }, added: true };
  }
  return { doc, added: false };
}

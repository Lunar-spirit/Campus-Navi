// presets.ts — visitor shortcut buttons ("Restrooms", "Canteen"...) and picking the nearest match.
import type { Preset, Room } from './schema';
import type { Graph } from './graph';
import { findRoute } from './route';
import { normalizeQuery } from './search';

/** Used when campus.json has no presets of its own. */
export const defaultPresets: Preset[] = [
  { id: 'admissions', label: 'Admissions', match: 'admissions' },
  { id: 'principal', label: 'Principal', match: 'principal' },
  { id: 'restrooms', label: 'Restrooms', roomType: 'restroom' },
  { id: 'canteen', label: 'Canteen', roomType: 'canteen' },
];

/** Every visible room a preset stands for. */
export function presetRooms(preset: Preset, rooms: Room[]): Room[] {
  const word = preset.match ? normalizeQuery(preset.match) : null;
  return rooms.filter((room) => {
    if (room.hidden) return false;
    if (preset.roomType && room.type === preset.roomType) return true;
    if (!word) return false;
    return [room.name ?? '', ...room.aliases].some((t) => ` ${normalizeQuery(t)} `.includes(` ${word} `));
  });
}

/**
 * The room to go to: the nearest by walking distance from `fromNodeId` when known, otherwise the first.
 * Rooms with no route at all are skipped.
 */
export function nearestRoom(rooms: Room[], graph: Graph, fromNodeId?: string | null): Room | null {
  if (rooms.length === 0) return null;
  if (!fromNodeId) return rooms[0];
  let best: { room: Room; length: number } | null = null;
  for (const room of rooms) {
    for (const door of room.doorNodes) {
      const route = findRoute(graph, fromNodeId, door);
      if (route && (!best || route.length < best.length)) best = { room, length: route.length };
    }
  }
  return best?.room ?? null;
}

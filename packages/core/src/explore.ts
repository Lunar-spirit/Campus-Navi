// explore.ts — Explore mode: small achievements for places reached and tours finished. The log stays on the
// phone (the viewer keeps it in localStorage); nothing about it is ever sent. Pure.
import type { Campus } from './campus';
import type { Room, Tour } from './schema';

export interface ExploreLog {
  rooms: string[]; // room ids arrived at
  tours: string[]; // tours finished
}
export const EMPTY_LOG: ExploreLog = { rooms: [], tours: [] };

/** Reads a saved log; anything odd is left out. */
export function readExploreLog(v: unknown): ExploreLog {
  const ids = (x: unknown) => (Array.isArray(x) ? [...new Set(x.filter((s): s is string => typeof s === 'string'))].slice(0, 500) : []);
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { rooms: ids(o.rooms), tours: ids(o.tours) };
}

/** Adds an arrival (and a finished tour). The same log when nothing is new. */
export function logArrival(log: ExploreLog, roomId: string, tourDone?: string): ExploreLog {
  const rooms = log.rooms.includes(roomId) ? log.rooms : [...log.rooms, roomId];
  const tours = !tourDone || log.tours.includes(tourDone) ? log.tours : [...log.tours, tourDone];
  return rooms === log.rooms && tours === log.tours ? log : { rooms, tours };
}

export interface Achievement {
  id: string;
  name: string;
  description: string;
  have: number;
  of: number;
  done: boolean;
}

const PLACES_GOAL = 5;

/** What there is to achieve on this campus, and how far this phone is. */
export function achievements(campus: Campus, tours: Tour[], log: ExploreLog): Achievement[] {
  const home = new Map([...campus.floors].flatMap(([floorId, f]) => [...f.rooms, ...f.decor].map((r) => [r.id, floorId] as const)));
  const been = log.rooms.filter((id) => home.has(id)); // rooms of an older map don't count
  const floors = new Set(been.map((id) => home.get(id)!));
  const buildings = new Set([...floors].map((id) => campus.info.get(id)!.buildingId));
  const inside = campus.order.filter((id) => !campus.info.get(id)!.outdoor);
  const allBuildings = new Set(inside.map((id) => campus.info.get(id)!.buildingId));
  const make = (id: string, name: string, description: string, have: number, of: number): Achievement => ({ id, name, description, have: Math.min(have, of), of, done: have >= of });
  return [
    make('first', 'First steps', 'Follow a route to the end.', been.length, 1),
    make('places', 'Getting around', `Reach ${PLACES_GOAL} different places.`, been.length, PLACES_GOAL),
    ...(inside.length > 1 ? [make('floors', 'Up and down', 'Reach a place on every floor.', inside.filter((id) => floors.has(id)).length, inside.length)] : []),
    ...(allBuildings.size > 1 ? [make('buildings', 'Every building', 'Reach a place in every building.', [...allBuildings].filter((id) => buildings.has(id)).length, allBuildings.size)] : []),
    ...tours.map((t) => make(`tour:${t.id}`, t.name, 'Finish this tour.', log.tours.includes(t.id) ? 1 : 0, 1)),
  ];
}

/** Achievements reached between two logs. */
export function newAchievements(campus: Campus, tours: Tour[], before: ExploreLog, after: ExploreLog): Achievement[] {
  const had = new Set(achievements(campus, tours, before).filter((a) => a.done).map((a) => a.id));
  return achievements(campus, tours, after).filter((a) => a.done && !had.has(a.id));
}

export const EXPLORE_TOUR_ID = 'explore';
/** A tour for a campus that hasn't made one: up to five named places of different kinds, floor by floor. */
export function exploreTour(campus: Campus, rooms: Room[]): Tour | null {
  const floorOf = new Map([...campus.floors].flatMap(([floorId, f]) => f.rooms.map((r) => [r.id, campus.order.indexOf(floorId)] as const)));
  const kinds = new Set<string>();
  const stops = rooms
    .filter((r) => r.name && r.doorNodes.length && !['restroom', 'stairs', 'elevator', 'entrance', 'other'].includes(r.type) && !kinds.has(r.type) && kinds.add(r.type))
    .slice(0, 5)
    .sort((a, b) => (floorOf.get(a.id) ?? 0) - (floorOf.get(b.id) ?? 0))
    .map((r) => ({ roomId: r.id }));
  return stops.length < 2 ? null : { id: EXPLORE_TOUR_ID, name: 'Look around', description: 'A short walk past the main places.', stops };
}

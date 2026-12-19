// journey.ts — a route anywhere on the campus, as steps and one track: walk each floor, with a
// floor-change step between floors ("Take the stairs up to Floor 2"), where walking pauses until
// the visitor taps that they've arrived.

import {
  buildCampusGraph,
  findCampusRoute,
  floorName,
  nodeKey,
  splitKey,
  type Campus,
  type CampusGraph,
  type CampusRoute,
  type RouteLeg,
} from './campus';
import { makeSteps, type FloorChange, type Step } from './steps';
import { activeClosures, blockedBy } from './extras';
import type { Closure } from './schema';
import { buildTrackFrom, type RouteTrack } from './track';

export interface Journey {
  route: CampusRoute;
  steps: Step[];
  track: RouteTrack;
  /** Closures in force that this route goes around (the best route without them would cross them). */
  detours: Closure[];
}

export interface JourneyOptions {
  startFacingDeg?: number; // facing a scanned sticker: the first step starts with the turn to make
  stepFreeOnly?: boolean; // no stairs, no edges with steps
  now?: number; // the time (ms) that decides which closures are in force; default: the clock now
}

/** Graphs per option set and set of closures in force, built once per campus (routing is then fast). */
const graphCache = new WeakMap<Campus, Map<string, CampusGraph>>();
export function campusGraph(campus: Campus, stepFreeOnly = false, closures: Closure[] = []): CampusGraph {
  let byOption = graphCache.get(campus);
  if (!byOption) graphCache.set(campus, (byOption = new Map()));
  const k = `${stepFreeOnly ? 'step-free' : 'all'}|${closures.map((c) => c.id).sort().join(',')}`;
  let g = byOption.get(k);
  if (!g) {
    if (byOption.size > 16) byOption.clear(); // closures come and go: keep the cache small
    byOption.set(k, (g = buildCampusGraph(campus, { stepFreeOnly, ...(closures.length ? { blocked: blockedBy(campus, closures) } : {}) })));
  }
  return g;
}

/** Plans a journey between two campus nodes ("floorId|nodeId"). Null when there is no way. */
export function planJourney(campus: Campus, from: string, to: string, options: JourneyOptions = {}): Journey | null {
  const closures = activeClosures(campus.manifest, options.now ?? Date.now());
  const graph = campusGraph(campus, options.stepFreeOnly ?? false, closures);
  if (!graph.nodes.has(from) || !graph.nodes.has(to)) return null;
  const route = findCampusRoute(campus, graph, from, to);
  if (!route) return null;
  const detours = closures.length ? closuresAvoided(campus, from, to, closures, options.stepFreeOnly ?? false, route) : [];
  const steps = journeySteps(campus, route, options.startFacingDeg);
  const track = buildTrackFrom(
    route.keys,
    (key) => {
      const n = graph.nodes.get(key)!;
      return { x: n.x, y: n.y, floorId: graph.floorOf.get(key)! };
    },
    steps,
  );
  return { route, steps, track, detours };
}

/** Which closures the route had to go around: those on the route it would take without any closures. */
function closuresAvoided(campus: Campus, from: string, to: string, closures: Closure[], stepFreeOnly: boolean, taken: CampusRoute): Closure[] {
  const open = findCampusRoute(campus, campusGraph(campus, stepFreeOnly), from, to);
  if (!open || open.keys.join() === taken.keys.join()) return [];
  const usedEdges = new Set<string>();
  const usedConnections = new Set<string>();
  const openGraph = campusGraph(campus, stepFreeOnly);
  for (let i = 0; i < open.keys.length - 1; i++) {
    const e = openGraph.adjacency.get(open.keys[i])?.find((x) => x.to === open.keys[i + 1]);
    if (!e) continue;
    if (e.connectionId) usedConnections.add(e.connectionId);
    else usedEdges.add(nodeKey(openGraph.floorOf.get(open.keys[i])!, e.edgeId));
  }
  return closures.filter((c) => {
    const b = blockedBy(campus, [c]);
    return [...b.edges].some((k) => usedEdges.has(k)) || [...b.connections].some((k) => usedConnections.has(k));
  });
}

const GENERIC_NAMES = new Set(['stairs', 'stair', 'staircase', 'stairway', 'lift', 'lifts', 'elevator', 'elevators']);

/** "Stairs A" for a named staircase or lift; "the stairs", "the elevator", "the entrance" otherwise. */
export function connectorName(kind: FloorChange['kind'], name?: string): string {
  const own = name?.trim();
  if (own && kind !== 'entrance' && !GENERIC_NAMES.has(own.toLowerCase())) return own;
  return `the ${kind}`;
}

/** The sentence for a floor change: "Take Stairs A down to Floor 2". */
export function changeText(change: FloorChange): string {
  if (change.kind === 'entrance') return change.toName === 'Outside' ? 'Go outside through the entrance' : `Go in through the entrance to ${change.toName}`;
  const dir = change.up ? 'up' : 'down';
  return `Take ${connectorName(change.kind, change.name)} ${dir} to ${change.toName}`;
}

/** Walking steps for each leg plus a floor-change step between legs. Node ids are campus keys. */
export function journeySteps(campus: Campus, route: CampusRoute, startFacingDeg?: number): Step[] {
  const out: Step[] = [];
  const legs = route.legs;
  legs.forEach((leg: RouteLeg, i) => {
    const floor = campus.floors.get(leg.floorId)!;
    const key = (id: string) => nodeKey(leg.floorId, id);
    const isLast = i === legs.length - 1;
    if (leg.nodeIds.length > 1 || legs.length === 1) {
      const legSteps = makeSteps({ nodeIds: leg.nodeIds, length: leg.lengthM }, floor, {
        ...(i === 0 && startFacingDeg !== undefined ? { startFacingDeg } : {}),
        ...(isLast ? {} : { towards: connectorName(leg.exit!.connection.kind, leg.exit!.connection.name) }),
        fromConnection: i > 0,
      });
      for (const s of legSteps) out.push({ ...s, endNodeId: key(s.endNodeId), nodeIds: s.nodeIds.map(key) });
    }
    if (!isLast) {
      const exit = leg.exit!;
      const next = legs[i + 1];
      const toInfo = campus.info.get(exit.toFloorId);
      const fromInfo = campus.info.get(leg.floorId);
      // Same building: "Floor 2"; another building or outdoors: its full name.
      const toName =
        exit.connection.kind === 'entrance'
          ? toInfo?.outdoor
            ? 'Outside'
            : (toInfo?.buildingName ?? exit.toFloorId)
          : toInfo && fromInfo && toInfo.buildingId === fromInfo.buildingId
            ? toInfo.label
            : floorName(campus, exit.toFloorId);
      const change: FloorChange = { kind: exit.connection.kind, toFloorId: exit.toFloorId, toName, up: exit.up, ...(exit.connection.name ? { name: exit.connection.name } : {}) };
      const fromKey = key(leg.nodeIds[leg.nodeIds.length - 1]);
      const toKey = nodeKey(next.floorId, next.nodeIds[0]);
      out.push({ text: changeText(change), distanceM: 0, endNodeId: toKey, nodeIds: [fromKey, toKey], endAction: 'straight', change });
    }
  });
  return out;
}

/** The floor of a campus key. */
export function keyFloor(key: string): string {
  return splitKey(key).floorId;
}

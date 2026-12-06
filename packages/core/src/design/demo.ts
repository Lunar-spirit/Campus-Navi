// demo.ts — picks a good demo route for the Design Studio's phone preview: a long one with turns,
// so the route, step highlight, fading and marker all show.
import { buildGraph } from '../graph';
import { findRoute } from '../route';
import { makeSteps } from '../steps';
import type { Floor } from '../schema';

const MAX_ROOMS = 30; // keeps the search instant on big floors

/** Two room ids (from, to) for the demo, or null if no two rooms are connected. */
export function pickDemoRoute(floor: Floor): { from: string; to: string } | null {
  const rooms = floor.rooms.filter((r) => !r.hidden && r.doorNodes.length).slice(0, MAX_ROOMS);
  const graph = buildGraph(floor);
  let best: { from: string; to: string; score: number } | null = null;
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      let route = null;
      try {
        route = findRoute(graph, rooms[i].doorNodes[0], rooms[j].doorNodes[0]);
      } catch {
        continue; // broken door reference: skip
      }
      if (!route || route.length < 1) continue;
      const turns = makeSteps(route, floor).filter((s) => s.endAction === 'left' || s.endAction === 'right').length;
      // Long routes with one to three turns look best; endless zig-zags less so.
      const score = route.length + Math.min(turns, 3) * 15;
      if (!best || score > best.score) best = { from: rooms[i].id, to: rooms[j].id, score };
    }
  }
  return best && { from: best.from, to: best.to };
}

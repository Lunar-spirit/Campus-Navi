// Diagnostic: runs makeSteps for EVERY pair of rooms on the sample floor and checks the
// output against the raw coordinates, independently of how makeSteps works inside.
import { describe, it, expect } from 'vitest';
import { FloorSchema, type Point } from './schema';
import { buildGraph, distance } from './graph';
import { findRoute } from './route';
import { makeSteps } from './steps';
import sampleFloorJson from '../samples/sample-floor.json';

const floor = FloorSchema.parse(sampleFloorJson);
const graph = buildGraph(floor);
const nodeById = new Map(floor.nodes.map((n) => [n.id, n]));
const P = (id: string): Point => nodeById.get(id)!;

// Undirected edge lookup straight from the floor file.
const edgeSet = new Set(floor.edges.flatMap((e) => [`${e.from}|${e.to}`, `${e.to}|${e.from}`]));

// Independent left/right check: sign of the 2D cross product (y goes up → positive = left).
function sideOf(a: Point, b: Point, c: Point): 'left' | 'right' | 'straight' {
  const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
  const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
  const deg = Math.abs((Math.atan2(cross, dot) * 180) / Math.PI);
  if (deg < 30) return 'straight';
  return cross > 0 ? 'left' : 'right';
}

const pairs = floor.rooms.flatMap((a) => floor.rooms.map((b) => [a, b] as const));
const report: string[] = [];

describe('diagnostic: makeSteps for every pair of rooms', () => {
  for (const [from, to] of pairs) {
    it(`${from.label} → ${to.label}`, () => {
      const route = findRoute(graph, from.doorNodes[0], to.doorNodes[0]);
      expect(route, 'route exists').not.toBeNull();
      const steps = makeSteps(route!, floor);
      report.push(
        `${from.label} → ${to.label} (${route!.length.toFixed(1)} m)\n` +
          steps.map((s, i) => `   ${i + 1}. [${s.distanceM.toFixed(1)} m → ${s.endNodeId}] ${s.text}`).join('\n'),
      );

      // 1. Steps are contiguous: each starts where the previous ended, first = route start, last = route end.
      expect(steps[0].nodeIds[0]).toBe(route!.nodeIds[0]);
      for (let i = 1; i < steps.length; i++) expect(steps[i].nodeIds[0]).toBe(steps[i - 1].endNodeId);
      expect(steps.at(-1)!.endNodeId).toBe(route!.nodeIds.at(-1));
      for (const s of steps) expect(s.nodeIds.at(-1)).toBe(s.endNodeId);

      // 2. Joined back together, the steps are exactly the route, and every hop is a real edge.
      const joined = [steps[0].nodeIds[0], ...steps.flatMap((s) => s.nodeIds.slice(1))];
      expect(joined).toEqual(route!.nodeIds);
      for (let i = 0; i < joined.length - 1; i++) {
        expect(edgeSet.has(`${joined[i]}|${joined[i + 1]}`), `${joined[i]} → ${joined[i + 1]} is an edge`).toBe(true);
      }

      // 3. Each step's distance is its own polyline length, and they add up to the route.
      for (const s of steps) {
        let len = 0;
        for (let i = 0; i < s.nodeIds.length - 1; i++) len += distance(P(s.nodeIds[i]), P(s.nodeIds[i + 1]));
        expect(s.distanceM).toBeCloseTo(len, 6);
      }
      expect(steps.reduce((sum, s) => sum + s.distanceM, 0)).toBeCloseTo(route!.length, 6);

      // 4. Left/right matches the coordinates.
      const ids = route!.nodeIds;
      for (const s of steps) {
        const at = ids.indexOf(s.endNodeId);
        if (s.endAction === 'left' || s.endAction === 'right') {
          expect(sideOf(P(ids[at - 1]), P(ids[at]), P(ids[at + 1])), `${s.text}`).toBe(s.endAction);
          expect(s.text).toContain(`turn ${s.endAction}`);
        }
      }
      // "on your left/right" for the destination door matches the side it's really on.
      const last = steps.at(-1)!;
      const side = last.text.match(/on your (left|right)/)?.[1];
      if (side) expect(sideOf(P(ids.at(-3)!), P(ids.at(-2)!), P(ids.at(-1)!))).toBe(side);
      // "Leave Room X and turn left/right" matches the first corner.
      const leave = steps[0].text.match(/^Leave .* and turn (left|right)$/)?.[1];
      if (leave) expect(sideOf(P(ids[0]), P(ids[1]), P(ids[2]))).toBe(leave);

      // 5. Sentences never contain silly distances.
      for (const s of steps) expect(s.text).not.toMatch(/\b0 m\b|NaN|undefined/);
    });
  }

  it('prints the full report', () => {
    console.log(`\n=== makeSteps for all ${pairs.length} room pairs ===\n${report.join('\n')}\n`);
    expect(report.length).toBe(pairs.length);
  });
});

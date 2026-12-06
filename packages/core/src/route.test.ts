import { describe, it, expect } from 'vitest';
import { FloorSchema } from './schema';
import { buildGraph, distance } from './graph';
import { findRoute } from './route';
import sampleFloorJson from '../samples/sample-floor.json';

const sample = FloorSchema.parse(sampleFloorJson);

// Builds a tiny made-up floor for one test. `edges` are [id, from, to, extra flags].
function tinyFloor(
  nodes: Array<[string, number, number]>,
  edges: Array<[string, string, string, Record<string, boolean>?]>,
) {
  return FloorSchema.parse({
    campusId: 'test',
    buildingId: 'B',
    id: 'B-F1',
    nodes: nodes.map(([id, x, y]) => ({ id, x, y, kind: 'corridor' })),
    edges: edges.map(([id, from, to, flags]) => ({ id, from, to, ...flags })),
  });
}

describe('distance', () => {
  it('is the straight-line distance in meters', () => {
    expect(distance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
  });
});

describe('buildGraph', () => {
  it('adds edges in both directions', () => {
    const graph = buildGraph(sample);
    const fromQr = graph.adjacency.get('B1-F2-N002')!.map((s) => s.to);
    expect(fromQr).toContain('B1-F2-N001'); // back to the stairs
    expect(fromQr).toContain('B1-F2-N003'); // on along the corridor
  });

  it('computes edge length from coordinates', () => {
    const graph = buildGraph(sample);
    const step = graph.adjacency.get('B1-F2-N002')!.find((s) => s.to === 'B1-F2-N003')!;
    expect(step.length).toBe(2); // (4,5) → (6,5)
  });

  it('adds a oneWay edge in one direction only', () => {
    const graph = buildGraph(tinyFloor([['A', 0, 0], ['B', 5, 0]], [['E1', 'A', 'B', { oneWay: true }]]));
    expect(graph.adjacency.get('A')!.map((s) => s.to)).toEqual(['B']);
    expect(graph.adjacency.get('B')).toEqual([]);
  });

  it('skips closed edges', () => {
    const graph = buildGraph(tinyFloor([['A', 0, 0], ['B', 5, 0]], [['E1', 'A', 'B', { closed: true }]]));
    expect(graph.adjacency.get('A')).toEqual([]);
    expect(graph.adjacency.get('B')).toEqual([]);
  });

  it('stepFreeOnly leaves out edges with steps (the stairs edge)', () => {
    const normal = buildGraph(sample);
    const stepFree = buildGraph(sample, { stepFreeOnly: true });
    expect(normal.adjacency.get('B1-F2-N001')!.length).toBe(1);
    expect(stepFree.adjacency.get('B1-F2-N001')).toEqual([]);
  });

  it('throws a clear error when an edge points at a missing node', () => {
    const floor = tinyFloor([['A', 0, 0]], [['E1', 'A', 'GHOST']]);
    expect(() => buildGraph(floor)).toThrow('E1');
  });
});

describe('findRoute (A*)', () => {
  const graph = buildGraph(sample);
  // Room 201's door → Room 214's door, along the L-shaped corridor.
  const expected = [
    'B1-F2-N004', // door of 201
    'B1-F2-N003',
    'B1-F2-N005',
    'B1-F2-N007',
    'B1-F2-N009',
    'B1-F2-N011',
    'B1-F2-N013',
    'B1-F2-N019',
    'B1-F2-N015', // corner (water cooler)
    'B1-F2-N023', // corridor point by the canteen door
    'B1-F2-N026', // corridor point by the second restroom
    'B1-F2-N016',
    'B1-F2-N017', // door of 214
  ];

  it('finds the expected route from room 201 to room 214', () => {
    const route = findRoute(graph, 'B1-F2-N004', 'B1-F2-N017')!;
    expect(route.nodeIds).toEqual(expected);
    expect(route.length).toBeCloseTo(37); // 1 + 24 + 11 + 1 meters
  });

  it('works in reverse (214 → 201)', () => {
    const route = findRoute(graph, 'B1-F2-N017', 'B1-F2-N004')!;
    expect(route.nodeIds).toEqual([...expected].reverse());
  });

  it('a route to yourself is just one node, 0 m', () => {
    expect(findRoute(graph, 'B1-F2-N004', 'B1-F2-N004')).toEqual({
      nodeIds: ['B1-F2-N004'],
      length: 0,
    });
  });

  it('picks the shorter of two ways', () => {
    // A square: A→B direct is 10 m; A→C→B is about 14 m.
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 5, 5]],
      [['AB', 'A', 'B'], ['AC', 'A', 'C'], ['CB', 'C', 'B']],
    );
    expect(findRoute(buildGraph(floor), 'A', 'B')!.nodeIds).toEqual(['A', 'B']);
  });

  it('a closed edge forces a detour', () => {
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 5, 5]],
      [['AB', 'A', 'B', { closed: true }], ['AC', 'A', 'C'], ['CB', 'C', 'B']],
    );
    expect(findRoute(buildGraph(floor), 'A', 'B')!.nodeIds).toEqual(['A', 'C', 'B']);
  });

  it('a closed edge with no detour returns null ("no route")', () => {
    const closed = FloorSchema.parse({
      ...sampleFloorJson,
      edges: sampleFloorJson.edges.map((e) => (e.id === 'B1-F2-E010' ? { ...e, closed: true } : e)),
    });
    expect(findRoute(buildGraph(closed), 'B1-F2-N004', 'B1-F2-N017')).toBeNull();
  });

  it('a disconnected node returns null instead of crashing', () => {
    const floor = tinyFloor([['A', 0, 0], ['B', 5, 0], ['LONELY', 20, 20]], [['AB', 'A', 'B']]);
    expect(findRoute(buildGraph(floor), 'A', 'LONELY')).toBeNull();
  });

  it('a oneWay edge works forwards but not backwards', () => {
    const graph1 = buildGraph(tinyFloor([['A', 0, 0], ['B', 5, 0]], [['E1', 'A', 'B', { oneWay: true }]]));
    expect(findRoute(graph1, 'A', 'B')).not.toBeNull();
    expect(findRoute(graph1, 'B', 'A')).toBeNull();
  });

  it('with stepFreeOnly, the stairs are unreachable', () => {
    const stepFree = buildGraph(sample, { stepFreeOnly: true });
    expect(findRoute(stepFree, 'B1-F2-N004', 'B1-F2-N001')).toBeNull();
  });

  it('throws on an ID that is not a node (a typo, not "no route")', () => {
    expect(() => findRoute(graph, 'B1-F2-N004', 'NOPE')).toThrow('NOPE');
  });
});

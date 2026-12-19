import { describe, it, expect } from 'vitest';
import { FloorSchema } from './schema';
import { buildGraph } from './graph';
import { findRoute } from './route';
import { makeSteps, turnAngle, classifyTurn } from './steps';
import sampleFloorJson from '../samples/sample-floor.json';

const sample = FloorSchema.parse(sampleFloorJson);
const graph = buildGraph(sample);

// Route between two node IDs on the sample floor, turned into steps.
function stepsFor(from: string, to: string) {
  return makeSteps(findRoute(graph, from, to)!, sample);
}

// A tiny made-up floor. nodes: [id, x, y, kind?]; edges connect pairs of IDs.
function tinyFloor(
  nodes: Array<[string, number, number, string?]>,
  edges: Array<[string, string]>,
  landmarks: Array<{ id: string; nodeId: string; name: string }> = [],
) {
  return FloorSchema.parse({
    campusId: 'test',
    buildingId: 'B',
    id: 'B-F1',
    nodes: nodes.map(([id, x, y, kind]) => ({ id, x, y, kind: kind ?? 'corridor' })),
    edges: edges.map(([from, to]) => ({ id: `${from}-${to}`, from, to })),
    landmarks,
  });
}
function stepsOnTiny(floor: ReturnType<typeof tinyFloor>, from: string, to: string) {
  return makeSteps(findRoute(buildGraph(floor), from, to)!, floor);
}

describe('turnAngle and classifyTurn', () => {
  const o = { x: 0, y: 0 };
  const east = { x: 10, y: 0 };

  it('going east then north is a LEFT turn (y goes up)', () => {
    expect(classifyTurn(turnAngle(o, east, { x: 10, y: 10 }))).toBe('left');
  });

  it('going east then south is a RIGHT turn', () => {
    expect(classifyTurn(turnAngle(o, east, { x: 10, y: -10 }))).toBe('right');
  });

  it('a 15 degree bend is still straight', () => {
    expect(classifyTurn(15)).toBe('straight');
    expect(classifyTurn(-15)).toBe('straight');
  });

  it('uses the exact boundaries: 30 and 150 are turns, above 150 is a U-turn', () => {
    expect(classifyTurn(29.9)).toBe('straight');
    expect(classifyTurn(30)).toBe('left');
    expect(classifyTurn(-150)).toBe('right');
    expect(classifyTurn(151)).toBe('uturn');
    expect(classifyTurn(turnAngle(o, east, { x: 0, y: 0.1 }))).toBe('uturn'); // walk back
  });
});

describe('makeSteps on the sample floor', () => {
  it('Room 201 to Room 214 gives the expected sentences', () => {
    const steps = stepsFor('B1-F2-N004', 'B1-F2-N017');
    expect(steps.map((s) => s.text)).toEqual([
      'Leave Room 201 and turn right',
      'Walk straight 24 m to the water cooler, then turn left',
      'Walk straight 12 m. Room 214 is on your right.',
    ]);
    expect(steps.map((s) => s.endNodeId)).toEqual(['B1-F2-N003', 'B1-F2-N015', 'B1-F2-N017']);
  });

  it('Room 214 to Room 201 (reverse) swaps left and right', () => {
    expect(stepsFor('B1-F2-N017', 'B1-F2-N004').map((s) => s.text)).toEqual([
      'Leave Room 214 and turn left',
      'Walk straight 11 m to the water cooler, then turn right',
      'Walk straight 25 m. Room 201 is on your left.',
    ]);
  });

  it('starting at the QR sticker (not a door) just says walk', () => {
    expect(stepsFor('B1-F2-N002', 'B1-F2-N017').map((s) => s.text)).toEqual([
      'Walk straight 26 m to the water cooler, then turn left',
      'Walk straight 12 m. Room 214 is on your right.',
    ]);
  });

  it('a room without a number uses its name', () => {
    const steps = stepsFor('B1-F2-N002', 'B1-F2-N014'); // to the WC
    expect(steps.at(-1)!.text).toBe('Walk straight 20 m. Restroom is on your left.');
  });

  it('step distances add up to the total route length', () => {
    const route = findRoute(graph, 'B1-F2-N004', 'B1-F2-N017')!;
    const total = makeSteps(route, sample).reduce((sum, s) => sum + s.distanceM, 0);
    expect(total).toBeCloseTo(route.length);
  });

  it("each step's node list starts where the previous one ended (no gaps when drawing)", () => {
    const steps = stepsFor('B1-F2-N004', 'B1-F2-N017');
    expect(steps[0].nodeIds[0]).toBe('B1-F2-N004');
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i].nodeIds[0]).toBe(steps[i - 1].endNodeId);
    }
    expect(steps.at(-1)!.nodeIds.at(-1)).toBe('B1-F2-N017');
  });

  it('a route to where you already are is a single step', () => {
    expect(stepsFor('B1-F2-N017', 'B1-F2-N017')).toEqual([
      { text: 'You are already at Room 214.', distanceM: 0, endNodeId: 'B1-F2-N017', nodeIds: ['B1-F2-N017'], endAction: 'arrive' },
    ]);
  });
});

describe('makeSteps on tiny floors', () => {
  it('merges straight pieces, even with a slight 15 degree bend', () => {
    // A to B to C where C is 15 degrees off the line: one step, not two.
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 20, 2.68]],
      [['A', 'B'], ['B', 'C']],
    );
    const steps = stepsOnTiny(floor, 'A', 'C');
    expect(steps.map((s) => s.text)).toEqual(['Walk straight 20 m. You have arrived.']);
    expect(steps[0].nodeIds).toEqual(['A', 'B', 'C']);
  });

  it('ends a step at a corridor junction even when you go straight on', () => {
    // T-junction at B: corridors go to A, C and D.
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 20, 0], ['D', 10, 10]],
      [['A', 'B'], ['B', 'C'], ['B', 'D']],
    );
    expect(stepsOnTiny(floor, 'A', 'C').map((s) => s.text)).toEqual([
      'Walk straight 10 m, then keep going straight',
      'Walk straight 10 m. You have arrived.',
    ]);
  });

  it('does NOT treat a door off the corridor as a junction', () => {
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 20, 0], ['DOOR', 10, -1, 'door']],
      [['A', 'B'], ['B', 'C'], ['B', 'DOOR']],
    );
    expect(stepsOnTiny(floor, 'A', 'C')).toHaveLength(1);
  });

  it('ends a step at a landmark far from the next turn', () => {
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 30, 0]],
      [['A', 'B'], ['B', 'C']],
      [{ id: 'L1', nodeId: 'B', name: 'notice board' }],
    );
    expect(stepsOnTiny(floor, 'A', 'C').map((s) => s.text)).toEqual([
      'Walk straight 10 m to the notice board, then keep going straight',
      'Walk straight 20 m. You have arrived.',
    ]);
  });

  it('says "turn left after the water cooler" for a landmark just before a turn', () => {
    const floor = tinyFloor(
      [['A', 0, 0], ['W', 16, 0], ['B', 20, 0], ['C', 20, 10]],
      [['A', 'W'], ['W', 'B'], ['B', 'C']],
      [{ id: 'L1', nodeId: 'W', name: 'water cooler' }],
    );
    const steps = stepsOnTiny(floor, 'A', 'C');
    expect(steps.map((s) => s.text)).toEqual(['Walk straight 20 m, then turn left after the water cooler', 'Walk straight 10 m. You have arrived.']);
    expect(steps[0].parts).toMatchObject({ walkM: 20, after: 'water cooler', then: 'left' });
  });

  it('says "past" for a landmark just before a junction you go straight through', () => {
    const floor = tinyFloor(
      [['A', 0, 0], ['W', 6, 0], ['J', 10, 0], ['S', 10, -10], ['C', 30, 0]],
      [['A', 'W'], ['W', 'J'], ['J', 'S'], ['J', 'C']],
      [{ id: 'L1', nodeId: 'W', name: 'notice board' }],
    );
    expect(stepsOnTiny(floor, 'A', 'C')[0].text).toBe('Walk straight 10 m, then keep going straight past the notice board');
  });

  it('names a landmark just before the destination door', () => {
    const floor = tinyFloor(
      [['A', 0, 0], ['W', 12, 0], ['B', 20, 0], ['D', 20, -1, 'door']],
      [['A', 'W'], ['W', 'B'], ['B', 'D']],
      [{ id: 'L1', nodeId: 'W', name: 'notice board' }],
    );
    const withRoom = FloorSchema.parse({ ...floor, rooms: [{ id: 'R1', label: '105', type: 'classroom', polygon: [{ x: 18, y: -1 }, { x: 22, y: -1 }, { x: 22, y: -5 }, { x: 18, y: -5 }], doorNodes: ['D'] }] });
    expect(stepsOnTiny(withRoom, 'A', 'D').map((s) => s.text)).toEqual(['Walk straight 21 m. Room 105 is on your right, just after the notice board.']);
  });

  it('says "turn around" for a U-turn', () => {
    // A hairpin: east 10 m, then back west almost the same way.
    const floor = tinyFloor(
      [['A', 0, 0], ['B', 10, 0], ['C', 0, 1]],
      [['A', 'B'], ['B', 'C']],
    );
    expect(stepsOnTiny(floor, 'A', 'C')[0].text).toBe('Walk straight 10 m, then turn around');
  });
});

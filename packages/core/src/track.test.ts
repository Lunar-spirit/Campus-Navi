import { describe, it, expect } from 'vitest';
import { FloorSchema } from './schema';
import { buildGraph } from './graph';
import { findRoute } from './route';
import { makeSteps } from './steps';
import { distanceToPath } from './geometry';
import {
  buildTrack,
  pointAtDistance,
  stepAtDistance,
  stepStart,
  distanceToStepEnd,
  distanceToNextTurn,
  trackSlice,
  bearingDeg,
  angleDiffDeg,
  lerpAngleDeg,
  upcomingText,
  type RouteTrack,
} from './track';
import sampleFloorJson from '../samples/sample-floor.json';

const floor = FloorSchema.parse(sampleFloorJson);
const graph = buildGraph(floor);

function trackFor(fromNode: string, toNode: string): RouteTrack {
  const route = findRoute(graph, fromNode, toNode)!;
  return buildTrack(route, floor, makeSteps(route, floor));
}

// Room 201 → Room 214: (6,4) → (6,5) → east to (30,5) → north to (30,16) → (31,16). 37 m.
const t = trackFor('B1-F2-N004', 'B1-F2-N017');

describe('bearing and angle helpers', () => {
  it('bearing is clockwise from up', () => {
    const o = { x: 0, y: 0 };
    expect(bearingDeg(o, { x: 0, y: 1 })).toBe(0);
    expect(bearingDeg(o, { x: 1, y: 0 })).toBe(90);
    expect(bearingDeg(o, { x: 0, y: -1 })).toBe(180);
    expect(bearingDeg(o, { x: -1, y: 0 })).toBe(270);
  });

  it('angle difference takes the short way round', () => {
    expect(angleDiffDeg(350, 10)).toBe(20);
    expect(angleDiffDeg(10, 350)).toBe(-20);
    expect(angleDiffDeg(0, 180)).toBe(-180);
  });

  it('lerpAngle goes through 0 instead of the long way', () => {
    expect(lerpAngleDeg(350, 10, 0.5)).toBeCloseTo(0);
    expect(lerpAngleDeg(10, 350, 0.25)).toBeCloseTo(5);
    expect(lerpAngleDeg(90, 180, 1)).toBeCloseTo(180);
  });
});

describe('buildTrack', () => {
  it('lays the route out with cumulative distances', () => {
    expect(t.length).toBeCloseTo(37);
    expect(t.cumulative[0]).toBe(0);
    expect(t.cumulative.at(-1)).toBeCloseTo(37);
    expect(t.stepEnds).toEqual([1, 25, 37].map((v) => expect.closeTo(v)));
  });

  it('rejects steps that do not match the route', () => {
    const route = findRoute(graph, 'B1-F2-N004', 'B1-F2-N017')!;
    const other = makeSteps(findRoute(graph, 'B1-F2-N004', 'B1-F2-N014')!, floor);
    expect(() => buildTrack(route, floor, other)).toThrow();
  });
});

describe('pointAtDistance', () => {
  it('starts at the start and ends at the end', () => {
    expect(pointAtDistance(t, 0)).toMatchObject({ x: 6, y: 4, headingDeg: 0, floorId: 'B1-F2' });
    expect(pointAtDistance(t, 37)).toMatchObject({ x: 31, y: 16, headingDeg: 90 });
  });

  it('follows corners instead of cutting across', () => {
    expect(pointAtDistance(t, 0.5)).toMatchObject({ x: 6, y: 4.5, headingDeg: 0 }); // leaving 201, heading up
    expect(pointAtDistance(t, 13)).toMatchObject({ x: 18, y: 5, headingDeg: 90 }); // along the corridor, heading right
    expect(pointAtDistance(t, 30)).toMatchObject({ x: 30, y: 10, headingDeg: 0 }); // after the corner, heading up
  });

  it('clamps outside the route', () => {
    expect(pointAtDistance(t, -5)).toMatchObject({ x: 6, y: 4 });
    expect(pointAtDistance(t, 999)).toMatchObject({ x: 31, y: 16 });
  });

  it('is always ON the route line (sampled every 10 cm, every room pair)', () => {
    for (const a of floor.rooms) {
      for (const b of floor.rooms) {
        const track = trackFor(a.doorNodes[0], b.doorNodes[0]);
        for (let d = 0; d <= track.length; d += 0.1) {
          expect(distanceToPath(pointAtDistance(track, d), track.points)).toBeLessThan(1e-9);
        }
      }
    }
  });

  it('handles a route to the same spot', () => {
    const one = trackFor('B1-F2-N004', 'B1-F2-N004');
    expect(one.length).toBe(0);
    expect(pointAtDistance(one, 3)).toMatchObject({ x: 6, y: 4 });
    expect(stepAtDistance(one, 0)).toBe(0);
  });
});

describe('stepAtDistance and friends', () => {
  it('picks the step you are on; reaching a step end moves to the next instruction', () => {
    expect(stepAtDistance(t, 0)).toBe(0);
    expect(stepAtDistance(t, 0.99)).toBe(0);
    expect(stepAtDistance(t, 1)).toBe(1);
    expect(stepAtDistance(t, 24.9)).toBe(1);
    expect(stepAtDistance(t, 25)).toBe(2);
    expect(stepAtDistance(t, 37)).toBe(2);
  });

  it('stepStart is the previous step end', () => {
    expect([0, 1, 2].map((i) => stepStart(t, i))).toEqual([0, 1, 25].map((v) => expect.closeTo(v)));
  });

  it('distanceToStepEnd counts down to the end of the current step', () => {
    expect(distanceToStepEnd(t, 0)).toBeCloseTo(1);
    expect(distanceToStepEnd(t, 17)).toBeCloseTo(8);
    expect(distanceToStepEnd(t, 30)).toBeCloseTo(7);
  });

  it('distanceToNextTurn finds the next real turn', () => {
    expect(distanceToNextTurn(t, 0)).toEqual({ distanceM: expect.closeTo(1), stepIndex: 0, turn: 'right' });
    expect(distanceToNextTurn(t, 17)).toEqual({ distanceM: expect.closeTo(8), stepIndex: 1, turn: 'left' });
    expect(distanceToNextTurn(t, 30)).toBeNull(); // only the arrival is left
  });
});

describe('trackSlice', () => {
  it('cuts out a piece of the route including corners', () => {
    expect(trackSlice(t, 20, 30)).toEqual([
      { x: 25, y: 5 }, // 1 m to the corridor + 19 m along it from x = 6
      { x: 28, y: 5 },
      { x: 30, y: 5 },
      { x: 30, y: 8 }, // corridor point by the canteen door
      { x: 30, y: 10 },
    ]);
  });
});

describe('upcomingText', () => {
  const step = t.steps[1]; // ends with a left turn
  it('says what is coming', () => {
    expect(upcomingText(step, 8.2)).toBe('In 8 m, turn left');
    expect(upcomingText(step, 0.3)).toBe('Now turn left');
    expect(upcomingText(t.steps[2], 5)).toBe('In 5 m, you arrive');
    expect(upcomingText(t.steps[2], 0)).toBe('Arriving now');
  });
});

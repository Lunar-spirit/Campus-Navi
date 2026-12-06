import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FloorSchema } from './schema';
import { buildGraph } from './graph';
import { findRoute } from './route';
import { makeSteps } from './steps';
import { buildTrack, pointAtDistance, stepAtDistance, type RouteTrack } from './track';
import { AutoTracker, StepCounter, replayWalk, routeCorners, scoreReplay, simulateWalk, type WalkRecording } from './motion';

/** A 50 m route with 2 turns: north 20 m, right, east 20 m, left, north 10 m. */
function fiftyMetres(): RouteTrack {
  const floor = FloorSchema.parse({
    campusId: 'c',
    buildingId: 'B1',
    id: 'B1-F1',
    nodes: [
      { id: 'A', x: 0, y: 0, kind: 'door' },
      { id: 'B', x: 0, y: 20, kind: 'corridor' },
      { id: 'C', x: 20, y: 20, kind: 'corridor' },
      { id: 'D', x: 20, y: 30, kind: 'door' },
    ],
    edges: [
      { id: 'E1', from: 'A', to: 'B' },
      { id: 'E2', from: 'B', to: 'C' },
      { id: 'E3', from: 'C', to: 'D' },
    ],
  });
  const route = findRoute(buildGraph(floor), 'A', 'D')!;
  return buildTrack(route, floor, makeSteps(route, floor));
}

const LEGS = [{ meters: 20, turnDeg: 90 }, { meters: 20, turnDeg: -90 }, { meters: 10 }];

/** Feeds a recording into an AutoTracker the way the phone does; returns the distance at each snap and at the end. */
function drive(track: RouteTrack, rec: WalkRecording, stepLengthM = 0.7) {
  const r = replayWalk(rec);
  const tracker = new AutoTracker(track, undefined, stepLengthM);
  const events = [...r.stepTimes.map((t) => ({ t, kind: 'step' as const })), ...r.turns.map((t) => ({ t: t.tMs, kind: 'turn' as const, angle: t.angleDeg }))].sort((a, b) => a.t - b.t);
  const snaps: number[] = [];
  const warnings: string[] = [];
  for (const e of events) {
    if (e.kind === 'step') tracker.step();
    else {
      const res = tracker.turn(e.angle);
      if (res.snapped) snaps.push(res.corner!.distanceM);
    }
    if (tracker.warning) warnings.push(tracker.warning);
  }
  return { tracker, snaps, warnings, replay: r };
}

describe('step counter', () => {
  it('counts simulated walks within 5% at different paces, step lengths and noise', () => {
    const cases = [
      { cadenceHz: 1.6, stepLengthM: 0.62, seed: 3 },
      { cadenceHz: 1.85, stepLengthM: 0.72, seed: 7 },
      { cadenceHz: 2.2, stepLengthM: 0.85, seed: 11, noise: 0.6 },
      { cadenceHz: 1.75, stepLengthM: 0.7, seed: 19, bounce: 1.4 },
    ];
    for (const c of cases) {
      const rec = simulateWalk(LEGS, c);
      const score = scoreReplay(rec, replayWalk(rec));
      expect(score.stepErrorPct, JSON.stringify(c)).toBeLessThan(5);
    }
  });

  it('standing still, or a single bump, is not walking', () => {
    const still = simulateWalk([], { seed: 5 });
    expect(replayWalk(still).steps).toBe(0);
    const c = new StepCounter();
    let n = 0;
    for (let t = 0; t < 3000; t += 16) n += c.add(t, t > 1000 && t < 1150 ? 13 : 9.81);
    expect(n).toBe(0);
  });
});

describe('turn detector', () => {
  it('finds every turn (left and right, 90° and 45°) and no others', () => {
    const rec = simulateWalk([{ meters: 12, turnDeg: 90 }, { meters: 8, turnDeg: -90 }, { meters: 6, turnDeg: 45 }, { meters: 6, turnDeg: 180 }, { meters: 5 }], { seed: 23, driftDegPerS: 0.8 });
    const r = replayWalk(rec);
    const score = scoreReplay(rec, r);
    expect(score.turnsFound).toBe(4);
    expect(score.extraTurns).toBe(0);
    expect(r.turns.map((t) => Math.round(t.angleDeg / 45) * 45)).toEqual([90, -90, 45, 180]);
  });
});

describe('Auto mode on a route', () => {
  const track = fiftyMetres();

  it('the route has its two corners', () => {
    expect(routeCorners(track)).toEqual([
      { distanceM: 20, angleDeg: 90 },
      { distanceM: 40, angleDeg: -90 },
    ]);
  });

  it('50 m with 2 turns: snaps at both corners, the card follows, ends within 3 m of the door', () => {
    for (const stepLengthM of [0.6, 0.72, 0.82]) {
      const rec = simulateWalk(LEGS, { stepLengthM, seed: Math.round(stepLengthM * 100) });
      const { tracker, snaps, warnings } = drive(track, rec);
      expect(snaps, `step ${stepLengthM}`).toEqual([20, 40]);
      expect(warnings).toEqual([]);
      expect(Math.abs(tracker.distance - track.length), `step ${stepLengthM}`).toBeLessThan(3);
      // The card for the last step is showing at the end.
      expect(stepAtDistance(track, tracker.distance)).toBe(track.steps.length - 1);
    }
  });

  it('learns the step length between known positions', () => {
    const rec = simulateWalk(LEGS, { stepLengthM: 0.82, seed: 82 });
    const { tracker } = drive(track, rec, 0.6);
    expect(tracker.stepLength).toBeGreaterThan(0.74);
  });

  it('never walks past a corner it hasn’t turned at; warns about a missed turn', () => {
    const t = new AutoTracker(track);
    for (let i = 0; i < 40; i++) t.step();
    expect(t.distance).toBeCloseTo(21.5, 5); // corner at 20 m + 1.5 m
    expect(t.warning).toBeNull();
    for (let i = 0; i < 12; i++) t.step();
    expect(t.warning).toBe('missed-turn');
    t.turn(90); // turning late still finds the corner
    expect(t.distance).toBe(20);
    expect(t.warning).toBeNull();
  });

  it('a turn with no corner near it suggests a scan; turning at the start doesn’t', () => {
    const t = new AutoTracker(track);
    expect(t.turn(180).snapped).toBe(false); // turning away from the sticker's wall
    expect(t.warning).toBeNull();
    for (let i = 0; i < 6; i++) t.step();
    expect(t.turn(-90).snapped).toBe(false); // left, but the next corner is a right turn 16 m away
    expect(t.warning).toBe('unexpected-turn');
  });

  it('the halo grows with distance and shrinks at a corner, scan or correction', () => {
    const t = new AutoTracker(track);
    const start = t.uncertaintyM;
    for (let i = 0; i < 22; i++) t.step();
    expect(t.uncertaintyM).toBeGreaterThan(start + 0.9);
    t.turn(90);
    expect(t.uncertaintyM).toBe(start);
    for (let i = 0; i < 5; i++) t.step();
    t.correct(30);
    expect(t.distance).toBe(30);
    expect(t.uncertaintyM).toBe(start);
    expect(t.nextCornerIndex).toBe(1);
    t.scannedAt(35);
    expect(pointAtDistance(track, t.distance)).toMatchObject({ x: 15, y: 20 });
  });

  it('turning into the room at the last corner, right by the door, arrives', () => {
    const floor = FloorSchema.parse({
      campusId: 'c',
      buildingId: 'B1',
      id: 'B1-F1',
      nodes: [
        { id: 'A', x: 0, y: 0, kind: 'door' },
        { id: 'B', x: 0, y: 20, kind: 'corridor' },
        { id: 'D', x: 1.5, y: 20, kind: 'door' },
      ],
      edges: [
        { id: 'E1', from: 'A', to: 'B' },
        { id: 'E2', from: 'B', to: 'D' },
      ],
    });
    const route = findRoute(buildGraph(floor), 'A', 'D')!;
    const t = new AutoTracker(buildTrack(route, floor, makeSteps(route, floor)));
    t.step(26);
    expect(t.turn(90).snapped).toBe(true);
    expect(t.distance).toBeCloseTo(t.track.length);
  });

  it('stops at a floor change until it is confirmed', () => {
    const multi: RouteTrack = { ...track, stops: [10] };
    const t = new AutoTracker(multi);
    for (let i = 0; i < 30; i++) t.step();
    expect(t.distance).toBe(10);
    t.correct(12); // tapped "I'm on Floor 2"
    for (let i = 0; i < 3; i++) t.step();
    expect(t.distance).toBeCloseTo(14.1, 5);
  });
});

describe('committed walk recordings (packages/core/samples/walks)', () => {
  const dir = join(__dirname, '../samples/walks');
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  it('there are recordings to replay', () => expect(files.length).toBeGreaterThan(0));
  for (const file of files) {
    it(`${file}: steps within 5%, every marked turn found`, () => {
      const rec = JSON.parse(readFileSync(join(dir, file), 'utf8')) as WalkRecording;
      const score = scoreReplay(rec, replayWalk(rec));
      expect(score.stepErrorPct).toBeLessThan(5);
      expect(score.turnsFound).toBe(score.turnsMarked);
      expect(score.extraTurns).toBeLessThanOrEqual(1);
    });
  }
});

// Writes the synthetic recordings (run once: WRITE_WALKS=1 npx vitest run src/motion.test.ts).
describe.runIf(process.env.WRITE_WALKS)('write synthetic recordings', () => {
  it('writes', async () => {
    const { writeFileSync, mkdirSync } = await import('node:fs');
    const dir = join(__dirname, '../samples/walks');
    mkdirSync(dir, { recursive: true });
    const walks = [
      simulateWalk(LEGS, { name: 'synthetic: 50 m, right then left', seed: 101, stepLengthM: 0.74 }),
      simulateWalk([{ meters: 15, turnDeg: -90 }, { meters: 25, turnDeg: -90 }, { meters: 8, turnDeg: 180 }, { meters: 8 }], { name: 'synthetic: two lefts and a U-turn, brisk', seed: 202, cadenceHz: 2.1, stepLengthM: 0.8, noise: 0.5 }),
    ];
    walks.forEach((w, i) => writeFileSync(join(dir, `synthetic-${i + 1}.json`), JSON.stringify(w) + '\n'));
  });
});

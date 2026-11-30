import { describe, it, expect, beforeEach } from 'vitest';
import { FloorSchema } from './schema';
import { buildGraph } from './graph';
import { findRoute } from './route';
import { makeSteps } from './steps';
import { buildTrack } from './track';
import {
  NavigationState,
  WALK_SPEED_MPS,
  nextStepTarget,
  previousStepTarget,
  stepAnimationSeconds,
} from './navigation';
import sampleFloorJson from '../samples/sample-floor.json';

const floor = FloorSchema.parse(sampleFloorJson);
const route = findRoute(buildGraph(floor), 'B1-F2-N004', 'B1-F2-N017')!; // 201 → 214, steps end at 1, 25, 37 m
const track = buildTrack(route, floor, makeSteps(route, floor));

/** Runs the state forward like requestAnimationFrame at 60 fps. */
function run(nav: NavigationState, seconds: number, startMs: number): number {
  const frame = 1000 / 60;
  let now = startMs;
  for (let t = 0; t < seconds * 1000 - 1e-9; t += frame) {
    now += frame;
    nav.update(now, frame / 1000);
  }
  return now;
}

describe('step targets', () => {
  it('Next goes to the end of the current step', () => {
    expect(nextStepTarget(track, 0)).toBeCloseTo(1);
    expect(nextStepTarget(track, 1)).toBeCloseTo(25); // at a step end → the next step's end
    expect(nextStepTarget(track, 10)).toBeCloseTo(25);
    expect(nextStepTarget(track, 37)).toBeNull();
  });

  it('Back goes to the start of the step, or the previous one', () => {
    expect(previousStepTarget(track, 10)).toBeCloseTo(1);
    expect(previousStepTarget(track, 1)).toBe(0);
    expect(previousStepTarget(track, 25)).toBeCloseTo(1);
    expect(previousStepTarget(track, 37)).toBeCloseTo(25);
    expect(previousStepTarget(track, 0)).toBeNull();
  });

  it('glides take 0.6 to 1.2 seconds', () => {
    expect(stepAnimationSeconds(1)).toBe(0.6);
    expect(stepAnimationSeconds(24)).toBe(1.2);
    expect(stepAnimationSeconds(16)).toBeCloseTo(0.8);
  });
});

describe('NavigationState — walk mode', () => {
  let nav: NavigationState;
  beforeEach(() => {
    nav = new NavigationState();
    nav.setTrack(track);
  });

  it('holding Forward walks at 1.4 m/s', () => {
    nav.startHold(1);
    run(nav, 1, 0);
    expect(nav.distance).toBeCloseTo(WALK_SPEED_MPS, 5);
  });

  it('speed chips multiply the speed', () => {
    nav.speedFactor = 4;
    nav.startHold(1);
    run(nav, 2, 0);
    expect(nav.distance).toBeCloseTo(4 * WALK_SPEED_MPS * 2, 5);
  });

  it('releasing stops immediately', () => {
    nav.startHold(1);
    const now = run(nav, 1, 0);
    nav.stopHold();
    const at = nav.distance;
    expect(nav.update(now + 16, 0.016)).toBe(false);
    expect(nav.distance).toBe(at);
    expect(nav.moving).toBe(false);
  });

  it('holding Back walks backwards and stops at the start', () => {
    nav.setDistance(2);
    nav.startHold(-1);
    run(nav, 1, 0);
    expect(nav.distance).toBeCloseTo(2 - WALK_SPEED_MPS, 5);
    run(nav, 5, 1000);
    expect(nav.distance).toBe(0);
  });

  it('never walks past the destination', () => {
    nav.speedFactor = 4;
    nav.startHold(1);
    run(nav, 20, 0);
    expect(nav.distance).toBe(track.length);
  });
});

describe('NavigationState — steps mode', () => {
  let nav: NavigationState;
  beforeEach(() => {
    nav = new NavigationState();
    nav.setTrack(track);
  });

  it('Next glides along the route and lands exactly on the step end', () => {
    nav.next(0);
    expect(nav.moving).toBe(true);
    const seen: number[] = [];
    let now = 0;
    for (let i = 0; i < 90; i++) {
      now += 1000 / 60;
      nav.update(now, 1 / 60);
      seen.push(nav.distance);
    }
    expect(nav.distance).toBeCloseTo(1, 9);
    expect(nav.moving).toBe(false);
    // Distance only ever increases during a forward glide (no jumping back and forth).
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
  });

  it('a step glide takes between 0.6 and 1.2 s', () => {
    nav.setDistance(1);
    nav.next(0); // 24 m step
    run(nav, 1.1, 0);
    expect(nav.moving).toBe(true);
    run(nav, 0.2, 1100);
    expect(nav.moving).toBe(false);
    expect(nav.distance).toBeCloseTo(25, 9);
  });

  it('tapping Next mid-glide jumps to the end of that step and starts the next', () => {
    nav.setDistance(1);
    nav.next(0); // gliding to 25
    run(nav, 0.3, 0);
    expect(nav.distance).toBeGreaterThan(1);
    expect(nav.distance).toBeLessThan(25);
    nav.next(300); // jump to 25, glide to 37
    expect(nav.distance).toBeCloseTo(25, 9);
    run(nav, 1.5, 300);
    expect(nav.distance).toBeCloseTo(37, 9);
  });

  it('Back glides to the step start', () => {
    nav.setDistance(30);
    nav.back(0);
    run(nav, 1.5, 0);
    expect(nav.distance).toBeCloseTo(25, 9);
    nav.back(2000);
    run(nav, 1.5, 2000);
    expect(nav.distance).toBeCloseTo(1, 9);
  });

  it('instant mode (reduce motion) jumps without gliding', () => {
    nav.instant = true;
    nav.next(0);
    expect(nav.distance).toBeCloseTo(1);
    expect(nav.moving).toBe(false);
  });

  it('switching modes keeps the position', () => {
    nav.startHold(1);
    run(nav, 5, 0); // walk 7 m
    nav.stopHold();
    const at = nav.distance;
    nav.next(5000); // steps mode continues from 7 m to the step end at 25 m
    expect(nav.distance).toBe(at);
    run(nav, 1.5, 5000);
    expect(nav.distance).toBeCloseTo(25, 9);
  });

  it('holding starts after cancelling a glide', () => {
    nav.next(0);
    run(nav, 0.2, 0);
    nav.startHold(1);
    const at = nav.distance;
    run(nav, 1, 200);
    expect(nav.distance).toBeCloseTo(at + WALK_SPEED_MPS, 5);
  });
});

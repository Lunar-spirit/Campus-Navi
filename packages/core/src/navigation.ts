// navigation.ts — the movement rules for the "you are here" marker, independent of any screen.
//
// The marker's position is ONE number: meters along the route track. Two ways to move it:
//   - Walk mode: hold Forward/Back → move at walking speed (1.4 m/s × speed factor) every frame.
//   - Steps mode: tap Next/Back → glide along the route to the end/start of a step in 0.6–1.2 s.
// Both modes share the same distance, so switching mode keeps your place.
// The caller supplies the clock (nowMs) and frame time (dtSec), which keeps this fully testable.

import { clampDistance, stepAtDistance, stepStart, type RouteTrack } from './track';

export const WALK_SPEED_MPS = 1.4; // average walking speed, meters per second
const MIN_STEP_ANIM_S = 0.6; // shortest Next/Back glide
const MAX_STEP_ANIM_S = 1.2; // longest Next/Back glide
const GLIDE_SPEED_MPS = 20; // glide speed before clamping to 0.6–1.2 s
const EPS = 1e-6;

/** How long a Next/Back glide over this many meters takes (0.6 to 1.2 s). */
export function stepAnimationSeconds(meters: number): number {
  return Math.min(MAX_STEP_ANIM_S, Math.max(MIN_STEP_ANIM_S, Math.abs(meters) / GLIDE_SPEED_MPS));
}

/** Where "Next" goes from distance d: the end of the current step. Null at the very end. */
export function nextStepTarget(track: RouteTrack, d: number): number | null {
  const dd = clampDistance(track, d);
  const target = track.stepEnds[stepAtDistance(track, dd)];
  return target > dd + EPS ? target : null;
}

/** Where "Back" goes: the start of the current step, or of the previous one if already there. */
export function previousStepTarget(track: RouteTrack, d: number): number | null {
  const dd = clampDistance(track, d);
  const i = stepAtDistance(track, dd);
  const start = stepStart(track, i);
  if (dd > start + 0.05) return start; // partway through a step → back to its start
  if (i === 0) return dd > EPS ? 0 : null; // already at the very start
  return stepStart(track, i - 1); // at a step start → previous step's start
}

/** Smooth start and stop ("ease in-out"): t goes 0 → 1, result goes 0 → 1. */
function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

interface Glide {
  from: number; // meters
  to: number; // meters
  startMs: number; // clock time it began
  durationMs: number;
}

export class NavigationState {
  track: RouteTrack | null = null;
  distance = 0; // meters along the track
  speedFactor = 1; // 1×, 2× or 4×
  instant = false; // true = Next/Back jump without gliding ("reduce motion")
  private holdDirection: -1 | 0 | 1 = 0; // -1 back, 0 still, 1 forward
  private glide: Glide | null = null;

  /** Use a new route; the marker goes back to its start. */
  setTrack(track: RouteTrack | null): void {
    this.track = track;
    this.distance = 0;
    this.glide = null;
    this.holdDirection = 0;
  }

  /** Put the marker at an exact distance (e.g. dragging the scrubber). Stops any movement. */
  setDistance(d: number): void {
    if (!this.track) return;
    this.glide = null;
    this.distance = clampDistance(this.track, d);
  }

  /** Walk mode: start moving forward (1) or backward (-1) until stopHold(). */
  startHold(direction: -1 | 1): void {
    this.glide = null;
    this.holdDirection = direction;
  }

  /** Walk mode: stop immediately. */
  stopHold(): void {
    this.holdDirection = 0;
  }

  /** Steps mode: glide to the end of the current step. Tapping mid-glide finishes it and starts the next. */
  next(nowMs: number): void {
    if (!this.track) return;
    this.holdDirection = 0;
    if (this.glide) {
      this.distance = this.glide.to; // jump to where the running glide was heading
      this.glide = null;
    }
    const target = nextStepTarget(this.track, this.distance);
    if (target !== null) this.startGlide(target, nowMs);
  }

  /** Steps mode: glide back to the start of the step (or the previous step). */
  back(nowMs: number): void {
    if (!this.track) return;
    this.holdDirection = 0;
    this.glide = null; // stop where we are, then go back from here
    const target = previousStepTarget(this.track, this.distance);
    if (target !== null) this.startGlide(target, nowMs);
  }

  private startGlide(target: number, nowMs: number): void {
    if (this.instant) {
      this.distance = target;
      return;
    }
    const meters = target - this.distance;
    this.glide = { from: this.distance, to: target, startMs: nowMs, durationMs: stepAnimationSeconds(meters) * 1000 };
  }

  /**
   * Waiting at a floor change (stairs, elevator, entrance) for the visitor to tap that they're there.
   * Walk mode stops here; "Next" (the tap) carries on to the new floor.
   */
  get atStop(): boolean {
    return !!this.track && this.track.stops.some((s) => Math.abs(s - this.distance) < 0.01);
  }

  /** Is the marker moving right now? */
  get moving(): boolean {
    return this.glide !== null || this.holdDirection !== 0;
  }

  /** Advance one frame. Returns true if the distance changed. */
  update(nowMs: number, dtSec: number): boolean {
    if (!this.track) return false;
    const before = this.distance;
    if (this.glide) {
      const t = Math.min(1, Math.max(0, (nowMs - this.glide.startMs) / this.glide.durationMs));
      this.distance = this.glide.from + (this.glide.to - this.glide.from) * easeInOut(t);
      if (t >= 1) {
        this.distance = this.glide.to; // land exactly on the step end
        this.glide = null;
      }
    } else if (this.holdDirection !== 0) {
      const step = this.holdDirection * WALK_SPEED_MPS * this.speedFactor * dtSec;
      let next = clampDistance(this.track, this.distance + step);
      if (this.holdDirection > 0) {
        // Walking forward never carries you up the stairs: stop at a floor change until "Next".
        const stop = this.track.stops.find((s) => s > this.distance + EPS && s <= next + EPS);
        if (stop !== undefined) {
          next = stop;
          this.holdDirection = 0;
        }
      }
      this.distance = next;
    }
    return this.distance !== before;
  }
}

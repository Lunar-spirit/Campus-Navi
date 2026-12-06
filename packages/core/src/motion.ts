// motion.ts — Auto mode: the marker moves along the route by itself from the phone's motion sensors
// (no camera, no GPS). Pure and testable: the screen feeds sensor samples with their own clock.
//
//   StepCounter   accelerometer → steps (peaks of the bounce in total acceleration, ~1.5–2.5 Hz)
//   TurnDetector  device yaw (gyro-based relative orientation) → turns of 45° or more, once settled
//   AutoTracker   steps × learned step length move the distance along the route; a detected turn
//                 snaps it onto the route's corner; it never runs past a corner it hasn't turned at
//                 or a floor change that wasn't confirmed; an uncertainty (halo radius) grows with
//                 distance and shrinks at every corner, scan or manual correction.
//
// Recordings of real walks (made with the viewer's /dev/record page) replay through the same code:
// see replayWalk() and samples/walks/.

import { angleDiffDeg, clampDistance, type RouteTrack } from './track';
import { deviceYawDeg } from './heading';

// ─────────────────────────────────────────────────────────────
// Steps
// ─────────────────────────────────────────────────────────────

export interface StepCounterOptions {
  minIntervalS: number; // two steps are never closer than this
  boutGapS: number; // a pause longer than this starts a new walk
  minPeak: number; // m/s²: weakest bounce that counts
  peakToSd: number; // ...and at least this × the recent spread
  maxPeak: number; // m/s²: harder than this is shaking, not walking
}

export const defaultStepOptions: StepCounterOptions = { minIntervalS: 0.28, boutGapS: 1.6, minPeak: 0.55, peakToSd: 0.55, maxPeak: 20 };

/** Counts steps from |acceleration including gravity|. A lone bump isn't a step: a walk needs two in a row. */
export class StepCounter {
  steps = 0;
  private fast: number | null = null; // smoothed signal (removes jitter)
  private base: number | null = null; // slow mean (gravity + posture)
  private variance = 1;
  private lastT: number | null = null;
  private armed = false;
  private peak = { t: 0, v: 0 };
  private lastStepT = -Infinity;
  private pending = 0; // steps of a walk that hasn't been confirmed yet (needs 2)

  constructor(private o: StepCounterOptions = defaultStepOptions) {}

  /** One sample (time in ms, magnitude in m/s²). Returns how many steps were counted just now. */
  add(tMs: number, magnitude: number): number {
    const t = tMs / 1000;
    const dt = this.lastT === null ? 0 : Math.min(0.2, Math.max(0, t - this.lastT));
    this.lastT = t;
    if (this.fast === null || this.base === null) {
      this.fast = this.base = magnitude;
      return 0;
    }
    this.fast += (magnitude - this.fast) * (1 - Math.exp(-dt / 0.05));
    this.base += (magnitude - this.base) * (1 - Math.exp(-dt / 1.2));
    const s = this.fast - this.base;
    this.variance += (s * s - this.variance) * (1 - Math.exp(-dt / 2.5));
    const threshold = Math.max(this.o.minPeak, this.o.peakToSd * Math.sqrt(this.variance));
    if (s > threshold) {
      if (!this.armed || s > this.peak.v) this.peak = { t, v: s };
      this.armed = true;
      return 0;
    }
    if (!this.armed || s > 0) return 0;
    // The bounce went back down: one peak = one step.
    this.armed = false;
    const { t: pt, v } = this.peak;
    if (v > this.o.maxPeak || pt - this.lastStepT < this.o.minIntervalS) return 0;
    const newWalk = pt - this.lastStepT > this.o.boutGapS;
    this.lastStepT = pt;
    if (newWalk) {
      this.pending = 1;
      return 0;
    }
    const counted = 1 + this.pending;
    this.pending = 0;
    this.steps += counted;
    return counted;
  }
}

// ─────────────────────────────────────────────────────────────
// Turns
// ─────────────────────────────────────────────────────────────

export interface TurnEvent {
  tMs: number; // when the turn had settled
  angleDeg: number; // + = clockwise (right), - = left
}

export interface TurnDetectorOptions {
  minTurnDeg: number; // smaller changes of direction are wiggles, not turns
  steadyRateDegS: number; // "settled" = turning slower than this...
  steadyForS: number; // ...for this long
  driftFollowS: number; // small slow changes are followed (gyro drift, holding the phone differently)
}

export const defaultTurnOptions: TurnDetectorOptions = { minTurnDeg: 45, steadyRateDegS: 30, steadyForS: 0.45, driftFollowS: 4 };

/** Detects turns from the phone's yaw (degrees clockwise, any zero). */
export class TurnDetector {
  private yaw: number | null = null; // unwrapped, smoothed
  private raw: number | null = null; // last raw value (to unwrap)
  private unwrapped = 0;
  private settled: number | null = null; // direction before the turn in progress
  private steadySince: number | null = null;
  private lastT: number | null = null;
  private lastYaw = 0;

  constructor(private o: TurnDetectorOptions = defaultTurnOptions) {}

  /** The current smoothed yaw (unwrapped). */
  get heading(): number | null {
    return this.yaw;
  }

  /** Start again from the current direction (e.g. after a scan). */
  reset(): void {
    this.settled = this.yaw;
    this.steadySince = null;
  }

  add(tMs: number, yawDeg: number): TurnEvent | null {
    const t = tMs / 1000;
    if (this.raw === null) {
      this.raw = yawDeg;
      this.unwrapped = yawDeg;
      this.yaw = this.settled = this.lastYaw = yawDeg;
      this.lastT = t;
      return null;
    }
    this.unwrapped += angleDiffDeg(this.raw, yawDeg);
    this.raw = yawDeg;
    const dt = Math.min(0.2, Math.max(1e-3, t - this.lastT!));
    this.lastT = t;
    this.yaw! += (this.unwrapped - this.yaw!) * (1 - Math.exp(-dt / 0.15));
    const rate = (this.yaw! - this.lastYaw) / dt;
    this.lastYaw = this.yaw!;
    if (Math.abs(rate) > this.o.steadyRateDegS) {
      this.steadySince = null;
      return null;
    }
    this.steadySince ??= t;
    if (t - this.steadySince < this.o.steadyForS) return null;
    const change = this.yaw! - this.settled!;
    if (Math.abs(change) >= this.o.minTurnDeg) {
      this.settled = this.yaw;
      return { tMs, angleDeg: change };
    }
    this.settled! += change * (1 - Math.exp(-dt / this.o.driftFollowS));
    return null;
  }
}

// ─────────────────────────────────────────────────────────────
// Following the route
// ─────────────────────────────────────────────────────────────

export interface RouteCorner {
  distanceM: number; // where on the route
  angleDeg: number; // + = right, - = left
}

/** The route's corners: direction changes of 30° or more on one floor (floor changes aren't corners). */
export function routeCorners(track: RouteTrack): RouteCorner[] {
  const out: RouteCorner[] = [];
  for (let i = 1; i < track.points.length - 1; i++) {
    if (track.floorIds[i - 1] !== track.floorIds[i] || track.floorIds[i] !== track.floorIds[i + 1]) continue;
    const a = track.cumulative[i] - track.cumulative[i - 1];
    const b = track.cumulative[i + 1] - track.cumulative[i];
    if (a < 1e-6 || b < 1e-6) continue;
    const angle = angleDiffDeg(track.headings[i - 1], track.headings[i]);
    if (Math.abs(angle) >= 30) out.push({ distanceM: track.cumulative[i], angleDeg: angle });
  }
  return out;
}

export interface AutoOptions {
  stepLengthM: number; // starting step length (learned as you walk)
  minStepLengthM: number;
  maxStepLengthM: number;
  snapWindowM: number; // a turn this close to a corner (or 2× the uncertainty) snaps onto it
  overshootM: number; // how far past an un-turned corner the marker may go
  missedTurnM: number; // walking this far past it → "You may have missed the turn"
  baseUncertaintyM: number; // right after a scan / corner / correction
  uncertaintyPerM: number; // grows with every meter since
  startTurnGraceM: number; // turning on the spot at the start (away from a sticker's wall) is not a wrong turn
  arriveSnapM: number; // the last corner this close to the door (turning into the room) = arrived
}

export const defaultAutoOptions: AutoOptions = {
  stepLengthM: 0.7,
  minStepLengthM: 0.4,
  maxStepLengthM: 1.0,
  snapWindowM: 6,
  overshootM: 1.5,
  missedTurnM: 8,
  baseUncertaintyM: 1,
  uncertaintyPerM: 0.08,
  startTurnGraceM: 2,
  arriveSnapM: 2,
};

export type AutoWarning = null | 'missed-turn' | 'unexpected-turn';

export interface TurnResult {
  snapped: boolean;
  corner?: RouteCorner;
}

/** Moves along a route from steps and turns. Distance in meters along the track. */
export class AutoTracker {
  distance = 0;
  stepLength: number;
  warning: AutoWarning = null;
  readonly corners: RouteCorner[];
  private nextCorner = 0; // index of the first corner not yet turned at
  private anchor = 0; // distance of the last known position (start, corner, scan, correction)
  private stepsSinceAnchor = 0;
  private learnFromNextCorner = true; // a manual correction isn't a measurement
  private overflowM = 0; // steps that didn't move the marker (held at a corner)
  private confirmedUpTo = -1; // floor changes before this distance were confirmed by a tap

  constructor(
    readonly track: RouteTrack,
    private o: AutoOptions = defaultAutoOptions,
    stepLengthM = o.stepLengthM,
  ) {
    this.stepLength = clamp(stepLengthM, o.minStepLengthM, o.maxStepLengthM);
    this.corners = routeCorners(track);
  }

  /** Halo radius: how far off the marker may be, in meters. */
  get uncertaintyM(): number {
    return this.o.baseUncertaintyM + this.o.uncertaintyPerM * (this.stepsSinceAnchor * this.stepLength);
  }

  /** How far the marker may go right now: the next un-turned corner (plus a little) or floor change. */
  private limit(): number {
    const stop = this.track.stops.find((s) => s > this.confirmedUpTo + 1e-6) ?? this.track.length;
    const corner = this.corners[this.nextCorner];
    return Math.min(stop, corner ? corner.distanceM + this.o.overshootM : Infinity, this.track.length);
  }

  /** One step was taken. Returns the new distance. */
  step(count = 1): number {
    for (let i = 0; i < count; i++) {
      this.stepsSinceAnchor++;
      const want = this.distance + this.stepLength;
      const lim = this.limit();
      if (want > lim) {
        this.overflowM += want - Math.max(lim, this.distance);
        this.distance = Math.max(this.distance, lim);
        const corner = this.corners[this.nextCorner];
        if (corner && this.overflowM > this.o.missedTurnM && this.distance >= corner.distanceM) this.warning = 'missed-turn';
      } else this.distance = want;
    }
    return this.distance;
  }

  /** A turn was detected. Snaps onto the matching corner, or warns about a possible wrong turn. */
  turn(angleDeg: number): TurnResult {
    const window = Math.max(this.o.snapWindowM, 2 * this.uncertaintyM);
    let best: { i: number; gap: number } | null = null;
    for (let i = this.nextCorner; i < this.corners.length; i++) {
      const c = this.corners[i];
      const gap = Math.abs(c.distanceM - this.distance);
      if (c.distanceM - this.distance > window) break;
      if (gap > window || Math.sign(c.angleDeg) !== Math.sign(angleDeg) || Math.abs(angleDiffDeg(c.angleDeg, angleDeg)) > 70) continue;
      if (!best || gap < best.gap) best = { i, gap };
    }
    if (!best) {
      const atStart = this.distance - this.anchor < this.o.startTurnGraceM && this.anchor === 0;
      if (!atStart && Math.abs(angleDeg) >= 60) this.warning = 'unexpected-turn';
      return { snapped: false };
    }
    const corner = this.corners[best.i];
    this.learn(corner.distanceM);
    this.distance = corner.distanceM;
    this.nextCorner = best.i + 1;
    this.resetAnchor(corner.distanceM, true);
    const end = this.track.length;
    if (this.nextCorner === this.corners.length && end - corner.distanceM <= this.o.arriveSnapM && !this.track.stops.some((s) => s > corner.distanceM)) this.distance = end;
    return { snapped: true, corner };
  }

  /** A sticker scan put you at a known distance along this route: learn the step length there. */
  scannedAt(distanceM: number): void {
    this.learn(distanceM);
    this.jumpTo(distanceM, true);
  }

  /** The visitor moved the marker by hand (drag, Next/Back, or confirmed a floor change). */
  correct(distanceM: number): void {
    this.jumpTo(distanceM, false);
  }

  private jumpTo(distanceM: number, measured: boolean): void {
    this.distance = clampDistance(this.track, distanceM);
    this.confirmedUpTo = this.distance - 1e-3; // past a floor change = it was confirmed
    this.nextCorner = this.corners.findIndex((c) => c.distanceM > this.distance + 0.5);
    if (this.nextCorner < 0) this.nextCorner = this.corners.length;
    this.resetAnchor(this.distance, measured);
  }

  private resetAnchor(at: number, measured: boolean): void {
    this.anchor = at;
    this.stepsSinceAnchor = 0;
    this.overflowM = 0;
    this.warning = null;
    this.learnFromNextCorner = measured; // a manual correction isn't a measurement
  }

  /** True distance since the last measured position ÷ steps = step length (blended, kept sensible). */
  private learn(trueDistance: number): void {
    const walked = trueDistance - this.anchor;
    if (!this.learnFromNextCorner || this.stepsSinceAnchor < 8 || walked < 4) return;
    const measured = walked / this.stepsSinceAnchor;
    if (measured < this.o.minStepLengthM * 0.8 || measured > this.o.maxStepLengthM * 1.2) return;
    this.stepLength = clamp(0.5 * this.stepLength + 0.5 * measured, this.o.minStepLengthM, this.o.maxStepLengthM);
  }

  /** The first corner not yet turned at. */
  get nextCornerIndex(): number {
    return this.nextCorner;
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

// ─────────────────────────────────────────────────────────────
// Recorded walks
// ─────────────────────────────────────────────────────────────

/**
 * A walk recorded on a phone (/dev/record): raw sensor samples plus what really happened.
 *   motion: [tMs, ax, ay, az]  acceleration including gravity, m/s²
 *   orientation: [tMs, alpha, beta, gamma]  relative device orientation, degrees
 *   marks: taps made while walking: "turn" at each corner, "sticker" passing/scanning one, "end" at the door
 *   truth.steps: steps counted by hand; truth.distanceM: the real distance, if known
 *   route: the route walked (meters, in walking order), when it was recorded from a route
 */
export interface WalkRecording {
  version: 1;
  name: string;
  device?: string;
  recordedAt?: string;
  note?: string;
  synthetic?: boolean; // made by simulateWalk(), not a real phone
  motion: Array<[number, number, number, number]>;
  orientation: Array<[number, number, number, number]>;
  marks: Array<{ tMs: number; kind: 'start' | 'turn' | 'sticker' | 'end'; note?: string }>;
  truth: { steps: number; distanceM?: number };
  route?: Array<{ x: number; y: number }>;
}

export interface ReplayResult {
  steps: number;
  stepTimes: number[];
  turns: TurnEvent[];
}

/** Runs a recording through the same step counter and turn detector the phone uses. */
export function replayWalk(rec: WalkRecording, steps: StepCounterOptions = defaultStepOptions, turns: TurnDetectorOptions = defaultTurnOptions): ReplayResult {
  const counter = new StepCounter(steps);
  const detector = new TurnDetector(turns);
  const stepTimes: number[] = [];
  const turnEvents: TurnEvent[] = [];
  // Interleave both streams by time, as they arrived on the phone.
  let i = 0;
  let j = 0;
  while (i < rec.motion.length || j < rec.orientation.length) {
    const m = rec.motion[i];
    const o = rec.orientation[j];
    if (m && (!o || m[0] <= o[0])) {
      const n = counter.add(m[0], Math.hypot(m[1], m[2], m[3]));
      for (let k = 0; k < n; k++) stepTimes.push(m[0]);
      i++;
    } else {
      const yaw = deviceYawDeg(o[1], o[2], o[3]);
      if (yaw !== null) {
        const t = detector.add(o[0], yaw);
        if (t) turnEvents.push(t);
      }
      j++;
    }
  }
  return { steps: counter.steps, stepTimes, turns: turnEvents };
}

export interface ReplayScore {
  stepErrorPct: number; // |counted − true| ÷ true × 100
  turnsMarked: number;
  turnsFound: number; // marked turns with a detected turn within 4 s after the tap (or 2 s before)
  extraTurns: number; // detected turns with no marked turn near them
}

/** Compares a replay with the taps made while walking. */
export function scoreReplay(rec: WalkRecording, r: ReplayResult): ReplayScore {
  const marked = rec.marks.filter((m) => m.kind === 'turn');
  const used = new Set<number>();
  let found = 0;
  for (const m of marked) {
    const k = r.turns.findIndex((t, idx) => !used.has(idx) && t.tMs >= m.tMs - 2000 && t.tMs <= m.tMs + 4000);
    if (k >= 0) {
      used.add(k);
      found++;
    }
  }
  return {
    stepErrorPct: rec.truth.steps ? (Math.abs(r.steps - rec.truth.steps) / rec.truth.steps) * 100 : 0,
    turnsMarked: marked.length,
    turnsFound: found,
    extraTurns: r.turns.length - used.size,
  };
}

// ─────────────────────────────────────────────────────────────
// Simulated walks (for tests and for driving the viewer in automated checks)
// ─────────────────────────────────────────────────────────────

export interface SimLeg {
  meters: number; // walk straight this far...
  turnDeg?: number; // ...then turn (+ right) on the spot, taking about a second
}

export interface SimOptions {
  stepLengthM?: number;
  cadenceHz?: number;
  seed?: number;
  rateHz?: number;
  noise?: number; // m/s² of sensor noise
  bounce?: number; // m/s² of step bounce
  driftDegPerS?: number; // gyro drift
  name?: string;
}

/** A believable phone-in-hand walk: step bounce with uneven cadence, gait sway, noise and gyro drift. */
export function simulateWalk(legs: SimLeg[], opts: SimOptions = {}): WalkRecording {
  const L = opts.stepLengthM ?? 0.72;
  const f0 = opts.cadenceHz ?? 1.85;
  const rate = opts.rateHz ?? 60;
  const noise = opts.noise ?? 0.35;
  const bounce = opts.bounce ?? 2.2;
  const drift = opts.driftDegPerS ?? 0.3;
  let seed = opts.seed ?? 1;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
  const motion: WalkRecording['motion'] = [];
  const orientation: WalkRecording['orientation'] = [];
  const marks: WalkRecording['marks'] = [];
  const dt = 1000 / rate;
  let t = 0;
  let yaw = 30; // any starting direction
  let steps = 0;
  let phase = 0;
  const emit = (walking: boolean, turnRate: number) => {
    const f = f0 * (1 + 0.06 * gauss() * 0.3);
    if (walking) phase += 2 * Math.PI * f * (dt / 1000);
    const a = walking ? bounce * Math.sin(phase) + 0.35 * bounce * Math.sin(2 * phase + 0.6) : 0;
    const g = 9.81 + a + noise * gauss();
    // Phone held in front, tilted ~40° up: gravity mostly on y/z.
    motion.push([round(t), round(0.3 * noise * gauss()), round(g * Math.sin(0.7)), round(g * Math.cos(0.7))]);
    yaw += turnRate * (dt / 1000) + drift * (dt / 1000);
    const sway = walking ? 3 * Math.sin(phase / 2) : 0; // hips sway the phone left/right every 2 steps
    const y = yaw + sway + 0.4 * gauss();
    orientation.push([round(t), round((((-y % 360) + 360) % 360)), 40, round(0.5 * gauss())]);
    t += dt;
  };
  marks.push({ tMs: 0, kind: 'start' });
  for (let i = 0; i < Math.round(rate * 1.5); i++) emit(false, 0); // standing still first
  for (const leg of legs) {
    const n = Math.round(leg.meters / L);
    const startPhase = phase;
    while ((phase - startPhase) / (2 * Math.PI) < n) emit(true, 0);
    steps += n;
    if (leg.turnDeg) {
      const ms = 900 + Math.abs(leg.turnDeg) * 2;
      const tapAt = t;
      // Turning while still stepping slowly (people rarely stop at a corner).
      for (let k = 0; k < (ms / 1000) * rate; k++) emit(false, leg.turnDeg / (ms / 1000));
      marks.push({ tMs: round(tapAt + ms / 2), kind: 'turn', note: `${leg.turnDeg > 0 ? 'right' : 'left'} ${Math.abs(leg.turnDeg)}°` });
    }
  }
  for (let i = 0; i < rate; i++) emit(false, 0);
  marks.push({ tMs: round(t), kind: 'end' });
  return {
    version: 1,
    name: opts.name ?? 'simulated walk',
    synthetic: true,
    motion,
    orientation,
    marks,
    truth: { steps, distanceM: legs.reduce((s, l) => s + l.meters, 0) },
  };
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}

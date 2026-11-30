// track.ts — the "route position model".
//
// A route becomes one continuous line (a polyline) with the distance in meters from the start
// at every corner. Anything that moves along the route (the "you are here" marker, the camera,
// the instruction card) is described by ONE number: how many meters along the route it is.
// That way the marker can only ever be ON the route line, never cutting across rooms.

import type { Floor, Point } from './schema';
import type { Route } from './route';
import type { Step, Turn } from './steps';
import { distance } from './graph';

/** A route laid out as a polyline with cumulative distances. */
export interface RouteTrack {
  floorId: string; // floor of every point (multi-floor routes come in step 5.2)
  nodeIds: string[]; // route nodes in walking order
  points: Point[]; // their positions, same order
  cumulative: number[]; // cumulative[i] = meters from the start to points[i]
  length: number; // total length in meters
  steps: Step[]; // the steps from makeSteps()
  stepEnds: number[]; // stepEnds[i] = meters from the start to the end of step i
}

/** Where something is on the track. */
export interface TrackPosition {
  x: number; // meters
  y: number; // meters
  headingDeg: number; // walking direction: degrees clockwise from the top of the drawing
  floorId: string;
  segmentIndex: number; // which piece of the polyline (points[i] → points[i+1])
}

/** Up to what the walker does next. */
export interface NextTurn {
  distanceM: number; // meters from here to the turn
  stepIndex: number; // the step that ends with this turn
  turn: Turn; // 'left' | 'right' | 'uturn'
}

const EPS = 1e-6; // tiny tolerance for floating-point comparisons

/** Builds the track. Throws if the steps don't line up with the route (they always should). */
export function buildTrack(route: Route, floor: Floor, steps: Step[]): RouteTrack {
  const nodeById = new Map(floor.nodes.map((n) => [n.id, n]));
  const points = route.nodeIds.map((id) => {
    const n = nodeById.get(id);
    if (!n) throw new Error(`Route node ${id} is not on floor ${floor.id}`);
    return { x: n.x, y: n.y };
  });

  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + distance(points[i - 1], points[i]));
  const length = cumulative[cumulative.length - 1];

  // Each step covers route nodes [start .. start + nodeIds.length - 1]; the next step starts on its last node.
  const stepEnds: number[] = [];
  let index = 0;
  for (const step of steps) {
    if (route.nodeIds[index] !== step.nodeIds[0]) throw new Error(`Step "${step.text}" doesn't start where the previous ended`);
    index += step.nodeIds.length - 1;
    if (route.nodeIds[index] !== step.endNodeId) throw new Error(`Step "${step.text}" doesn't follow the route`);
    stepEnds.push(cumulative[index]);
  }
  if (index !== route.nodeIds.length - 1) throw new Error('Steps stop before the end of the route');

  return { floorId: floor.id, nodeIds: [...route.nodeIds], points, cumulative, length, steps, stepEnds };
}

/** Keeps a distance inside the track: 0 … length. */
export function clampDistance(track: RouteTrack, d: number): number {
  return Math.min(track.length, Math.max(0, d));
}

/** Compass-style bearing from a to b: 0 = up, 90 = right, 180 = down, 270 = left. */
export function bearingDeg(a: Point, b: Point): number {
  const deg = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI; // atan2(dx, dy) measures clockwise from "up"
  return (deg + 360) % 360;
}

/** Signed smallest rotation from one angle to another, in -180 … 180 degrees. */
export function angleDiffDeg(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}

/** Moves an angle a fraction t of the way to another, the SHORT way round (350° → 10° passes 0°). */
export function lerpAngleDeg(from: number, to: number, t: number): number {
  return (from + angleDiffDeg(from, to) * t + 360) % 360;
}

/** Index of the polyline piece that contains distance d (binary search). */
function segmentAt(track: RouteTrack, d: number): number {
  const last = track.points.length - 2; // index of the final piece
  if (last < 0) return 0; // single-point route
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (track.cumulative[mid] <= d + EPS) lo = mid;
    else hi = mid - 1;
  }
  // Skip zero-length pieces so the heading always comes from a real direction.
  while (lo < last && track.cumulative[lo + 1] - track.cumulative[lo] < EPS) lo++;
  return lo;
}

/** The point (and walking direction) d meters along the route. */
export function pointAtDistance(track: RouteTrack, d: number): TrackPosition {
  const dd = clampDistance(track, d);
  if (track.points.length === 1) {
    return { ...track.points[0], headingDeg: 0, floorId: track.floorId, segmentIndex: 0 };
  }
  const i = segmentAt(track, dd);
  const a = track.points[i];
  const b = track.points[i + 1];
  const pieceLength = track.cumulative[i + 1] - track.cumulative[i];
  const t = pieceLength < EPS ? 0 : Math.min(1, Math.max(0, (dd - track.cumulative[i]) / pieceLength));
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    headingDeg: bearingDeg(a, b),
    floorId: track.floorId,
    segmentIndex: i,
  };
}

/**
 * Which step is current at distance d. Reaching the exact end of a step counts as being
 * on the NEXT step (the instruction you now need). At the very end, it's the last step.
 */
export function stepAtDistance(track: RouteTrack, d: number): number {
  const dd = clampDistance(track, d);
  for (let i = 0; i < track.stepEnds.length; i++) {
    if (dd < track.stepEnds[i] - EPS) return i;
  }
  return track.stepEnds.length - 1;
}

/** Where step i starts, in meters from the route start. */
export function stepStart(track: RouteTrack, i: number): number {
  return i <= 0 ? 0 : track.stepEnds[i - 1];
}

/** Meters from d to the end of the current step (where its turn / arrival happens). */
export function distanceToStepEnd(track: RouteTrack, d: number): number {
  const dd = clampDistance(track, d);
  return Math.max(0, track.stepEnds[stepAtDistance(track, dd)] - dd);
}

/** The next real turn (left, right or U-turn) ahead of d, or null if there are no more turns. */
export function distanceToNextTurn(track: RouteTrack, d: number): NextTurn | null {
  const dd = clampDistance(track, d);
  for (let i = stepAtDistance(track, dd); i < track.steps.length; i++) {
    const action = track.steps[i].endAction;
    if (action === 'left' || action === 'right' || action === 'uturn') {
      return { distanceM: Math.max(0, track.stepEnds[i] - dd), stepIndex: i, turn: action };
    }
  }
  return null;
}

/** The part of the route line between two distances, as points (for drawing or measuring). */
export function trackSlice(track: RouteTrack, from: number, to: number): Point[] {
  const a = clampDistance(track, Math.min(from, to));
  const b = clampDistance(track, Math.max(from, to));
  const start = pointAtDistance(track, a);
  const out: Point[] = [{ x: start.x, y: start.y }];
  for (let i = 0; i < track.points.length; i++) {
    if (track.cumulative[i] > a + EPS && track.cumulative[i] < b - EPS) out.push(track.points[i]);
  }
  const end = pointAtDistance(track, b);
  out.push({ x: end.x, y: end.y });
  return out;
}

/** The short "what's coming" line for the instruction card, e.g. "In 8 m, turn right". */
export function upcomingText(step: Step, metersLeft: number): string {
  const m = Math.round(metersLeft);
  const action =
    step.endAction === 'left'
      ? 'turn left'
      : step.endAction === 'right'
        ? 'turn right'
        : step.endAction === 'uturn'
          ? 'turn around'
          : step.endAction === 'straight'
            ? 'keep going straight'
            : 'arrive';
  if (m < 1) return action === 'arrive' ? 'Arriving now' : `Now ${action}`;
  return action === 'arrive' ? `In ${m} m, you arrive` : `In ${m} m, ${action}`;
}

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
  floorId: string; // floor where the route starts
  nodeIds: string[]; // route nodes in walking order
  points: Point[]; // their positions, same order (campus meters on a multi-floor route)
  floorIds: string[]; // floor of each point
  headings: number[]; // walking direction of each piece points[i] → points[i+1]
  cumulative: number[]; // cumulative[i] = meters from the start to points[i]
  length: number; // total length in meters
  steps: Step[]; // the steps from makeSteps()
  stepEnds: number[]; // stepEnds[i] = meters from the start to the end of step i
  stops: number[]; // where walking pauses until you confirm (the start of each floor change)
}

/** A floor change is drawn as a short piece of this length, so it can be "walked" like any step. */
export const FLOOR_CHANGE_M = 2;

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
  return buildTrackFrom(route.nodeIds, (id) => {
    const n = nodeById.get(id);
    if (!n) throw new Error(`Route node ${id} is not on floor ${floor.id}`);
    return { x: n.x, y: n.y, floorId: floor.id };
  }, steps);
}

/** Builds a track from node ids and a lookup of their positions and floors (any number of floors). */
export function buildTrackFrom(nodeIds: string[], at: (id: string) => Point & { floorId: string }, steps: Step[]): RouteTrack {
  const route = { nodeIds };
  const located = nodeIds.map(at);
  const points = located.map((p) => ({ x: p.x, y: p.y }));
  const floorIds = located.map((p) => p.floorId);

  const cumulative = [0];
  for (let i = 1; i < points.length; i++) {
    const piece = floorIds[i] === floorIds[i - 1] ? distance(points[i - 1], points[i]) : FLOOR_CHANGE_M;
    cumulative.push(cumulative[i - 1] + piece);
  }
  const length = cumulative[cumulative.length - 1];

  // Walking direction of each piece; a floor change keeps the direction you were walking in.
  const headings: number[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const real = floorIds[i] === floorIds[i + 1] && distance(points[i], points[i + 1]) > EPS;
    headings.push(real ? bearingDeg(points[i], points[i + 1]) : NaN);
  }
  for (let i = 0; i < headings.length; i++) if (Number.isNaN(headings[i]) && i > 0) headings[i] = headings[i - 1];
  for (let i = headings.length - 1; i >= 0; i--) if (Number.isNaN(headings[i])) headings[i] = i + 1 < headings.length ? headings[i + 1] : 0;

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
  const stops = steps.flatMap((s, i) => (s.change ? [i === 0 ? 0 : stepEnds[i - 1]] : []));

  return { floorId: floorIds[0], nodeIds: [...route.nodeIds], points, floorIds, headings, cumulative, length, steps, stepEnds, stops };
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
  const change = track.floorIds[i] !== track.floorIds[i + 1];
  return {
    // a floor change stays on the stairs / lift / door until it's done, then you're on the new floor
    x: change ? (t >= 1 - EPS ? b.x : a.x) : a.x + (b.x - a.x) * t,
    y: change ? (t >= 1 - EPS ? b.y : a.y) : a.y + (b.y - a.y) * t,
    headingDeg: track.headings[i],
    floorId: t >= 1 - EPS ? track.floorIds[i + 1] : track.floorIds[i],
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

/** The floor you are on at distance d. */
export function floorAtDistance(track: RouteTrack, d: number): string {
  return pointAtDistance(track, d).floorId;
}

/**
 * The parts of the route line on one floor between two distances, as separate lines (a route can
 * leave a floor and come back). Used to draw only what is on the floor being shown.
 */
export function trackPartsOnFloor(track: RouteTrack, floorId: string, from = 0, to = track.length): Point[][] {
  const a = clampDistance(track, Math.min(from, to));
  const b = clampDistance(track, Math.max(from, to));
  const parts: Point[][] = [];
  let current: Point[] | null = null;
  for (let i = 0; i < track.points.length - 1; i++) {
    const s = track.cumulative[i];
    const e = track.cumulative[i + 1];
    const onFloor = track.floorIds[i] === floorId && track.floorIds[i + 1] === floorId;
    if (!onFloor || e < a - EPS || s > b + EPS) {
      current = null;
      continue;
    }
    const piece = trackSlice(track, Math.max(s, a), Math.min(e, b));
    if (!current) {
      current = [...piece];
      parts.push(current);
    } else current.push(...piece.slice(1));
  }
  return parts.filter((p) => p.length >= 2);
}

/** The short "what's coming" line for the instruction card, e.g. "In 8 m, turn right". */
export function upcomingText(step: Step, metersLeft: number): string {
  const m = Math.round(metersLeft);
  const action = upcomingAction(step);
  if (m < 1) return action === 'arrive' ? 'Arriving now' : `Now ${action}`;
  return action === 'arrive' ? `In ${m} m, you arrive` : `In ${m} m, ${action}`;
}

/** What happens at the end of a step: "turn right", "go up to Floor 2", "arrive"… */
export function upcomingAction(step: Step): string {
  if (step.endAction === 'left') return 'turn left';
  if (step.endAction === 'right') return 'turn right';
  if (step.endAction === 'uturn') return 'turn around';
  if (step.endAction === 'arrive') return 'arrive';
  return step.change ? changeAction(step) : (reachAction(step) ?? 'keep going straight');
}

function changeAction(step: Step): string {
  const c = step.change!;
  if (c.kind === 'entrance') return c.toName === 'Outside' ? 'go outside' : `go into ${c.toName}`;
  return `go ${c.up ? 'up' : 'down'} to ${c.toName}`;
}

/** "reach the stairs" for a step that ends at stairs, an elevator or an entrance. */
function reachAction(step: Step): string | null {
  const m = /\bto the (stairs|elevator|entrance)\.$/.exec(step.text);
  return m ? `reach the ${m[1]}` : null;
}

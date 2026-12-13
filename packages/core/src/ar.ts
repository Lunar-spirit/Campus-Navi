// ar.ts — the pure maths behind the AR view (no three.js, no WebXR objects).
//
// Two frames meet here:
//   - campus meters {x, y}: x right, y up on the drawing, bearings clockwise from the top;
//   - the phone's AR space (WebXR): y up, the floor is the x/z plane, and looking straight down
//     x is to the right and −z is "up the screen".
// Seen from above, AR space is just another drawing with (x, −z) as its (x, y). So lining the two
// up is a turn plus a shift, found from one sticker: scan it, tap the floor right below it (that
// fixes the shift), then face it (that fixes the turn, because the sticker's bearing is known).
//
// Everything else the AR view needs — where you are on the route, which arrows to draw, when to
// trust the tracking, how far it drifted — is worked out here too, and tested.

import type { Floor, Point, QrRecord } from './schema';
import { distance } from './graph';
import { closestPointOnSegment } from './geometry';
import { angleDiffDeg, bearingDeg, pointAtDistance, type RouteTrack } from './track';
import { wallPieces } from './stickers';
import { decorLook, decorPolygon } from './decor';
import type { Theme } from './theme';

/** A point on the AR floor (WebXR x and z; height is kept separately). */
export interface XrFloorPoint {
  x: number;
  z: number;
}

/** How the AR space sits on the map, for one floor. */
export interface ArAlignment {
  floorId: string;
  mapOrigin: Point; // a map point…
  xrOrigin: XrFloorPoint; // …and where it is in AR space (the floor right below the sticker)
  yawDeg: number; // AR bearing = map bearing + yawDeg
  floorY: number; // AR height of the floor
  stickerId: string; // the sticker it was lined up with
}

const rad = (deg: number) => (deg * Math.PI) / 180;
const norm = (deg: number) => ((deg % 360) + 360) % 360;

/** Bearing of a direction on the AR floor, measured like a map bearing (0 = −z, 90 = +x). */
export function xrBearingDeg(v: XrFloorPoint): number {
  return norm((Math.atan2(v.x, -v.z) * 180) / Math.PI);
}

/** A unit direction on the AR floor for an AR bearing. */
export function xrDirection(bearing: number): XrFloorPoint {
  return { x: Math.sin(rad(bearing)), z: -Math.cos(rad(bearing)) };
}

/** Turns a map-style vector clockwise by `deg` (y up). */
function turn(v: Point, deg: number): Point {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: v.x * c + v.y * s, y: -v.x * s + v.y * c };
}

/** Map meters → AR floor. */
export function mapToXr(al: ArAlignment, p: Point): XrFloorPoint {
  const v = turn({ x: p.x - al.mapOrigin.x, y: p.y - al.mapOrigin.y }, al.yawDeg);
  return { x: al.xrOrigin.x + v.x, z: al.xrOrigin.z - v.y };
}

/** AR floor → map meters. */
export function xrToMap(al: ArAlignment, q: XrFloorPoint): Point {
  const v = turn({ x: q.x - al.xrOrigin.x, y: -(q.z - al.xrOrigin.z) }, -al.yawDeg);
  return { x: al.mapOrigin.x + v.x, y: al.mapOrigin.y + v.y };
}

/** A map bearing as an AR bearing. */
export function mapBearingToXr(al: ArAlignment, bearing: number): number {
  return norm(bearing + al.yawDeg);
}

/** An AR bearing as a map bearing. */
export function xrBearingToMap(al: ArAlignment, bearing: number): number {
  return norm(bearing - al.yawDeg);
}

/** three.js-style turn about the up axis (radians) for something pointing along an AR bearing. */
export function yawRadiansForXrBearing(bearing: number): number {
  // an object's −z axis points along bearing 0; turning by +θ about y swings −z towards −x
  return -rad(bearing);
}

/** What the phone saw while lining up with a sticker. */
export interface StickerSighting {
  floorTap: { x: number; y: number; z: number }; // the floor tapped right below the sticker
  cameraForward: XrFloorPoint; // where the camera looked while facing the sticker (any length)
  cameraAt?: XrFloorPoint; // where the phone was then (helps when it agrees with the forward look)
}

export const FACE_AGREE_DEG = 30; // camera→tap and the camera's look agree this well: average them
export const FACE_MIN_DISTANCE_M = 0.4; // nearer than this the camera→tap direction means nothing

/**
 * Lines AR space up with the map at a sticker. The floor below the sticker is the sticker's map
 * point; facing the sticker means the camera looks along the sticker's bearing + 180°.
 */
export function alignToSticker(sticker: Pick<QrRecord, 'shortId' | 'floorId' | 'x' | 'y' | 'bearing'>, seen: StickerSighting): ArAlignment {
  let facingXr = xrBearingDeg(seen.cameraForward);
  if (seen.cameraAt) {
    const toTap = { x: seen.floorTap.x - seen.cameraAt.x, z: seen.floorTap.z - seen.cameraAt.z };
    if (Math.hypot(toTap.x, toTap.z) >= FACE_MIN_DISTANCE_M) {
      const b = xrBearingDeg(toTap);
      const diff = angleDiffDeg(facingXr, b);
      if (Math.abs(diff) <= FACE_AGREE_DEG) facingXr = norm(facingXr + diff / 2);
    }
  }
  const facingMap = norm(sticker.bearing + 180);
  return {
    floorId: sticker.floorId,
    mapOrigin: { x: sticker.x, y: sticker.y },
    xrOrigin: { x: seen.floorTap.x, z: seen.floorTap.z },
    yawDeg: norm(facingXr - facingMap),
    floorY: seen.floorTap.y,
    stickerId: sticker.shortId,
  };
}

/** How far the old alignment had drifted, measured when lining up again at a sticker. */
export interface ArDrift {
  stickerId: string;
  positionM: number; // where the old alignment put the sticker vs where it really is
  headingDeg: number; // signed turn between the old and new alignment
}

export function alignmentDrift(old: ArAlignment, fresh: ArAlignment): ArDrift {
  // Where the old alignment thought the newly tapped floor point was, vs the sticker's real place.
  const thought = xrToMap(old, fresh.xrOrigin);
  return {
    stickerId: fresh.stickerId,
    positionM: Math.round(distance(thought, fresh.mapOrigin) * 100) / 100,
    headingDeg: Math.round(angleDiffDeg(old.yawDeg, fresh.yawDeg) * 10) / 10,
  };
}

// ─────────────────────────────────────────────────────────────
// Refining with the QR's printed size (only when the browser gives raw camera images)
// ─────────────────────────────────────────────────────────────

/** Pinhole camera numbers for one camera image, in pixels. */
export interface CameraIntrinsics {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
}

/**
 * Camera intrinsics from a WebXR projection matrix (column-major, 16 numbers) for an image of
 * width × height pixels (y down).
 */
export function intrinsicsFromProjection(m: ArrayLike<number>, width: number, height: number): CameraIntrinsics {
  return {
    fx: (m[0] * width) / 2,
    fy: (m[5] * height) / 2,
    cx: ((1 - m[8]) * width) / 2,
    cy: ((1 + m[9]) * height) / 2,
  };
}

/**
 * Where a QR code's centre is in camera space (meters; x right, y up, −z forward) from its four
 * corners in image pixels and its printed size. The phone is held upright and the sticker hangs on
 * a wall, so the code's vertical edges keep their true length on screen: the distance comes from
 * them. Null when the corners make no sense.
 */
export function qrCameraPosition(corners: ReadonlyArray<{ x: number; y: number }>, k: CameraIntrinsics, sizeMm: number): { x: number; y: number; z: number } | null {
  if (corners.length !== 4 || !(sizeMm > 0)) return null;
  // Corners come in order around the square; the two edges closer to vertical are the sides.
  const edges = [0, 1, 2, 3].map((i) => {
    const a = corners[i];
    const b = corners[(i + 1) % 4];
    return { dx: b.x - a.x, dy: b.y - a.y };
  });
  const vertical = edges.filter((e) => Math.abs(e.dy) >= Math.abs(e.dx));
  const sides = (vertical.length >= 2 ? vertical : edges).map((e) => Math.hypot(e.dx / k.fx, e.dy / k.fy));
  const angular = sides.reduce((s, v) => s + v, 0) / sides.length; // side length / depth
  if (!(angular > 1e-6)) return null;
  const depth = sizeMm / 1000 / angular;
  const u = corners.reduce((s, c) => s + c.x, 0) / 4;
  const v = corners.reduce((s, c) => s + c.y, 0) / 4;
  return { x: ((u - k.cx) / k.fx) * depth, y: (-(v - k.cy) / k.fy) * depth, z: -depth };
}

/** Applies a 4×4 column-major matrix (a WebXR transform) to a point. */
export function applyMatrix(m: ArrayLike<number>, p: { x: number; y: number; z: number }): { x: number; y: number; z: number } {
  return {
    x: m[0] * p.x + m[4] * p.y + m[8] * p.z + m[12],
    y: m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13],
    z: m[2] * p.x + m[6] * p.y + m[10] * p.z + m[14],
  };
}

/**
 * Moves an alignment so the sticker lands nearer to where the camera measured it (in AR space).
 * `weight` 0 keeps it, 1 moves it all the way. The turn is kept.
 */
export function refineWithSticker(al: ArAlignment, stickerMap: Point, measured: XrFloorPoint, weight = 0.5): ArAlignment {
  const predicted = mapToXr(al, stickerMap);
  const w = Math.min(1, Math.max(0, weight));
  return { ...al, xrOrigin: { x: al.xrOrigin.x + (measured.x - predicted.x) * w, z: al.xrOrigin.z + (measured.z - predicted.z) * w } };
}

// ─────────────────────────────────────────────────────────────
// Where you are on the route
// ─────────────────────────────────────────────────────────────

export interface ArFollowOptions {
  backM: number; // how far back along the route a position may be matched
  aheadM: number; // …and how far ahead (stops a parallel corridor further on from being picked)
  offRouteM: number; // further than this from the route line = probably off the route
  offRouteAfterS: number; // …for this long
}

/** Closer than this to a floor change counts as being there. */
export const STOP_REACH_M = 0.5;

export const defaultArFollowOptions: ArFollowOptions = { backM: 6, aheadM: 12, offRouteM: 3, offRouteAfterS: 3 };

/** The route point nearest to a map position on one floor, searched around a distance. */
export function projectOntoTrack(track: RouteTrack, p: Point, floorId: string, nearM: number, backM: number, aheadM: number): { distance: number; offM: number } | null {
  const from = nearM - backM;
  let to = nearM + aheadM;
  // Never past a floor change you haven't confirmed.
  for (const s of track.stops) if (s >= nearM - 1e-6 && s < to) to = s;
  let best: { distance: number; offM: number } | null = null;
  for (let i = 0; i < track.points.length - 1; i++) {
    if (track.floorIds[i] !== floorId || track.floorIds[i + 1] !== floorId) continue;
    const s = track.cumulative[i];
    const e = track.cumulative[i + 1];
    if (e < from || s > to || e - s < 1e-9) continue;
    const c = closestPointOnSegment(p, track.points[i], track.points[i + 1]);
    const d = Math.min(to, Math.max(from, s + distance(track.points[i], c.point)));
    const at = pointAtDistance(track, d);
    const off = distance(p, at);
    if (!best || off < best.offM - 1e-9) best = { distance: d, offM: off };
  }
  if (best) best.distance = Math.max(0, Math.min(track.length, best.distance));
  return best;
}

export interface ArFollowResult {
  distance: number;
  offM: number; // how far you are from the route line
  offRoute: boolean;
  atStop: boolean; // standing at a floor change: pause and confirm (and line up again) there
}

/**
 * Follows the AR position along the route: the route point nearest to where the phone is, never
 * jumping to a far part of the route and never past an unconfirmed floor change.
 */
export class ArFollower {
  distance: number;
  private offSince: number | null = null;
  constructor(
    readonly track: RouteTrack,
    startDistance: number,
    readonly options: ArFollowOptions = defaultArFollowOptions,
  ) {
    this.distance = startDistance;
  }

  /** A confirmed floor change (or a correction by hand): carry on from here. */
  setDistance(d: number): void {
    this.distance = Math.max(0, Math.min(this.track.length, d));
    this.offSince = null;
  }

  update(timeS: number, p: Point, floorId: string): ArFollowResult {
    const hit = projectOntoTrack(this.track, p, floorId, this.distance, this.options.backM, this.options.aheadM);
    if (hit) {
      // Within reach of a floor change ahead: you are at the stairs (lift, entrance).
      const stop = this.track.stops.find((st) => st >= this.distance - 1e-6 && hit.distance >= st - STOP_REACH_M && hit.distance <= st + 1e-6);
      this.distance = stop ?? hit.distance;
    }
    const offM = hit ? hit.offM : Infinity;
    if (offM > this.options.offRouteM) this.offSince ??= timeS;
    else this.offSince = null;
    return {
      distance: this.distance,
      offM,
      offRoute: this.offSince !== null && timeS - this.offSince >= this.options.offRouteAfterS,
      atStop: this.track.stops.some((s) => Math.abs(s - this.distance) < 1e-6),
    };
  }
}

// ─────────────────────────────────────────────────────────────
// Trusting the tracking
// ─────────────────────────────────────────────────────────────

export interface ArTrackingOptions {
  jumpM: number; // the phone "moved" further than this in one frame: tracking re-found itself
  maxSpeedMps: number; // nobody walks faster than this
  settleS: number; // after a problem, positions must be steady this long before arrows return
}

export const defaultArTrackingOptions: ArTrackingOptions = { jumpM: 1, maxSpeedMps: 4, settleS: 0.6 };

/** Says whether the AR position can be trusted right now (arrows are hidden while it can't). */
export class ArTrackingGate {
  good = false;
  private last: { t: number; p: XrFloorPoint } | null = null;
  private steadySince: number | null = null;
  constructor(readonly options: ArTrackingOptions = defaultArTrackingOptions) {}

  /** One frame: the phone's floor position (null = no pose), and whether the browser only guessed it. */
  update(timeS: number, p: XrFloorPoint | null, emulated: boolean): boolean {
    if (!p || emulated) return this.fail(timeS, p);
    if (this.last) {
      const dt = Math.max(1e-3, timeS - this.last.t);
      const moved = Math.hypot(p.x - this.last.p.x, p.z - this.last.p.z);
      if (moved > this.options.jumpM && moved / dt > this.options.maxSpeedMps) return this.fail(timeS, p);
    }
    this.last = { t: timeS, p };
    this.steadySince ??= timeS;
    this.good = timeS - this.steadySince >= this.options.settleS;
    return this.good;
  }

  private fail(timeS: number, p: XrFloorPoint | null): boolean {
    this.good = false;
    this.steadySince = null;
    this.last = p ? { t: timeS, p } : null;
    return false;
  }
}

// ─────────────────────────────────────────────────────────────
// What to draw on the floor
// ─────────────────────────────────────────────────────────────

export interface ArArrow {
  x: number;
  y: number;
  headingDeg: number; // map bearing the arrow points along
  fade: number; // 1 = full strength, towards 0 at the end of the look-ahead
}

export interface ArTurnMarker {
  x: number;
  y: number;
  turn: 'left' | 'right' | 'uturn';
  headingDeg: number; // map bearing of the way to go after the turn
}

export interface ArSceneItems {
  arrows: ArArrow[];
  turns: ArTurnMarker[];
  destination: Point | null; // the end of the route, when it's within the look-ahead on this floor
  stop: Point | null; // a floor change within the look-ahead (stairs, lift, entrance)
  untilM: number; // the arrows run up to here (meters along the route)
}

export interface ArSceneOptions {
  aheadM: number; // draw this far ahead (15–20 m)
  spacingM: number; // one arrow every…
  startGapM: number; // no arrow right under your feet
  fadeShare: number; // the last share of the look-ahead fades out
}

/**
 * Floor arrows, turn markers, the destination pin and the next floor change for the stretch of
 * route ahead of `d` on one floor. Arrows sit at fixed distances along the route (multiples of the
 * spacing) so they stay put on the floor as you walk past them.
 */
export function arSceneItems(track: RouteTrack, d: number, floorId: string, o: ArSceneOptions): ArSceneItems {
  let until = Math.min(track.length, d + o.aheadM);
  let stop: Point | null = null;
  for (const s of track.stops) {
    if (s >= d - 1e-6 && s <= until) {
      until = s;
      const at = pointAtDistance(track, s);
      if (at.floorId === floorId) stop = { x: at.x, y: at.y };
      break;
    }
  }
  const span = Math.max(1e-6, until - d);
  const arrows: ArArrow[] = [];
  const spacing = Math.max(0.2, o.spacingM);
  for (let k = Math.ceil((d + o.startGapM) / spacing); k * spacing <= until - 0.3; k++) {
    const m = k * spacing;
    const at = pointAtDistance(track, m);
    if (at.floorId !== floorId) continue;
    const left = (until - m) / span; // 1 near you, 0 at the end
    const fade = o.fadeShare > 0 && until < track.length ? Math.min(1, left / o.fadeShare) : 1;
    arrows.push({ x: at.x, y: at.y, headingDeg: at.headingDeg, fade: Math.max(0, fade) });
  }
  const turns: ArTurnMarker[] = [];
  track.steps.forEach((step, i) => {
    const end = track.stepEnds[i];
    if (end <= d + 0.3 || end > until + 1e-6) return;
    if (step.endAction !== 'left' && step.endAction !== 'right' && step.endAction !== 'uturn') return;
    const at = pointAtDistance(track, end); // the piece after the corner
    if (at.floorId !== floorId) return;
    turns.push({ x: at.x, y: at.y, turn: step.endAction, headingDeg: at.headingDeg });
  });
  const endAt = pointAtDistance(track, track.length);
  const destination = track.length <= until + 1e-6 && endAt.floorId === floorId ? { x: endAt.x, y: endAt.y } : null;
  return { arrows, turns, destination, stop, untilM: until };
}

/** One wall piece as a box for hiding arrows behind it: centre, length and map bearing along it. */
export interface ArWallBox {
  x: number;
  y: number;
  lengthM: number;
  bearingDeg: number;
  heightM?: number; // missing = the theme's wall height
}

/**
 * The sides of every "solid" decoration block (pillars, stages...) as boxes, so arrows hide behind
 * them like behind walls. A flat solid block (a pond) hides nothing: you see across it.
 */
export function arDecorBoxes(floor: Floor, theme: Theme): ArWallBox[] {
  return floor.decor
    .filter((d) => d.solid && decorLook(theme, d).heightM > 0)
    .flatMap((d) => {
      const { heightM } = decorLook(theme, d);
      const ring = decorPolygon(d.shape, 12);
      return ring
        .map((a, i) => [a, ring[(i + 1) % ring.length]] as const)
        .filter(([a, b]) => distance(a, b) > 0.01)
        .map(([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, lengthM: distance(a, b), bearingDeg: bearingDeg(a, b), heightM }));
    });
}

/** Every solid wall piece of a floor (door gaps left open), as boxes. */
export function arWallBoxes(floor: Floor): ArWallBox[] {
  return wallPieces(floor)
    .filter(([a, b]) => distance(a, b) > 0.01)
    .map(([a, b]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, lengthM: distance(a, b), bearingDeg: bearingDeg(a, b) }));
}

/** The sticker on a floor nearest to a map point, if one is within reach. */
export function nearestSticker(floor: Floor, p: Point, withinM: number): QrRecord | null {
  let best: QrRecord | null = null;
  for (const q of floor.qrRecords) if (distance(q, p) <= withinM && (!best || distance(q, p) < distance(best, p))) best = q;
  return best;
}

// ─────────────────────────────────────────────────────────────
// Survey: real positions walked with the phone, for the Studio
// ─────────────────────────────────────────────────────────────

export interface SurveyPoint {
  x: number; // meters (campus meters while walking; the floor's own meters, as in the Studio, in a SurveyFile)
  y: number;
  label: string;
  t: number; // ms since the survey started
}

export interface SurveyFile {
  kind: 'campus-nav-survey';
  version: 1;
  campusId: string;
  floorId: string;
  stickerId: string; // what the AR space was lined up with
  points: SurveyPoint[]; // marked spots (corners, doors, stickers…)
  trace: Array<{ x: number; y: number }>; // the path walked, one point per meter or so (floor meters)
  drift: ArDrift[]; // measured when lining up again at stickers
}

/** Adds a point to a walked trace when it's at least `stepM` from the last one. */
export function extendTrace(trace: Array<{ x: number; y: number }>, p: Point, stepM = 1): Array<{ x: number; y: number }> {
  const last = trace[trace.length - 1];
  if (last && distance(last, p) < stepM) return trace;
  return [...trace, { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 }];
}

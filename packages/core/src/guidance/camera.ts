// camera.ts — the Camera guide's drawing maths: where the route on the floor ahead appears in the
// phone's camera picture, given where the phone is (a point on the route), which way it faces (map
// heading from the gyroscope) and how it is tilted. Pure pinhole projection; nothing here knows
// about the screen beyond its size in pixels.
//
// World frame: map meters x (right) and y (up the drawing), plus height z above the floor.
// Camera: looks along `headingDeg` (map bearing), tilted down by `pitchDeg`, turned about its own axis
// by `rollDeg` (clockwise as the person holding it sees it).
import type { Point } from '../schema';
import { arSceneItems, type ArSceneItems } from '../ar';
import { angleDiffDeg, bearingDeg, pointAtDistance, type RouteTrack } from '../track';

const RAD = Math.PI / 180;

export interface CameraPose {
  x: number; // map meters
  y: number;
  heightM: number; // camera height above the floor
  headingDeg: number; // map bearing the camera looks along
  pitchDeg: number; // 0 = level, 90 = straight down
  rollDeg?: number; // clockwise turn about the view direction
}

/** Pixels: focal lengths and the picture centre (y down). */
export interface ScreenCamera {
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  width: number;
  height: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

/** A phone held at chest height while looking at the screen. */
export const DEFAULT_CAMERA_HEIGHT_M = 1.35;
/** A phone's main camera sees about this much along the long side of its picture. */
export const DEFAULT_LONG_SIDE_FOV_DEG = 64;
/** Nothing closer than this to the camera is drawn (it would blow up to the whole screen). */
export const NEAR_M = 0.35;

/** A camera for a screen of width × height pixels whose longer side spans `longFovDeg`. */
export function screenCamera(width: number, height: number, longFovDeg = DEFAULT_LONG_SIDE_FOV_DEG): ScreenCamera {
  const f = Math.max(width, height) / 2 / Math.tan((longFovDeg * RAD) / 2);
  return { fx: f, fy: f, cx: width / 2, cy: height / 2, width, height };
}

/**
 * The camera for a video of videoW × videoH shown with object-fit: cover in a box of width × height:
 * the picture is scaled to fill the box and cropped evenly on both sides.
 */
export function coverCamera(videoW: number, videoH: number, width: number, height: number, longFovDeg = DEFAULT_LONG_SIDE_FOV_DEG): ScreenCamera {
  const v = screenCamera(videoW, videoH, longFovDeg);
  const s = Math.max(width / videoW, height / videoH);
  return { fx: v.fx * s, fy: v.fy * s, cx: width / 2, cy: height / 2, width, height };
}

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The camera's right, up and forward directions in the world. */
export function cameraAxes(pose: Pick<CameraPose, 'headingDeg' | 'pitchDeg' | 'rollDeg'>): { right: V3; up: V3; forward: V3 } {
  const h = pose.headingDeg * RAD;
  const p = pose.pitchDeg * RAD;
  const forward: V3 = [Math.sin(h) * Math.cos(p), Math.cos(h) * Math.cos(p), -Math.sin(p)];
  const right0: V3 = [Math.cos(h), -Math.sin(h), 0];
  const up0 = cross(right0, forward);
  const r = (pose.rollDeg ?? 0) * RAD;
  const right: V3 = [0, 1, 2].map((i) => right0[i] * Math.cos(r) - up0[i] * Math.sin(r)) as V3;
  const up: V3 = [0, 1, 2].map((i) => up0[i] * Math.cos(r) + right0[i] * Math.sin(r)) as V3;
  return { right, up, forward };
}

/** A world point (map x, y, height z) in camera terms: right, up and depth in meters. */
export function toCamera(pose: CameraPose, p: { x: number; y: number; z?: number }): V3 {
  const { right, up, forward } = cameraAxes(pose);
  const d: V3 = [p.x - pose.x, p.y - pose.y, (p.z ?? 0) - pose.heightM];
  return [dot(d, right), dot(d, up), dot(d, forward)];
}

/** Where a world point appears on screen, or null when it is behind the camera (closer than NEAR_M). */
export function projectPoint(pose: CameraPose, cam: ScreenCamera, p: { x: number; y: number; z?: number }): ScreenPoint | null {
  const [xc, yc, zc] = toCamera(pose, p);
  if (zc < NEAR_M) return null;
  return { x: cam.cx + (cam.fx * xc) / zc, y: cam.cy - (cam.fy * yc) / zc };
}

/** Screen position of the vanishing point of a level direction (map bearing), or null when behind. */
export function vanishingPoint(pose: CameraPose, cam: ScreenCamera, bearing: number): ScreenPoint | null {
  const { right, up, forward } = cameraAxes(pose);
  const d: V3 = [Math.sin(bearing * RAD), Math.cos(bearing * RAD), 0];
  const zc = dot(d, forward);
  if (zc <= 1e-6) return null;
  return { x: cam.cx + (cam.fx * dot(d, right)) / zc, y: cam.cy - (cam.fy * dot(d, up)) / zc };
}

// ─────────────────────────────────────────────────────────────
// What the Camera guide draws
// ─────────────────────────────────────────────────────────────

export interface GuideStyle {
  aheadM: number;
  pathWidthM: number;
  arrowSizeM: number;
  arrowSpacingM: number;
}

export interface GuideArrow {
  points: ScreenPoint[]; // a chevron, flat on the floor, corner by corner
  fade: number; // 1 near, towards 0 far away
  depthM: number;
}

export interface GuideFrame {
  bands: ScreenPoint[][]; // the soft path on the floor, as outlines (split where it leaves the view)
  arrows: GuideArrow[];
  turns: Array<GuideArrow & { turn: 'left' | 'right' | 'uturn' }>;
  destination: { at: ScreenPoint; radiusPx: number } | null;
  stop: { at: ScreenPoint; radiusPx: number } | null; // stairs, lift or entrance ahead
  /** The route ahead is outside the picture: turn this way to see it. */
  hint: 'left' | 'right' | 'behind' | null;
  /** Signed degrees between the way the phone looks and the way to walk (0 = straight ahead). */
  offDeg: number;
}

const SAMPLE_M = 0.5;

/** A chevron flat on the floor, centred at `at`, pointing along `headingDeg`. */
export function chevronOnFloor(at: Point, headingDeg: number, sizeM: number): Point[] {
  const h = headingDeg * RAD;
  const f = { x: Math.sin(h), y: Math.cos(h) };
  const r = { x: Math.cos(h), y: -Math.sin(h) };
  const L = sizeM / 2;
  const W = sizeM * 0.45;
  const T = sizeM * 0.28; // thickness of the chevron's arms
  const pt = (along: number, side: number) => ({ x: at.x + f.x * along + r.x * side, y: at.y + f.y * along + r.y * side });
  return [pt(L, 0), pt(-L + T, W), pt(-L, W - T * 0.6), pt(L - T * 1.4, 0), pt(-L, -W + T * 0.6), pt(-L + T, -W)];
}

function projectAll(pose: CameraPose, cam: ScreenCamera, pts: Point[]): ScreenPoint[] | null {
  const out: ScreenPoint[] = [];
  for (const p of pts) {
    const s = projectPoint(pose, cam, p);
    if (!s) return null;
    out.push(s);
  }
  return out;
}

/**
 * The route ahead of `d` on this floor in the camera picture: a band along the floor, arrows on it, the
 * marker at the next corner, the destination or the next floor change, and a hint when the route is
 * outside the picture. Positions on the route come from the same look-ahead as AR (arSceneItems).
 */
export function cameraGuideFrame(track: RouteTrack, d: number, floorId: string, pose: CameraPose, cam: ScreenCamera, style: GuideStyle): GuideFrame {
  const items: ArSceneItems = arSceneItems(track, d, floorId, { aheadM: style.aheadM, spacingM: style.arrowSpacingM, startGapM: 1, fadeShare: 0.35 });

  // The band: sample the route every half meter, offset to both sides, keep the stretches in view.
  const bands: ScreenPoint[][] = [];
  let left: ScreenPoint[] = [];
  let right: ScreenPoint[] = [];
  const flush = () => {
    if (left.length >= 2) bands.push([...left, ...right.reverse()]);
    left = [];
    right = [];
  };
  const half = style.pathWidthM / 2;
  const samples: number[] = [];
  for (let m = d; m < items.untilM - 1e-6; m += SAMPLE_M) samples.push(m);
  samples.push(items.untilM);
  for (const m of samples) {
    const at = pointAtDistance(track, m);
    if (at.floorId !== floorId) {
      flush();
      continue;
    }
    const h = at.headingDeg * RAD;
    const r = { x: Math.cos(h) * half, y: -Math.sin(h) * half };
    const a = projectPoint(pose, cam, { x: at.x - r.x, y: at.y - r.y });
    const b = projectPoint(pose, cam, { x: at.x + r.x, y: at.y + r.y });
    if (a && b) {
      left.push(a);
      right.push(b);
    } else flush();
  }
  flush();

  const arrows: GuideArrow[] = [];
  for (const a of items.arrows) {
    const pts = projectAll(pose, cam, chevronOnFloor(a, a.headingDeg, style.arrowSizeM));
    if (pts) arrows.push({ points: pts, fade: a.fade, depthM: toCamera(pose, a)[2] });
  }
  const turns: GuideFrame['turns'] = [];
  for (const t of items.turns) {
    const pts = projectAll(pose, cam, chevronOnFloor(t, t.headingDeg, style.arrowSizeM * 1.6));
    if (pts) turns.push({ points: pts, fade: 1, depthM: toCamera(pose, t)[2], turn: t.turn });
  }
  const ring = (p: Point | null) => {
    if (!p) return null;
    const at = projectPoint(pose, cam, p);
    if (!at) return null;
    const depth = toCamera(pose, p)[2];
    return { at, radiusPx: Math.max(6, (cam.fx * 0.5) / depth) };
  };

  // Which way to look: towards the route a few meters ahead (or its end).
  const ahead = pointAtDistance(track, Math.min(items.untilM, d + 4));
  const here = pointAtDistance(track, d);
  const aim = Math.hypot(ahead.x - pose.x, ahead.y - pose.y) > 0.5 ? bearingDeg(pose, ahead) : here.headingDeg;
  const offDeg = angleDiffDeg(pose.headingDeg, aim);
  const halfFov = (Math.atan(cam.width / 2 / cam.fx) / RAD) * 0.9;
  const hint = Math.abs(offDeg) > 135 ? 'behind' : offDeg > halfFov ? 'right' : offDeg < -halfFov ? 'left' : null;

  return { bands, arrows, turns, destination: ring(items.destination), stop: ring(items.stop), hint, offDeg };
}

// ─────────────────────────────────────────────────────────────
// Phone angles
// ─────────────────────────────────────────────────────────────

/**
 * The back camera's tilt (down from level) and roll (clockwise) from DeviceOrientation beta and gamma
 * (degrees). Upright in portrait: tilt 0. Flat on a table: tilt 90.
 */
export function phoneCameraAngles(beta: number, gamma: number): { pitchDeg: number; rollDeg: number } {
  const b = beta * RAD;
  const g = gamma * RAD;
  // Device axes in a world frame with alpha = 0 (only the tilt matters here): R = Rx(beta)·Ry(gamma).
  const back: V3 = [-Math.sin(g), Math.sin(b) * Math.cos(g), -Math.cos(b) * Math.cos(g)]; // −z of the device
  const top: V3 = [0, Math.cos(b), Math.sin(b)]; // +y of the device
  const pitchDeg = Math.asin(Math.max(-1, Math.min(1, -back[2]))) / RAD;
  // Roll: where the phone's top points, against "up" as seen along the camera's view.
  const len = Math.hypot(back[0], back[1]);
  if (len < 1e-6) return { pitchDeg, rollDeg: 0 };
  const right0: V3 = [back[1] / len, -back[0] / len, 0];
  const up0 = cross(right0, back);
  const rollDeg = Math.atan2(dot(top, right0), dot(top, up0)) / RAD;
  return { pitchDeg, rollDeg };
}

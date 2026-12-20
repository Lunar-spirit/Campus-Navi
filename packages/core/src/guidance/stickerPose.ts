// stickerPose.ts — where the camera is, worked out from one sticker in the picture. The sticker's four
// code corners, its printed size and the camera's focal length give the code's full pose relative to
// the camera (a plane homography, like any flat square marker). The sticker's place on the map, its
// height and the way it faces then turn that into the camera's map position, height, heading and tilt.
//
// Camera frame (as image libraries use it): x right, y down, z forward, meters. Corners in image pixels
// (y down), in the order the QR readers give them: top-left, top-right, bottom-right, bottom-left.
import type { Point, QrRecord } from '../schema';
import type { CameraIntrinsics } from '../ar';
import { mapToXr, xrBearingDeg, type ArAlignment, type XrFloorPoint } from '../ar';
import { angleDiffDeg } from '../track';

const RAD = Math.PI / 180;
const norm = (deg: number) => ((deg % 360) + 360) % 360;

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scale = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const unit = (a: V3): V3 => scale(a, 1 / Math.hypot(...a));

/** The code relative to the camera: R turns sticker directions into camera ones, t is the code's centre. */
export interface StickerPose {
  /** Columns: the sticker's right, up and out-of-the-wall directions, in camera terms. */
  right: V3;
  up: V3;
  out: V3;
  t: V3; // the code's centre in camera meters (x right, y down, z forward)
  distanceM: number;
  sidePx: number; // average side length in the picture (a quality hint: bigger = better)
}

/** Solves an n×n linear system (Gaussian elimination with pivoting). Null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/**
 * The code's pose from its corners (image pixels: top-left, top-right, bottom-right, bottom-left), the
 * camera's intrinsics and the printed size. Null when the corners make no sense.
 */
export function stickerPoseFromCorners(corners: ReadonlyArray<{ x: number; y: number }>, k: CameraIntrinsics, sizeMm: number): StickerPose | null {
  if (corners.length !== 4 || !(sizeMm > 0)) return null;
  const a = sizeMm / 2000; // half the side, meters
  // Sticker plane: X right, Y up (as you face it).
  const model = [
    [-a, a],
    [a, a],
    [a, -a],
    [-a, -a],
  ];
  const img = corners.map((c) => [(c.x - k.cx) / k.fx, (c.y - k.cy) / k.fy]);
  // Homography with h33 = 1: u = (h11 X + h12 Y + h13) / (h31 X + h32 Y + 1), same for v.
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const [X, Y] = model[i];
    const [u, v] = img[i];
    A.push([X, Y, 1, 0, 0, 0, -u * X, -u * Y]);
    b.push(u);
    A.push([0, 0, 0, X, Y, 1, -v * X, -v * Y]);
    b.push(v);
  }
  const h = solve(A, b);
  if (!h) return null;
  const h1: V3 = [h[0], h[3], h[6]];
  const h2: V3 = [h[1], h[4], h[7]];
  const h3: V3 = [h[2], h[5], 1];
  let lambda = 2 / (Math.hypot(...h1) + Math.hypot(...h2));
  if (h3[2] * lambda < 0) lambda = -lambda; // the code is in front of the camera
  const r1 = unit(scale(h1, lambda));
  const r2raw = scale(h2, lambda);
  const r2 = unit(sub(r2raw, scale(r1, dot(r1, r2raw))));
  const r3 = cross(r1, r2);
  const t = scale(h3, lambda);
  if (!(t[2] > 0)) return null;
  const sides = [0, 1, 2, 3].map((i) => Math.hypot(corners[(i + 1) % 4].x - corners[i].x, corners[(i + 1) % 4].y - corners[i].y));
  return { right: r1, up: r2, out: r3, t, distanceM: Math.hypot(...t), sidePx: sides.reduce((s, v) => s + v, 0) / 4 };
}

/** Where the camera is on the map, worked out from a sticker it sees. */
export interface CameraFix {
  x: number;
  y: number;
  heightM: number;
  headingDeg: number; // map bearing the camera looks along
  pitchDeg: number; // down from level
  distanceM: number; // from the sticker
  floorId: string;
  stickerId: string;
}

/** The camera's map pose from the sticker's pose in the picture and the sticker's record. */
export function cameraFixFromSticker(sticker: Pick<QrRecord, 'shortId' | 'floorId' | 'x' | 'y' | 'heightM' | 'bearing'>, pose: StickerPose): CameraFix {
  // Camera centre and view direction in sticker terms (right, up, out).
  const toSticker = (v: V3): V3 => [dot(v, pose.right), dot(v, pose.up), dot(v, pose.out)];
  const c = scale(toSticker(pose.t), -1);
  const f = toSticker([0, 0, 1]);
  const b = sticker.bearing * RAD;
  const rightMap = { x: -Math.cos(b), y: Math.sin(b) }; // the sticker's right as you face it: bearing + 270
  const outMap = { x: Math.sin(b), y: Math.cos(b) }; // the way it faces
  const along = (v: V3) => ({ x: v[0] * rightMap.x + v[2] * outMap.x, y: v[0] * rightMap.y + v[2] * outMap.y });
  const p = along(c);
  const look = along(f);
  return {
    x: sticker.x + p.x,
    y: sticker.y + p.y,
    heightM: sticker.heightM + c[1],
    headingDeg: norm(Math.atan2(look.x, look.y) / RAD),
    pitchDeg: Math.asin(Math.max(-1, Math.min(1, -f[1]))) / RAD,
    distanceM: pose.distanceM,
    floorId: sticker.floorId,
    stickerId: sticker.shortId,
  };
}

/** A sticker fix is trusted only when the code is big enough in the picture and not seen too edge-on. */
export const FIX_LIMITS = { minSidePx: 20, maxDistanceM: 6, maxViewAngleDeg: 65 };

export function fixQuality(pose: StickerPose): { ok: boolean; viewAngleDeg: number } {
  // Angle between the line of sight and the sticker's face direction.
  const los = unit(scale(pose.t, -1)); // from the code to the camera
  const viewAngleDeg = Math.acos(Math.max(-1, Math.min(1, dot(los, pose.out)))) / RAD;
  const ok = pose.sidePx >= FIX_LIMITS.minSidePx && pose.distanceM <= FIX_LIMITS.maxDistanceM && viewAngleDeg <= FIX_LIMITS.maxViewAngleDeg;
  return { ok, viewAngleDeg };
}

// ─────────────────────────────────────────────────────────────
// AR: a sticker the camera reads lines the AR space up again
// ─────────────────────────────────────────────────────────────

/** A sticker seen in AR space: the floor right below its centre, and the AR bearing it faces. */
export interface XrStickerSighting {
  floor: XrFloorPoint;
  bearingXr: number;
}

/**
 * The sticker in AR space from its pose in the camera image and the camera's AR transform (WebXR
 * column-major matrix; camera looks along −z, y up).
 */
export function stickerInXr(pose: StickerPose, cameraMatrix: ArrayLike<number>): XrStickerSighting {
  const m = cameraMatrix;
  const gl = (v: V3): V3 => [v[0], -v[1], -v[2]]; // camera (y down, z forward) → WebXR camera (y up, −z forward)
  const apply = (v: V3, w: 0 | 1): V3 => [m[0] * v[0] + m[4] * v[1] + m[8] * v[2] + m[12] * w, m[1] * v[0] + m[5] * v[1] + m[9] * v[2] + m[13] * w, m[2] * v[0] + m[6] * v[1] + m[10] * v[2] + m[14] * w];
  const centre = apply(gl(pose.t), 1);
  const out = apply(gl(pose.out), 0);
  return { floor: { x: centre[0], z: centre[2] }, bearingXr: xrBearingDeg({ x: out[0], z: out[2] }) };
}

export interface ReanchorResult {
  alignment: ArAlignment;
  positionM: number; // how far the old line-up had the sticker from where the camera saw it
  headingDeg: number; // signed turn applied
  accepted: boolean; // false: too far off to be the same sticker / a misread (alignment unchanged)
}

/**
 * Lines AR up again with a sticker the camera reads: moves (and turns, when the view is good) the
 * alignment so the sticker lands where it was seen, by `weight` of the way (1 = all the way).
 */
export function reanchorFromSticker(al: ArAlignment, sticker: Pick<QrRecord, 'shortId' | 'x' | 'y' | 'bearing'>, seen: XrStickerSighting, weight = 0.8, turnWeight = 0.6, maxOffM = 5, maxTurnDeg = 40): ReanchorResult {
  const predicted = mapToXr(al, sticker);
  const positionM = Math.hypot(seen.floor.x - predicted.x, seen.floor.z - predicted.z);
  const measuredYaw = norm(seen.bearingXr - sticker.bearing);
  const turn = angleDiffDeg(al.yawDeg, measuredYaw);
  if (positionM > maxOffM || Math.abs(turn) > maxTurnDeg) return { alignment: al, positionM, headingDeg: turn, accepted: false };
  const w = Math.min(1, Math.max(0, weight));
  const yawDeg = norm(al.yawDeg + turn * Math.min(1, Math.max(0, turnWeight)));
  // The sticker's spot in AR after the move: part of the way from predicted to seen.
  const target = { x: predicted.x + (seen.floor.x - predicted.x) * w, z: predicted.z + (seen.floor.z - predicted.z) * w };
  const fresh: ArAlignment = { ...al, mapOrigin: { x: sticker.x, y: sticker.y } as Point, xrOrigin: target, yawDeg, stickerId: sticker.shortId };
  return { alignment: fresh, positionM: Math.round(positionM * 100) / 100, headingDeg: Math.round(turn * 10) / 10, accepted: true };
}

// gps.ts — links the campus drawing to real GPS positions with 3 control points (spots you can
// find on both the drawing and a phone's map). Only used outdoors: GPS is far too rough indoors.
//
// Latitude/longitude are turned into meters east/north of the first point (fine over a campus),
// then a 2D "affine" transform (turn, scale, shift, slight shear) maps those meters to the drawing.

import type { GpsControlPoint, Point } from './schema';

const EARTH_RADIUS_M = 6371008.8;
const RAD = Math.PI / 180;

export interface GpsLink {
  toMap(lat: number, lng: number): Point; // GPS → campus meters
  toGps(p: Point): { lat: number; lng: number }; // campus meters → GPS
  /** How many drawing meters one real meter becomes (≈ 1 when the drawing is to scale). */
  scale: number;
  /** Map bearing of true north (degrees clockwise from the top of the drawing). */
  northDeg: number;
  /** Largest mismatch between the 3 points' shapes on the drawing and on the ground, in meters. */
  shapeErrorM: number;
}

/** Builds the link, or explains why it can't (points in a line, too close together). */
export function gpsLink(points: GpsControlPoint[]): { ok: true; link: GpsLink } | { ok: false; error: string } {
  if (points.length !== 3) return { ok: false, error: 'Use exactly 3 points.' };
  const [p0] = points;
  const cosLat = Math.cos(p0.lat * RAD);
  const enu = (lat: number, lng: number) => ({ e: (lng - p0.lng) * RAD * EARTH_RADIUS_M * cosLat, n: (lat - p0.lat) * RAD * EARTH_RADIUS_M });
  const ground = points.map((p) => enu(p.lat, p.lng));

  // Solve x = a·e + b·n + c and y = d·e + f·n + g from the three points (Cramer's rule).
  const det3 = (m: number[][]) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const M = ground.map((g) => [g.e, g.n, 1]);
  const D = det3(M);
  const areaGround = Math.abs(D) / 2; // triangle area in m²
  if (areaGround < 25) return { ok: false, error: 'The 3 points are almost in a line or too close together. Pick spots far apart, like three corners of the campus.' };
  const solve = (rhs: number[]) =>
    [0, 1, 2].map((col) => det3(M.map((row, i) => row.map((v, j) => (j === col ? rhs[i] : v)))) / D);
  const [a, b, c] = solve(points.map((p) => p.map.x));
  const [d, f, g] = solve(points.map((p) => p.map.y));
  const det = a * f - b * d;
  if (Math.abs(det) < 1e-9) return { ok: false, error: 'The points on the drawing are in a line. Pick spots far apart.' };

  const toMap = (lat: number, lng: number): Point => {
    const q = enu(lat, lng);
    return { x: a * q.e + b * q.n + c, y: d * q.e + f * q.n + g };
  };
  const toGps = (p: Point) => {
    const x = p.x - c;
    const y = p.y - g;
    const e = (f * x - b * y) / det;
    const n = (-d * x + a * y) / det;
    return { lat: p0.lat + n / (RAD * EARTH_RADIUS_M), lng: p0.lng + e / (RAD * EARTH_RADIUS_M * cosLat) };
  };
  const northX = b; // where 1 m north lands on the drawing
  const northY = f;
  const northDeg = (((Math.atan2(northX, northY) * 180) / Math.PI) % 360 + 360) % 360;
  const scale = Math.sqrt(Math.abs(det));

  // Compare side lengths: drawing vs ground (a drawing not to scale, or a typo in a coordinate).
  let shapeErrorM = 0;
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3;
    const onMap = Math.hypot(points[j].map.x - points[i].map.x, points[j].map.y - points[i].map.y);
    const onGround = Math.hypot(ground[j].e - ground[i].e, ground[j].n - ground[i].n);
    shapeErrorM = Math.max(shapeErrorM, Math.abs(onMap - onGround));
  }
  return { ok: true, link: { toMap, toGps, scale, northDeg, shapeErrorM } };
}

/** Reads "12.9716, 77.5946" (or with a space / semicolon) into lat and lng. */
export function parseLatLng(text: string): { lat: number; lng: number } | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(text);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

// geometry.ts — small measuring helpers, all in meters on { x, y } points.

import type { Point } from './schema'; // { x, y } in meters
import { distance } from './graph'; // straight-line distance between two points

/** The middle of a shape: the average of its corners (good enough for room outlines). */
export function polygonCenter(polygon: Point[]): Point {
  let sumX = 0; // running total of all x values
  let sumY = 0; // running total of all y values
  for (const p of polygon) {
    // go through every corner
    sumX += p.x; // add its x
    sumY += p.y; // add its y
  }
  return { x: sumX / polygon.length, y: sumY / polygon.length }; // divide by the number of corners
}

/** Shortest distance from point p to the straight line piece from a to b. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x; // how far the segment goes in x
  const dy = b.y - a.y; // how far the segment goes in y
  const lengthSquared = dx * dx + dy * dy; // segment length², used to avoid a square root
  if (lengthSquared === 0) return distance(p, a); // a and b are the same point: just measure to it

  // How far along the segment is the point closest to p? 0 = at a, 1 = at b.
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared;
  t = Math.max(0, Math.min(1, t)); // keep it on the segment (not beyond a or b)

  const closest = { x: a.x + t * dx, y: a.y + t * dy }; // that closest point on the segment
  return distance(p, closest); // distance from p to it
}

/** Shortest distance from point p to a path made of several connected points. */
export function distanceToPath(p: Point, path: Point[]): number {
  if (path.length === 0) return Infinity; // no path at all: infinitely far
  if (path.length === 1) return distance(p, path[0]); // a single point
  let best = Infinity; // smallest distance found so far
  for (let i = 0; i < path.length - 1; i++) {
    // each piece of the path
    best = Math.min(best, distanceToSegment(p, path[i], path[i + 1])); // keep the smaller one
  }
  return best;
}

/** The point on segment a–b closest to p, and how far along the segment it is (0 = a, 1 = b). */
export function closestPointOnSegment(p: Point, a: Point, b: Point): { point: Point; t: number; distance: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  const point = { x: a.x + t * dx, y: a.y + t * dy };
  return { point, t, distance: distance(p, point) };
}

/** Area of a polygon in m² (always positive). */
export function polygonArea(points: Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

/** True if p is inside the polygon (even–odd rule). */
export function pointInPolygon(p: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i];
    const b = polygon[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Distance from p to a filled polygon, in meters (0 inside it). */
export function distanceToPolygon(p: Point, polygon: Point[]): number {
  if (pointInPolygon(p, polygon)) return 0;
  return Math.min(...polygon.map((a, i) => distanceToSegment(p, a, polygon[(i + 1) % polygon.length])));
}

/** The longest piece of segment a–b that lies inside the polygon (just touching an edge doesn't count), or null. */
export function segmentInsidePolygon(a: Point, b: Point, polygon: Point[]): { lengthM: number; middle: Point } | null {
  const at = (t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const cuts = [0, 1];
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i];
    const q = polygon[(i + 1) % polygon.length];
    const den = (b.x - a.x) * (q.y - p.y) - (b.y - a.y) * (q.x - p.x);
    if (Math.abs(den) < 1e-12) continue; // parallel
    const t = ((p.x - a.x) * (q.y - p.y) - (p.y - a.y) * (q.x - p.x)) / den;
    const u = ((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / den;
    if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t);
  }
  cuts.sort((x, y) => x - y);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  let best: { lengthM: number; middle: Point } | null = null;
  for (let i = 0; i < cuts.length - 1; i++) {
    const middle = at((cuts[i] + cuts[i + 1]) / 2);
    const lengthM = (cuts[i + 1] - cuts[i]) * len;
    if (lengthM > 1e-6 && pointInPolygon(middle, polygon) && (!best || lengthM > best.lengthM)) best = { lengthM, middle };
  }
  return best;
}

/** True if any two non-neighbouring edges of the polygon cross. */
export function polygonSelfIntersects(points: Point[]): boolean {
  const n = points.length;
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const hit = (p1: Point, p2: Point, p3: Point, p4: Point) =>
    cross(p3, p4, p1) * cross(p3, p4, p2) < 0 && cross(p1, p2, p3) * cross(p1, p2, p4) < 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (j === i + 1 || (i === 0 && j === n - 1)) continue; // neighbours share a corner
      if (hit(points[i], points[(i + 1) % n], points[j], points[(j + 1) % n])) return true;
    }
  }
  return false;
}

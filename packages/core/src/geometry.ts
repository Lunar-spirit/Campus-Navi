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

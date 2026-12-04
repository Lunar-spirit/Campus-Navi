// walls.ts — turns walls (with door openings) into solid pieces and thin footprints for 3D.
import type { Point, Wall } from './schema';
import { distance } from './graph';

/** The solid parts of a wall: the wall line with the door gaps cut out. */
export function wallSegments(wall: Wall): Array<[Point, Point]> {
  const length = distance(wall.start, wall.end);
  if (length === 0) return [];
  const gaps = wall.openings
    .map((o) => [Math.max(0, Math.min(o.startM, o.endM)), Math.min(length, Math.max(o.startM, o.endM))] as const)
    .filter(([a, b]) => b > a)
    .sort((a, b) => a[0] - b[0]);
  const at = (m: number): Point => ({
    x: wall.start.x + ((wall.end.x - wall.start.x) * m) / length,
    y: wall.start.y + ((wall.end.y - wall.start.y) * m) / length,
  });
  const pieces: Array<[Point, Point]> = [];
  let cursor = 0;
  for (const [a, b] of gaps) {
    if (a > cursor) pieces.push([at(cursor), at(a)]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < length) pieces.push([at(cursor), at(length)]);
  return pieces;
}

/** A rectangle around a line piece, `thickness` meters wide (for extruding walls in 3D). */
export function segmentFootprint(a: Point, b: Point, thicknessM: number): Point[] {
  const len = distance(a, b);
  if (len === 0) return [];
  const nx = (-(b.y - a.y) / len) * (thicknessM / 2); // unit normal × half thickness
  const ny = ((b.x - a.x) / len) * (thicknessM / 2);
  return [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
    { x: a.x + nx, y: a.y + ny }, // closed ring
  ];
}

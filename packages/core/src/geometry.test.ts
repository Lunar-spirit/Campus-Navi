import { describe, it, expect } from 'vitest';
import { polygonCenter, distanceToSegment, distanceToPath } from './geometry';

describe('polygonCenter', () => {
  it('finds the middle of a rectangle', () => {
    expect(
      polygonCenter([
        { x: 0, y: 0 },
        { x: 4, y: 0 },
        { x: 4, y: 2 },
        { x: 0, y: 2 },
      ]),
    ).toEqual({ x: 2, y: 1 });
  });
});

describe('distanceToSegment', () => {
  const a = { x: 0, y: 0 };
  const b = { x: 10, y: 0 };

  it('measures straight down to the middle of the segment', () => {
    expect(distanceToSegment({ x: 5, y: 3 }, a, b)).toBe(3);
  });

  it('measures to the nearest end when the point is past the end', () => {
    expect(distanceToSegment({ x: 13, y: 4 }, a, b)).toBe(5); // 3-4-5 triangle to b
  });

  it('handles a zero-length segment', () => {
    expect(distanceToSegment({ x: 3, y: 4 }, a, a)).toBe(5);
  });
});

describe('distanceToPath', () => {
  it('uses the closest piece of an L-shaped path', () => {
    const path = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
    ];
    expect(distanceToPath({ x: 12, y: 8 }, path)).toBe(2); // closest to the upright piece
  });

  it('works with a single point and an empty path', () => {
    expect(distanceToPath({ x: 3, y: 4 }, [{ x: 0, y: 0 }])).toBe(5);
    expect(distanceToPath({ x: 3, y: 4 }, [])).toBe(Infinity);
  });
});

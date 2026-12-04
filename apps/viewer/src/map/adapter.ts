// adapter.ts — THE ONLY place that converts between our { x, y } meters and MapLibre.
//
// MapLibre is a geographic map engine. Our flat drawing is placed at longitude/latitude 0,0,
// with the same number of meters per degree in both directions. Web Mercator is conformal, so
// within a campus (a few hundred meters from the equator) the distortion is far below 1 mm.

import type { Point } from '@campus-nav/core';

const EARTH_CIRCUMFERENCE_M = 40075016.686; // at the equator
const METERS_PER_DEGREE = EARTH_CIRCUMFERENCE_M / 360;
const TILE_SIZE_PX = 512; // MapLibre's world size at zoom 0

export type LngLatTuple = [number, number];

/** { x, y } meters → MapLibre [lng, lat]. */
export function toLngLat(p: Point): LngLatTuple {
  return [p.x / METERS_PER_DEGREE, p.y / METERS_PER_DEGREE];
}

/** A list of points → [lng, lat] pairs. */
export function toLngLats(points: Point[]): LngLatTuple[] {
  return points.map(toLngLat);
}

/** A closed polygon ring (first point repeated at the end), as MapLibre/GeoJSON wants. */
export function toRing(points: Point[]): LngLatTuple[] {
  const ring = toLngLats(points);
  const [first, last] = [ring[0], ring[ring.length - 1]];
  if (ring.length > 0 && (first[0] !== last[0] || first[1] !== last[1])) ring.push([...first]);
  return ring;
}

/** MapLibre LngLat (or anything with lng/lat) → { x, y } meters. */
export function fromLngLat(ll: { lng: number; lat: number }): Point {
  return { x: ll.lng * METERS_PER_DEGREE, y: ll.lat * METERS_PER_DEGREE };
}

/** The [[west, south], [east, north]] box around some points. */
export function boundsOf(points: Point[]): [LngLatTuple, LngLatTuple] {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  return [toLngLat({ x: Math.min(...xs), y: Math.min(...ys) }), toLngLat({ x: Math.max(...xs), y: Math.max(...ys) })];
}

/** MapLibre zoom level at which 1 meter is `pxPerMeter` screen pixels. */
export function zoomForPxPerMeter(pxPerMeter: number): number {
  return Math.log2((pxPerMeter * EARTH_CIRCUMFERENCE_M) / TILE_SIZE_PX);
}

/** Screen pixels per meter at a MapLibre zoom level. */
export function pxPerMeterAtZoom(zoom: number): number {
  return (TILE_SIZE_PX * Math.pow(2, zoom)) / EARTH_CIRCUMFERENCE_M;
}

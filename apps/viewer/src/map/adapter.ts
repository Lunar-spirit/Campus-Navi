// adapter.ts — THE ONLY place that converts between our map data and Leaflet.
//
// Our data stores positions as { x, y } in meters (x → right, y → up).
// Leaflet wants [lat, lng] arrays. With L.CRS.Simple, "lat" is the up/down axis and
// "lng" is the left/right axis, so { x, y } becomes [y, x].
// Keeping this conversion in one file means the [y, x] order can never leak into the data.

import L from 'leaflet';
import type { Point } from '@campus-nav/core';

/** { x, y } meters → Leaflet [y, x]. */
export function toLatLng(p: Point): L.LatLngTuple {
  return [p.y, p.x]; // lat = y (up), lng = x (right)
}

/** A list of { x, y } points → a list of Leaflet [y, x] pairs. */
export function toLatLngs(points: Point[]): L.LatLngTuple[] {
  return points.map(toLatLng);
}

/** Leaflet position → { x, y } meters (the reverse of toLatLng). */
export function fromLatLng(ll: L.LatLng): Point {
  return { x: ll.lng, y: ll.lat };
}

/** The rectangle that just fits all the given points, in Leaflet form. */
export function boundsOf(points: Point[]): L.LatLngBounds {
  return L.latLngBounds(toLatLngs(points));
}

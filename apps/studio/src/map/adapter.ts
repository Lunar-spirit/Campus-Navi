// adapter.ts — THE ONLY place in the Studio that converts between { x, y } meters and Leaflet.
// With L.CRS.Simple, Leaflet's "lat" is the up/down axis and "lng" is left/right: { x, y } ↔ [y, x].
import L from 'leaflet';
import type { Point } from '@campus-nav/core';

export function toLatLng(p: Point): L.LatLngTuple {
  return [p.y, p.x];
}

export function toLatLngs(points: Point[]): L.LatLngTuple[] {
  return points.map(toLatLng);
}

export function fromLatLng(ll: L.LatLng): Point {
  return { x: ll.lng, y: ll.lat };
}

export function boundsOf(points: Point[]): L.LatLngBounds {
  return L.latLngBounds(toLatLngs(points));
}

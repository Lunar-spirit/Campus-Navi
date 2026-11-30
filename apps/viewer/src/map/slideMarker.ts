// slideMarker.ts — moves a marker smoothly from where it is to a new spot,
// one small move per screen refresh (requestAnimationFrame), instead of jumping.
import type L from 'leaflet';
import type { Point } from '@campus-nav/core';
import { fromLatLng, toLatLng } from './adapter';

/**
 * Starts the slide and returns a "cancel" function.
 * Cancelling matters when Next is tapped quickly: the old slide stops and the new one takes over.
 */
export function slideMarker(marker: L.CircleMarker, to: Point, durationMs: number): () => void {
  const from = fromLatLng(marker.getLatLng()); // where the marker is right now, in meters
  const startTime = performance.now(); // when the slide began
  let frame = 0; // id of the next scheduled frame, so we can cancel it

  const tick = (now: number) => {
    const t = Math.min(1, (now - startTime) / durationMs); // progress from 0 to 1
    const eased = 1 - Math.pow(1 - t, 3); // "ease-out": fast at first, gentle at the end
    const p = { x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased }; // in-between point
    marker.setLatLng(toLatLng(p)); // move the marker there
    if (t < 1) frame = requestAnimationFrame(tick); // not finished: do another frame
  };

  frame = requestAnimationFrame(tick); // start the first frame
  return () => cancelAnimationFrame(frame); // the cancel function
}

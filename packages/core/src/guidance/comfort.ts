// comfort.ts — what the Camera guide, Auto mode and AR share to stay accurate and easy to use:
//   - snapping a measured position onto the corridor being walked (the route), never far along it;
//   - knowing when the phone is walked straight (so the heading can lean towards the corridor);
//   - outdoors, a rough GPS place on the route (a sticker at the entrance then locks it exactly);
//   - "Look up" after walking a while with the camera; "Stairs ahead" before a floor change.
import type { Point } from '../schema';
import { projectOntoTrack } from '../ar';
import { angleDiffDeg, pointAtDistance, type RouteTrack } from '../track';

// ─────────────────────────────────────────────────────────────
// Route-aware correction
// ─────────────────────────────────────────────────────────────

export interface CorridorSnap {
  distance: number; // meters along the route
  offM: number; // how far the measured point was from the route line
  corridorDeg: number; // the corridor's direction there (map bearing)
}

export interface CorridorSnapOptions {
  backM: number; // a measured point may move you back this far along the route…
  aheadM: number; // …or ahead this far (never past an unconfirmed floor change)
  maxOffM: number; // further from the route than this: not on this route (ignored)
}

export const defaultCorridorSnapOptions: CorridorSnapOptions = { backM: 10, aheadM: 25, maxOffM: 4 };

/** A measured map point (a sticker fix, GPS, AR) as a distance along the route, or null when it doesn't fit. */
export function snapToCorridor(track: RouteTrack, p: Point, floorId: string, nearM: number, o: CorridorSnapOptions = defaultCorridorSnapOptions): CorridorSnap | null {
  const hit = projectOntoTrack(track, p, floorId, nearM, o.backM, o.aheadM);
  if (!hit || hit.offM > o.maxOffM) return null;
  return { distance: hit.distance, offM: hit.offM, corridorDeg: pointAtDistance(track, hit.distance).headingDeg };
}

/**
 * Walking straight: the heading stayed within `spreadDeg` over the last `windowS` seconds. Then the
 * gyro heading may lean towards the corridor's direction (HeadingFilter.alignToCorridor).
 */
export class StraightWalk {
  private samples: Array<{ t: number; h: number }> = [];
  constructor(
    private windowS = 2,
    private spreadDeg = 12,
  ) {}

  add(tS: number, headingDeg: number): void {
    this.samples.push({ t: tS, h: headingDeg });
    while (this.samples.length && this.samples[0].t < tS - this.windowS) this.samples.shift();
  }

  /** True once the heading has been steady for the whole window. */
  isStraight(tS: number): boolean {
    const s = this.samples;
    if (s.length < 3 || tS - s[0].t < this.windowS * 0.8) return false;
    const ref = s[s.length - 1].h;
    return s.every((x) => Math.abs(angleDiffDeg(ref, x.h)) <= this.spreadDeg);
  }
}

// ─────────────────────────────────────────────────────────────
// Outdoors: GPS and compass, roughly
// ─────────────────────────────────────────────────────────────

export interface GpsGuideFix {
  distance: number;
  headingDeg: number | null; // map heading from the compass, when there is one
}

/**
 * Outdoors only: a GPS position (already in campus meters) moves you along the outdoor part of the route
 * when it is good enough and clearly elsewhere than the estimate; the compass gives a rough heading.
 * Indoors (another floor) it does nothing. A sticker at the entrance then locks it exactly.
 */
export function gpsGuideFix(track: RouteTrack, d: number, gps: { point: Point; accuracyM: number }, compassDeg: number | null, northDeg: number, maxAccuracyM = 20): GpsGuideFix | null {
  const here = pointAtDistance(track, d);
  if (here.floorId !== 'outdoor' || gps.accuracyM > maxAccuracyM) return null;
  const snap = snapToCorridor(track, gps.point, 'outdoor', d, { backM: 30, aheadM: 60, maxOffM: Math.max(8, gps.accuracyM) });
  if (!snap) return null;
  const moveBy = Math.abs(snap.distance - d) > Math.max(3, gps.accuracyM / 2) ? snap.distance : d;
  return { distance: moveBy, headingDeg: compassDeg === null ? null : (((compassDeg + northDeg) % 360) + 360) % 360 };
}

// ─────────────────────────────────────────────────────────────
// Reminders
// ─────────────────────────────────────────────────────────────

/** "Look up" after walking `afterS` seconds with the camera in front of your face; shown for `showS`. */
export class LookUpReminder {
  private walkedS = 0;
  private shownAt: number | null = null;
  private last: number | null = null;
  constructor(
    readonly afterS = 30,
    readonly showS = 6,
  ) {}

  /** Call every frame / sensor tick. Returns true while the reminder should show. */
  update(tS: number, walking: boolean, cameraShown: boolean): boolean {
    const dt = this.last === null ? 0 : Math.min(1, Math.max(0, tS - this.last));
    this.last = tS;
    if (this.shownAt !== null) {
      if (tS - this.shownAt < this.showS && cameraShown) return true;
      this.shownAt = null;
      this.walkedS = 0;
    }
    if (!cameraShown) {
      this.walkedS = 0; // lowering the phone counts as looking up
      return false;
    }
    if (walking) this.walkedS += dt;
    if (this.walkedS >= this.afterS) {
      this.shownAt = tS;
      return true;
    }
    return false;
  }

  dismiss(): void {
    this.shownAt = null;
    this.walkedS = 0;
  }
}

/** A floor change (stairs, lift, entrance) within `withinM` ahead: how far, and what kind. */
export function stairsAhead(track: RouteTrack, d: number, withinM: number): { meters: number; kind: 'stairs' | 'elevator' | 'entrance'; up: boolean | null } | null {
  for (let i = 0; i < track.steps.length; i++) {
    const change = track.steps[i].change;
    if (!change) continue;
    const at = i === 0 ? 0 : track.stepEnds[i - 1]; // a floor change happens where its step starts
    if (at < d - 1e-6) continue;
    return at - d <= withinM ? { meters: Math.max(0, Math.round(at - d)), kind: change.kind, up: change.up } : null;
  }
  return null;
}

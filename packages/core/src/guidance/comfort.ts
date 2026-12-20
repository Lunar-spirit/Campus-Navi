// comfort.ts — what the Camera guide, Auto mode and AR share to stay accurate and easy to use:
//   - snapping a measured position onto the corridor being walked (the route), never far along it;
//   - knowing when the phone is walked straight (so the heading can lean towards the corridor);
//   - outdoors, a rough GPS place on the route (a sticker at the entrance then locks it exactly);
//   - raising the phone shows the camera, lowering it shows the map;
//   - "Look up" after walking a while with the camera; "Stairs ahead" before a floor change;
//   - a small heading-up map of the route around you.
import type { Floor, Point } from '../schema';
import { projectOntoTrack } from '../ar';
import { angleDiffDeg, pointAtDistance, type RouteTrack } from '../track';
import { wallPieces } from '../stickers';

const RAD = Math.PI / 180;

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
// Raise to see the camera, lower to see the map
// ─────────────────────────────────────────────────────────────

export interface RaiseOptions {
  raiseBelowPitchDeg: number; // camera tilted less than this below level = held up
  lowerAbovePitchDeg: number; // more than this = held low, screen up
  holdS: number; // must stay there this long (no flicker while walking)
}

export const defaultRaiseOptions: RaiseOptions = { raiseBelowPitchDeg: 40, lowerAbovePitchDeg: 58, holdS: 0.45 };

/** Says whether the phone is held up (camera view) or low (map), from the camera's tilt. */
export class RaiseDetector {
  raised: boolean;
  private since: number | null = null;
  constructor(
    initiallyRaised = true,
    readonly o: RaiseOptions = defaultRaiseOptions,
  ) {
    this.raised = initiallyRaised;
  }

  /** One tilt reading. Returns true when the state changed. */
  update(tS: number, pitchDeg: number): boolean {
    const wantsChange = this.raised ? pitchDeg > this.o.lowerAbovePitchDeg : pitchDeg < this.o.raiseBelowPitchDeg;
    if (!wantsChange) {
      this.since = null;
      return false;
    }
    this.since ??= tS;
    if (tS - this.since < this.o.holdS) return false;
    this.raised = !this.raised;
    this.since = null;
    return true;
  }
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

// ─────────────────────────────────────────────────────────────
// The small map
// ─────────────────────────────────────────────────────────────

export interface Minimap {
  walls: Array<[Point, Point]>; // in minimap units: −1…1, heading up, you at the centre
  route: Point[][];
  done: Point[][]; // the part already walked
}

/** Walls and route within `radiusM`, turned so `headingDeg` is up, scaled to −1…1 (you at 0,0). */
export function minimapItems(floor: Floor | undefined, track: RouteTrack, d: number, floorId: string, headingDeg: number, radiusM: number): Minimap {
  const here = pointAtDistance(track, d);
  const h = headingDeg * RAD;
  const c = Math.cos(h);
  const s = Math.sin(h);
  const to = (p: Point): Point => {
    const dx = p.x - here.x;
    const dy = p.y - here.y;
    return { x: (dx * c - dy * s) / radiusM, y: (dx * s + dy * c) / radiusM };
  };
  // A wall counts when any part of it is near (corridor walls are long: their ends may be far away).
  const near = (a: Point, b: Point) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const k = Math.max(0, Math.min(1, ((here.x - a.x) * dx + (here.y - a.y) * dy) / (dx * dx + dy * dy || 1e-12)));
    return Math.hypot(a.x + k * dx - here.x, a.y + k * dy - here.y) <= radiusM * 1.5;
  };
  const walls = floor ? wallPieces(floor).filter(([a, b]) => near(a, b)).map(([a, b]) => [to(a), to(b)] as [Point, Point]) : [];
  const part = (from: number, until: number) => {
    const out: Point[][] = [];
    let cur: Point[] = [];
    for (let i = 0; i < track.points.length; i++) {
      const m = track.cumulative[i];
      const onFloor = track.floorIds[i] === floorId;
      if (!onFloor || m < from - 1e-6 || m > until + 1e-6) {
        if (cur.length >= 2) out.push(cur);
        cur = [];
        continue;
      }
      if (!cur.length && m > from + 1e-6) cur.push(to(pointAtDistance(track, from)));
      cur.push(to(track.points[i]));
    }
    if (cur.length && until < track.length) cur.push(to(pointAtDistance(track, until)));
    if (cur.length >= 2) out.push(cur);
    return out;
  };
  return { walls, route: part(d, track.length), done: part(0, d) };
}

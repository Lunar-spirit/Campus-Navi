// tiltMap.ts — the tilt-down mini map of AR and the Camera guide: pointing the phone at the floor brings up
// a round, heading-up map; raising it brings the path back. Pure parts:
//   - when it shows (tilt with hysteresis and a short hold, so walking never makes it flicker);
//   - the "unfold from the floor" animation as numbers (0 = away, 1 = face-on);
//   - the view (map meters → card pixels, the way you face at the top) and what to mark on it;
//   - the "next turn" pill and the arrow at the screen edge that replace the old corner map.
import type { Point } from '../schema';
import type { Theme } from '../theme';
import { resolveDecorColor } from '../decor';
import { angleDiffDeg, bearingDeg, distanceToNextTurn, distanceToStepEnd, pointAtDistance, stepAtDistance, upcomingAction, type NextTurn, type RouteTrack } from '../track';

const RAD = Math.PI / 180;

/** The theme's mini map values with their colour links ("theme:ui.primary") followed. */
export function tiltMapLook(theme: Theme): Theme['tiltMap'] {
  return Object.fromEntries(Object.entries(theme.tiltMap).map(([k, v]) => [k, typeof v === 'string' ? resolveDecorColor(theme, v, theme.ui.primary) : v])) as Theme['tiltMap'];
}

// ─────────────────────────────────────────────────────────────
// When it shows
// ─────────────────────────────────────────────────────────────

export interface TiltMapThresholds {
  showBelowDeg: number; // the camera points further below the horizon than this…
  holdMs: number; // …for this long: the map comes up
  hideAboveDeg: number; // the camera points higher than this again: the path comes back
}

/** The way back needs only a moment: long enough to ignore a single odd reading. */
export const HIDE_HOLD_MS = 80;

/** Says whether the mini map should show, from the camera's tilt (degrees below the horizon). */
export class TiltMapDetector {
  private since: number | null = null;
  constructor(
    readonly o: TiltMapThresholds,
    public shown = false,
  ) {}

  /** One tilt reading. Returns true when the state changed. Between the two angles nothing changes. */
  update(tMs: number, pitchDeg: number): boolean {
    const hideAt = Math.min(this.o.hideAboveDeg, this.o.showBelowDeg - 5); // always some room between the two
    const wantsChange = this.shown ? pitchDeg < hideAt : pitchDeg > this.o.showBelowDeg;
    if (!wantsChange) {
      this.since = null;
      return false;
    }
    this.since ??= tMs;
    if (tMs - this.since < (this.shown ? HIDE_HOLD_MS : this.o.holdMs)) return false;
    this.shown = !this.shown;
    this.since = null;
    return true;
  }
}

/** An AR camera's tilt (degrees below the horizon) and heading vector from its forward and up directions (y up). */
export function cameraTiltAndFacing(forward: { x: number; y: number; z: number }, up: { x: number; y: number; z: number }): { pitchDeg: number; facing: { x: number; z: number } } {
  const down = Math.max(-1, Math.min(1, -forward.y));
  // Looking at the floor, "forward" has no compass direction left, but the phone's top edge has: lean on it.
  const w = Math.max(0, down) ** 2;
  const x = forward.x + up.x * w;
  const z = forward.z + up.z * w;
  const len = Math.hypot(x, z) || 1;
  return { pitchDeg: Math.asin(down) / RAD, facing: { x: x / len, z: z / len } };
}

// ─────────────────────────────────────────────────────────────
// Unfold from the floor
// ─────────────────────────────────────────────────────────────

export interface UnfoldFrame {
  opacity: number; // of the card
  tiltDeg: number; // the card leans back this far (lying on the floor at the start)
  drop: number; // 1 = down at the floor, 0 = in place
  scale: number;
  dim: number; // the frosted, dimmed camera behind: 0…1
  path: number; // the path, arrows and pill: 1 = there, 0 = gone
  sink: number; // how far they have sunk: 0…1
}

/** The animation at `t` (0 = the path, 1 = the map); running t back plays it in reverse. Reduced: only a fade. */
export function unfoldFrame(t: number, fromTiltDeg: number, reduced = false): UnfoldFrame {
  const x = Math.max(0, Math.min(1, t));
  if (reduced) return { opacity: x, tiltDeg: 0, drop: 0, scale: 1, dim: x, path: 1 - x, sink: 0 };
  const k = 1 - (1 - x) ** 3;
  return { opacity: Math.min(1, k * 1.5), tiltDeg: (1 - k) * fromTiltDeg, drop: 1 - k, scale: 0.6 + 0.4 * k, dim: k, path: Math.max(0, 1 - k * 1.4), sink: k };
}

// ─────────────────────────────────────────────────────────────
// The view
// ─────────────────────────────────────────────────────────────

export interface TiltMapView {
  here: Point; // you, in map meters
  headingDeg: number; // the way you face: up on the card
  centre: Point; // the card's centre, px
  radiusPx: number;
  me: Point; // you on the card, px
  pxPerM: number;
}

/** The card's view: `radiusM` meters reach from you to the top edge; `markerY` is your height on the card (0 top, 1 bottom). */
export function tiltMapView(here: Point, headingDeg: number, sizePx: number, radiusM: number, markerY: number): TiltMapView {
  const r = sizePx / 2;
  return { here: { x: here.x, y: here.y }, headingDeg, centre: { x: r, y: r }, radiusPx: r, me: { x: r, y: sizePx * markerY }, pxPerM: (sizePx * markerY) / radiusM };
}

/** A map point on the card (px, y down). */
export function onTiltMap(v: TiltMapView, p: Point): Point {
  const c = Math.cos(v.headingDeg * RAD);
  const s = Math.sin(v.headingDeg * RAD);
  const dx = p.x - v.here.x;
  const dy = p.y - v.here.y;
  return { x: v.me.x + v.pxPerM * (dx * c - dy * s), y: v.me.y - v.pxPerM * (dx * s + dy * c) };
}

/** The same as a 2D canvas transform (a, b, c, d, e, f), so whole shapes can be drawn in map meters. */
export function tiltMapMatrix(v: TiltMapView): [number, number, number, number, number, number] {
  const c = Math.cos(v.headingDeg * RAD) * v.pxPerM;
  const s = Math.sin(v.headingDeg * RAD) * v.pxPerM;
  const { x, y } = v.here;
  return [c, -s, -s, -c, v.me.x - c * x + s * y, v.me.y + s * x + c * y];
}

/** Where a marked point goes: at its place, or (outside the card) at the rim in its direction from you. */
export function tiltMapPlace(v: TiltMapView, p: Point, insetPx: number): { at: Point; off: boolean; angleDeg: number } {
  const q = onTiltMap(v, p);
  const r = v.radiusPx - insetPx;
  const dx = q.x - v.me.x;
  const dy = q.y - v.me.y;
  const len = Math.hypot(dx, dy);
  const angleDeg = len < 1e-6 ? 0 : Math.atan2(dx, -dy) / RAD; // clockwise from up
  if (Math.hypot(q.x - v.centre.x, q.y - v.centre.y) <= r) return { at: q, off: false, angleDeg };
  const ux = dx / len;
  const uy = dy / len;
  const mx = v.me.x - v.centre.x;
  const my = v.me.y - v.centre.y;
  const b = mx * ux + my * uy;
  const t = -b + Math.sqrt(Math.max(0, b * b - (mx * mx + my * my - r * r)));
  return { at: { x: v.me.x + ux * t, y: v.me.y + uy * t }, off: true, angleDeg };
}

// ─────────────────────────────────────────────────────────────
// What to mark
// ─────────────────────────────────────────────────────────────

export interface TiltMapTarget {
  point: Point;
  meters: number; // along the route
  kind: 'destination' | 'stairs' | 'elevator' | 'entrance';
}

/** Where this floor's part of the route leads: the next floor change, else the destination. */
export function tiltMapTarget(track: RouteTrack, d: number): TiltMapTarget {
  const stop = track.stops.find((s) => s >= d - 1e-6);
  const m = stop ?? track.length;
  const at = pointAtDistance(track, m);
  const change = stop === undefined ? undefined : track.steps[stepAtDistance(track, stop)]?.change;
  return { point: { x: at.x, y: at.y }, meters: Math.max(0, m - d), kind: change?.kind ?? 'destination' };
}

/** The next corner on this floor, before any floor change: its place, distance and the way out of it (map bearing). */
export function tiltMapTurn(track: RouteTrack, d: number): { point: Point; meters: number; turn: NextTurn['turn']; outDeg: number } | null {
  const t = distanceToNextTurn(track, d);
  if (!t) return null;
  const m = d + t.distanceM;
  const stop = track.stops.find((s) => s >= d - 1e-6);
  if (stop !== undefined && m > stop + 1e-6) return null;
  const at = pointAtDistance(track, m);
  return { point: { x: at.x, y: at.y }, meters: t.distanceM, turn: t.turn, outDeg: at.headingDeg };
}

// ─────────────────────────────────────────────────────────────
// The pill and the edge arrow
// ─────────────────────────────────────────────────────────────

export type PillIcon = 'left' | 'right' | 'uturn' | 'straight' | 'stairs' | 'door' | 'arrive';

/** The small "next turn" pill: "Turn right in 6 m" and its icon. */
export function nextTurnPill(track: RouteTrack, d: number): { icon: PillIcon; text: string } {
  const step = track.steps[stepAtDistance(track, d)];
  if (!step) return { icon: 'arrive', text: '' };
  const action = upcomingAction(step);
  const m = Math.round(distanceToStepEnd(track, d));
  const next = track.steps[stepAtDistance(track, d) + 1]?.change ?? step.change;
  const icon: PillIcon = step.endAction !== 'straight' ? step.endAction : next ? (next.kind === 'entrance' ? 'door' : 'stairs') : 'straight';
  const say = action.charAt(0).toUpperCase() + action.slice(1);
  if (m < 1) return { icon, text: action === 'arrive' ? 'Arriving now' : `${say} now` };
  return { icon, text: `${say} in ${m} m` };
}

export interface EdgePointer {
  kind: 'route' | 'destination'; // the path is out of view (turn to it), or just where the destination lies
  side: 'left' | 'right' | 'behind';
}

export const EDGE_ROUTE_DEG = 32; // the path further to the side than this is out of the picture
export const EDGE_DESTINATION_DEG = 60; // "to the side"
const EDGE_BEHIND_DEG = 135;
const EDGE_KEEP_DEG = 6; // once shown, an arrow stays until this much inside its limit (no flicker)

/** The arrow at the screen's edge: towards the path when it is out of view, else towards the destination when that is behind or to the side. */
export function edgePointer(track: RouteTrack, d: number, headingDeg: number, last: EdgePointer | null = null): EdgePointer | null {
  const here = pointAtDistance(track, d);
  const target = tiltMapTarget(track, d);
  if (target.meters < 1.5) return null;
  const pick = (kind: EdgePointer['kind'], to: Point, limit: number): EdgePointer | null => {
    if (Math.hypot(to.x - here.x, to.y - here.y) < 0.5) return null;
    const off = angleDiffDeg(headingDeg, bearingDeg(here, to));
    const same = last?.kind === kind;
    if (Math.abs(off) <= limit - (same ? EDGE_KEEP_DEG : 0)) return null;
    if (Math.abs(off) > EDGE_BEHIND_DEG - (same && last.side === 'behind' ? EDGE_KEEP_DEG : 0)) return { kind, side: 'behind' };
    return { kind, side: off > 0 ? 'right' : 'left' };
  };
  const ahead = pointAtDistance(track, d + Math.min(4, target.meters));
  return pick('route', ahead, EDGE_ROUTE_DEG) ?? pick('destination', target.point, EDGE_DESTINATION_DEG);
}

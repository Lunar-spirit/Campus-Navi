// heading.ts — which way the phone is facing, in map degrees (clockwise from the top of the drawing),
// for the "Facing" camera mode. Indoors the compass is unreliable, so:
//   - a scanned sticker sets the direction exactly (you face the wall, opposite its bearing),
//   - the gyroscope (via relative device orientation) tracks turning in between,
//   - walking along a known corridor gently pulls it onto the corridor direction,
//   - the compass is only a light hint, learned relative to the last sticker and ignored when it disagrees.

import { angleDiffDeg, lerpAngleDeg } from './track';

const DEG = Math.PI / 180;

function norm(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

/**
 * Horizontal direction the phone points, from DeviceOrientation alpha/beta/gamma (degrees),
 * clockwise from the sensor's "north" (arbitrary for relative orientation, magnetic for absolute).
 * Uses the top edge and the back of the phone together, so it works flat, tilted and upright.
 * Returns null when there is no usable horizontal direction.
 */
export function deviceYawDeg(alpha: number, beta: number, gamma: number): number | null {
  const sA = Math.sin(alpha * DEG), cA = Math.cos(alpha * DEG);
  const sB = Math.sin(beta * DEG), cB = Math.cos(beta * DEG);
  const sG = Math.sin(gamma * DEG), cG = Math.cos(gamma * DEG);
  // Device axes in world space (x east, y north), from R = Rz(alpha)·Rx(beta)·Ry(gamma).
  const topX = -sA * cB;
  const topY = cA * cB;
  const backX = -cA * sG - sA * sB * cG;
  const backY = -sA * sG + cA * sB * cG;
  const x = topX + backX;
  const y = topY + backY;
  if (Math.hypot(x, y) < 0.05) return null;
  return norm(Math.atan2(x, y) / DEG);
}

/** Map heading you face when standing at a sticker looking at it (the sticker faces you). */
export function headingFacingSticker(stickerBearingDeg: number): number {
  return norm(stickerBearingDeg + 180);
}

export interface HeadingFilterOptions {
  compassGainPerS: number; // how hard the compass pulls once trusted (small: it's only a hint)
  compassMaxDiffDeg: number; // compass readings further off than this are ignored (magnetic noise)
  corridorGainPerS: number; // pull towards the corridor direction while clearly walking along it
  corridorMaxDiffDeg: number; // only when already roughly lined up with the corridor
  maxGyroStepDeg: number; // a single jump bigger than this is a sensor glitch, not a turn
}

export const defaultHeadingFilterOptions: HeadingFilterOptions = {
  compassGainPerS: 0.03,
  compassMaxDiffDeg: 25,
  corridorGainPerS: 0.6,
  corridorMaxDiffDeg: 35,
  maxGyroStepDeg: 60,
};

export type HeadingSource = 'none' | 'route' | 'sticker';

export class HeadingFilter {
  heading: number | null = null; // map degrees, or null before any reference
  source: HeadingSource = 'none'; // what the current estimate is based on
  private lastYaw: number | null = null; // last gyro yaw (arbitrary zero)
  private compassOffset: number | null = null; // map heading − compass heading, learned at a sticker
  private opts: HeadingFilterOptions;

  constructor(options: Partial<HeadingFilterOptions> = {}) {
    this.opts = { ...defaultHeadingFilterOptions, ...options };
  }

  /** A sticker scan: you are facing the wall the sticker is on. Exact reset. */
  anchorToSticker(stickerBearingDeg: number): void {
    this.heading = headingFacingSticker(stickerBearingDeg);
    this.source = 'sticker';
    this.compassOffset = null; // relearn the compass relationship from this known direction
  }

  /**
   * A measured heading (the camera saw a sticker, or AR knew it): set it, or blend towards it by `weight`
   * (1 = exactly). Counts like a sticker scan.
   */
  anchorToHeading(headingDeg: number, weight = 1): void {
    const w = Math.min(1, Math.max(0, weight));
    this.heading = this.heading === null || w >= 1 ? norm(headingDeg) : norm(this.heading + angleDiffDeg(this.heading, headingDeg) * w);
    this.source = 'sticker';
    this.compassOffset = null;
  }

  /** Last compass reading (degrees from magnetic north), for rough guidance outdoors. */
  compassDeg: number | null = null;

  /** No sticker yet: assume you face along the route until something better arrives. */
  assumeRouteDirection(routeBearingDeg: number): void {
    if (this.source === 'sticker') return;
    this.heading = norm(routeBearingDeg);
    this.source = 'route';
  }

  /** Forget the last gyro reading (sensors restarted): the next reading only sets a new zero. */
  resetGyro(): void {
    this.lastYaw = null;
  }

  /** Gyro-based yaw from the relative device orientation; only its changes are used. */
  updateGyro(yawDeg: number): void {
    if (this.lastYaw !== null && this.heading !== null) {
      const delta = angleDiffDeg(this.lastYaw, yawDeg);
      if (Math.abs(delta) <= this.opts.maxGyroStepDeg) this.heading = norm(this.heading + delta);
    }
    this.lastYaw = yawDeg;
  }

  /** Compass heading (degrees from magnetic north). A light hint only, relative to the last sticker. */
  updateCompass(compassDeg: number, dtS: number): void {
    this.compassDeg = compassDeg;
    if (this.heading === null) return;
    if (this.compassOffset === null) {
      if (this.source === 'sticker') this.compassOffset = angleDiffDeg(compassDeg, this.heading); // learn once per sticker
      return;
    }
    const target = norm(compassDeg + this.compassOffset);
    const diff = angleDiffDeg(this.heading, target);
    if (Math.abs(diff) > this.opts.compassMaxDiffDeg) return; // disturbed reading: ignore
    this.heading = norm(this.heading + diff * (1 - Math.exp(-dtS * this.opts.compassGainPerS)));
  }

  /**
   * Clearly walking along a corridor whose direction is known: pull towards it (removes gyro drift).
   * Returns true when the correction was applied.
   */
  alignToCorridor(corridorBearingDeg: number, dtS: number): boolean {
    if (this.heading === null) return false;
    const diff = angleDiffDeg(this.heading, corridorBearingDeg);
    if (Math.abs(diff) > this.opts.corridorMaxDiffDeg) return false;
    this.heading = norm(this.heading + diff * (1 - Math.exp(-dtS * this.opts.corridorGainPerS)));
    return true;
  }
}

/**
 * Display smoothing for the rotating map: ignores tiny wobble (dead band), then eases towards the
 * target. Lower `ratePerS` = calmer (used while walking, when the phone sways with each step).
 */
export function smoothBearing(display: number, target: number, dtS: number, ratePerS: number, deadbandDeg: number): number {
  const diff = angleDiffDeg(display, target);
  if (Math.abs(diff) <= deadbandDeg) return display;
  // Only the part beyond the dead band is chased, so the map never sits visibly off.
  const beyond = diff - Math.sign(diff) * deadbandDeg;
  return lerpAngleDeg(display, norm(display + beyond), 1 - Math.exp(-dtS * ratePerS));
}

/**
 * Detects walking from the accelerometer: steps make the total acceleration bounce
 * (typically ±1–3 m/s² at ~2 Hz). Standing still, or turning on the spot, barely moves it.
 */
export class WalkDetector {
  private samples: Array<{ t: number; a: number }> = [];

  constructor(
    private windowMs = 1500,
    private minStdDev = 0.6, // m/s²: below this you're standing still
    private maxStdDev = 8, // above this the phone is being shaken, not carried
  ) {}

  add(tMs: number, accelMagnitude: number): void {
    this.samples.push({ t: tMs, a: accelMagnitude });
    while (this.samples.length && this.samples[0].t < tMs - this.windowMs) this.samples.shift();
  }

  isWalking(tMs: number): boolean {
    const recent = this.samples.filter((s) => s.t >= tMs - this.windowMs);
    if (recent.length < 10) return false;
    const mean = recent.reduce((sum, s) => sum + s.a, 0) / recent.length;
    const sd = Math.sqrt(recent.reduce((sum, s) => sum + (s.a - mean) ** 2, 0) / recent.length);
    return sd >= this.minStdDev && sd <= this.maxStdDev;
  }
}

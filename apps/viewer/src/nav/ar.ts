// ar.ts — the small, always-loaded part of AR: starting the WebXR session straight from the tap
// (browsers only allow it from a tap), and the drift log. Everything heavy (three.js, the AR view)
// is in src/ar/ and downloaded only when AR starts; it is not kept for offline use.
import type { ArDrift } from '@campus-nav/core';
import { logEvent } from '../data/events';

type XrSystem = { requestSession(mode: string, init: Record<string, unknown>): Promise<XRSessionLike> };

/** The parts of an XRSession the app itself touches (the AR view uses the full WebXR types). */
export interface XRSessionLike {
  end(): Promise<void>;
  addEventListener(type: 'end', cb: () => void): void;
  removeEventListener(type: 'end', cb: () => void): void;
}

/** Downloads the AR view early (when AR is chosen) so it's ready by the time the session starts. */
export const loadArView = () => import('../ar/ArExperience');

/**
 * Starts an immersive AR session. Must be called inside a tap handler. The DOM overlay shows the
 * app's own buttons on top of the camera; raw camera access (when the phone offers it) lets the AR
 * view read stickers while you walk and fine-tune its position from their printed size.
 */
export async function startArSession(overlayRoot: HTMLElement): Promise<XRSessionLike> {
  const xr = (navigator as Navigator & { xr?: XrSystem }).xr;
  if (!xr) throw new Error('AR is not available on this phone');
  return xr.requestSession('immersive-ar', {
    requiredFeatures: ['hit-test'],
    optionalFeatures: ['dom-overlay', 'local-floor', 'camera-access'],
    domOverlay: { root: overlayRoot },
  });
}

const DRIFT_KEY = 'campus-nav:ar-drift';
const DRIFT_KEEP = 100;

export interface ArDriftEntry extends ArDrift {
  at: string; // ISO time
  walkedM: number; // meters walked since the last line-up
  source: 'sticker' | 'qr'; // lined up by hand at a sticker, or the camera read the sticker's code
}

/** Keeps the last 100 drift measurements on the phone, and counts each one anonymously (sticker + metres). */
export function logArDrift(entry: ArDriftEntry): void {
  console.info('[ar] drift', entry);
  logEvent({ kind: 'ar_drift', sticker: entry.stickerId, value: entry.positionM });
  try {
    const list = loadArDrift();
    list.push(entry);
    localStorage.setItem(DRIFT_KEY, JSON.stringify(list.slice(-DRIFT_KEEP)));
  } catch {
    /* storage blocked: only logged */
  }
}

export function loadArDrift(): ArDriftEntry[] {
  try {
    const v = JSON.parse(localStorage.getItem(DRIFT_KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

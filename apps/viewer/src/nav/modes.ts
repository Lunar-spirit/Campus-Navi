// modes.ts — the navigation modes. Each mode only ever drives one number: the distance along the
// route (NavigationState.distance). Marker, camera, card and fading all follow from that.

export type NavMode = 'steps' | 'walk' | 'auto' | 'ar' | 'camera';

export interface NavModeInfo {
  id: NavMode;
  label: string;
  comingSoon?: string; // shown instead of controls until the mode is built
}

export const NAV_MODES: NavModeInfo[] = [
  { id: 'steps', label: 'Steps' },
  { id: 'walk', label: 'Walk' },
  { id: 'auto', label: 'Auto' }, // motion sensors move the marker (useAutoTracking)
  { id: 'ar', label: 'AR' }, // arrows on the real floor through the camera (only where immersive-ar works)
  { id: 'camera', label: 'Camera' }, // Camera guide: a soft path over the camera picture, any phone with a camera
];

/** True when the browser can open the rear camera (needs HTTPS or localhost). */
export function isCameraSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** True only on phones/browsers that can start an immersive AR session (WebXR). */
export async function isArSupported(): Promise<boolean> {
  const xr = (navigator as Navigator & { xr?: { isSessionSupported?: (mode: string) => Promise<boolean> } }).xr;
  if (!xr?.isSessionSupported) return false;
  try {
    return await xr.isSessionSupported('immersive-ar');
  } catch {
    return false;
  }
}

const KEY = 'campus-nav:nav-mode';

export function loadNavMode(): NavMode {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'steps' || v === 'walk' || v === 'auto' || v === 'ar' || v === 'camera' ? v : 'walk';
  } catch {
    return 'walk';
  }
}

export function saveNavMode(mode: NavMode): void {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* storage blocked: not remembered */
  }
}

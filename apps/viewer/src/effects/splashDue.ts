// splashDue.ts — whether the splash shows now: once per visit, only on the plain home screen (someone who scanned
// a sticker or opened a link wants their answer), never with reduced motion, on a kiosk or in the Studio.
import type { ComponentType } from 'react';
import { getShownDisplay } from '../data/viewerTheme';
import { getInterface } from '../data/viewerInterface';
import { mapSource } from '../data/floor';
import { PREVIEW } from '../preview';
import { parseLocation } from '../router';

const KEY = 'campus-nav:splash-shown';
let Loaded: ComponentType<{ onDone: () => void }> | null = null;

export function splashDue(): boolean {
  const { effects, layout } = getInterface();
  const screen = parseLocation(location.pathname, location.search);
  if (!effects.splash || PREVIEW || layout === 'kiosk' || mapSource === 'missing' || screen.name !== 'home' || screen.from) return false;
  if (getShownDisplay().motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    if (sessionStorage.getItem(KEY)) return false;
    sessionStorage.setItem(KEY, '1');
  } catch {
    return false; // can't tell whether it was shown: better never than every time
  }
  return true;
}
export async function loadSplash(): Promise<void> {
  Loaded = (await import('./Splash')).default;
}
/** The splash to show with the first picture (null: none). */
export const takeSplash = () => Loaded;
export const splashShown = (): void => void (Loaded = null);

// display.ts — the visitor's own display and accessibility choices (kept on this phone): high contrast,
// text size, reduced motion and voice guidance. The look itself still comes from the theme: high
// contrast is the high-contrast look matching the chosen look's brightness, and the text scales are theme
// values. The chosen look itself (per campus) is kept here too; viewerTheme.ts works out what shows.
import { highContrastFor, resolveTheme, type Theme } from '@campus-nav/core';

export type TextSize = 'normal' | 'large' | 'largest';

export interface Display {
  contrast: boolean; // high contrast
  text: TextSize;
  motion: 'system' | 'reduce'; // follow the phone's setting, or always reduce
  voice: boolean; // speak each step
  voiceLang: string | null; // "en", or the campus's language (e.g. "kn-IN"); null = English
  tiltMap: boolean; // Camera guide and AR: pointing the phone at the floor shows the mini map
  tiltVibrate: boolean; // …with a light vibration when it appears
  sounds: boolean; // soft sounds, where the campus uses them
  themes: Record<string, string>; // campus id → the look picked there (a theme id or "auto")
  layouts: Record<string, string>; // campus id → the layout picked there
  densities: Record<string, string>; // campus id → the density picked there
  noted: Record<string, string>; // campus id → the hidden options the phone already told the visitor about
}

const KEY = 'campus-nav:display';
const DEFAULT: Display = { contrast: false, text: 'normal', motion: 'system', voice: false, voiceLang: null, tiltMap: true, tiltVibrate: true, sounds: true, themes: {}, layouts: {}, densities: {}, noted: {} };

const strings = (v: unknown): Record<string, string> =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string')) : {};

function load(): Display {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Display>;
    return {
      contrast: v.contrast === true,
      text: v.text === 'large' || v.text === 'largest' ? v.text : 'normal',
      motion: v.motion === 'reduce' ? 'reduce' : 'system',
      voice: v.voice === true,
      voiceLang: typeof v.voiceLang === 'string' ? v.voiceLang : null,
      tiltMap: v.tiltMap !== false,
      tiltVibrate: v.tiltVibrate !== false,
      sounds: v.sounds !== false,
      themes: strings(v.themes),
      layouts: strings(v.layouts),
      densities: strings(v.densities),
      noted: strings(v.noted),
    };
  } catch {
    return DEFAULT;
  }
}

let display: Display = load();
const listeners = new Set<() => void>();

export const getDisplay = (): Display => display;
export function subscribeDisplay(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function setDisplay(patch: Partial<Display>): void {
  display = { ...display, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(display));
  } catch {
    /* not remembered */
  }
  listeners.forEach((l) => l());
}

/** How much bigger text gets for a text size (from the theme). */
export function textScale(theme: Theme, size: TextSize): number {
  return size === 'largest' ? theme.access.largestTextScale : size === 'large' ? theme.access.largeTextScale : 1;
}

const cache = new WeakMap<Theme, Map<string, Theme>>();

/**
 * The chosen look with this visitor's display choices applied (cached, so the map only restyles when they
 * change). campusTheme: the campus look (its own room kinds stay in the high-contrast look).
 */
export function lookFor(theme: Theme, d: Pick<Display, 'contrast' | 'text'>, campusTheme: Theme = theme): Theme {
  if (!d.contrast && d.text === 'normal') return theme;
  const key = `${d.contrast}|${d.text}`;
  let byKey = cache.get(theme);
  if (!byKey) cache.set(theme, (byKey = new Map()));
  const hit = byKey.get(key);
  if (hit) return hit;
  const base = d.contrast ? highContrastFor(theme, campusTheme) : theme;
  const scale = textScale(base, d.text);
  const look = scale === 1 ? base : resolveTheme({ labels: { fontSizePx: base.labels.fontSizePx * scale }, ui: { instructionSizePx: base.ui.instructionSizePx * scale } }, base);
  byKey.set(key, look);
  return look;
}

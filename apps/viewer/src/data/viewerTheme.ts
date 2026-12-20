// viewerTheme.ts — which look this phone shows: the visitor's saved choice for this campus (kept on the
// phone), the looks the campus offers (campus.json viewerThemes) and the phone's own light/dark and
// contrast settings. The rules are pure in core (pickViewerTheme); this file only feeds them and keeps
// the answer. A saved choice that is no longer offered is forgotten and a short note is shown once.
import { pickViewerTheme, viewerThemeName, type PickedTheme, type ViewerThemes } from '@campus-nav/core';
import { campus, subscribeTheme } from './floor';
import { getDisplay, setDisplay, subscribeDisplay } from './display';

const media = (q: string): MediaQueryList | null => {
  try {
    return typeof matchMedia === 'function' ? matchMedia(q) : null;
  } catch {
    return null;
  }
};
const darkQuery = media('(prefers-color-scheme: dark)');
const lightQuery = media('(prefers-color-scheme: light)');
const contrastQuery = media('(prefers-contrast: more)');

/** The phone's light/dark setting: true = dark, false = light, null = it doesn't say. */
export function phoneDark(): boolean | null {
  if (darkQuery?.matches) return true;
  if (lightQuery?.matches) return false;
  return null;
}
export const phoneMoreContrast = (): boolean => !!contrastQuery?.matches;

export const campusSettings = (): ViewerThemes | undefined => campus.manifest.viewerThemes;
export const savedThemeChoice = (): string | null => getDisplay().themes[campus.manifest.campusId] ?? null;

let picked: PickedTheme = { id: 'campus', auto: false, reason: 'old-map', dropped: null };
let note: string | null = null;
const listeners = new Set<() => void>();

const same = (a: PickedTheme, b: PickedTheme) => a.id === b.id && a.auto === b.auto && a.reason === b.reason && a.dropped === b.dropped;

/** Works the look out again (new map, new choice, the phone's settings changed). */
function refresh(): void {
  const settings = campusSettings();
  const next = pickViewerTheme({ settings, saved: savedThemeChoice(), phoneDark: phoneDark(), phoneMoreContrast: phoneMoreContrast() });
  if (next.dropped) {
    // Gone from this map: say so once and forget it (setDisplay calls refresh again).
    note = `“${viewerThemeName(next.dropped, settings?.custom)}” isn’t offered on this map any more, so you’re back to the campus’s default look.`;
    chooseTheme(null);
    listeners.forEach((l) => l());
    return;
  }
  if (same(picked, next)) return;
  picked = next;
  listeners.forEach((l) => l());
}

export const getPickedTheme = (): PickedTheme => picked;
export const getThemeNote = (): string | null => note;
export function dismissThemeNote(): void {
  note = null;
  listeners.forEach((l) => l());
}
export function subscribeViewerTheme(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Remembers the visitor's choice for this campus (a theme id, "auto", or null = follow the campus). */
export function chooseTheme(id: string | null): void {
  const themes = { ...getDisplay().themes };
  if (id) themes[campus.manifest.campusId] = id;
  else delete themes[campus.manifest.campusId];
  setDisplay({ themes });
}

subscribeTheme(refresh);
subscribeDisplay(refresh);
for (const q of [darkQuery, lightQuery, contrastQuery]) q?.addEventListener?.('change', refresh);
refresh();

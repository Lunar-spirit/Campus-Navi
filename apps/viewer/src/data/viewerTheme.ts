// viewerTheme.ts — what this phone shows under the campus's "Viewer display options": whether there is a
// Display & accessibility section and what is in it, which look shows (the visitor's saved choice for this
// campus, the looks the campus offers, the phone's own light/dark and contrast settings) and which of the
// visitor's display choices apply. The rules are pure in core (displayRules, pickViewerTheme,
// allowedDisplayChoices); this file only feeds them and keeps the answer.
//
// A saved look that is no longer offered is forgotten. A saved display choice whose option the campus hid is
// not applied (but kept on the phone, for other campuses or a later map that shows it again). Either way the
// phone says so once (per campus, until it changes again), and only when what shows actually changed.
import {
  allowedDisplayChoices,
  ALL_DISPLAY_OPTIONS,
  displayDroppedNote,
  displayRules,
  pickViewerTheme,
  withInterfaceRules,
  type DisplayRules,
  type PickedTheme,
  type ViewerThemes,
} from '@campus-nav/core';
import { campus, subscribeTheme } from './floor';
import { getDisplay, setDisplay, subscribeDisplay, type Display } from './display';
import { campusInterface } from './viewerInterface';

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
const motionQuery = media('(prefers-reduced-motion: reduce)');

/** The phone's light/dark setting: true = dark, false = light, null = it doesn't say. */
export function phoneDark(): boolean | null {
  if (darkQuery?.matches) return true;
  if (lightQuery?.matches) return false;
  return null;
}
export const phoneMoreContrast = (): boolean => !!contrastQuery?.matches;
export const phoneReducesMotion = (): boolean => !!motionQuery?.matches;

export const campusSettings = (): ViewerThemes | undefined => campus.manifest.viewerThemes;
export const savedThemeChoice = (): string | null => getDisplay().themes[campus.manifest.campusId] ?? null;

let picked: PickedTheme = { id: 'campus', auto: false, reason: 'old-map', dropped: null };
let rules: DisplayRules = { section: true, themePicker: false, options: ALL_DISPLAY_OPTIONS };
let shown: Display = getDisplay();
let note: string | null = null;
const listeners = new Set<() => void>();
// Until the map to show has loaded, the bundled sample stands in: nothing the visitor chose is forgotten or noted then.
let mapLoaded = false;

const same = (a: PickedTheme, b: PickedTheme) => a.id === b.id && a.auto === b.auto && a.reason === b.reason && a.dropped === b.dropped;
const sameRules = (a: DisplayRules, b: DisplayRules) => JSON.stringify(a) === JSON.stringify(b);

/** Works it all out again (new map, new choice, the phone's settings changed). */
function refresh(): void {
  const settings = campusSettings();
  const d = getDisplay();
  const nextRules = withInterfaceRules(displayRules(settings), campusInterface());
  const next = pickViewerTheme({ settings, saved: savedThemeChoice(), phoneDark: phoneDark(), phoneMoreContrast: phoneMoreContrast() });
  const kept = allowedDisplayChoices({ contrast: d.contrast, text: d.text, motion: d.motion }, nextRules);
  // Only what changes what the visitor sees is worth a note: a dropped look that isn't the one showing now,
  // reduced motion the phone itself doesn't already ask for.
  const lookGone = next.dropped && next.dropped !== next.id && !(next.dropped === 'auto' && next.reason === 'phone-scheme') ? next.dropped : null;
  // (A text size the campus no longer lets visitors change goes back quietly.)
  const settingsGone = kept.dropped.filter((k) => !(k === 'motion' && phoneReducesMotion()) && !(k === 'text' && campusInterface()?.viewerChoices === false));
  const id = campus.manifest.campusId;
  const settingsSig = settingsGone.join('|');
  const noted = d.noted[id] ?? '';
  const nextShown = { ...d, ...kept.choices };
  const shownChanged = JSON.stringify(shown) !== JSON.stringify(nextShown);
  let changed = !same(picked, next) || !sameRules(rules, nextRules) || shownChanged;
  picked = next;
  rules = nextRules;
  if (shownChanged) shown = nextShown; // the same object while nothing changed (React reads it often)
  if (!mapLoaded) {
    if (changed) listeners.forEach((l) => l());
    return;
  }
  const newSettings = settingsSig && settingsSig !== noted ? settingsGone : [];
  if (lookGone || newSettings.length) {
    note = displayDroppedNote(lookGone, newSettings, settings?.custom);
    changed = true;
  }
  const patch: Partial<Display> = {};
  if (next.dropped) {
    patch.themes = { ...d.themes }; // a look no longer offered is forgotten
    delete patch.themes[id];
  }
  if (settingsSig !== noted) {
    patch.noted = { ...d.noted }; // said once per campus, until what is hidden changes
    if (settingsSig) patch.noted[id] = settingsSig;
    else delete patch.noted[id];
  }
  if (patch.themes || patch.noted) setDisplay(patch); // calls refresh again: nothing new then
  if (changed) listeners.forEach((l) => l());
}

export const getPickedTheme = (): PickedTheme => picked;
/** Whether the section, the theme picker and each option show on this map. */
export const getDisplayRules = (): DisplayRules => rules;
/** The visitor's display choices as they apply on this map (a hidden option counts as off). */
export const getShownDisplay = (): Display => shown;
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

subscribeTheme(() => {
  mapLoaded = true; // a map was loaded (published, saved, the sample, or the Studio's)
  refresh();
});
subscribeDisplay(refresh);
for (const q of [darkQuery, lightQuery, contrastQuery, motionQuery]) q?.addEventListener?.('change', refresh);
refresh();

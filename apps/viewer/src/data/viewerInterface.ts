// viewerInterface.ts — what this phone shows under the campus's "Interface" settings: the layout, the density
// and which optional elements. The rules are pure in core (pickInterface); this file feeds them the published
// settings (or the Studio preview's) and the visitor's saved choices, and keeps the answer.
import { displayRules, pickInterface, type Density, type LayoutId, type PickedInterface, type ViewerInterface } from '@campus-nav/core';
import { useSyncExternalStore } from 'react';
import { campus, subscribeTheme } from './floor';
import { KIOSK_LINK } from './campusLink';
import { getDisplay, setDisplay, subscribeDisplay } from './display';

let preview: ViewerInterface | null = null; // sent by the Studio while designing
let previewLayout: LayoutId | null = null; // the layout being looked at in the Studio, offered or not
let inPreview = false;

/** The campus's settings (undefined: an older map). */
export const campusInterface = (): ViewerInterface | undefined => (inPreview ? (preview ?? undefined) : campus.manifest.viewerInterface);

const work = (): PickedInterface => {
  const id = campus.manifest.campusId;
  const d = getDisplay();
  const saved = inPreview ? {} : { layout: d.layouts[id] ?? null, density: d.densities[id] ?? null };
  const now = pickInterface(campusInterface(), saved, displayRules(campus.manifest.viewerThemes).section, KIOSK_LINK && !inPreview);
  return inPreview && previewLayout ? { ...now, layout: previewLayout } : now;
};

let picked = work();
const listeners = new Set<() => void>();
function refresh(): void {
  const next = work();
  if (JSON.stringify(next) === JSON.stringify(picked)) return;
  picked = next;
  listeners.forEach((l) => l());
}
subscribeTheme(refresh); // a map was loaded
subscribeDisplay(refresh);

export const getInterface = (): PickedInterface => picked;
export function subscribeInterface(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const useInterface = (): PickedInterface => useSyncExternalStore(subscribeInterface, getInterface);

/** The Studio's phone preview shows these settings and no saved choices. */
export function setPreviewInterface(settings: ViewerInterface | null, layout: LayoutId | null = null): void {
  inPreview = true;
  previewLayout = layout;
  preview = settings;
  refresh();
}

/** The visitor's choices, remembered on this phone for this campus. */
export const chooseLayout = (id: LayoutId) => setDisplay({ layouts: { ...getDisplay().layouts, [campus.manifest.campusId]: id } });
export const chooseDensity = (id: Density) => setDisplay({ densities: { ...getDisplay().densities, [campus.manifest.campusId]: id } });

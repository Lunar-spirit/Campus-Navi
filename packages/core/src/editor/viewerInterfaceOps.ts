// viewerInterfaceOps.ts — the Design tab's "Interface" settings (doc.project.viewerInterface): layouts, density,
// optional elements, buttons, text size, sheet height and fading. Only owners and publishers may change them
// (the database checks it). Exported into campus.json as `viewerInterface`; never set = the standard interface.
import { DEFAULT_VIEWER_INTERFACE, LAYOUT_IDS, ViewerInterfaceSchema, type EffectId, type Effects, type InterfaceElement, type LayoutId, type ViewerInterface } from '../schema';
import { isPhoneLayout } from '../design/viewerInterface';
import { projectOf } from './project';
import type { Project, StudioDoc } from './doc';

const complete = (s: ViewerInterface): ViewerInterface => (s.effects && s.kioskResetS ? s : ViewerInterfaceSchema.parse(s)); // saved before the effects existed
export const docViewerInterface = (doc: StudioDoc): ViewerInterface => {
  const s = projectOf(doc).viewerInterface;
  return s ? complete(s) : DEFAULT_VIEWER_INTERFACE;
};

/** Changes any of the plain settings. */
export function setViewerInterface(doc: StudioDoc, change: Partial<Omit<ViewerInterface, 'layouts' | 'defaultLayout' | 'show' | 'effects'>>): StudioDoc {
  return { ...doc, project: { ...projectOf(doc), viewerInterface: { ...docViewerInterface(doc), ...change } } };
}

const withLayouts = (doc: StudioDoc, layouts: LayoutId[], defaultLayout: LayoutId): StudioDoc => ({
  ...doc,
  project: { ...projectOf(doc), viewerInterface: { ...docViewerInterface(doc), layouts: LAYOUT_IDS.filter((id) => layouts.includes(id)), defaultLayout } },
});

/** Ticks or unticks a layout; the last phone layout stays, and unticking the default makes the first ticked one the default. */
export function setLayoutOffered(doc: StudioDoc, id: LayoutId, offered: boolean): StudioDoc {
  const s = docViewerInterface(doc);
  if (offered) return withLayouts(doc, [...s.layouts, id], s.defaultLayout);
  const left = s.layouts.filter((x) => x !== id);
  const phones = left.filter(isPhoneLayout);
  if (!phones.length) return doc;
  return withLayouts(doc, left, s.defaultLayout === id ? phones[0] : s.defaultLayout);
}

/** The layout phones start with (ticked too). */
export function setDefaultLayout(doc: StudioDoc, id: LayoutId): StudioDoc {
  if (!isPhoneLayout(id)) return doc;
  return withLayouts(doc, [...docViewerInterface(doc).layouts, id], id);
}

/** Shows or hides one optional element. */
export function setElementShown(doc: StudioDoc, element: InterfaceElement, shown: boolean): StudioDoc {
  const s = docViewerInterface(doc);
  return { ...doc, project: { ...projectOf(doc), viewerInterface: { ...s, show: { ...s.show, [element]: shown } } } };
}

/** Switches one effect. */
export const setEffect = (doc: StudioDoc, id: EffectId, on: boolean): StudioDoc => setEffects(doc, { ...docViewerInterface(doc).effects, [id]: on });
/** All at once ("Minimal effects", "Full effects"). */
export function setEffects(doc: StudioDoc, effects: Effects): StudioDoc {
  return { ...doc, project: { ...projectOf(doc), viewerInterface: { ...docViewerInterface(doc), effects: { ...effects } } } };
}

/** campus.json's `viewerInterface` (undefined when never set). The default is always one of the layouts. */
export function exportViewerInterface(p: Project): ViewerInterface | undefined {
  const s = p.viewerInterface;
  return s && { ...complete(s), layouts: LAYOUT_IDS.filter((id) => s.layouts.includes(id) || s.defaultLayout === id) };
}

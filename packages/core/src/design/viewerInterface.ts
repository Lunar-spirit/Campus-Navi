// viewerInterface.ts — the "Interface" rules: which layout a phone uses, how dense it is and which optional
// elements show. Pure: the published settings and the visitor's saved choices in, what to show out.
//
// Rules
// - A map without these settings (published before they existed) gets the defaults: Classic, Comfortable.
// - Phones offer the allowed layouts (the default is always one of them). The layout picker shows only while the
//   Display & accessibility section shows, "Let viewers choose a layout" is on and there are at least two.
// - "Let viewers change density and text size" shows the density choice there, and allows the text size choice
//   (which "Viewer display options" can still hide on its own).
// - A saved choice that isn't offered any more is quietly not used; it stays saved in case it comes back.
import { DEFAULT_VIEWER_INTERFACE, EFFECT_IDS, LAYOUT_IDS, type Density, type InterfaceElement, type LayoutId, type ViewerInterface } from '../schema';
import type { Theme } from '../theme';
import { EFFECTS, FULL_EFFECTS, MINIMAL_EFFECTS, sameEffects } from './effects';
import type { DisplayRules } from './viewerThemes';

export const LAYOUTS: Record<LayoutId, { name: string; description: string }> = {
  classic: { name: 'Classic', description: 'Map on top, a sheet with the search or the directions below.' },
  minimal: { name: 'Minimal', description: 'Just a search bar and the route. Everything else is behind More.' },
  dashboard: { name: 'Dashboard', description: 'Home cards: next class, today’s events, quick places, recents.' },
  immersive: { name: 'Immersive', description: 'The 3D map fills the screen, with a light overlay like in a game.' },
  kiosk: { name: 'Kiosk', description: 'Large text for a lobby tablet or TV. Opens only from the Kiosk link.' },
};

export const DENSITIES: Record<Density, string> = { compact: 'Compact', comfortable: 'Comfortable', spacious: 'Spacious' };

/** The optional elements, in the order the Studio lists them. */
export const INTERFACE_ELEMENTS: Array<{ id: InterfaceElement; label: string; hint: string }> = [
  { id: 'quickChips', label: 'Quick chips', hint: 'Restrooms, Canteen… under the search bar.' },
  { id: 'recents', label: 'Recents and favourites', hint: 'Listed when the search opens; stars on rooms.' },
  { id: 'floorChip', label: 'Floor chip', hint: 'Shows the floor and lets visitors look at others.' },
  { id: 'modeSwitch', label: 'Mode switch', hint: 'Steps, Walk, Auto, Camera, AR. Hidden: phones start in Walk.' },
  { id: 'threeD', label: '3D toggle', hint: 'Flat map or 3D blocks.' },
  { id: 'compass', label: 'Compass / reset button', hint: 'Shows north; a tap turns the map back.' },
  { id: 'scaleBar', label: 'Scale bar', hint: 'A small “10 m” line on the map.' },
  { id: 'distance', label: 'Distance and arrival time', hint: '“74 m · arrive 10:42”.' },
  { id: 'progressBar', label: 'Progress bar', hint: 'How far along the route; can be dragged.' },
  { id: 'nextTurn', label: 'Next-turn pill', hint: '“In 6 m, turn left”, on the sheet and over the camera.' },
  { id: 'share', label: 'Share button', hint: 'Sends a link to the room.' },
];

/** The kiosk layout is for a screen in the lobby: it has its own link and is never a phone's layout. */
export const isPhoneLayout = (id: LayoutId): boolean => id !== 'kiosk';

/** The layouts phones offer, in list order: allowed ∪ default (Classic when only the kiosk is ticked). */
export function offeredLayouts(s: ViewerInterface | undefined): LayoutId[] {
  const i = s ?? DEFAULT_VIEWER_INTERFACE;
  const out = LAYOUT_IDS.filter((id) => isPhoneLayout(id) && (i.layouts.includes(id) || i.defaultLayout === id));
  return out.length ? out : ['classic'];
}
/** The Kiosk link works on this campus. */
export const kioskOffered = (s: ViewerInterface | undefined): boolean => !!s?.layouts.includes('kiosk');

export interface SavedInterface {
  layout?: string | null;
  density?: string | null;
}

export interface PickedInterface extends Omit<ViewerInterface, 'layouts' | 'defaultLayout' | 'layoutChoice' | 'viewerChoices'> {
  layout: LayoutId;
  layoutPicker: boolean; // offered in Display & accessibility
  densityPicker: boolean;
}

/** What this phone shows (see the rules at the top). `section`: Display & accessibility shows at all. */
export function pickInterface(s: ViewerInterface | undefined, saved: SavedInterface, section: boolean, kiosk = false): PickedInterface {
  const { layouts: _l, defaultLayout: wanted, layoutChoice, viewerChoices, ...look } = s ?? DEFAULT_VIEWER_INTERFACE;
  const offered = offeredLayouts(s);
  const defaultLayout = offered.includes(wanted) ? wanted : offered[0];
  const atKiosk = kiosk && kioskOffered(s); // the Kiosk link: that layout, and nothing for passers-by to change
  const layoutPicker = !atKiosk && section && layoutChoice && offered.length > 1;
  const densityPicker = !atKiosk && section && viewerChoices;
  return {
    ...look,
    layout: atKiosk ? 'kiosk' : layoutPicker && offered.includes(saved.layout as LayoutId) ? (saved.layout as LayoutId) : defaultLayout,
    density: densityPicker && saved.density && saved.density in DENSITIES ? (saved.density as Density) : look.density,
    layoutPicker,
    densityPicker,
  };
}

/** The display rules with "Let viewers change density and text size" applied. */
export function withInterfaceRules(rules: DisplayRules, s: ViewerInterface | undefined): DisplayRules {
  if (!s || s.viewerChoices || !rules.options.largeText) return rules;
  return { ...rules, options: { ...rules.options, largeText: false } };
}

/** A look with the campus's instruction text size (Interface → "Instruction text"). */
export function withInstructionSize(look: Theme, size: ViewerInterface['instructionText']): Theme {
  if (size === 'normal') return look;
  let big = instructionCache.get(look);
  if (!big) instructionCache.set(look, (big = { ...look, ui: { ...look.ui, instructionSizePx: Math.round(look.ui.instructionSizePx * look.layout.largeInstructionScale) } }));
  return big;
}
const instructionCache = new WeakMap<Theme, Theme>();

type Loose = Partial<ViewerInterface> | null | undefined;

/** The change history line ("allowed the Minimal layout, set density to Compact, hid quick chips"). */
export function viewerInterfaceChangeText(before: Loose, after: Loose): string {
  if (before && !after) return 'went back to the standard interface for visitors';
  const full = (x: Loose): ViewerInterface => ({ ...DEFAULT_VIEWER_INTERFACE, ...x, show: { ...DEFAULT_VIEWER_INTERFACE.show, ...x?.show }, effects: { ...DEFAULT_VIEWER_INTERFACE.effects, ...x?.effects } });
  const [b, a] = [full(before), full(after)];
  const parts: string[] = [];
  const name = (id: LayoutId) => LAYOUTS[id]?.name ?? id;
  const added = a.layouts.filter((id) => !b.layouts.includes(id));
  const removed = b.layouts.filter((id) => !a.layouts.includes(id));
  if (added.length) parts.push(`allowed the ${added.map(name).join(', ')} layout${added.length > 1 ? 's' : ''}`);
  if (removed.length) parts.push(`stopped offering the ${removed.map(name).join(', ')} layout${removed.length > 1 ? 's' : ''}`);
  if (a.defaultLayout !== b.defaultLayout) parts.push(`made ${name(a.defaultLayout)} the default layout`);
  if (a.layoutChoice !== b.layoutChoice) parts.push(a.layoutChoice ? 'let visitors choose a layout' : 'stopped visitors choosing a layout');
  if (a.density !== b.density) parts.push(`set density to ${DENSITIES[a.density] ?? a.density}`);
  const changed = INTERFACE_ELEMENTS.filter((e) => a.show[e.id] !== b.show[e.id]);
  const list = (on: boolean) => changed.filter((e) => a.show[e.id] === on).map((e) => (/^[A-Z][a-z]/.test(e.label) ? e.label[0].toLowerCase() + e.label.slice(1) : e.label)).join(', ');
  if (list(true)) parts.push(`showed ${list(true)}`);
  if (list(false)) parts.push(`hid ${list(false)}`);
  if (a.buttons !== b.buttons) parts.push(a.buttons === 'icons' ? 'made buttons icons only' : 'gave buttons labels');
  if (a.instructionText !== b.instructionText) parts.push(`set the instruction text to ${a.instructionText}`);
  if (a.sheetStart !== b.sheetStart) parts.push(`set the sheet to start ${a.sheetStart}`);
  if (a.fadeControls !== b.fadeControls) parts.push(a.fadeControls ? 'let the map buttons fade while walking' : 'kept the map buttons from fading');
  else if (a.fadeDelayS !== b.fadeDelayS) parts.push(`set the map buttons to fade after ${a.fadeDelayS} s`);
  if (a.viewerChoices !== b.viewerChoices) parts.push(a.viewerChoices ? 'let visitors change density and text size' : 'stopped visitors changing density and text size');
  if (!sameEffects(a.effects, b.effects)) {
    const names = (on: boolean) => EFFECTS.filter((e) => EFFECT_IDS.includes(e.id) && a.effects[e.id] === on && b.effects[e.id] !== on).map((e) => e.label.toLowerCase().replace('x-ray', 'X-ray')).join(', ');
    if (sameEffects(a.effects, MINIMAL_EFFECTS)) parts.push('chose minimal effects');
    else if (sameEffects(a.effects, FULL_EFFECTS)) parts.push('chose full effects');
    else {
      if (names(true)) parts.push(`turned on the effects ${names(true)}`);
      if (names(false)) parts.push(`turned off the effects ${names(false)}`);
    }
  }
  if (a.kioskResetS !== b.kioskResetS) parts.push(`set the kiosk to start over after ${a.kioskResetS} s`);
  return parts.length ? parts.join(', ') : 'saved the interface for visitors';
}

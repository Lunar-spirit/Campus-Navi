// appCommands.ts — the list of everything the Studio can do (see commands.ts for who reads it).
import {
  addFloor,
  alignItems,
  arrangeOf,
  buildingFloors,
  clearMarks,
  connectedPath,
  distributeItems,
  gridOf,
  groupItems,
  groupOf,
  layersOf,
  markItems,
  openOutdoor,
  projectFloorName,
  projectFloors,
  projectOf,
  sameAsSelected,
  selectAll,
  setGrid,
  setLayer,
  switchFloor,
  ungroupItems,
  generateWalls,
  OUTDOOR_ID,
  type AlignTo,
  type LayerId,
  type SelectAll,
  type StudioDoc,
} from '@campus-nav/core';
import type { Tool } from '../map/StudioMap';
import type { Command } from './commands';
import type { Editing } from './useEditing';

export interface AppActions {
  doc: StudioDoc;
  editing: Editing;
  edit: (next: StudioDoc, mergeKey?: string) => boolean;
  readOnly: boolean;
  practice: boolean;
  canUndo: boolean;
  canRedo: boolean;
  travel: (type: 'undo' | 'redo') => void;
  tools: Array<{ id: Tool; label: string; key: string }>;
  setTool: (t: Tool) => void;
  tabs: Array<[string, string]>;
  setTab: (t: string) => void;
  setMode: (m: 'map' | 'design') => void;
  lasso: boolean;
  setLasso: (on: boolean) => void;
  overview: boolean;
  setOverview: (on: boolean) => void;
  layersOpen: boolean;
  setLayersOpen: (on: boolean) => void;
  zoomTo: (what: 'floor' | 'selection') => void;
  openPalette: () => void;
  openShortcuts: () => void;
  openPasteTo: () => void;
  focusFind: () => void;
}

const ALIGN: Array<[AlignTo, string]> = [
  ['left', 'Align left edges'],
  ['center-x', 'Align centres in a column'],
  ['right', 'Align right edges'],
  ['top', 'Align top edges'],
  ['center-y', 'Align centres in a row'],
  ['bottom', 'Align bottom edges'],
];
const KINDS: Array<[SelectAll, string]> = [
  [{ kind: 'room' }, 'rooms'],
  [{ kind: 'door' }, 'doors'],
  [{ kind: 'path' }, 'paths'],
  [{ kind: 'node' }, 'path points and doors'],
  [{ kind: 'wall' }, 'walls'],
  [{ kind: 'decor' }, 'decoration'],
  [{ kind: 'sticker' }, 'stickers'],
  [{ kind: 'landmark' }, 'landmarks'],
  [{ kind: 'exit' }, 'exits'],
];
const LAYER_NAMES: Array<[LayerId, string]> = [
  ['rooms', 'rooms'],
  ['paths', 'paths'],
  ['walls', 'walls'],
  ['decor', 'decoration'],
  ['stickers', 'stickers'],
  ['places', 'landmarks and exits'],
  ['labels', 'labels'],
];

export function appCommands(a: AppActions): Command[] {
  const { doc, editing: s, edit, readOnly } = a;
  const none = !s.selected.length;
  const cant = none || readOnly;
  const change = (id: string, group: Command['group'], label: string, keys: string[] | undefined, next: () => StudioDoc, off = cant, menu?: Command['menu']): Command => ({ id, group, label, keys, off, menu, run: () => edit(next()) });
  const grouped = s.selected.some((i) => groupOf(doc, i.id));
  const marks = arrangeOf(doc);
  const layers = layersOf(doc);
  const select = (what: SelectAll) => (a.setTool('select'), a.setTab('edit'), s.selectMany(selectAll(doc, what)));
  const outdoor = doc.floor.id === OUTDOOR_ID;
  const floors = projectFloors(doc);
  const here = floors.findIndex((f) => f.active);
  const sameBuilding = buildingFloors(doc, doc.floor.buildingId);
  const step = (by: number) => sameBuilding[sameBuilding.findIndex((f) => f.active) + by];

  const list: Command[] = [
    { id: 'undo', group: 'Edit', label: 'Undo', keys: ['Ctrl+Z'], off: !a.canUndo, always: true, run: () => a.travel('undo') },
    { id: 'redo', group: 'Edit', label: 'Redo', keys: ['Ctrl+Y', 'Ctrl+Shift+Z'], off: !a.canRedo, always: true, run: () => a.travel('redo') },
    { id: 'cut', group: 'Edit', label: 'Cut', keys: ['Ctrl+X'], off: cant, menu: 'item', run: s.cut },
    { id: 'copy', group: 'Edit', label: 'Copy', keys: ['Ctrl+C'], off: none, menu: 'item', run: () => void s.copy() },
    { id: 'paste', group: 'Edit', label: 'Paste here', keys: ['Ctrl+V'], off: readOnly, menu: 'both', run: s.pasteAtCursor },
    { id: 'paste-same', group: 'Edit', label: 'Paste at the same position', keys: ['Ctrl+Shift+V'], off: readOnly, menu: 'map', run: () => s.pasteSamePlace() },
    { id: 'paste-to', group: 'Edit', label: none ? 'Paste to floor…' : 'Copy to floor…', off: a.practice, menu: 'both', run: a.openPasteTo },
    { id: 'duplicate', group: 'Edit', label: 'Duplicate', keys: ['Ctrl+D'], off: cant, menu: 'item', run: s.duplicate },
    { id: 'delete', group: 'Edit', label: 'Delete', keys: ['Delete', 'Backspace'], off: cant, menu: 'item', run: s.remove },

    { id: 'select-all', group: 'Selection', label: 'Select everything', keys: ['Ctrl+A'], menu: 'map', run: () => select({ kind: 'everything' }) },
    { id: 'deselect', group: 'Selection', label: s.inside ? 'Leave the group' : 'Select nothing', keys: ['Escape'], off: none, run: s.escape },
    { id: 'same', group: 'Selection', label: 'Select the same as selected', off: none, menu: 'item', run: () => s.selectMany(sameAsSelected(doc, s.selected)) },
    { id: 'connected', group: 'Selection', label: 'Select the connected path', off: !connectable(s), menu: 'item', run: () => s.selectMany(connectedPath(doc, s.selected)) },
    { id: 'find', group: 'Selection', label: 'Find and select…', keys: ['Ctrl+F'], run: a.focusFind },
    { id: 'lasso', group: 'Selection', label: a.lasso ? 'Drag selects with a box' : 'Drag selects with a lasso', keys: ['O'], run: () => (a.setTool('select'), a.setLasso(!a.lasso)) },
    ...KINDS.map(([what, name]): Command => ({ id: `all-${what.kind}`, group: 'Selection', label: `Select all ${name}`, run: () => select(what) })),

    { id: 'rotate-right', group: 'Arrange', label: 'Turn 90° right', keys: [']'], off: cant, menu: 'item', run: () => s.transform((center) => ({ do: 'rotate', deg: 90, center })) },
    { id: 'rotate-left', group: 'Arrange', label: 'Turn 90° left', keys: ['['], off: cant, menu: 'item', run: () => s.transform((center) => ({ do: 'rotate', deg: -90, center })) },
    { id: 'flip-h', group: 'Arrange', label: 'Flip left to right', keys: ['Shift+H'], off: cant, menu: 'item', run: () => s.transform((center) => ({ do: 'flip', axis: 'horizontal', center })) },
    { id: 'flip-v', group: 'Arrange', label: 'Flip top to bottom', keys: ['Shift+V'], off: cant, menu: 'item', run: () => s.transform((center) => ({ do: 'flip', axis: 'vertical', center })) },
    { id: 'scale', group: 'Arrange', label: 'Scale…', off: cant, run: () => s.askScale() },
    ...ALIGN.map(([to, label]) => change(`align-${to}`, 'Arrange', label, undefined, () => alignItems(doc, s.selected, to), readOnly || s.selected.length < 2)),
    change('distribute-x', 'Arrange', 'Spread evenly left to right', undefined, () => distributeItems(doc, s.selected, 'x'), readOnly || s.selected.length < 3),
    change('distribute-y', 'Arrange', 'Spread evenly top to bottom', undefined, () => distributeItems(doc, s.selected, 'y'), readOnly || s.selected.length < 3),
    change('group', 'Arrange', 'Group', ['Ctrl+G'], () => groupItems(doc, s.selected), readOnly || s.selected.length < 2, 'item'),
    change('ungroup', 'Arrange', 'Ungroup', ['Ctrl+Shift+G'], () => ungroupItems(doc, s.selected), cant || !grouped, 'item'),
    change('lock', 'Arrange', 'Lock', ['Ctrl+Shift+L'], () => markItems(doc, s.selected, 'locked', true), cant, 'item'),
    change('hide', 'Arrange', 'Hide in the Studio', ['Ctrl+Shift+H'], () => markItems(doc, s.selected, 'hidden', true), cant, 'item'),
    change('unlock-all', 'Arrange', `Unlock everything (${marks.locked.length})`, undefined, () => clearMarks(doc, 'locked'), readOnly || !marks.locked.length, 'map'),
    change('show-all', 'Arrange', `Show everything hidden (${marks.hidden.length})`, undefined, () => clearMarks(doc, 'hidden'), readOnly || !marks.hidden.length, 'map'),

    { id: 'zoom-floor', group: 'View', label: 'Zoom to the floor', keys: ['Shift+1'], menu: 'map', run: () => a.zoomTo('floor') },
    { id: 'zoom-selection', group: 'View', label: 'Zoom to the selection', keys: ['Shift+2'], off: none, menu: 'item', run: () => a.zoomTo('selection') },
    { id: 'layers', group: 'View', label: 'Layers…', menu: 'map', run: () => a.setLayersOpen(!a.layersOpen) },
    { id: 'overview', group: 'View', label: a.overview ? 'Hide the overview map' : 'Show the overview map', run: () => a.setOverview(!a.overview) },
    { id: 'grid', group: 'View', label: gridOf(doc).visible ? 'Hide the grid' : 'Show the grid', keys: ['G'], off: readOnly, run: () => edit(setGrid(doc, { visible: !gridOf(doc).visible })) },
    { id: 'plan', group: 'View', label: doc.plan.visible ? 'Hide the background plan' : 'Show the background plan', off: readOnly, run: () => edit({ ...doc, plan: { ...doc.plan, visible: !doc.plan.visible } }) },
    ...LAYER_NAMES.map(([id, name]): Command => ({ id: `layer-${id}`, group: 'View', label: `${layers.hidden.includes(id) ? 'Show' : 'Hide'} ${name}`, off: readOnly, run: () => edit(setLayer(doc, id, 'hidden', !layers.hidden.includes(id))) })),
    ...LAYER_NAMES.slice(0, -1).map(([id, name]): Command => ({ id: `lock-${id}`, group: 'View', label: `${layers.locked.includes(id) ? 'Unlock' : 'Lock'} all ${name}`, off: readOnly, run: () => edit(setLayer(doc, id, 'locked', !layers.locked.includes(id))) })),
    { id: 'palette', group: 'View', label: 'All actions…', keys: ['Ctrl+K'], menu: 'map', always: true, run: a.openPalette },
    { id: 'shortcuts', group: 'View', label: 'Keyboard and mouse', keys: ['?'], run: a.openShortcuts },

    ...a.tools.map((t): Command => ({ id: `tool-${t.id}`, group: 'Tools', label: `${t.label} tool`, keys: t.key ? [t.key] : undefined, off: readOnly && t.id !== 'select' && t.id !== 'measure', run: () => a.setTool(t.id) })),
    { id: 'walls', group: 'Tools', label: 'Rebuild walls from room outlines', off: readOnly, run: () => edit(generateWalls(doc)) },
  ];
  if (!a.practice) {
    list.push(
      { id: 'floor-up', group: 'Floors', label: 'Go one floor up', keys: ['PageUp'], off: outdoor || !step(1), run: () => edit(switchFloor(doc, step(1)!.floor.id)) },
      { id: 'floor-down', group: 'Floors', label: 'Go one floor down', keys: ['PageDown'], off: outdoor || !step(-1), run: () => edit(switchFloor(doc, step(-1)!.floor.id)) },
      ...floors.filter((f, i) => i !== here && f.floor.id !== OUTDOOR_ID).map((f): Command => ({ id: `open-${f.floor.id}`, group: 'Floors', label: `Open ${projectFloorName(doc, f.floor.id)}`, run: () => edit(switchFloor(doc, f.floor.id)) })),
      { id: 'open-outside', group: 'Floors', label: 'Open the outside', off: outdoor, run: () => edit(openOutdoor(doc)) },
      ...projectOf(doc).buildings.map((b): Command => ({ id: `add-floor-${b.id}`, group: 'Floors', label: `Add a floor to ${b.name}`, run: () => edit(addFloor(doc, b.id)) })),
      { id: 'floors-panel', group: 'Floors', label: 'Arrange floors and buildings…', run: () => a.setTab('campus') },
      { id: 'mode-map', group: 'Go to', label: 'Map', run: () => a.setMode('map') },
      { id: 'mode-design', group: 'Go to', label: 'Design', run: () => a.setMode('design') },
    );
  }
  list.push(...a.tabs.map(([id, label]): Command => ({ id: `tab-${id}`, group: 'Go to', label, run: () => (a.setMode('map'), a.setTab(id)) })));
  return list;
}

const connectable = (s: Editing) => s.selected.some((i) => i.kind === 'node' || i.kind === 'edge' || i.kind === 'room');

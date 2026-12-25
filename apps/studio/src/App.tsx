// App.tsx — the Studio: trace a floor plan into a map the phone app can route on.
// Steps: upload plan → calibrate → rooms → paths → doors → landmarks → check → route test → export.
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import DesignPanel from './design/DesignPanel';
import InterfacePanel from './design/InterfacePanel';
import ViewerThemesPanel from './design/ViewerThemesPanel';
import EditingLookBar from './design/EditingLookBar';
import PhonePreview from './design/PhonePreview';
import { sendThemeToPreview } from './design/previewChannel';
import {
  addClosure,
  addDecor,
  addExit,
  addLandmark,
  closedEdgesHere,
  extrasOf,
  updateClosure,
  updateExit,
  toggleClosureEdge,
  EXIT_NAMES,
  type ExitKind,
  addRoom,
  calibrate,
  createPracticeDoc,
  createStudioDoc,
  defaultTheme,
  floorGuide,
  practicePlanSvg,
  practiceTasks,
  exportMap,
  gridOf,
  historyInit,
  historyPush,
  historyRedo,
  historyUndo,
  lintFloor,
  lintLinks,
  describeSelection,
  itemCenter,
  itemName,
  selectAll,
  selectionBox,
  transformItems,
  withGroups,
  type Bounds,
  projectFloors,
  setPlanImage,
  suggestDoors,
  acceptDoor,
  polygonCenter,
  switchFloor,
  syncShafts,
  addStickerAt,
  ghostFloor,
  moveSticker,
  placedBuildings,
  projectFloorName,
  projectOf,
  restoreFloor,
  setGpsPoint,
  suggestStickerSpots,
  OUTDOOR_ID,
  type History,
  type LintIssue,
  type Point,
  type StudioDoc,
  type Theme,
  CAMPUS_THEME,
  docViewerThemes,
  themeOffered,
  deleteCustomTheme,
  duplicateTheme,
  renameCustomTheme,
  setCustomThemeLook,
  studioThemeLook,
} from '@campus-nav/core';
import Dialog, { plainButton, primaryButton } from './components/Dialog';
import { appCommands } from './editing/appCommands';
import { CommandPalette, ShortcutSheet } from './editing/CommandPalette';
import { matchesKey } from './editing/commands';
import ContextMenu from './editing/ContextMenu';
import CopyOptions from './editing/CopyOptions';
import LayersPanel from './editing/LayersPanel';
import { FindAndSelect, SelectionPanel } from './editing/SelectionPanel';
import { useEditing } from './editing/useEditing';
import { floorBox } from './map/Overview';
import StudioMap, { type Context, type DecorKind, type RegionTool, type Selection, type Tool } from './map/StudioMap';
import { DecorToolOptions, GridBar } from './panels/DecorPanel';
import { CampusPanel, FloorBar } from './panels/CampusPanel';
import RoomForm from './panels/RoomForm';
import { CheckPanel, EditPanel, FilesPanel, RoutePanel } from './panels/Panels';
import VisitorsPanel, { type ClosureMode } from './panels/VisitorsPanel';
import CloudPanel, { type OnlinePage } from './cloud/CloudPanel';
import { useSession } from './cloud/session';
import TeamBar from './cloud/TeamBar';
import { useTeam } from './cloud/useTeam';
import { can } from './cloud/ui';
import GuideCard, { type CardStep } from './guide/GuideCard';
import Tip from './guide/Tip';
import { TAB_TIPS, TOOL_TIPS } from './guide/tips';
import { loadDoc, loadPlan, saveDoc, savePlan } from './state/storage';

type Action =
  | { type: 'edit'; doc: StudioDoc; merge?: { key: string; now: number } }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'load'; doc: StudioDoc }
  | { type: 'merged'; doc: StudioDoc; ids: string[]; campusToo: boolean } // other people's work arrived
  | { type: 'takeBack'; floorId: string; before: StudioDoc }; // this floor turned out to be someone else's

function reducer(h: History<StudioDoc>, a: Action): History<StudioDoc> {
  switch (a.type) {
    case 'edit':
      return historyPush(h, syncShafts(a.doc), a.merge); // stairs / lifts stay linked by name
    case 'undo':
      return historyUndo(h);
    case 'redo':
      return historyRedo(h);
    case 'load':
      return historyInit(syncShafts(a.doc));
    case 'merged':
      // Undo may never bring back the old state of a floor someone else has changed since.
      return { past: a.campusToo ? [] : h.past.map((d) => a.ids.reduce((x, id) => restoreFloor(x, id, a.doc), d)), present: syncShafts(a.doc), future: [] };
    case 'takeBack': {
      const at = h.past.indexOf(a.before);
      return { past: at >= 0 ? h.past.slice(0, at) : h.past, present: restoreFloor(h.present, a.floorId, a.before), future: [] };
    }
  }
}

const TOOLS: Array<{ id: Tool; label: string; key: string }> = [
  { id: 'select', label: 'Select / move', key: 'V' },
  { id: 'calibrate', label: 'Calibrate', key: 'C' },
  { id: 'room', label: 'Room', key: 'R' },
  { id: 'path', label: 'Path', key: 'P' },
  { id: 'door', label: 'Door', key: 'D' },
  { id: 'landmark', label: 'Landmark', key: 'L' },
  { id: 'sticker', label: 'QR sticker', key: 'S' },
  { id: 'decor', label: 'Decor', key: 'B' },
  { id: 'closure', label: 'Closure', key: 'K' },
  { id: 'exit', label: 'Exit', key: 'X' },
  { id: 'measure', label: 'Measure', key: 'M' },
];
/** Tools the practice floor leaves out. */
const NOT_IN_PRACTICE: Tool[] = ['decor', 'closure', 'exit', 'measure'];

type Tab = 'edit' | 'campus' | 'visitors' | 'check' | 'route' | 'files' | 'online';
type Mode = 'map' | 'design';
const MODE_KEY = 'campus-studio:mode';

function loadMode(): Mode {
  try {
    return sessionStorage.getItem(MODE_KEY) === 'design' ? 'design' : 'map';
  } catch {
    return 'map';
  }
}

function imageSize(url: string): Promise<{ widthPx: number; heightPx: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ widthPx: img.naturalWidth, heightPx: img.naturalHeight });
    img.onerror = reject;
    img.src = url;
  });
}

const PRACTICE_KEY = 'campus-studio:practising';
const PRACTICE_PLAN_URL = `data:image/svg+xml,${encodeURIComponent(practicePlanSvg())}`;

/** The real project, or the practice floor: two separate Studios, so practice can't change the real map. */
export default function App() {
  const [practice, setPractice] = useState(() => sessionStorage.getItem(PRACTICE_KEY) === '1');
  const [round, setRound] = useState(0); // starting over gives a fresh practice floor
  const go = (on: boolean) => {
    sessionStorage.setItem(PRACTICE_KEY, on ? '1' : '0');
    setPractice(on);
  };
  return (
    <Studio
      key={practice ? `practice-${round}` : 'map'}
      practice={practice}
      onPractice={go}
      onRestart={() => (saveDoc(createPracticeDoc(), true), setRound(round + 1))}
    />
  );
}

const GUIDE_KEY = 'campus-studio:guide';
const OVERVIEW_KEY = 'campus-studio:overview';

function Studio({ practice, onPractice: switchPractice, onRestart }: { practice: boolean; onPractice: (on: boolean) => void; onRestart: () => void }) {
  const [history, dispatch] = useReducer(reducer, undefined, () => historyInit(loadDoc(practice) ?? (practice ? createPracticeDoc() : createStudioDoc())));
  const doc = history.present;
  if (import.meta.env.DEV) (window as unknown as { __studioDoc: StudioDoc }).__studioDoc = doc; // live project, for automated checks
  const [planUrl, setPlanUrl] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [tab, setTab] = useState<Tab>('edit');
  const [onlinePage, setOnlinePage] = useState<OnlinePage>('draft');
  const [planReload, setPlanReload] = useState(0); // a draft opened from the cloud brought new plan images
  const [status, setStatus] = useState('');
  const [routeLine, setRouteLine] = useState<Point[] | null>(null);
  const [focus, setFocus] = useState<{ at: Point; key: number } | null>(null);
  const [roomDraft, setRoomDraft] = useState<Point[] | null>(null);
  const [calibrateLen, setCalibrateLen] = useState<number | null>(null);
  const [landmarkAt, setLandmarkAt] = useState<Point | null>(null);
  const [saved, setSaved] = useState(true);
  const [noPlan, setNoPlan] = useState(false); // chose to draw without a plan image
  const [mode, setModeState] = useState<Mode>(practice ? 'map' : loadMode);
  const [routeTested, setRouteTested] = useState(false); // practice: a route was shown
  const [guideOpen, setGuideOpenState] = useState(() => practice || localStorage.getItem(GUIDE_KEY) !== 'closed');
  const setGuideOpen = (open: boolean) => {
    setGuideOpenState(open);
    if (!practice) localStorage.setItem(GUIDE_KEY, open ? 'open' : 'closed');
  };
  const [sendStatus, setSendStatus] = useState('');
  const planBlob = useRef<Blob | null>(null);
  const [ghostOn, setGhostOn] = useState(true);
  const [showSpots, setShowSpots] = useState(false);
  const [gpsIndex, setGpsIndex] = useState(0);
  const outdoor = doc.floor.id === OUTDOOR_ID;
  const [decorKind, setDecorKind] = useState<DecorKind>('rect');
  const [decorPreset, setDecorPreset] = useState('lawn');
  const [regionTool, setRegionTool] = useState<RegionTool>('box');
  const [overview, setOverviewState] = useState(() => localStorage.getItem(OVERVIEW_KEY) !== 'off');
  const setOverview = (on: boolean) => {
    setOverviewState(on);
    localStorage.setItem(OVERVIEW_KEY, on ? 'on' : 'off');
  };
  const [layersOpen, setLayersOpen] = useState(false);
  const [fit, setFit] = useState<{ box: Bounds; key: number } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: Selection | null } | null>(null);
  const [palette, setPalette] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [pasteTo, setPasteTo] = useState(false);
  const [activeClosure, setActiveClosure] = useState<string | null>(null); // the closure the Closure tool changes
  const [closureMode, setClosureMode] = useState<ClosureMode>('lines');
  const [exitKind, setExitKind] = useState<ExitKind>('exit');

  const onPractice = (on: boolean) => {
    saveDoc(doc, practice); // the last change may not be saved yet
    switchPractice(on);
  };
  const session = useSession();
  const team = useTeam(doc, !practice, {
    onMerged: (d, ids, campusToo) => dispatch({ type: 'merged', doc: d, ids, campusToo }),
    onDenied: (floorId, before) => (dispatch({ type: 'takeBack', floorId, before }), setSelection(null), setRoomDraft(null)),
    onOpened: (d) => (dispatch({ type: 'load', doc: d }), setSelection(null), setRouteLine(null), setPlanReload((n) => n + 1)),
    onPlans: () => setPlanReload((n) => n + 1),
  });
  const now = useRef({ history, team });
  now.current = { history, team };
  /** False (with a message) when this change isn't possible: someone else is editing that floor, or no right to edit. */
  const allowed = useCallback((next: StudioDoc): boolean => {
    const refused = now.current.team.guard(now.current.history.present, syncShafts(next));
    if (refused) now.current.team.say(refused);
    return !refused;
  }, []);
  /** mergeKey: quick changes of the same setting (dragging a slider, typing) are one undo step. */
  const edit = useCallback(
    (next: StudioDoc, mergeKey?: string): boolean => {
      if (next === now.current.history.present || !allowed(next)) return false;
      dispatch({ type: 'edit', doc: next, merge: mergeKey ? { key: mergeKey, now: Date.now() } : undefined });
      return true;
    },
    [allowed],
  );
  const travel = useCallback(
    (type: 'undo' | 'redo') => {
      const { past, future } = now.current.history;
      const to = type === 'undo' ? past.at(-1) : future[0];
      if (to && allowed(to)) dispatch({ type });
    },
    [allowed],
  );
  const editing = useEditing(doc, edit, setStatus, () => {
    setTool('select');
    setTab('edit');
    setRouteLine(null);
  });
  const { selected, selection, setSelection } = editing;
  const theme = doc.theme ?? defaultTheme;
  // The look the Design controls change: the campus look, or one of the campus's custom looks for visitors.
  const [editingLook, setEditingLook] = useState<string>(CAMPUS_THEME);
  const customLook = editingLook === CAMPUS_THEME ? null : studioThemeLook(doc, editingLook);
  const designTheme = customLook ?? theme;
  useEffect(() => {
    if (editingLook !== CAMPUS_THEME && !customLook) setEditingLook(CAMPUS_THEME); // deleted, or undone
  }, [editingLook, customLook]);
  const editTheme = useCallback(
    (next: Theme, mergeKey?: string) => {
      const present = history.present;
      const changed =
        editingLook === CAMPUS_THEME
          ? edit({ ...present, theme: next }, mergeKey && `theme:${mergeKey}`)
          : edit(setCustomThemeLook(present, editingLook, next), mergeKey && `look:${editingLook}:${mergeKey}`);
      if (changed) sendThemeToPreview(next);
    },
    [history.present, edit, editingLook],
  );
  const pickLook = (id: string) => {
    setEditingLook(id);
    const look = id === CAMPUS_THEME ? theme : studioThemeLook(doc, id);
    if (look) sendThemeToPreview(look);
  };
  const viewerThemesLocked = team.active && !can(team.campus, 'publisher') ? 'Only owners and publishers can change the viewer display options. You can still copy and edit looks.' : null;
  const interfaceLocked = team.active && !can(team.campus, 'publisher') ? 'Only owners and publishers can change the interface.' : null;
  const setMode = (m: Mode) => {
    setModeState(m);
    try {
      sessionStorage.setItem(MODE_KEY, m);
    } catch {
      /* not remembered */
    }
  };
  const usedDecor = useMemo(() => new Set(projectFloors(doc).flatMap((f) => f.floor.decor.map((d) => d.preset))), [doc.floor.decor, doc.project]); // eslint-disable-line react-hooks/exhaustive-deps
  const usedTypes = useMemo(() => new Set(doc.floor.rooms.map((r) => r.type)), [doc.floor.rooms]);

  /** Dev only: the map and look go to the phone app; with no finished map yet, just the look. */
  const sendToPhone = async () => {
    const out = exportMap(doc);
    const body = out.ok ? out.files : { theme };
    try {
      const res = await fetch('/__publish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(await res.text());
      setSendStatus(out.ok ? 'Sent your map and this look. Reload the phone app to see it.' : 'Sent this look (your floor isn’t finished yet, so the phone shows the sample floor in it). Reload the phone app.');
    } catch (e) {
      setSendStatus(`Could not send to the phone app: ${(e as Error).message}`);
    }
  };

  // Each floor has its own plan image: show the one saved for the floor being edited.
  const firstFloor = useRef(doc.floor.id);
  useEffect(() => {
    if (practice) return setPlanUrl(PRACTICE_PLAN_URL);
    let live = true;
    setPlanUrl(null);
    planBlob.current = null;
    setNoPlan(false);
    void loadPlan(doc.floor.id, doc.floor.id === firstFloor.current).then((blob) => {
      if (!blob || !live) return;
      planBlob.current = blob;
      setPlanUrl(URL.createObjectURL(blob));
    });
    return () => {
      live = false;
    };
  }, [doc.floor.id, planReload, practice]);

  // Someone else has this floor now: back to looking.
  useEffect(() => {
    if (team.readOnly) setTool('select');
  }, [team.readOnly]);

  // Autosave every change (a moment after editing stops).
  useEffect(() => {
    setSaved(false);
    const t = window.setTimeout(() => setSaved(saveDoc(doc, practice)), 400);
    return () => window.clearTimeout(t);
  }, [doc, practice]);

  // ── Every action (commands.ts): keyboard, right-click menu, palette and shortcuts sheet ──
  const tabList = (
    [
      ['edit', 'Edit'],
      ['campus', 'Campus'],
      ['visitors', 'Visitors'],
      ['check', 'Check'],
      ['route', 'Route test'],
      ['files', 'Files'],
      ['online', 'Online'],
    ] as Array<[Tab, string]>
  ).filter(([id]) => !practice || (id !== 'files' && id !== 'online' && id !== 'visitors'));
  const zoomTo = (what: 'floor' | 'selection') => {
    const box = what === 'selection' ? selectionBox(doc.floor, selected) : floorBox(doc);
    if (box) setFit({ box, key: Date.now() });
  };
  const commands = appCommands({
    doc,
    editing,
    edit,
    readOnly: team.readOnly,
    practice,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    travel: (to) => (editing.setNotes([]), travel(to)),
    tools: TOOLS.filter((t) => !practice || !NOT_IN_PRACTICE.includes(t.id)),
    setTool,
    tabs: tabList,
    setTab: (t) => setTab(t as Tab),
    setMode,
    lasso: regionTool === 'lasso',
    setLasso: (on) => (setRegionTool(on ? 'lasso' : 'box'), setStatus(on ? 'Lasso: drag around the things to select.' : 'Dragging selects with a box.')),
    overview,
    setOverview,
    layersOpen,
    setLayersOpen,
    zoomTo,
    openPalette: () => setPalette(true),
    openShortcuts: () => setSheet(true),
    openPasteTo: () => setPasteTo(true),
    focusFind: () => {
      setTab('edit');
      window.setTimeout(() => document.getElementById('studio-find')?.focus(), 0);
    },
  });
  const command = (id: string) => commands.find((c) => c.id === id);
  const closeMenu = useCallback(() => setMenu(null), []);
  const keys = useRef({ commands, editing, mode, tool, readOnly: team.readOnly });
  keys.current = { commands, editing, mode, tool, readOnly: team.readOnly };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      const t = e.target;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return; // a window is open over the map
      const nonText = t instanceof HTMLInputElement && ['range', 'color', 'checkbox', 'radio', 'file'].includes(t.type); // undo still works on sliders
      if ((t instanceof HTMLInputElement && !nonText) || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      const plain = k.mode === 'map' && !nonText;
      if (plain && e.key.startsWith('Arrow') && !e.ctrlKey && !e.metaKey && !e.altKey && k.editing.selected.length && k.tool === 'select' && !k.readOnly) {
        e.preventDefault();
        k.editing.nudge(e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, e.key === 'ArrowDown' ? -1 : e.key === 'ArrowUp' ? 1 : 0, e.shiftKey);
        return;
      }
      const c = k.commands.find((x) => (plain || x.always) && x.keys?.some((s) => matchesKey(e, s)));
      if (!c) return;
      if ((e.key === 'Backspace' || e.key === 'Escape') && k.tool !== 'select') return; // the shape being drawn uses them
      if (c.id === 'copy' && window.getSelection()?.isCollapsed === false) return; // copying text from a panel
      if (c.id === 'deselect' && c.off) return;
      e.preventDefault();
      if (!c.off) c.run();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onPlan = async (file: File) => {
    const url = URL.createObjectURL(file);
    try {
      const size = await imageSize(url);
      if (!edit(setPlanImage(doc, size))) return;
      planBlob.current = file;
      setPlanUrl(url);
      void savePlan(doc.floor.id, file);
      setTool('calibrate');
      setStatus('Plan loaded. Now calibrate: click both ends of a wall you have measured.');
    } catch {
      setStatus('That file is not an image. Upload a PNG or JPG of the floor plan (a phone photo of an evacuation plan works).');
    }
  };

  const showRoute = useCallback((line: Point[] | null) => {
    setRouteLine(line);
    if (line) setRouteTested(true);
  }, []);
  const suggestions = useMemo(() => (tool === 'door' ? suggestDoors(doc) : []), [doc, tool]);
  // Time-limited closures on this floor; the one being changed (only if it is on this floor) stands out.
  const extras = projectOf(doc).extras;
  const shownClosure = extras?.closures.find((c) => c.id === activeClosure && c.floorId === doc.floor.id) ?? null;
  const closuresHere = useMemo(() => {
    const here = extrasOf(doc).closures.filter((c) => c.floorId === doc.floor.id);
    const active = new Set(shownClosure ? closedEdgesHere(doc, shownClosure) : []);
    const other = new Set(here.filter((c) => c !== shownClosure).flatMap((c) => closedEdgesHere(doc, c)));
    return { active, other, areas: here.flatMap((c) => (c.area ? [c.area] : [])) };
  }, [doc.floor, extras, shownClosure]); // eslint-disable-line react-hooks/exhaustive-deps
  const stickerSpots = useMemo(() => (showSpots || tool === 'sticker' ? suggestStickerSpots(doc.floor) : []), [doc.floor, showSpots, tool]);
  const context = useMemo<Context>(
    () => ({
      ghost: ghostOn ? (ghostFloor(doc)?.floor ?? null) : null,
      site: outdoor ? placedBuildings(doc) : [],
      gps: outdoor ? projectOf(doc).gps.map((g) => g.map) : [],
    }),
    [doc, ghostOn, outdoor],
  );
  const placeSticker = (at: Point) => {
    const r = addStickerAt(doc, at);
    if ('error' in r) return setStatus(r.error);
    edit(r.doc);
    setSelection({ kind: 'sticker', id: r.shortId });
    setTab('campus');
    const q = r.doc.floor.qrRecords.find((x) => x.shortId === r.shortId)!;
    setStatus(`Sticker ${r.shortId} placed, facing ${Math.round(q.bearing)}°. Its first instruction leads away from the wall.`);
  };
  const issues = useMemo(() => [...lintFloor(doc.floor, doc.theme), ...lintLinks(doc)], [doc.floor, doc.theme, doc.project]); // eslint-disable-line react-hooks/exhaustive-deps
  const errorCount = issues.filter((i) => i.severity === 'error').length;

  const showIssue = (i: LintIssue) => {
    if (i.floorId && i.floorId !== doc.floor.id) (edit(switchFloor(doc, i.floorId)), setRouteLine(null));
    setFocus({ at: i.at, key: Date.now() });
    setTool('select');
    if (i.target.id) setSelection({ kind: i.target.kind, id: i.target.id });
  };

  const nextLabelGuess = () => {
    const numbers = doc.floor.rooms.map((r) => Number(r.label)).filter(Number.isFinite);
    return numbers.length ? String(Math.max(...numbers) + 1) : '';
  };

  const step = !practice && !planUrl && !noPlan && !doc.floor.rooms.length && !doc.floor.nodes.length ? 'upload' : doc.calibration && !doc.calibration.calibrated ? 'calibrate' : null;

  // ── What to do next: the checklist of this floor, or the practice tasks ──
  const goTo = (to: { tool?: Tool; tab?: Tab }) => {
    if (to.tool) setTool(to.tool);
    if (to.tab) setTab(to.tab);
  };
  const toolName = (id?: Tool) => TOOLS.find((t) => t.id === id)?.label;
  const tasks = useMemo(() => (practice ? practiceTasks(doc, { routeTested }) : []), [practice, doc, routeTested]);
  const task = tasks.find((t) => !t.done);
  const hint = useMemo(() => task?.show, [JSON.stringify(task?.show)]); // eslint-disable-line react-hooks/exhaustive-deps
  const sent = session.baseVersion > 0 && session.sentVersion === session.baseVersion && !team.dirty;
  const showGuide = !team.readOnly && step !== 'upload';
  const steps = useMemo(() => (practice ? [] : floorGuide(doc, { published: sent }).map((s) => (noPlan && !planUrl && (s.id === 'plan' || s.id === 'calibrate') ? { ...s, done: true } : s))), [practice, doc, sent, noPlan, planUrl]);
  const cardSteps: CardStep[] = practice
    ? tasks.map((t) => ({ ...t, action: t.tool && tool !== t.tool ? { label: `Choose ${toolName(t.tool)}`, run: () => goTo(t) } : t.tab && tab !== t.tab ? { label: t.tab === 'check' ? 'Open Check' : 'Open Route test', run: () => goTo(t) } : undefined }))
    : steps.map((s) => ({
        ...s,
        action: s.go.tool ? (tool !== s.go.tool ? { label: `Choose ${toolName(s.go.tool)}`, run: () => goTo(s.go) } : undefined) : s.go.tab ? { label: `Open ${{ campus: 'Campus', check: 'Check', online: 'Online' }[s.go.tab]}`, run: () => goTo(s.go) } : undefined,
      }));

  return (
    <div className="grid h-dvh grid-rows-[auto_1fr_auto] bg-slate-100 text-slate-900">
      {/* Top bar */}
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2">
        <h1 className="mr-2 font-bold">Campus Nav Studio</h1>
        {practice && (
          <p className="flex items-center gap-3 rounded-lg bg-amber-100 px-3 py-1 text-sm text-amber-900">
            <b>Practice floor</b> Nothing here touches your real map.
            <button className="font-semibold underline" onClick={() => onPractice(false)}>
              Back to my map
            </button>
            <button className="underline" onClick={onRestart}>
              Start over
            </button>
          </p>
        )}
        {!practice && (
        <div className="flex rounded-lg bg-slate-100 p-0.5" role="tablist" aria-label="Studio mode">
          {(
            [
              ['map', 'Map'],
              ['design', 'Design'],
            ] as Array<[Mode, string]>
          ).map(([id, label]) => (
            <button key={id} role="tab" aria-selected={mode === id} onClick={() => setMode(id)} className={`rounded-md px-4 py-1 text-sm ${mode === id ? 'bg-white font-semibold shadow-sm' : 'text-slate-600'}`}>
              {label}
            </button>
          ))}
        </div>
        )}
        {!practice && (
          <span className="text-sm text-slate-500">
            {doc.campusName} · {projectFloorName(doc, doc.floor.id)}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">
          {!practice && (
            <button className="rounded border border-slate-300 px-3 py-1.5 text-sm" onClick={() => onPractice(true)} title="Learn the tools on a made-up floor. Takes about 5 minutes; your map isn’t touched.">
              Practise
            </button>
          )}
          <button className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-40" disabled={!history.past.length} onClick={() => travel('undo')} title="Undo (Ctrl+Z)">
            ↶ Undo
          </button>
          <button className="rounded border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-40" disabled={!history.future.length} onClick={() => travel('redo')} title="Redo (Ctrl+Y)">
            ↷ Redo
          </button>
          {doc.calibration && mode === 'map' && (
            <label className="flex items-center gap-2 text-sm">
              Plan
              <input type="checkbox" checked={doc.plan.visible} onChange={(e) => edit({ ...doc, plan: { ...doc.plan, visible: e.target.checked } })} aria-label="Show plan" />
              <input type="range" min={0.05} max={1} step={0.05} value={doc.plan.opacity} onChange={(e) => edit({ ...doc, plan: { ...doc.plan, opacity: Number(e.target.value) } })} aria-label="Plan opacity" />
            </label>
          )}
          <span className={`text-xs ${saved ? 'text-emerald-700' : 'text-slate-400'}`} aria-live="polite">
            {saved ? 'Saved' : 'Saving…'}
          </span>
        </div>
      </header>

      {mode === 'design' ? (
        <div className="grid min-h-0 grid-cols-[1fr_420px]">
          <main className="min-h-0">
            <PhonePreview doc={doc} theme={designTheme} />
          </main>
          <aside className="min-h-0 overflow-y-auto border-l border-slate-200 bg-white p-4" aria-label="Design">
            <details open className="mb-5 rounded-lg border border-slate-200 p-3 open:pb-4" data-testid="viewer-themes-box">
              <summary className="cursor-pointer text-sm font-semibold text-slate-700">Viewer display options</summary>
              <div className="mt-2">
                <ViewerThemesPanel
                  doc={doc}
                  campusTheme={theme}
                  onEdit={(d) => edit(d)}
                  locked={viewerThemesLocked}
                  editing={editingLook}
                  onEditLook={pickLook}
                  onDuplicate={(id) => {
                    const r = duplicateTheme(doc, id);
                    if (r.id && edit(r.doc)) pickLook(r.id);
                  }}
                />
              </div>
            </details>
            <details open className="mb-5 rounded-lg border border-slate-200 p-3 open:pb-4" data-testid="interface-box">
              <summary className="cursor-pointer text-sm font-semibold text-slate-700">Interface</summary>
              <div className="mt-2">
                <InterfacePanel doc={doc} onEdit={(d) => edit(d)} locked={interfaceLocked} settingsHidden={docViewerThemes(doc)?.showSettings === false} />
              </div>
            </details>
            <EditingLookBar
              name={editingLook === CAMPUS_THEME ? 'Campus look' : (customLook?.name ?? '')}
              custom={editingLook !== CAMPUS_THEME}
              onRename={(name) => edit(renameCustomTheme(doc, editingLook, name), `rename:${editingLook}`)}
              onDelete={() => {
                edit(deleteCustomTheme(doc, editingLook));
                pickLook(CAMPUS_THEME);
              }}
              onBack={() => pickLook(CAMPUS_THEME)}
              deleteBlocked={viewerThemesLocked && themeOffered(docViewerThemes(doc), editingLook) ? 'Visitors may pick this look: an owner or publisher must stop offering it first.' : null}
            />
            <DesignPanel theme={designTheme} usedTypes={usedTypes} usedDecor={usedDecor} onChange={editTheme} onSendToPhone={import.meta.env.DEV ? () => void sendToPhone() : undefined} sendStatus={sendStatus} />
          </aside>
        </div>
      ) : (
      <div className="grid min-h-0 grid-cols-[auto_1fr_380px]">
        {/* Tools */}
        <div className={`flex min-h-0 flex-col gap-3 border-r border-slate-200 bg-white p-2 ${showGuide && guideOpen ? 'w-72' : 'w-36'}`}>
        <nav className={`grid gap-1 ${showGuide && guideOpen ? 'grid-cols-2' : ''}`} aria-label="Tools">
          {TOOLS.filter((t) => !practice || !NOT_IN_PRACTICE.includes(t.id)).map((t) => (
            <Tip key={t.id} tip={{ ...TOOL_TIPS[t.id]!, shortcut: t.key }} side="right">
            {(tip) => <button
              aria-describedby={tip}
              aria-pressed={tool === t.id}
              disabled={team.readOnly && t.id !== 'select'}
              onClick={() => setTool(t.id)}
              className={`w-full rounded px-3 py-2 text-left text-sm disabled:opacity-40 ${tool === t.id ? 'bg-indigo-600 text-white' : 'hover:bg-slate-100'}`}
            >
              {t.label}
              <span className="float-right opacity-60" aria-hidden>{t.key}</span>
            </button>}
            </Tip>
          ))}
          {tool === 'decor' && <DecorToolOptions theme={theme} kind={decorKind} onKind={setDecorKind} preset={decorPreset} onPreset={setDecorPreset} />}
          {tool === 'closure' && (
            <div className="col-span-full mt-2 grid gap-1 text-xs" aria-label="Closure options">
              <p className="text-slate-600">{shownClosure ? <>Changing “{shownClosure.reason}”.</> : 'Your first click starts a new closure (until tomorrow; change it in Visitors).'}</p>
              {(['lines', 'area'] as const).map((m) => (
                <label key={m} className="flex items-center gap-1">
                  <input type="radio" name="closure-mode" checked={closureMode === m} onChange={() => setClosureMode(m)} />
                  {m === 'lines' ? 'Pick path lines' : 'Draw an area'}
                </label>
              ))}
              <button className="text-left text-indigo-700 underline" onClick={() => setTab('visitors')}>
                Reason and end time…
              </button>
            </div>
          )}
          {tool === 'exit' && (
            <label className="col-span-full mt-2 text-xs text-slate-600">
              What to place
              <select className="mt-1 w-full rounded border border-slate-300 px-1 py-1 text-sm" value={exitKind} onChange={(e) => setExitKind(e.target.value as ExitKind)}>
                {(Object.keys(EXIT_NAMES) as ExitKind[]).map((k) => (
                  <option key={k} value={k}>
                    {EXIT_NAMES[k]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {tool === 'door' && suggestions.length > 0 && (
            <button
              className="col-span-full mt-2 rounded bg-emerald-600 px-3 py-2 text-left text-sm font-semibold text-white"
              onClick={() => {
                let d = doc;
                for (const s of suggestDoors(d)) d = acceptDoor(d, s).doc;
                edit(d);
              }}
            >
              Accept all {suggestions.length} doors
            </button>
          )}
        </nav>
        {showGuide && (
          <GuideCard
            title={practice ? 'Practice' : `Guide for ${doc.floorLabel}`}
            steps={cardSteps}
            open={guideOpen}
            onOpen={setGuideOpen}
            finished={
              practice ? (
                <>
                  <b>Well done!</b> You can now draw a real floor.{' '}
                  <button className="font-semibold underline" onClick={() => onPractice(false)}>
                    Back to my map
                  </button>
                </>
              ) : (
                <>
                  <b>This floor is ready.</b> Choose another floor above, or add one.
                </>
              )
            }
          />
        )}
        </div>

        {/* Map */}
        <main className="relative grid min-h-0 grid-rows-[auto_1fr]">
          <div>
            {!practice && <FloorBar doc={doc} onEdit={(d) => (edit(d), setSelection(null), setRouteLine(null))} ghost={ghostOn} onGhost={setGhostOn} locks={team.locks} />}
            <TeamBar doc={doc} team={team} onOnline={() => (setTab('online'), setOnlinePage('draft'))} />
          </div>
          <div className="relative min-h-0">
          <StudioMap
            doc={doc}
            planUrl={planUrl}
            readOnly={team.readOnly}
            hint={hint}
            tool={tool}
            selected={selected}
            resolvePick={editing.resolvePick}
            regionTool={regionTool}
            cursor={editing.cursor}
            fit={fit}
            overview={overview && step !== 'upload'}
            suggestions={suggestions}
            routeLine={routeLine}
            focus={focus}
            onEdit={edit}
            onSelectItems={editing.setPicked}
            onRegion={(ring, how, add) => (editing.region(ring, how, add), setTab('edit'))}
            onEnterGroup={(i) => (editing.enterGroup(i), setTab('edit'))}
            onMenu={(m) => {
              if (m.item && !selected.some((i) => i.kind === m.item!.kind && i.id === m.item!.id)) editing.select(m.item);
              setMenu(m);
            }}
            onScaleAsk={(factor, center) => editing.setScaleAsk({ factor, center })}
            onSelect={(s, toggle) => {
              editing.select(s, toggle);
              if (s) setTab(toggle ? 'edit' : s.kind === 'sticker' || (tab === 'campus' && s.kind === 'node') ? 'campus' : 'edit');
            }}
            onRoomDrawn={setRoomDraft}
            onCalibrateLine={setCalibrateLen}
            onLandmarkAt={setLandmarkAt}
            onStatus={setStatus}
            context={context}
            decorKind={decorKind}
            onDecorDrawn={(shape) => {
              const r = addDecor(doc, shape, decorPreset);
              edit(r.doc);
              setSelection({ kind: 'decor', id: r.decorId });
              setTab('edit');
              setStatus('Block added. Change its look on the right, draw another one, or press V to move it.');
            }}
            closures={closuresHere}
            closureMode={closureMode}
            onClosureEdge={(edgeId) => {
              let d = doc;
              let id = shownClosure?.id;
              if (!id) {
                const until = new Date(Date.now() + 24 * 3600 * 1000);
                until.setMinutes(0, 0, 0);
                const r = addClosure(d, { until: until.toISOString() });
                d = r.doc;
                id = r.closureId;
                setActiveClosure(id);
              }
              edit(toggleClosureEdge(d, id, edgeId));
              setStatus('Path line closed or opened again. Set the reason and end time in the Visitors tab.');
            }}
            onClosureArea={(area) => {
              let d = doc;
              let id = shownClosure?.id;
              if (!id) {
                const until = new Date(Date.now() + 24 * 3600 * 1000);
                until.setMinutes(0, 0, 0);
                const r = addClosure(d, { until: until.toISOString() });
                d = r.doc;
                id = r.closureId;
                setActiveClosure(id);
              }
              edit(updateClosure(d, id, { area: area.map((p) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 })) }));
              setStatus('Area closed: every path line crossing it is closed too. Set the reason and end time in the Visitors tab.');
            }}
            onExitAt={(at) => {
              const r = addExit(doc, { x: Math.round(at.x * 100) / 100, y: Math.round(at.y * 100) / 100 }, exitKind);
              edit(r.doc);
              setStatus(`${EXIT_NAMES[exitKind]} placed. Add where it is in the Visitors tab; phones show exits only after a safety officer signs them off.`);
            }}
            onExitMoved={(id, to) => edit(updateExit(doc, id, { x: Math.round(to.x * 100) / 100, y: Math.round(to.y * 100) / 100 }))}
            onGridAligned={(d) => {
              edit(d);
              setTool('select');
              setStatus(`Grid turned ${gridOf(d).rotationDeg}° to match the plan.`);
            }}
            stickerSpots={stickerSpots}
            onStickerAt={placeSticker}
            onStickerMoved={(id, to) => edit(moveSticker(doc, id, to))}
            onGpsAt={(at) => {
              edit(setGpsPoint(doc, gpsIndex, { map: { x: Math.round(at.x * 10) / 10, y: Math.round(at.y * 10) / 10 } }));
              setTool('select');
              setStatus(`GPS spot ${gpsIndex + 1} set. Now paste its latitude, longitude in the Campus tab.`);
            }}
          />
          {step !== 'upload' && (
            <div className="absolute bottom-3 left-3 z-[1000] flex items-center gap-1 rounded-lg bg-white/95 p-1 text-sm shadow" role="toolbar" aria-label="View">
              <button aria-pressed={layersOpen} className={`rounded px-2 py-1 ${layersOpen ? 'bg-slate-800 text-white' : 'hover:bg-slate-100'}`} onClick={() => setLayersOpen(!layersOpen)}>
                Layers
              </button>
              <button aria-pressed={regionTool === 'lasso'} title="Select by drawing around things (O). Off: dragging draws a box." className={`rounded px-2 py-1 ${regionTool === 'lasso' ? 'bg-slate-800 text-white' : 'hover:bg-slate-100'}`} onClick={() => command('lasso')?.run()}>
                Lasso
              </button>
              <button title="Zoom to the floor (Shift+1)" className="rounded px-2 py-1 hover:bg-slate-100" onClick={() => zoomTo('floor')}>
                Fit floor
              </button>
              <button title="Zoom to the selection (Shift+2)" disabled={!selected.length} className="rounded px-2 py-1 hover:bg-slate-100 disabled:opacity-40" onClick={() => zoomTo('selection')}>
                Fit selection
              </button>
              <button aria-pressed={overview} title="The small map in the corner" className={`rounded px-2 py-1 ${overview ? 'bg-slate-800 text-white' : 'hover:bg-slate-100'}`} onClick={() => setOverview(!overview)}>
                Overview
              </button>
              <button title="All actions (Ctrl+K)" className="rounded px-2 py-1 hover:bg-slate-100" onClick={() => setPalette(true)}>
                Actions…
              </button>
              <button title="Keyboard and mouse (?)" aria-label="Keyboard and mouse" className="rounded px-2 py-1 hover:bg-slate-100" onClick={() => setSheet(true)}>
                ?
              </button>
            </div>
          )}
          {layersOpen && step !== 'upload' && <LayersPanel doc={doc} onEdit={edit} onClose={() => setLayersOpen(false)} />}
          {editing.notes.length > 0 && (
            <div role="status" className="pointer-events-none absolute bottom-16 left-1/2 z-[1100] flex max-w-md -translate-x-1/2 items-start gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white shadow-lg" data-testid="notes">
              <ul className="grid gap-1">
                {editing.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
              <button aria-label="Close message" className="pointer-events-auto" onClick={() => editing.setNotes([])}>
                ✕
              </button>
            </div>
          )}
          {!practice && step !== 'upload' && <GridBar doc={doc} onEdit={edit} aligning={tool === 'grid'} onAlign={() => setTool(tool === 'grid' ? 'select' : 'grid')} />}
          {step === 'upload' && (
            <div className="absolute inset-0 z-[1000] grid place-items-center bg-slate-100/80">
              <div className="max-w-md rounded-lg bg-white p-6 text-center shadow-lg">
                <h2 className="text-lg font-bold">{outdoor ? 'Start with a site plan' : `Start ${projectFloorName(doc, doc.floor.id)} with a floor plan`}</h2>
                <p className="mt-2 text-sm text-slate-600">
                  {outdoor
                    ? 'Upload an image of the whole campus (a site plan or a screenshot of a map), then calibrate it and draw the outdoor paths and entrances.'
                    : 'Upload an image of the floor: the college’s plan, a PDF screenshot, or a photo of the evacuation plan on the wall.'}
                </p>
                <label className="mt-4 inline-block cursor-pointer rounded bg-indigo-600 px-4 py-2 font-semibold text-white">
                  {outdoor ? 'Upload site plan' : 'Upload floor plan'}
                  <input type="file" accept="image/*" hidden aria-label="Upload floor plan" onChange={(e) => e.target.files?.[0] && void onPlan(e.target.files[0])} />
                </label>
                <p className="mt-3 text-xs text-slate-500">Or open an existing map from Files.</p>
                <button className="mt-1 text-xs text-indigo-700 underline" onClick={() => setNoPlan(true)}>
                  Draw without a plan
                </button>
                <p className="mt-4 border-t border-slate-200 pt-4 text-sm">
                  Never drawn a map?{' '}
                  <button className="font-semibold text-indigo-700 underline" onClick={() => onPractice(true)}>
                    Try the practice floor
                  </button>{' '}
                  (5 minutes)
                </p>
              </div>
            </div>
          )}
          {!practice && step === 'calibrate' && tool !== 'calibrate' && !guideOpen && (
            <div className="absolute left-3 top-3 z-[1000] rounded bg-amber-100 px-3 py-2 text-sm text-amber-900 shadow">
              The plan isn’t to scale yet.{' '}
              <button className="font-semibold underline" onClick={() => setTool('calibrate')}>
                Calibrate now
              </button>
            </div>
          )}
          </div>
        </main>

        {/* Side panel */}
        <aside className="flex min-h-0 flex-col border-l border-slate-200 bg-white">
          <div className="flex border-b border-slate-200" role="tablist">
            {tabList
              .map(([id, name]): [Tab, string] => [id, id === 'check' && errorCount ? `${name} (${errorCount})` : name])
              .map(([id, label], i) => (
                <Tip key={id} tip={TAB_TIPS[id]} side={i < 2 ? 'below' : 'below-end'} className="flex flex-1">
                  {(tip) => (
                    <button role="tab" aria-describedby={tip} aria-selected={tab === id} onClick={() => setTab(id)} className={`flex-1 px-2 py-2 text-sm ${tab === id ? 'border-b-2 border-indigo-600 font-semibold' : 'text-slate-600'}`}>
                      {label}
                    </button>
                  )}
                </Tip>
              ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {tab === 'edit' && (
              <fieldset disabled={team.readOnly} className="contents">
                <FindAndSelect
                  doc={doc}
                  hasSelection={selected.length > 0}
                  commands={command}
                  onSelectAll={(what) => (setTool('select'), editing.selectMany(selectAll(doc, what)))}
                  onFound={(f, add) => {
                    const d = f.floorId === doc.floor.id ? doc : switchFloor(doc, f.floorId);
                    if (d !== doc) (edit(d), setRouteLine(null));
                    setTool('select');
                    const at = itemCenter(d.floor, f.item);
                    if (at) setFocus({ at, key: Date.now() });
                    if (add && d === doc) editing.selectMany([f.item], true);
                    else editing.setPicked(withGroups(d, [f.item]));
                  }}
                />
                {selected.length > 1 ? (
                  <SelectionPanel doc={doc} items={selected} onEdit={edit} commands={command} onStatus={setStatus} />
                ) : (
                  <EditPanel doc={doc} selection={selection} onEdit={edit} onSelect={setSelection} onCopy={() => void editing.copy()} />
                )}
              </fieldset>
            )}
            {tab === 'campus' && (
              <CampusPanel
                doc={doc}
                onEdit={edit}
                onNotes={editing.setNotes}
                onFloorInserted={(id) => void savePlan(id, null).then(() => setPlanReload((n) => n + 1))}
                onFloorCopied={(r) => {
                  editing.setNotes(r.notes);
                  void Promise.all(r.plans.map(async (p) => savePlan(p.to, await loadPlan(p.from)))).then(() => setPlanReload((n) => n + 1));
                }}
                selectedNodeId={selection?.kind === 'node' ? selection.id : null}
                showSpots={showSpots}
                onShowSpots={setShowSpots}
                onPickGps={(i) => {
                  setGpsIndex(i);
                  setTool('gps');
                }}
                onStickerTool={() => setTool('sticker')}
                onShowRoom={(floorId, roomId) => {
                  const d = floorId === doc.floor.id ? doc : switchFloor(doc, floorId);
                  if (d !== doc) (edit(d), setRouteLine(null));
                  const r = d.floor.rooms.find((x) => x.id === roomId);
                  if (r) setFocus({ at: polygonCenter(r.polygon), key: Date.now() });
                  setSelection({ kind: 'room', id: roomId });
                }}
                onShowSticker={(id) => {
                  const q = doc.floor.qrRecords.find((x) => x.shortId === id);
                  if (q) setFocus({ at: q, key: Date.now() });
                  setSelection({ kind: 'sticker', id });
                }}
                guidanceLocked={team.active && !can(team.campus, 'publisher') ? 'Only owners and publishers can change the guidance modes.' : null}
                onShowIssue={(issue) => {
                  const d = issue.floorId === doc.floor.id ? doc : switchFloor(doc, issue.floorId);
                  if (d !== doc) (edit(d), setRouteLine(null));
                  if (issue.at) setFocus({ at: issue.at, key: Date.now() });
                  setSelection(issue.target.kind === 'sticker' ? { kind: 'sticker', id: issue.target.id } : null);
                }}
              />
            )}
            {tab === 'visitors' && (
              <fieldset disabled={team.readOnly} className="contents">
                <VisitorsPanel
                  doc={doc}
                  onEdit={edit}
                  activeClosure={shownClosure?.id ?? null}
                  onPickClosure={(id, m) => {
                    setActiveClosure(id);
                    setClosureMode(m);
                    setTool('closure');
                  }}
                  onExitTool={() => setTool('exit')}
                />
              </fieldset>
            )}
            {tab === 'check' && <CheckPanel doc={doc} onEdit={edit} onShow={showIssue} />}
            {tab === 'route' && <RoutePanel doc={doc} onRoute={showRoute} />}
            {tab === 'online' && <CloudPanel doc={doc} team={team} page={onlinePage} onPage={setOnlinePage} onEdit={edit} />}
            {tab === 'files' && <FilesPanel doc={doc} onLoad={(d) => allowed(d) && (dispatch({ type: 'load', doc: d }), setSelection(null))} onPlan={(f) => void onPlan(f)} />}
          </div>
        </aside>
      </div>
      )}

      <footer className="border-t border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-600" aria-live="polite">
        {mode === 'design' ? 'Every change shows on the phone straight away and is saved with this campus. Ctrl+Z undoes, Ctrl+Y redoes.' : status}
      </footer>

      {/* Dialogs */}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          title={!menu.item ? projectFloorName(doc, doc.floor.id) : selected.length > 1 ? describeSelection(doc.floor, selected) : itemName(doc.floor, menu.item)}
          commands={commands.filter((c) => c.menu === 'both' || c.menu === (menu.item ? 'item' : 'map')).filter((c) => !(c.off && ['unlock-all', 'show-all', 'connected', 'ungroup', 'group'].includes(c.id)))}
          onClose={closeMenu}
        />
      )}
      {palette && <CommandPalette commands={commands} onClose={() => setPalette(false)} />}
      {sheet && <ShortcutSheet commands={commands} onClose={() => setSheet(false)} />}
      {editing.copyAsk && <CopyOptions ask={editing.copyAsk} onClose={() => editing.setCopyAsk(null)} />}
      {editing.scaleAsk && (
        <ScaleDialog
          factor={editing.scaleAsk.factor}
          what={describeSelection(doc.floor, selected)}
          onCancel={() => editing.setScaleAsk(null)}
          onApply={(factor) => {
            edit(transformItems(doc, selected, { do: 'scale', factor, center: editing.scaleAsk!.center }));
            editing.setScaleAsk(null);
          }}
        />
      )}
      {pasteTo && (
        <Dialog title={selected.length ? `Copy ${describeSelection(doc.floor, selected)} to…` : 'Paste to…'} onClose={() => setPasteTo(false)}>
          <p className="mb-2 text-sm text-slate-600">At the same position on that floor.</p>
          {projectOf(doc).buildings.map((b) => (
            <section key={b.id} className="mb-2">
              <h3 className="text-sm font-semibold">{b.name}</h3>
              <div className="mt-1 flex flex-wrap gap-1">
                {projectFloors(doc)
                  .filter((f) => f.buildingId === b.id)
                  .map((f) => (
                    <button key={f.floor.id} className="rounded border border-slate-300 px-3 py-1.5 text-sm hover:bg-indigo-50" onClick={() => (setPasteTo(false), editing.pasteToFloor(f.floor.id))}>
                      {f.floorLabel}
                      {f.active && ' (this floor)'}
                    </button>
                  ))}
              </div>
            </section>
          ))}
          <button className={`mt-2 ${plainButton}`} onClick={() => setPasteTo(false)}>
            Cancel
          </button>
        </Dialog>
      )}
      {roomDraft && (
        <Dialog title="New room" onClose={() => setRoomDraft(null)}>
          <RoomForm
            autoFocus
            initial={{ label: nextLabelGuess(), type: 'classroom', aliases: [], hidden: false }}
            takenLabels={doc.floor.rooms.map((r) => r.label)}
            theme={doc.theme}
            submitLabel="Add room"
            onCancel={() => setRoomDraft(null)}
            onSubmit={(details) => {
              const r = addRoom(doc, roomDraft, details);
              edit(r.doc);
              setRoomDraft(null);
              setStatus(`Room ${details.label} added. Draw the next room, or switch to Path to draw the corridors.`);
            }}
          />
        </Dialog>
      )}
      {calibrateLen !== null && (
        <CalibrateDialog
          drawnM={calibrateLen}
          onCancel={() => setCalibrateLen(null)}
          onApply={(real) => {
            const c = doc.calibration;
            edit(calibrate(doc, calibrateLen, real, { widthPx: c?.imageWidthPx ?? 1000, heightPx: c?.imageHeightPx ?? 1000 }));
            setCalibrateLen(null);
            setTool('room');
            setStatus(`Calibrated. Now trace rooms: click each corner of a room.`);
          }}
        />
      )}
      {landmarkAt && (
        <TextDialog
          title="Landmark"
          label="What can people see here?"
          placeholder="e.g. water cooler, notice board"
          onCancel={() => setLandmarkAt(null)}
          onSubmit={(name) => {
            const r = addLandmark(doc, landmarkAt, name);
            if ('error' in r) setStatus(r.error);
            else edit(r.doc);
            setLandmarkAt(null);
          }}
        />
      )}
    </div>
  );
}

/** Sizes on the map are real meters, so scaling is asked about first. */
function ScaleDialog({ factor, what, onApply, onCancel }: { factor: number; what: string; onApply: (factor: number) => void; onCancel: () => void }) {
  const [value, setValue] = useState(String(Math.round(factor * 100)));
  const n = Number(value.replace(',', '.')) / 100;
  return (
    <Dialog title="Scale" onClose={onCancel}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (n > 0) onApply(n);
        }}
      >
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-900">
          <b>Sizes on the map are real meters.</b> Scaling makes the rooms and corridors bigger or smaller than they are, and walking times change with them. Only do this when something was drawn at the wrong size.
        </p>
        <label className="text-sm font-medium">
          New size of {what} (%)
          <input autoFocus inputMode="decimal" className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        <div className="flex gap-2">
          <button className={primaryButton} disabled={!(n > 0)}>
            Scale anyway
          </button>
          <button type="button" className={plainButton} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function CalibrateDialog({ drawnM, onApply, onCancel }: { drawnM: number; onApply: (realM: number) => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  const n = Number(value.replace(',', '.'));
  return (
    <Dialog title="Calibrate" onClose={onCancel}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (n > 0) onApply(n);
        }}
      >
        <label className="text-sm font-medium">
          How long is this wall in real life? (meters)
          <input autoFocus inputMode="decimal" className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 8.4" />
        </label>
        <p className="text-xs text-slate-500">On the plan it currently measures {drawnM.toFixed(2)} m. Everything already drawn is scaled with the plan.</p>
        <div className="flex gap-2">
          <button className="rounded bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" disabled={!(n > 0)}>
            Set scale
          </button>
          <button type="button" className="rounded border border-slate-300 px-4 py-2 text-sm" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function TextDialog({ title, label, placeholder, onSubmit, onCancel }: { title: string; label: string; placeholder: string; onSubmit: (v: string) => void; onCancel: () => void }) {
  const [value, setValue] = useState('');
  return (
    <Dialog title={title} onClose={onCancel}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSubmit(value);
        }}
      >
        <label className="text-sm font-medium">
          {label}
          <input autoFocus className="mt-1 w-full rounded border border-slate-300 px-2 py-1.5" value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} />
        </label>
        <div className="flex gap-2">
          <button className="rounded bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40" disabled={!value.trim()}>
            Add
          </button>
          <button type="button" className="rounded border border-slate-300 px-4 py-2 text-sm" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

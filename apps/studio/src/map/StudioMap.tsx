// StudioMap.tsx — the drawing canvas: plan image underneath, rooms / paths / doors / walls / landmarks
// on top, and the tools (calibrate, room, path, door, landmark, select & drag). Every click is turned
// into meters by the adapter and handed to the core editing functions.
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import L from 'leaflet';
import {
  acceptDoor,
  addPathPoint,
  boxCenter,
  boxRing,
  itemKey,
  itemShapes,
  lineKey,
  moveItems,
  moveSnapper,
  pickable,
  polygonArea,
  polygonCenter,
  selectionBox,
  shown,
  transformItems,
  transformPoint,
  layersOf,
  type Bounds,
  type Item,
  type Transform,
  alignGrid,
  decorCenter,
  decorLook,
  decorMapLabel,
  decorPolygon,
  defaultTheme,
  EXIT_NAMES,
  dragRectCorner,
  gridLines,
  gridOf,
  gridReady,
  LINE_WIDTH_M,
  mapDecorShape,
  rectFromCorners,
  setGrid,
  snapDrag,
  snapDrawing,
  snapPathPoint,
  updateDecor,
  distance,
  doorAt,
  moveDoor,
  roomStyle,
  moveNode,
  setRoomPolygon,
  snapTarget,
  wallSegments,
  type Decor,
  type DecorShape,
  type DoorSuggestion,
  type Floor,
  type Point,
  type StickerSuggestion,
  type StudioDoc,
} from '@campus-nav/core';
import Overview from './Overview';
import { boundsOf, fromLatLng, toLatLng, toLatLngs } from './adapter';

export type Tool = 'select' | 'calibrate' | 'room' | 'path' | 'door' | 'landmark' | 'sticker' | 'gps' | 'decor' | 'grid' | 'closure' | 'exit' | 'measure';
export type Selection = Item;
export type RegionTool = 'box' | 'lasso';
export type DecorKind = DecorShape['kind'];

/** Things from other floors drawn faintly for reference (not editable here). */
export interface Context {
  ghost: Floor | null; // onion skin: the floor below / above
  site: Array<{ id: string; name: string; outline: Point[]; entrances: Point[] }>; // buildings on the outdoor layer
  gps: Array<Point | null>; // GPS spots (outdoor layer)
}

interface Props {
  doc: StudioDoc;
  planUrl: string | null;
  tool: Tool;
  selected: Selection[];
  /** What a click on a thing would select (its whole group, unless editing inside it). */
  resolvePick: (item: Selection) => Selection[];
  regionTool: RegionTool; // dragging over empty space draws a box or a lasso
  cursor: MutableRefObject<Point | null>; // where the mouse is on the map (paste goes there)
  fit: { box: Bounds; key: number } | null; // show this part of the map
  overview: boolean;
  suggestions: DoorSuggestion[];
  routeLine: Point[] | null;
  focus: { at: Point; key: number } | null;
  onEdit: (doc: StudioDoc) => void;
  onSelect: (s: Selection | null, toggle?: boolean) => void;
  onSelectItems: (items: Selection[]) => void;
  onRegion: (ring: Point[], mode: 'inside' | 'touch', add: boolean) => void;
  onEnterGroup: (item: Selection) => void;
  onMenu: (m: { x: number; y: number; item: Selection | null }) => void;
  onScaleAsk: (factor: number, center: Point) => void; // sizes are real meters: ask first
  onRoomDrawn: (polygon: Point[]) => void;
  onCalibrateLine: (lengthM: number) => void;
  onLandmarkAt: (at: Point) => void;
  onStatus: (text: string) => void;
  context: Context;
  stickerSpots: StickerSuggestion[];
  onStickerAt: (at: Point) => void;
  onStickerMoved: (shortId: string, to: Point) => void;
  onGpsAt: (at: Point) => void;
  readOnly?: boolean; // look and select only (someone else is editing this floor)
  hint?: Point[]; // where to draw next (practice floor)
  decorKind: DecorKind; // the shape the Decor tool draws
  onDecorDrawn: (shape: DecorShape) => void;
  onGridAligned: (doc: StudioDoc) => void;
  closures: StudioClosures; // time-limited closures drawn on this floor
  closureMode: 'lines' | 'area'; // what the Closure tool does: pick path lines, or draw an area
  onClosureEdge: (edgeId: string) => void;
  onClosureArea: (area: Point[]) => void;
  onExitAt: (at: Point) => void;
  onExitMoved: (id: string, to: Point) => void;
}

/** The closures on the floor being edited: the one being changed stands out. */
export interface StudioClosures {
  active: Set<string>; // path lines of the closure being edited
  other: Set<string>; // path lines of the other closures
  areas: Point[][];
}

const FIT: L.FitBoundsOptions = { paddingTopLeft: [50, 60], paddingBottomRight: [40, 150] }; // clear of the bars and the overview over the map
const PAN_PX = 80; // one arrow key press with nothing selected
const DRAG_START_PX = 4; // the mouse moves this far before a click becomes a drag
const TURN_STEP_DEG = 15; // turning with Shift held
const SMALL_BLOCK_PX = 48; // blocks smaller than this on screen get their move handle above them, not on top
const GRID_MIN_GAP_PX = 8; // zoomed out, grid lines closer than this on screen are thinned

const theme = defaultTheme;
const UI = {
  accent: theme.ui.primary,
  draft: theme.ui.primary,
  door: theme.route.destinationColor,
  path: theme.route.color,
  wall: theme.walls.color,
  ghost: theme.ui.textMuted,
  ghostOpacity: theme.outdoor.contextOpacity,
  building: theme.outdoor.buildingOutline,
  buildingFill: theme.outdoor.building,
  gps: theme.outdoor.gpsColor,
  hint: theme.route.destinationColor,
  grid: theme.ui.primary,
  gridOpacity: theme.outdoor.contextOpacity,
  closure: theme.extras.closureColor,
  closureWidth: theme.extras.closureWidthPx,
  closureArea: theme.extras.closureAreaOpacity,
  exit: theme.extras.exitColor,
};

function divIcon(className: string, size: number, html = ''): L.DivIcon {
  return L.divIcon({ className, iconSize: [size, size], iconAnchor: [size / 2, size / 2], html });
}

export default function StudioMap(props: Props) {
  const propsRef = useRef(props);
  propsRef.current = props;
  const elRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const planRef = useRef<L.ImageOverlay | null>(null);
  const contentRef = useRef<L.LayerGroup | null>(null);
  const contextRef = useRef<L.LayerGroup | null>(null);
  const draftRef = useRef<L.LayerGroup | null>(null);
  const gridRef = useRef<L.LayerGroup | null>(null);
  const handlesRef = useRef<L.LayerGroup | null>(null);
  const ghostRef = useRef<L.LayerGroup | null>(null); // what is being dragged, turned or scaled
  const drawn = useRef(new Map<string, (on: boolean) => void>()); // marks a drawn thing as selected
  const marked = useRef(new Set<string>());
  const shapes = useRef(new Map<string, L.Polygon>()); // rooms and blocks, for their handles
  const [map, setMap] = useState<L.Map | null>(null);
  const alt = useRef(false); // Alt is held: no snapping
  const shift = useRef(false);
  const measured = useRef<'line' | 'area' | null>(null); // the measurement is finished (the next click starts another)
  const draft = useRef<Point[]>([]); // room corners / calibration ends being placed
  const pathPrev = useRef<string | null>(null); // last path point in the current path
  const mouse = useRef<Point | null>(null);
  const fitted = useRef(false); // the view was fitted to this floor
  const planFitted = useRef(false); // ... and to its plan image (which loads a moment later)

  // ── Map setup ──
  useEffect(() => {
    const map = L.map(elRef.current!, { crs: L.CRS.Simple, minZoom: -4, maxZoom: 7, zoomSnap: 0.25, attributionControl: false, doubleClickZoom: false, boxZoom: false, keyboard: false });
    map.setView([10, 10], 3);
    mapRef.current = map;
    const gridPane = map.createPane('grid');
    gridPane.style.zIndex = '410'; // above the plan and the rooms, below points and labels
    gridPane.style.pointerEvents = 'none';
    gridRef.current = L.layerGroup().addTo(map);
    map.on('moveend zoomend resize', () => drawGrid());
    contextRef.current = L.layerGroup().addTo(map);
    contentRef.current = L.layerGroup().addTo(map);
    handlesRef.current = L.layerGroup().addTo(map);
    ghostRef.current = L.layerGroup().addTo(map);
    draftRef.current = L.layerGroup().addTo(map);
    setMap(map);
    const stopSelecting = selectWithMouse(map);
    if (import.meta.env.DEV) (window as unknown as { __studioMap: L.Map }).__studioMap = map;
    const trackAlt = (e: MouseEvent | KeyboardEvent) => {
      alt.current = e.altKey;
      shift.current = e.shiftKey;
      if (e instanceof KeyboardEvent && e.key === 'Alt' && elRef.current?.matches(':hover')) e.preventDefault(); // Alt doesn't open the browser's menu while drawing
    };
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'keydown', 'keyup'] as const) window.addEventListener(type, trackAlt, true);
    map.on('click', (e: L.LeafletMouseEvent) => onMapClick(fromLatLng(e.latlng), e.originalEvent.shiftKey));
    map.on('dblclick', () => finishDraft());
    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      e.originalEvent.preventDefault();
      finishDraft();
    });
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      mouse.current = fromLatLng(e.latlng);
      propsRef.current.cursor.current = mouse.current;
      drawDraft();
    });
    map.on('mouseout', () => (propsRef.current.cursor.current = null));
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Escape') cancelDraft();
      else if (e.key === 'Enter') finishDraft();
      else if (e.key.startsWith('Arrow') && !e.ctrlKey && !e.metaKey && !propsRef.current.selected.length && (document.activeElement === document.body || elRef.current?.contains(document.activeElement))) {
        e.preventDefault();
        const by = PAN_PX * (e.shiftKey ? 3 : 1);
        map.panBy([e.key === 'ArrowLeft' ? -by : e.key === 'ArrowRight' ? by : 0, e.key === 'ArrowUp' ? -by : e.key === 'ArrowDown' ? by : 0]);
      }
      else if (e.key === 'Backspace' && draft.current.length) {
        e.preventDefault();
        draft.current = draft.current.slice(0, -1);
        drawDraft();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      stopSelecting();
      setMap(null);
      window.removeEventListener('keydown', onKey);
      for (const type of ['mousemove', 'mousedown', 'mouseup', 'keydown', 'keyup'] as const) window.removeEventListener(type, trackAlt, true);
      map.stop(); // no animation may run on a removed map (switching to the Design tab mid-zoom)
      map.remove();
      mapRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // A new tool starts a fresh drawing.
  useEffect(() => {
    cancelDraft();
    const el = elRef.current!;
    el.dataset.tool = props.tool;
    const hints: Record<Tool, string> = {
      select: 'Click to select (Shift adds). Drag things to move them; drag over empty space to select a group (Alt: also what it touches). Hold Space, or the middle button, to move the map. Right-click for more, ? for shortcuts.',
      measure: 'Click points to measure a distance. Click the first point again for the area. Enter ends, Esc clears. Nothing is saved.',
      calibrate: 'Click both ends of a wall you have measured.',
      room: 'Click each corner of the room. Click the first corner again (or press Enter) to finish. Backspace removes the last corner, Esc cancels.',
      path: 'Click along the middle of corridors. Each click joins the last one. Clicks near a point or line join it. Press Enter or Esc to end the path.',
      door: 'Click a suggested door (dashed) to accept it, or click on a room wall to place a door there.',
      landmark: 'Click near a path point to name something people can see there (e.g. “water cooler”).',
      sticker: 'Click on a wall next to a corridor to put a QR sticker there (dashed circles are suggested spots). It faces the corridor by itself. Drag a sticker to move it.',
      gps: 'Click the spot on the site plan whose GPS position you know.',
      decor: {
        rect: 'Click two opposite corners.',
        circle: 'Click the middle, then the edge.',
        polygon: 'Click each corner. Click the first corner again (or press Enter) to finish.',
        line: 'Click along the line, then press Enter to finish.',
      }[props.decorKind] + ' Decoration never changes rooms or routes. Hold Alt to place it without snapping.',
      grid: 'Click two points along a wall on the plan: the grid turns to match it.',
      closure:
        props.closureMode === 'area'
          ? 'Click each corner of the closed area. Click the first corner again (or press Enter) to finish. Every path line crossing it is closed.'
          : 'Click path lines to close them (click again to open). Set the reason and end time in the Visitors tab.',
      exit: 'Click where an exit, assembly point or piece of safety equipment is (copy the evacuation plan). Drag to move. Phones show them for information only.',
    };
    props.onStatus(hints[props.tool]);
  }, [props.tool, props.decorKind, props.closureMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Plan image ──
  useEffect(() => {
    const map = mapRef.current!;
    planRef.current?.remove();
    planRef.current = null;
    const c = props.doc.calibration;
    if (!props.planUrl || !c) return;
    const size = { x: c.imageWidthPx * c.metersPerPixel, y: c.imageHeightPx * c.metersPerPixel };
    const bounds = boundsOf([{ x: 0, y: 0 }, size]);
    planRef.current = L.imageOverlay(props.planUrl, bounds, { opacity: props.doc.plan.visible ? props.doc.plan.opacity : 0, interactive: false, className: 'plan-image' }).addTo(map);
    planRef.current.bringToBack();
    if (!planFitted.current) {
      map.fitBounds(bounds, { ...FIT, animate: false });
      fitted.current = true;
      planFitted.current = true;
    }
  }, [props.planUrl, props.doc.calibration]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    planRef.current?.setOpacity(props.doc.plan.visible ? props.doc.plan.opacity : 0);
  }, [props.doc.plan.opacity, props.doc.plan.visible]);

  // ── Measuring grid ──
  useEffect(() => drawGrid(), [props.doc.grid, props.doc.calibration]); // eslint-disable-line react-hooks/exhaustive-deps
  function drawGrid() {
    const map = mapRef.current;
    const group = gridRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const { doc } = propsRef.current;
    const g = gridOf(doc);
    if (!g.visible || !gridReady(doc)) return;
    const view = map.getBounds().pad(0.25);
    const pxPerMeter = map.getZoomScale(map.getZoom(), 0);
    const lines = gridLines(g, fromLatLng(view.getSouthWest()), fromLatLng(view.getNorthEast()), GRID_MIN_GAP_PX / pxPerMeter);
    for (const major of [false, true]) {
      L.polyline(
        lines.filter((l) => l.major === major).map((l) => toLatLngs([l.from, l.to])),
        { pane: 'grid', color: UI.grid, weight: 1, opacity: major ? UI.gridOpacity : UI.gridOpacity / 2, interactive: false, className: `studio-grid${major ? ' studio-grid--major' : ''}` },
      ).addTo(group);
    }
  }

  // Another floor opened: show its drawing.
  useEffect(() => {
    // An empty new floor keeps the view, so it lines up with the floor below (onion skin).
    const { floor } = props.doc;
    fitted.current = !floor.rooms.length && !floor.nodes.length && !props.context.site.length;
    planFitted.current = false;
    cancelDraft();
  }, [props.doc.floor.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // First open of a project without a plan: show its drawing.
  useEffect(() => {
    if (fitted.current || props.planUrl) return;
    const pts = [...props.doc.floor.rooms.flatMap((r) => r.polygon), ...props.doc.floor.nodes, ...props.context.site.flatMap((b) => b.outline)];
    if (pts.length) {
      mapRef.current!.fitBounds(boundsOf(pts), { ...FIT, animate: false });
      fitted.current = true;
    }
  }, [props.doc, props.planUrl]);

  // "Show me" from the checker.
  useEffect(() => {
    if (props.focus) mapRef.current!.flyTo(toLatLng(props.focus.at), Math.max(mapRef.current!.getZoom(), 3), { duration: 0.6 });
  }, [props.focus]);

  // "Zoom to selection", "Zoom to floor".
  useEffect(() => {
    if (props.fit) mapRef.current!.fitBounds(boundsOf([props.fit.box.min, props.fit.box.max]), { ...FIT, maxZoom: 5, animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches });
  }, [props.fit]);

  // ── Other floors and the site, faint and not clickable ──
  useEffect(() => {
    const group = contextRef.current!;
    group.clearLayers();
    const { ghost, site, gps } = props.context;
    if (ghost) {
      for (const r of ghost.rooms) L.polygon(toLatLngs(r.polygon), { color: UI.ghost, weight: 1, dashArray: '3 3', fillOpacity: 0, opacity: UI.ghostOpacity * 2, interactive: false }).addTo(group);
      const byId = new Map(ghost.nodes.map((n) => [n.id, n]));
      for (const e of ghost.edges) {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (a && b) L.polyline(toLatLngs([a, b]), { color: UI.ghost, weight: 2, opacity: UI.ghostOpacity, interactive: false }).addTo(group);
      }
      for (const n of ghost.nodes.filter((x) => x.kind === 'stairs' || x.kind === 'elevator'))
        L.marker(toLatLng(n), { icon: divIcon('studio-ghost-node', 18, n.kind === 'stairs' ? '⇅' : '▤'), interactive: false, keyboard: false }).addTo(group);
    }
    for (const b of site) {
      if (b.outline.length < 3) continue;
      L.polygon(toLatLngs(b.outline), { color: UI.building, weight: 2, fillColor: UI.buildingFill, fillOpacity: 0.6, interactive: false })
        .bindTooltip(escapeHtml(b.name), { permanent: true, direction: 'center', className: 'studio-label' })
        .addTo(group);
      for (const e of b.entrances) L.marker(toLatLng(e), { icon: divIcon('studio-ghost-node studio-ghost-node--entrance', 16, '⇥'), interactive: false, keyboard: false }).addTo(group);
    }
    gps.forEach((g, i) => {
      if (g) L.marker(toLatLng(g), { icon: divIcon('studio-gps', 22, String(i + 1)), interactive: false, keyboard: false }).addTo(group);
    });
  }, [props.context]);

  // ── Where to draw next (practice floor) ──
  useEffect(() => {
    if (!props.hint) return;
    const line = L.polyline(toLatLngs(props.hint), { color: UI.hint, weight: 8, opacity: 0.8, dashArray: '2 14', interactive: false, className: 'studio-hint' }).addTo(mapRef.current!);
    return () => void line.remove();
  }, [props.hint]);

  const drawnFloor = props.doc.floor;
  const drawnLook = props.doc.theme;
  // ── Content (redrawn on every edit; selecting only restyles what changed, see below) ──
  useEffect(() => {
    const group = contentRef.current!;
    group.clearLayers();
    shapes.current.clear();
    drawn.current.clear();
    marked.current.clear();
    const { doc, tool, suggestions, routeLine, stickerSpots } = props;
    const visible = shown(doc);
    const canPick = pickable(doc);
    const labels = !layersOf(doc).hidden.includes('labels');
    /** Registers a drawn thing: the mouse finds it by its key, and selecting it calls mark. */
    const register = (item: Item, el: Element | undefined, mark: (on: boolean) => void) => {
      if (tool === 'select' && canPick(item)) el?.setAttribute('data-item', itemKey(item));
      drawn.current.set(itemKey(item), mark);
    };
    /** With the Select tool, locked things let clicks through. */
    const live = (item: Item) => tool !== 'select' || canPick(item);
    const select = (ev: L.LeafletMouseEvent, item: Item) => {
      L.DomEvent.stop(ev);
      propsRef.current.onSelect(item, ev.originalEvent.shiftKey);
    };
    const toggleClass = (m: L.Marker) => (on: boolean) => m.getElement()?.classList.toggle('is-selected', on);
    const nodes = new Map(doc.floor.nodes.map((n) => [n.id, n]));
    const selectable = tool === 'select';
    const drawsThrough = tool === 'path' || tool === 'decor' || tool === 'grid' || tool === 'exit' || tool === 'closure' || tool === 'measure'; // clicks on points go to the tool
    const pickLines = tool === 'closure' && props.closureMode === 'lines';

    /** Decoration: drawn under or over the rooms, only clickable with the Select tool. */
    const drawDecor = (layer: Decor['layer']) => {
      const look = doc.theme ?? theme;
      for (const d of doc.floor.decor.filter((x) => x.layer === layer)) {
        const item: Item = { kind: 'decor', id: d.id };
        if (!visible(item)) continue;
        const style = decorLook(look, d);
        const poly = L.polygon(toLatLngs(decorPolygon(d.shape)), {
          color: style.outline,
          weight: style.outlineWidthPx,
          stroke: style.outlineWidthPx > 0,
          fillColor: style.fill,
          fillOpacity: style.opacity,
          interactive: selectable && live(item),
          className: 'studio-decor',
        }).addTo(group);
        shapes.current.set(itemKey(item), poly);
        register(item, poly.getElement(), (on) => poly.setStyle(on ? { color: UI.accent, weight: 3, stroke: true } : { color: style.outline, weight: style.outlineWidthPx, stroke: style.outlineWidthPx > 0 }));
        const text = labels ? decorMapLabel(look, d) : '';
        if (text) poly.bindTooltip(escapeHtml(text), { permanent: true, direction: 'center', className: 'studio-label' });
        if (selectable) poly.on('click', (e: L.LeafletMouseEvent) => select(e, item));
      }
    };
    drawDecor('under');

    for (const room of doc.floor.rooms) {
      const item: Item = { kind: 'room', id: room.id };
      if (!visible(item)) continue;
      const colours = roomStyle(doc.theme ?? theme, room.type);
      const poly = L.polygon(toLatLngs(room.polygon), {
        color: colours.outline,
        weight: 1.5,
        fillColor: colours.fill,
        fillOpacity: room.hidden ? 0.35 : 0.7,
        dashArray: room.hidden ? '4 4' : undefined,
        className: 'studio-room',
        interactive: live(item),
        bubblingMouseEvents: !selectable && tool !== 'door',
      }).addTo(group);
      shapes.current.set(itemKey(item), poly);
      register(item, poly.getElement(), (on) => poly.setStyle(on ? { color: UI.accent, weight: 3 } : { color: colours.outline, weight: 1.5 }));
      if (labels) poly.bindTooltip(escapeHtml(room.label), { permanent: true, direction: 'center', className: 'studio-label' });
      poly.on('click', (e: L.LeafletMouseEvent) => {
        if (tool === 'select') select(e, item);
        else if (tool === 'door') {
          L.DomEvent.stop(e);
          const s = doorAt(propsRef.current.doc, room.id, fromLatLng(e.latlng));
          if (s) propsRef.current.onEdit(acceptDoor(propsRef.current.doc, s).doc);
          else propsRef.current.onStatus('Draw a corridor path first, then add doors.');
        }
      });
    }

    drawDecor('over');

    // Walls of rooms are picked with their room; a wall on its own can be clicked.
    const outlines = new Set(doc.floor.rooms.flatMap((r) => r.polygon.map((p, i) => lineKey(p, r.polygon[(i + 1) % r.polygon.length]))));
    for (const w of doc.floor.walls) {
      const item: Item = { kind: 'wall', id: w.id };
      if (!visible(item)) continue;
      const alone = selectable && canPick(item) && !outlines.has(lineKey(w.start, w.end));
      const line = L.polyline(wallSegments(w).map(toLatLngs), { color: UI.wall, weight: 3, interactive: alone }).addTo(group);
      if (alone) line.on('click', (e: L.LeafletMouseEvent) => select(e, item));
      register(item, alone ? line.getElement() : undefined, (on) => line.setStyle({ color: on ? UI.accent : UI.wall }));
    }

    for (const e of doc.floor.edges) {
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      const item: Item = { kind: 'edge', id: e.id };
      if (!a || !b || !visible(item)) continue;
      const shut = props.closures.active.has(e.id) ? 'active' : props.closures.other.has(e.id) ? 'other' : null;
      const line = L.polyline(toLatLngs([a, b]), {
        color: shut ? UI.closure : e.closed ? theme.ui.warningText : UI.path,
        weight: shut === 'active' ? UI.closureWidth + 2 : pickLines ? 6 : 4,
        dashArray: shut === 'other' ? '8 6' : e.closed ? '6 6' : !e.stepFree ? '2 6' : undefined,
        opacity: 0.9,
        interactive: live(item),
        bubblingMouseEvents: !(selectable || pickLines),
        className: `studio-edge${shut ? ' studio-edge--closed' : ''}`,
      }).addTo(group);
      line.getElement()?.setAttribute('data-edge', e.id);
      const plain = { color: line.options.color, weight: line.options.weight };
      register(item, line.getElement(), (on) => line.setStyle(on ? { color: UI.accent, weight: 6 } : plain));
      if (selectable || pickLines)
        line.on('click', (ev: L.LeafletMouseEvent) => {
          if (!pickLines) return select(ev, item);
          L.DomEvent.stop(ev);
          propsRef.current.onClosureEdge(e.id);
        });
    }

    for (const n of doc.floor.nodes) {
      const isDoor = n.kind === 'door';
      const item: Item = { kind: 'node', id: n.id };
      if (!visible(item)) continue;
      const marker = L.marker(toLatLng(n), {
        icon: divIcon(`studio-node studio-node--${n.kind}`, isDoor ? 14 : 12),
        draggable: selectable && !props.readOnly && live(item),
        interactive: live(item),
        bubblingMouseEvents: drawsThrough,
        keyboard: false,
        title: isDoor ? 'Door' : `Path point (${n.kind})`,
      }).addTo(group);
      register(item, marker.getElement(), toggleClass(marker));
      if (!drawsThrough) {
        marker.on('click', (ev: L.LeafletMouseEvent) => {
          if (selectable) return select(ev, item);
          L.DomEvent.stop(ev);
        });
      }
      marker.on('dragend', () => {
        const to = fromLatLng(marker.getLatLng());
        const d = propsRef.current.doc;
        propsRef.current.onEdit(isDoor ? moveDoor(d, n.id, to) : moveNode(d, n.id, snapDrag(d, to, alt.current)));
      });
    }

    for (const l of doc.floor.landmarks) {
      const n = nodes.get(l.nodeId);
      const item: Item = { kind: 'landmark', id: l.id };
      if (!n || !visible(item)) continue;
      const m = L.marker(toLatLng({ x: n.x, y: n.y + 0.6 }), {
        icon: L.divIcon({ className: 'studio-landmark', html: `★ ${escapeHtml(l.name)}`, iconSize: undefined, iconAnchor: [8, 10] }),
        keyboard: false,
        interactive: live(item),
      }).addTo(group);
      register(item, m.getElement(), toggleClass(m));
      m.on('click', (ev: L.LeafletMouseEvent) => (selectable ? select(ev, item) : L.DomEvent.stop(ev)));
    }

    if (tool === 'door') {
      for (const s of suggestions) {
        L.polyline(toLatLngs([s.at, s.connect.point]), { color: UI.door, weight: 2, dashArray: '4 4', interactive: false }).addTo(group);
        const m = L.marker(toLatLng(s.at), { icon: divIcon('studio-suggestion', 22, '+'), keyboard: false, title: 'Accept this door' }).addTo(group);
        m.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stop(ev);
          propsRef.current.onEdit(acceptDoor(propsRef.current.doc, s).doc);
        });
      }
    }

    // Closed areas (time-limited closures) and exits / safety equipment.
    for (const area of props.closures.areas) L.polygon(toLatLngs(area), { color: UI.closure, weight: 2, dashArray: '8 6', fillColor: UI.closure, fillOpacity: UI.closureArea, interactive: false, className: 'studio-closure-area' }).addTo(group);
    for (const x of doc.floor.exits) {
      const item: Item = { kind: 'exit', id: x.id };
      if (!visible(item)) continue;
      const m = L.marker(toLatLng(x), {
        icon: divIcon('studio-exit', 24, (doc.theme ?? theme).extras.exitIcons[x.kind] || '⚑'),
        draggable: (selectable || tool === 'exit') && !props.readOnly && live(item),
        interactive: live(item),
        keyboard: false,
        title: x.label ? `${EXIT_NAMES[x.kind]} — ${x.label}` : EXIT_NAMES[x.kind],
      }).addTo(group);
      register(item, m.getElement(), toggleClass(m));
      m.on('click', (ev: L.LeafletMouseEvent) => (selectable ? select(ev, item) : L.DomEvent.stop(ev)));
      m.on('dragend', () => propsRef.current.onExitMoved(x.id, fromLatLng(m.getLatLng())));
    }

    // QR stickers: a square on the wall with an arrow showing which way it faces.
    for (const q of doc.floor.qrRecords) {
      const item: Item = { kind: 'sticker', id: q.shortId };
      if (!visible(item)) continue;
      const m = L.marker(toLatLng(q), {
        icon: divIcon('studio-sticker', 20, `<span style="transform:rotate(${q.bearing}deg)">↑</span>`),
        draggable: (selectable || tool === 'sticker') && !props.readOnly && live(item),
        interactive: live(item),
        keyboard: false,
        title: `Sticker ${q.shortId} (faces ${Math.round(q.bearing)}°)`,
      }).addTo(group);
      register(item, m.getElement(), toggleClass(m));
      m.on('click', (ev: L.LeafletMouseEvent) => select(ev, item));
      m.on('dragend', () => propsRef.current.onStickerMoved(q.shortId, fromLatLng(m.getLatLng())));
    }
    for (const s of stickerSpots) {
      const m = L.marker(toLatLng(s.at), { icon: divIcon('studio-sticker-spot', 22, ''), keyboard: false, title: `Suggested sticker: ${s.label}` }).addTo(group);
      m.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stop(ev);
        propsRef.current.onStickerAt(s.at);
      });
    }

    if (routeLine && routeLine.length > 1) {
      L.polyline(toLatLngs(routeLine), { color: theme.route.stepColor, weight: 8, opacity: 0.85, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    }
  }, [drawnFloor, drawnLook, props.doc.arrange, props.doc.layers, props.readOnly, props.tool, props.suggestions, props.routeLine, props.stickerSpots, props.closures, props.closureMode]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── The selection: restyle only what changed, then its box and handles ──
  useEffect(() => {
    const next = new Set(props.selected.map(itemKey));
    for (const k of marked.current) if (!next.has(k)) drawn.current.get(k)?.(false);
    for (const k of next) if (!marked.current.has(k)) drawn.current.get(k)?.(true);
    marked.current = next;
    drawHandles();
  }, [props.selected, drawnFloor, drawnLook, props.doc.arrange, props.doc.layers, props.readOnly, props.tool, props.suggestions, props.routeLine, props.stickerSpots, props.closures, props.closureMode]); // eslint-disable-line react-hooks/exhaustive-deps

  function drawHandles() {
    const group = handlesRef.current!;
    group.clearLayers();
    ghostRef.current!.clearLayers();
    const { doc, selected, tool, readOnly } = propsRef.current;
    if (tool !== 'select' || !selected.length) return;
    const only = selected.length === 1 ? selected[0] : null;
    const poly = only && shapes.current.get(itemKey(only));
    if (only && !poly) return; // a single point, door or sticker is just dragged
    const box = selectionBox(doc.floor, selected);
    if (!box) return;
    L.polygon(toLatLngs(boxRing(box.min, box.max)), { color: UI.accent, weight: 1, dashArray: '5 4', fill: false, interactive: false, className: 'studio-selbox' }).addTo(group);
    if (readOnly) return;
    if (only && poly) {
      if (only.kind === 'room') addRoomHandles(group, only.id, doc.floor.rooms.find((r) => r.id === only.id)!.polygon, poly);
      else addDecorHandles(group, doc.floor.decor.find((d) => d.id === only.id)!, poly);
    } else {
      for (const corner of boxRing(box.min, box.max)) addScaleHandle(group, corner, box);
    }
    addTurnHandle(group, box);
  }

  /** Draws everything selected as one light shape, to follow the mouse smoothly whatever its size. */
  function ghostOf(items: Item[]) {
    const group = ghostRef.current!;
    group.clearLayers();
    const shape = itemShapes(propsRef.current.doc.floor);
    const rings: Point[][] = [];
    const lines: Point[][] = [];
    const spots: Point[] = [];
    for (const i of items) {
      const s = shape(i);
      if (!s) continue;
      if (s.closed) rings.push(s.points);
      else if (s.points.length > 1) lines.push(s.points);
      else spots.push(s.points[0]);
    }
    const style = { color: UI.accent, weight: 2, interactive: false, className: 'studio-ghost' };
    const dots = (list: Point[]) => list.map((p) => [{ x: p.x - 0.1, y: p.y }, { x: p.x + 0.1, y: p.y }]);
    const area = L.polygon(rings.map(toLatLngs), { ...style, fillOpacity: 0.15 }).addTo(group);
    const line = L.polyline([...lines, ...dots(spots)].map(toLatLngs), style).addTo(group);
    return {
      /** Moves the drawn shape without redrawing it. */
      shift(dx: number, dy: number) {
        const m = mapRef.current!;
        const px = m.latLngToLayerPoint(toLatLng({ x: dx, y: dy })).subtract(m.latLngToLayerPoint(toLatLng({ x: 0, y: 0 })));
        for (const el of [area.getElement(), line.getElement()]) (el as SVGElement | undefined)?.style.setProperty('transform', `translate(${px.x}px, ${px.y}px)`);
      },
      show(t: Transform) {
        const at = transformPoint(t);
        area.setLatLngs(rings.map((r) => toLatLngs(r.map(at))));
        line.setLatLngs([...lines.map((l) => l.map(at)), ...dots(spots.map(at))].map(toLatLngs));
      },
      clear: () => void group.clearLayers(),
    };
  }

  function addTurnHandle(group: L.LayerGroup, box: Bounds) {
    const center = boxCenter(box);
    const icon = L.divIcon({ className: 'studio-turn', iconSize: [24, 24], iconAnchor: [-10, 34], html: '⟳' }); // outside the corner, clear of the other handles
    const start = { x: box.max.x, y: box.max.y };
    const h = L.marker(toLatLng(start), { icon, draggable: true, keyboard: false, zIndexOffset: 1200, title: 'Drag to turn (Shift: steps of 15°)' }).addTo(group);
    const angle = (p: Point) => (Math.atan2(p.x - center.x, p.y - center.y) * 180) / Math.PI;
    let ghost: ReturnType<typeof ghostOf> | null = null;
    let deg = 0;
    h.on('dragstart', () => (ghost = ghostOf(propsRef.current.selected)));
    h.on('drag', () => {
      const raw = angle(fromLatLng(h.getLatLng())) - angle(start);
      deg = shift.current ? Math.round(raw / TURN_STEP_DEG) * TURN_STEP_DEG : Math.round(raw * 10) / 10;
      deg = ((((deg + 180) % 360) + 360) % 360) - 180;
      ghost?.show({ do: 'rotate', deg, center });
      h.unbindTooltip();
      h.bindTooltip(`${deg}°`, { permanent: true, direction: 'right', className: 'studio-size' });
    });
    h.on('dragend', () => {
      ghost?.clear();
      const { doc, selected } = propsRef.current;
      const next = transformItems(doc, selected, { do: 'rotate', deg, center });
      if (next === doc) drawHandles();
      else propsRef.current.onEdit(next);
    });
  }

  function addScaleHandle(group: L.LayerGroup, corner: Point, box: Bounds) {
    const center = boxCenter(box);
    const h = L.marker(toLatLng(corner), { icon: divIcon('studio-handle studio-scale', 12), draggable: true, keyboard: false, zIndexOffset: 1000, title: 'Drag to scale (asks first: sizes are real meters)' }).addTo(group);
    let ghost: ReturnType<typeof ghostOf> | null = null;
    let factor = 1;
    h.on('dragstart', () => (ghost = ghostOf(propsRef.current.selected)));
    h.on('drag', () => {
      factor = Math.max(0.05, Math.round((distance(center, fromLatLng(h.getLatLng())) / (distance(center, corner) || 1)) * 100) / 100);
      ghost?.show({ do: 'scale', factor, center });
    });
    h.on('dragend', () => {
      drawHandles();
      if (factor !== 1) propsRef.current.onScaleAsk(factor, center);
    });
  }

  /**
   * The Select tool's mouse: drag things to move them, drag over empty space to select, Space or the
   * middle button to move the map, right-click for the menu, double-click to go inside a group.
   */
  function selectWithMouse(m: L.Map): () => void {
    const el = m.getContainer();
    let swallowClick = false;
    let space = false;
    let cancel: (() => void) | null = null;
    const itemAt = (e: Event): Item | null => {
      const key = (e.target as Element).closest?.('[data-item]')?.getAttribute('data-item');
      const cut = key?.indexOf(':') ?? -1;
      return key && cut > 0 ? { kind: key.slice(0, cut) as Item['kind'], id: key.slice(cut + 1) } : null;
    };
    const meters = (e: MouseEvent) => fromLatLng(m.mouseEventToLatLng(e));

    const onDown = (e: MouseEvent) => {
      const p = propsRef.current;
      const pan = e.button === 1 || (e.button === 0 && space);
      if (!pan && (p.tool !== 'select' || e.button !== 0)) return;
      if ((e.target as Element).closest('.leaflet-control, .studio-overview')) return;
      if (!pan && (e.target as Element).closest('.studio-handle, .studio-mover, .studio-turn, .studio-sticker-spot')) return;
      const item = pan ? null : itemAt(e);
      const isSelected = !!item && p.selected.some((i) => i.kind === item.kind && i.id === item.id);
      const items = !item ? [] : isSelected ? p.selected : p.resolvePick(item);
      // One point, door, sticker or exit on its own: dragged by its marker (doors stay on their wall).
      if (item && items.length === 1 && ['node', 'sticker', 'exit'].includes(item.kind)) return;
      e.stopPropagation();
      e.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      const from = { x: e.clientX, y: e.clientY };
      let last = from;
      const start = meters(e);
      let step: ((ev: MouseEvent) => void) | null = null;
      let drop: ((ev: MouseEvent) => void) | null = null;

      const begin = () => {
        if (item && !p.readOnly && items.length) {
          if (!isSelected) p.onSelectItems(items);
          const snap = moveSnapper(p.doc, items);
          const ghost = ghostOf(items);
          let by = { dx: 0, dy: 0 };
          step = (ev) => {
            const now = meters(ev);
            by = snap(now.x - start.x, now.y - start.y, ev.altKey);
            ghost.shift(by.dx, by.dy);
          };
          drop = () => {
            ghost.clear();
            propsRef.current.onEdit(moveItems(propsRef.current.doc, items, by.dx, by.dy));
          };
          cancel = () => ghost.clear();
          return;
        }
        // A box, or a lasso along the mouse.
        const shape = L.polygon([], { color: UI.accent, weight: 1.5, dashArray: '4 3', fillOpacity: 0.08, interactive: false, className: 'studio-region' }).addTo(m);
        let ring: Point[] = [start];
        step = (ev) => {
          const now = meters(ev);
          ring = p.regionTool === 'lasso' ? [...ring, now] : boxRing(start, now);
          shape.setLatLngs(toLatLngs(ring));
        };
        drop = (ev) => {
          shape.remove();
          propsRef.current.onRegion(ring, ev.altKey ? 'touch' : 'inside', ev.shiftKey);
        };
        cancel = () => void shape.remove();
      };

      const onMove = (ev: MouseEvent) => {
        if (pan) {
          m.panBy([last.x - ev.clientX, last.y - ev.clientY], { animate: false });
          last = { x: ev.clientX, y: ev.clientY };
          swallowClick = true;
          return;
        }
        if (!step && Math.hypot(ev.clientX - from.x, ev.clientY - from.y) < DRAG_START_PX) return;
        if (!step) begin();
        step?.(ev);
      };
      const end = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        cancel = null;
      };
      const onUp = (ev: MouseEvent) => {
        if (ev.button !== e.button) return;
        const done = drop;
        end();
        if (done || swallowClick || (pan && space)) {
          swallowClick = true;
          window.setTimeout(() => (swallowClick = false), 0);
        }
        done?.(ev);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      cancel = end;
    };
    const onClick = (e: MouseEvent) => {
      if (!swallowClick) return;
      swallowClick = false;
      e.stopPropagation();
      e.preventDefault();
    };
    const onContext = (e: MouseEvent) => {
      if (propsRef.current.tool !== 'select' || (e.target as Element).closest('.studio-overview')) return;
      e.preventDefault();
      e.stopPropagation();
      propsRef.current.cursor.current = meters(e);
      propsRef.current.onMenu({ x: e.clientX, y: e.clientY, item: itemAt(e) });
    };
    const onDouble = (e: MouseEvent) => {
      const item = propsRef.current.tool === 'select' ? itemAt(e) : null;
      if (item) (e.stopPropagation(), propsRef.current.onEnterGroup(item));
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cancel) cancel();
      if (e.key !== ' ' || !(space || (el.matches(':hover') && !document.activeElement?.matches('button:focus-visible, a:focus-visible, summary:focus-visible'))) || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      e.preventDefault();
      space = e.type === 'keydown';
      el.classList.toggle('is-panning', space);
    };
    el.addEventListener('mousedown', onDown, true);
    el.addEventListener('click', onClick, true);
    el.addEventListener('contextmenu', onContext, true);
    el.addEventListener('dblclick', onDouble, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      cancel?.();
      el.removeEventListener('mousedown', onDown, true);
      el.removeEventListener('click', onClick, true);
      el.removeEventListener('contextmenu', onContext, true);
      el.removeEventListener('dblclick', onDouble, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
    };
  }

  /** Corner handles for the selected room (drag a corner) and a centre handle (drag the whole room). */
  function addRoomHandles(group: L.LayerGroup, roomId: string, polygon: Point[], poly: L.Polygon) {
    const live = polygon.map((p) => ({ ...p }));
    polygon.forEach((p, i) => {
      const h = L.marker(toLatLng(p), { icon: divIcon('studio-handle', 12), draggable: true, keyboard: false, zIndexOffset: 1100, title: 'Drag this corner' }).addTo(group);
      h.on('drag', () => {
        live[i] = snapDrawing(withoutRoom(propsRef.current.doc, roomId), fromLatLng(h.getLatLng()), { ignore: alt.current }).point;
        poly.setLatLngs(toLatLngs(live));
      });
      h.on('dragend', () => propsRef.current.onEdit(setRoomPolygon(propsRef.current.doc, roomId, live)));
    });
    const c = polygon.reduce((s, p) => ({ x: s.x + p.x / polygon.length, y: s.y + p.y / polygon.length }), { x: 0, y: 0 });
    const mover = L.marker(toLatLng(c), { icon: divIcon('studio-mover', 22, '✥'), draggable: true, keyboard: false, zIndexOffset: 1100, title: 'Drag to move the room' }).addTo(group);
    // The first corner lands on the grid (when snapping is on), so the whole room lines up with it.
    const shift = () => {
      const now = fromLatLng(mover.getLatLng());
      const first = polygon[0];
      const to = snapDrag(propsRef.current.doc, { x: first.x + now.x - c.x, y: first.y + now.y - c.y }, alt.current);
      return { dx: to.x - first.x, dy: to.y - first.y };
    };
    mover.on('drag', () => {
      const { dx, dy } = shift();
      poly.setLatLngs(toLatLngs(polygon.map((p) => ({ x: p.x + dx, y: p.y + dy }))));
    });
    mover.on('dragend', () => {
      const { dx, dy } = shift();
      let d = setRoomPolygon(propsRef.current.doc, roomId, polygon.map((p) => ({ x: p.x + dx, y: p.y + dy })));
      const room = d.floor.rooms.find((r) => r.id === roomId)!;
      for (const doorId of room.doorNodes) {
        const n = d.floor.nodes.find((x) => x.id === doorId);
        if (n) d = moveNode(d, doorId, { x: n.x + dx, y: n.y + dy }); // doors travel with their room
      }
      propsRef.current.onEdit(d);
    });
  }

  /** Handles for the selected block: its corners (or a circle's edge), and a centre handle to move all of it. */
  function addDecorHandles(group: L.LayerGroup, d: Decor, poly: L.Polygon) {
    const { shape } = d;
    let live: DecorShape = shape;
    const show = (s: DecorShape) => {
      live = s;
      poly.setLatLngs(toLatLngs(decorPolygon(s)));
    };
    const save = () => propsRef.current.onEdit(updateDecor(propsRef.current.doc, d.id, { shape: live }));
    const snap = (at: Point) => snapDrawing(withoutDecor(propsRef.current.doc, d.id), at, { ignore: alt.current, decor: true }).point;
    const handle = (at: Point, title: string, reshape: (to: Point) => DecorShape) => {
      const h = L.marker(toLatLng(at), { icon: divIcon('studio-handle', 12), draggable: true, keyboard: false, zIndexOffset: 1100, title }).addTo(group);
      h.on('drag', () => show(reshape(snap(fromLatLng(h.getLatLng())))));
      h.on('dragend', save);
    };
    if (shape.kind === 'circle') {
      handle({ x: shape.center.x + shape.radiusM, y: shape.center.y }, 'Drag to change the size', (to) => ({ ...shape, radiusM: Math.max(0.05, distance(shape.center, to)) }));
    } else {
      shape.points.forEach((p, i) =>
        handle(p, 'Drag this corner', (to) => ({ ...shape, points: shape.kind === 'rect' ? dragRectCorner(shape.points, i, to) : shape.points.map((q, j) => (j === i ? to : q)) })),
      );
    }
    const c = decorCenter(shape);
    const anchor = shape.kind === 'circle' ? shape.center : shape.points[0]; // this point lands on the grid, a corner or a wall
    const onScreen = poly.getBounds();
    const map = mapRef.current!;
    const small = map.latLngToLayerPoint(onScreen.getNorthWest()).distanceTo(map.latLngToLayerPoint(onScreen.getSouthEast())) < SMALL_BLOCK_PX;
    const icon = L.divIcon({ className: 'studio-mover', iconSize: [22, 22], iconAnchor: [11, small ? 11 + SMALL_BLOCK_PX / 2 + 8 : 11], html: '✥' });
    const mover = L.marker(toLatLng(c), { icon, draggable: true, keyboard: false, zIndexOffset: 1100, title: 'Drag to move the block' }).addTo(group);
    mover.on('drag', () => {
      const now = fromLatLng(mover.getLatLng());
      const to = snap({ x: anchor.x + now.x - c.x, y: anchor.y + now.y - c.y });
      show(mapDecorShape(shape, (p) => ({ x: p.x + to.x - anchor.x, y: p.y + to.y - anchor.y })));
    });
    mover.on('dragend', save);
  }

  // ── Drawing tools ──
  /** Where a click of the drawing tools lands (corners and walls first, then the grid). */
  const snapTo = (at: Point, o: { previous?: Point[]; decor?: boolean } = {}) => snapDrawing(propsRef.current.doc, at, { ...o, ignore: alt.current });

  /** The block the Decor tool would make from these points (null while there are too few). */
  function decorShape(pts: Point[]): DecorShape | null {
    const { decorKind, doc } = propsRef.current;
    const [a, b] = pts;
    if (!a || !b) return null;
    if (decorKind === 'rect') {
      const points = rectFromCorners(a, b, gridOf(doc).rotationDeg);
      return distance(points[0], points[1]) > 0.02 && distance(points[1], points[2]) > 0.02 ? { kind: 'rect', points } : null;
    }
    if (decorKind === 'circle') return distance(a, b) > 0.02 ? { kind: 'circle', center: a, radiusM: distance(a, b) } : null;
    if (decorKind === 'line') return pts.some((p) => distance(p, a) > 0.02) ? { kind: 'line', points: pts, widthM: LINE_WIDTH_M } : null; // no length yet
    return pts.length >= 3 ? { kind: 'polygon', points: pts } : null;
  }

  function onMapClick(at: Point, keep = false) {
    const { tool, doc } = propsRef.current;
    if (tool === 'select') propsRef.current.onSelect(null, keep);
    else if (tool === 'room') {
      const first = draft.current[0];
      if (first && draft.current.length >= 3 && distance(first, at) < 0.6) return finishDraft();
      draft.current = [...draft.current, snapTo(at, { previous: draft.current }).point];
      drawDraft();
    } else if (tool === 'decor') {
      const { decorKind } = propsRef.current;
      const first = draft.current[0];
      if (decorKind === 'polygon' && draft.current.length >= 3 && distance(first, at) < 0.6) return finishDraft();
      const { point } = snapTo(at, { previous: decorKind === 'polygon' || decorKind === 'line' ? draft.current : undefined, decor: true });
      const last = draft.current[draft.current.length - 1];
      if (last && distance(last, point) < 0.02) return; // a double click
      draft.current = [...draft.current, point];
      drawDraft();
      if ((decorKind === 'rect' || decorKind === 'circle') && draft.current.length === 2) finishDraft();
    } else if (tool === 'grid') {
      draft.current = [...draft.current, at];
      drawDraft();
      if (draft.current.length < 2) return;
      const [a, b] = draft.current;
      draft.current = [];
      drawDraft();
      if (distance(a, b) > 0.05) propsRef.current.onGridAligned(setGrid(doc, { ...alignGrid(gridOf(doc), [a, b]), visible: true }));
    } else if (tool === 'calibrate') {
      draft.current = [...draft.current, at];
      if (draft.current.length === 2) {
        const len = distance(draft.current[0], draft.current[1]);
        drawDraft();
        if (len > 0.01) propsRef.current.onCalibrateLine(len);
        draft.current = [];
      } else drawDraft();
    } else if (tool === 'path') {
      const r = addPathPoint(doc, snapPathPoint(doc, at, alt.current), pathPrev.current);
      pathPrev.current = r.nodeId;
      propsRef.current.onEdit(r.doc);
      drawDraft();
    } else if (tool === 'measure') {
      if (measured.current) (draft.current = []), (measured.current = null);
      const first = draft.current[0];
      if (first && draft.current.length >= 3 && distance(first, at) < Math.max(0.6, 10 / mapRef.current!.getZoomScale(mapRef.current!.getZoom(), 0))) measured.current = 'area';
      else {
        const { point } = snapTo(at, { decor: true });
        const last = draft.current[draft.current.length - 1];
        if (!last || distance(last, point) > 0.02) draft.current = [...draft.current, point];
      }
      drawDraft();
      tellMeasured();
    } else if (tool === 'landmark') propsRef.current.onLandmarkAt(at);
    else if (tool === 'sticker') propsRef.current.onStickerAt(at);
    else if (tool === 'gps') propsRef.current.onGpsAt(at);
    else if (tool === 'exit') propsRef.current.onExitAt(at);
    else if (tool === 'closure' && propsRef.current.closureMode === 'area') {
      const first = draft.current[0];
      if (first && draft.current.length >= 3 && distance(first, at) < 0.6) return finishDraft();
      draft.current = [...draft.current, at];
      drawDraft();
    }
  }

  function finishDraft() {
    const { tool } = propsRef.current;
    if (tool === 'room' && draft.current.length >= 3) {
      const polygon = draft.current;
      draft.current = [];
      drawDraft();
      propsRef.current.onRoomDrawn(polygon);
    } else if (tool === 'decor') {
      const shape = decorShape(draft.current);
      if (!shape && draft.current.length && (propsRef.current.decorKind === 'polygon' || propsRef.current.decorKind === 'line')) return; // keep adding points
      draft.current = [];
      drawDraft();
      if (shape) propsRef.current.onDecorDrawn(shape);
    } else if (tool === 'measure') {
      if (draft.current.length > 1 && !measured.current) measured.current = 'line';
      drawDraft();
    } else if (tool === 'path') {
      pathPrev.current = null;
      drawDraft();
    } else if (tool === 'closure' && draft.current.length >= 3) {
      const area = draft.current;
      draft.current = [];
      drawDraft();
      propsRef.current.onClosureArea(area);
    }
  }

  /** The measurement in words, below the map. */
  function tellMeasured() {
    const pts = draft.current;
    if (pts.length < 2) return;
    const closed = measured.current === 'area';
    const total = pts.reduce((n, p, i) => n + (i ? distance(pts[i - 1], p) : closed ? distance(pts[pts.length - 1], p) : 0), 0);
    propsRef.current.onStatus(closed ? `Area ${metres(polygonArea(pts))} m², ${metres(total)} m around.` : `${metres(total)} m${pts.length > 2 ? ` in ${pts.length - 1} parts` : ''}. Click the first point again for the area.`);
  }

  function cancelDraft() {
    measured.current = null;
    draft.current = [];
    pathPrev.current = null;
    drawDraft();
  }

  function drawDraft() {
    const g = draftRef.current;
    if (!g) return;
    g.clearLayers();
    const { tool, doc } = propsRef.current;
    const m = mouse.current;
    if (tool === 'room' && draft.current.length) {
      const next = m ? snapTo(m, { previous: draft.current }) : null;
      const pts = next ? [...draft.current, next.point] : draft.current;
      L.polygon(toLatLngs(pts), { color: UI.draft, weight: 2, dashArray: '6 4', fillOpacity: 0.1, interactive: false }).addTo(g);
      draft.current.forEach((p, i) => L.circleMarker(toLatLng(p), { radius: i === 0 ? 7 : 4, color: UI.draft, fillOpacity: 1, interactive: false }).addTo(g));
      if (next?.snapped) L.circleMarker(toLatLng(next.point), { radius: 8, color: UI.draft, fill: false, interactive: false }).addTo(g);
    }
    if (tool === 'closure' && draft.current.length) {
      const pts = m ? [...draft.current, m] : draft.current;
      L.polygon(toLatLngs(pts), { color: UI.closure, weight: 2, dashArray: '6 4', fillColor: UI.closure, fillOpacity: UI.closureArea, interactive: false }).addTo(g);
      draft.current.forEach((p, i) => L.circleMarker(toLatLng(p), { radius: i === 0 ? 7 : 4, color: UI.closure, fillOpacity: 1, interactive: false }).addTo(g));
    }
    if (tool === 'room' && !draft.current.length && m) {
      const s = snapTo(m);
      if (s.snapped) L.circleMarker(toLatLng(s.point), { radius: 8, color: UI.draft, fill: false, interactive: false }).addTo(g);
    }
    if (tool === 'decor' && m) {
      const { decorKind } = propsRef.current;
      const next = snapTo(m, { previous: decorKind === 'polygon' || decorKind === 'line' ? draft.current : undefined, decor: true });
      const pts = [...draft.current, next.point];
      const shape = draft.current.length ? decorShape(pts) : null;
      if (shape) {
        L.polygon(toLatLngs(decorPolygon(shape)), { color: UI.draft, weight: 2, dashArray: '6 4', fillOpacity: 0.1, interactive: false })
          .bindTooltip(sizeText(shape), { permanent: true, direction: 'center', className: 'studio-size' })
          .addTo(g);
      } else if (draft.current.length) L.polyline(toLatLngs(pts), { color: UI.draft, weight: 2, dashArray: '6 4', interactive: false }).addTo(g);
      draft.current.forEach((p) => L.circleMarker(toLatLng(p), { radius: 4, color: UI.draft, fillOpacity: 1, interactive: false }).addTo(g));
      if (next.snapped) L.circleMarker(toLatLng(next.point), { radius: next.snapped === 'grid' ? 5 : 8, color: UI.draft, fill: false, interactive: false }).addTo(g);
    }
    if (tool === 'measure') {
      const closed = measured.current === 'area';
      const next = m && !measured.current ? snapTo(m, { decor: true }) : null;
      const pts = next ? [...draft.current, next.point] : draft.current;
      const line = closed ? [...pts, pts[0]] : pts;
      if (next?.snapped) L.circleMarker(toLatLng(next.point), { radius: 7, color: UI.door, fill: false, interactive: false }).addTo(g);
      if (pts.length > 1) {
        if (closed) L.polygon(toLatLngs(pts), { color: UI.door, weight: 0, fillOpacity: 0.12, interactive: false }).addTo(g);
        L.polyline(toLatLngs(line), { color: UI.door, weight: 3, interactive: false, className: 'studio-measure' }).addTo(g);
        const tag = (at: Point, text: string) => L.tooltip({ permanent: true, direction: 'center', className: 'studio-size' }).setLatLng(toLatLng(at)).setContent(text).addTo(g);
        for (let i = 1; i < line.length; i++) if (distance(line[i - 1], line[i]) > 0.02) tag({ x: (line[i - 1].x + line[i].x) / 2, y: (line[i - 1].y + line[i].y) / 2 }, `${metres(distance(line[i - 1], line[i]))} m`);
        if (closed) tag(polygonCenter(pts), `${metres(polygonArea(pts))} m²`);
      }
      pts.forEach((p) => L.circleMarker(toLatLng(p), { radius: 4, color: UI.door, fillOpacity: 1, interactive: false }).addTo(g));
    }
    if (tool === 'grid' && draft.current.length === 1 && m) {
      L.polyline(toLatLngs([draft.current[0], m]), { color: UI.grid, weight: 3, interactive: false }).addTo(g);
    }
    if (tool === 'calibrate' && draft.current.length === 1 && m) {
      L.polyline(toLatLngs([draft.current[0], m]), { color: UI.door, weight: 3, interactive: false }).addTo(g);
    }
    if (tool === 'path' && m) {
      const snap = snapTarget(doc, m, undefined, ['door']);
      const target = snap?.point ?? snapPathPoint(doc, m, alt.current);
      const prev = pathPrev.current ? doc.floor.nodes.find((n) => n.id === pathPrev.current) : null;
      if (prev) L.polyline(toLatLngs([prev, target]), { color: UI.path, weight: 3, dashArray: '6 4', interactive: false }).addTo(g);
      if (snap) L.circleMarker(toLatLng(snap.point), { radius: 9, color: UI.path, fill: false, weight: 2, interactive: false }).addTo(g);
    }
  }

  return (
    <div className="relative h-full w-full">
      <div ref={elRef} className="studio-map h-full w-full" aria-label="Floor drawing" />
      {map && props.overview && <Overview map={map} doc={props.doc} />}
    </div>
  );
}

function withoutRoom(doc: StudioDoc, roomId: string): StudioDoc {
  return { ...doc, floor: { ...doc.floor, rooms: doc.floor.rooms.filter((r) => r.id !== roomId) } };
}

function withoutDecor(doc: StudioDoc, decorId: string): StudioDoc {
  return { ...doc, floor: { ...doc.floor, decor: doc.floor.decor.filter((d) => d.id !== decorId) } };
}

const metres = (n: number) => n.toFixed(2).replace(/\.?0+$/, '');

/** The size of a block while it is being drawn. */
function sizeText(s: DecorShape): string {
  const m = metres;
  if (s.kind === 'circle') return `⌀ ${m(s.radiusM * 2)} m`;
  if (s.kind === 'rect') return `${m(distance(s.points[0], s.points[1]))} × ${m(distance(s.points[1], s.points[2]))} m`;
  return `${m(distance(s.points[s.points.length - 2], s.points[s.points.length - 1]))} m`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

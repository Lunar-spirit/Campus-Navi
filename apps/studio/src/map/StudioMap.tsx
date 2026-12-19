// StudioMap.tsx — the drawing canvas: plan image underneath, rooms / paths / doors / walls / landmarks
// on top, and the tools (calibrate, room, path, door, landmark, select & drag). Every click is turned
// into meters by the adapter and handed to the core editing functions.
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import {
  acceptDoor,
  addPathPoint,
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
import { boundsOf, fromLatLng, toLatLng, toLatLngs } from './adapter';

export type Tool = 'select' | 'calibrate' | 'room' | 'path' | 'door' | 'landmark' | 'sticker' | 'gps' | 'decor' | 'grid' | 'closure' | 'exit';
export type Selection = { kind: 'room' | 'node' | 'edge' | 'landmark' | 'sticker' | 'decor'; id: string };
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
  selection: Selection | null;
  suggestions: DoorSuggestion[];
  routeLine: Point[] | null;
  focus: { at: Point; key: number } | null;
  onEdit: (doc: StudioDoc) => void;
  onSelect: (s: Selection | null) => void;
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
  const alt = useRef(false); // Alt is held: no snapping
  const draft = useRef<Point[]>([]); // room corners / calibration ends being placed
  const pathPrev = useRef<string | null>(null); // last path point in the current path
  const mouse = useRef<Point | null>(null);
  const fitted = useRef(false); // the view was fitted to this floor
  const planFitted = useRef(false); // ... and to its plan image (which loads a moment later)

  // ── Map setup ──
  useEffect(() => {
    const map = L.map(elRef.current!, { crs: L.CRS.Simple, minZoom: -4, maxZoom: 7, zoomSnap: 0.25, attributionControl: false, doubleClickZoom: false, boxZoom: false });
    map.setView([10, 10], 3);
    mapRef.current = map;
    const gridPane = map.createPane('grid');
    gridPane.style.zIndex = '410'; // above the plan and the rooms, below points and labels
    gridPane.style.pointerEvents = 'none';
    gridRef.current = L.layerGroup().addTo(map);
    map.on('moveend zoomend resize', () => drawGrid());
    contextRef.current = L.layerGroup().addTo(map);
    contentRef.current = L.layerGroup().addTo(map);
    draftRef.current = L.layerGroup().addTo(map);
    if (import.meta.env.DEV) (window as unknown as { __studioMap: L.Map }).__studioMap = map;
    const trackAlt = (e: MouseEvent | KeyboardEvent) => {
      alt.current = e.altKey;
      if (e instanceof KeyboardEvent && e.key === 'Alt' && elRef.current?.matches(':hover')) e.preventDefault(); // Alt doesn't open the browser's menu while drawing
    };
    for (const type of ['mousemove', 'mousedown', 'mouseup', 'keydown', 'keyup'] as const) window.addEventListener(type, trackAlt, true);
    map.on('click', (e: L.LeafletMouseEvent) => onMapClick(fromLatLng(e.latlng)));
    map.on('dblclick', () => finishDraft());
    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      e.originalEvent.preventDefault();
      finishDraft();
    });
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      mouse.current = fromLatLng(e.latlng);
      drawDraft();
    });
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (e.key === 'Escape') cancelDraft();
      else if (e.key === 'Enter') finishDraft();
      else if (e.key === 'Backspace' && draft.current.length) {
        e.preventDefault();
        draft.current = draft.current.slice(0, -1);
        drawDraft();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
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
      select: 'Click a room, path point, line, door or landmark to edit it. Drag corners, points and doors to move them. Delete removes the selection.',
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
      map.fitBounds(bounds, { padding: [20, 20], animate: false });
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
      mapRef.current!.fitBounds(boundsOf(pts), { padding: [40, 40], animate: false });
      fitted.current = true;
    }
  }, [props.doc, props.planUrl]);

  // "Show me" from the checker.
  useEffect(() => {
    if (props.focus) mapRef.current!.flyTo(toLatLng(props.focus.at), Math.max(mapRef.current!.getZoom(), 3), { duration: 0.6 });
  }, [props.focus]);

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

  // ── Content (redrawn on every change; a floor has at most a few hundred shapes) ──
  useEffect(() => {
    const group = contentRef.current!;
    group.clearLayers();
    const { doc, selection, tool, suggestions, routeLine, stickerSpots } = props;
    const sel = (kind: Selection['kind'], id: string) => selection?.kind === kind && selection.id === id;
    const nodes = new Map(doc.floor.nodes.map((n) => [n.id, n]));
    const selectable = tool === 'select';
    const drawsThrough = tool === 'path' || tool === 'decor' || tool === 'grid' || tool === 'exit' || tool === 'closure'; // clicks on points go to the tool
    const pickLines = tool === 'closure' && props.closureMode === 'lines';

    /** Decoration: drawn under or over the rooms, only clickable with the Select tool. */
    const drawDecor = (layer: Decor['layer']) => {
      const look = doc.theme ?? theme;
      for (const d of doc.floor.decor.filter((x) => x.layer === layer)) {
        const style = decorLook(look, d);
        const picked = sel('decor', d.id);
        const poly = L.polygon(toLatLngs(decorPolygon(d.shape)), {
          color: picked ? UI.accent : style.outline,
          weight: picked ? 3 : style.outlineWidthPx,
          stroke: picked || style.outlineWidthPx > 0,
          fillColor: style.fill,
          fillOpacity: style.opacity,
          interactive: selectable,
          className: 'studio-decor',
        }).addTo(group);
        const text = decorMapLabel(look, d);
        if (text) poly.bindTooltip(escapeHtml(text), { permanent: true, direction: 'center', className: 'studio-label' });
        if (!selectable) continue;
        poly.on('click', (e: L.LeafletMouseEvent) => {
          L.DomEvent.stop(e);
          props.onSelect({ kind: 'decor', id: d.id });
        });
        if (picked && !props.readOnly) handles.push(() => addDecorHandles(group, d, poly));
      }
    };
    const handles: Array<() => void> = []; // added last, on top of everything
    drawDecor('under');

    for (const room of doc.floor.rooms) {
      const colours = roomStyle(doc.theme ?? theme, room.type);
      const poly = L.polygon(toLatLngs(room.polygon), {
        color: sel('room', room.id) ? UI.accent : colours.outline,
        weight: sel('room', room.id) ? 3 : 1.5,
        fillColor: colours.fill,
        fillOpacity: room.hidden ? 0.35 : 0.7,
        dashArray: room.hidden ? '4 4' : undefined,
        className: 'studio-room',
        bubblingMouseEvents: !selectable && tool !== 'door',
      }).addTo(group);
      poly.bindTooltip(room.label, { permanent: true, direction: 'center', className: 'studio-label' });
      poly.on('click', (e: L.LeafletMouseEvent) => {
        if (tool === 'select') {
          L.DomEvent.stop(e);
          props.onSelect({ kind: 'room', id: room.id });
        } else if (tool === 'door') {
          L.DomEvent.stop(e);
          const s = doorAt(propsRef.current.doc, room.id, fromLatLng(e.latlng));
          if (s) propsRef.current.onEdit(acceptDoor(propsRef.current.doc, s).doc);
          else propsRef.current.onStatus('Draw a corridor path first, then add doors.');
        }
      });
      if (sel('room', room.id) && selectable && !props.readOnly) addRoomHandles(group, room.id, room.polygon, poly);
    }

    drawDecor('over');

    for (const w of doc.floor.walls) {
      for (const [a, b] of wallSegments(w)) L.polyline(toLatLngs([a, b]), { color: UI.wall, weight: 3, interactive: false }).addTo(group);
    }

    for (const e of doc.floor.edges) {
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      if (!a || !b) continue;
      const shut = props.closures.active.has(e.id) ? 'active' : props.closures.other.has(e.id) ? 'other' : null;
      const line = L.polyline(toLatLngs([a, b]), {
        color: sel('edge', e.id) ? UI.accent : shut ? UI.closure : e.closed ? theme.ui.warningText : UI.path,
        weight: sel('edge', e.id) ? 6 : shut === 'active' ? UI.closureWidth + 2 : pickLines ? 6 : 4,
        dashArray: shut === 'other' ? '8 6' : e.closed ? '6 6' : !e.stepFree ? '2 6' : undefined,
        opacity: 0.9,
        bubblingMouseEvents: !(selectable || pickLines),
        className: `studio-edge${shut ? ' studio-edge--closed' : ''}`,
      }).addTo(group);
      (line.getElement() as SVGElement | undefined)?.setAttribute('data-edge', e.id);
      if (selectable || pickLines)
        line.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stop(ev);
          if (pickLines) propsRef.current.onClosureEdge(e.id);
          else props.onSelect({ kind: 'edge', id: e.id });
        });
    }

    for (const n of doc.floor.nodes) {
      const isDoor = n.kind === 'door';
      const marker = L.marker(toLatLng(n), {
        icon: divIcon(`studio-node studio-node--${n.kind}${sel('node', n.id) ? ' is-selected' : ''}`, isDoor ? 14 : 12),
        draggable: selectable && !props.readOnly,
        bubblingMouseEvents: drawsThrough,
        keyboard: false,
        title: isDoor ? 'Door' : `Path point (${n.kind})`,
      }).addTo(group);
      if (!drawsThrough) {
        marker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stop(ev);
          if (selectable) props.onSelect({ kind: 'node', id: n.id });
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
      if (!n) continue;
      const m = L.marker(toLatLng({ x: n.x, y: n.y + 0.6 }), {
        icon: L.divIcon({ className: `studio-landmark${sel('landmark', l.id) ? ' is-selected' : ''}`, html: `★ ${escapeHtml(l.name)}`, iconSize: undefined, iconAnchor: [8, 10] }),
        keyboard: false,
      }).addTo(group);
      m.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stop(ev);
        if (selectable) props.onSelect({ kind: 'landmark', id: l.id });
      });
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
      const m = L.marker(toLatLng(x), {
        icon: divIcon('studio-exit', 24, (doc.theme ?? theme).extras.exitIcons[x.kind] || '⚑'),
        draggable: (selectable || tool === 'exit') && !props.readOnly,
        keyboard: false,
        title: x.label ? `${EXIT_NAMES[x.kind]} — ${x.label}` : EXIT_NAMES[x.kind],
      }).addTo(group);
      m.on('click', (ev: L.LeafletMouseEvent) => L.DomEvent.stop(ev));
      m.on('dragend', () => propsRef.current.onExitMoved(x.id, fromLatLng(m.getLatLng())));
    }

    // QR stickers: a square on the wall with an arrow showing which way it faces.
    for (const q of doc.floor.qrRecords) {
      const m = L.marker(toLatLng(q), {
        icon: divIcon(`studio-sticker${sel('sticker', q.shortId) ? ' is-selected' : ''}`, 20, `<span style="transform:rotate(${q.bearing}deg)">↑</span>`),
        draggable: selectable || tool === 'sticker',
        keyboard: false,
        title: `Sticker ${q.shortId} (faces ${Math.round(q.bearing)}°)`,
      }).addTo(group);
      m.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stop(ev);
        props.onSelect({ kind: 'sticker', id: q.shortId });
      });
      m.on('dragend', () => propsRef.current.onStickerMoved(q.shortId, fromLatLng(m.getLatLng())));
    }
    for (const s of stickerSpots) {
      const m = L.marker(toLatLng(s.at), { icon: divIcon('studio-sticker-spot', 22, ''), keyboard: false, title: `Suggested sticker: ${s.label}` }).addTo(group);
      m.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stop(ev);
        propsRef.current.onStickerAt(s.at);
      });
    }

    for (const add of handles) add();

    if (routeLine && routeLine.length > 1) {
      L.polyline(toLatLngs(routeLine), { color: theme.route.stepColor, weight: 8, opacity: 0.85, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    }
  }, [props.doc, props.selection, props.tool, props.suggestions, props.routeLine, props.stickerSpots, props.closures, props.closureMode]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Corner handles for the selected room (drag a corner) and a centre handle (drag the whole room). */
  function addRoomHandles(group: L.LayerGroup, roomId: string, polygon: Point[], poly: L.Polygon) {
    const live = polygon.map((p) => ({ ...p }));
    polygon.forEach((p, i) => {
      const h = L.marker(toLatLng(p), { icon: divIcon('studio-handle', 12), draggable: true, keyboard: false, title: 'Drag this corner' }).addTo(group);
      h.on('drag', () => {
        live[i] = snapDrawing(withoutRoom(propsRef.current.doc, roomId), fromLatLng(h.getLatLng()), { ignore: alt.current }).point;
        poly.setLatLngs(toLatLngs(live));
      });
      h.on('dragend', () => propsRef.current.onEdit(setRoomPolygon(propsRef.current.doc, roomId, live)));
    });
    const c = polygon.reduce((s, p) => ({ x: s.x + p.x / polygon.length, y: s.y + p.y / polygon.length }), { x: 0, y: 0 });
    const mover = L.marker(toLatLng(c), { icon: divIcon('studio-mover', 22, '✥'), draggable: true, keyboard: false, title: 'Drag to move the room' }).addTo(group);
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
      const h = L.marker(toLatLng(at), { icon: divIcon('studio-handle', 12), draggable: true, keyboard: false, title }).addTo(group);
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
    const mover = L.marker(toLatLng(c), { icon, draggable: true, keyboard: false, title: 'Drag to move the block' }).addTo(group);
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

  function onMapClick(at: Point) {
    const { tool, doc } = propsRef.current;
    if (tool === 'select') propsRef.current.onSelect(null);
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

  function cancelDraft() {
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

  return <div ref={elRef} className="studio-map h-full w-full" aria-label="Floor drawing" />;
}

function withoutRoom(doc: StudioDoc, roomId: string): StudioDoc {
  return { ...doc, floor: { ...doc.floor, rooms: doc.floor.rooms.filter((r) => r.id !== roomId) } };
}

function withoutDecor(doc: StudioDoc, decorId: string): StudioDoc {
  return { ...doc, floor: { ...doc.floor, decor: doc.floor.decor.filter((d) => d.id !== decorId) } };
}

/** The size of a block while it is being drawn. */
function sizeText(s: DecorShape): string {
  const m = (n: number) => n.toFixed(2).replace(/\.?0+$/, '');
  if (s.kind === 'circle') return `⌀ ${m(s.radiusM * 2)} m`;
  if (s.kind === 'rect') return `${m(distance(s.points[0], s.points[1]))} × ${m(distance(s.points[1], s.points[2]))} m`;
  return `${m(distance(s.points[s.points.length - 2], s.points[s.points.length - 1]))} m`;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

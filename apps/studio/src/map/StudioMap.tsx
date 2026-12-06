// StudioMap.tsx — the drawing canvas: plan image underneath, rooms / paths / doors / walls / landmarks
// on top, and the tools (calibrate, room, path, door, landmark, select & drag). Every click is turned
// into meters by the adapter and handed to the core editing functions.
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import {
  acceptDoor,
  addPathPoint,
  defaultTheme,
  distance,
  doorAt,
  moveDoor,
  roomStyle,
  moveNode,
  setRoomPolygon,
  snapCorner,
  snapTarget,
  wallSegments,
  type DoorSuggestion,
  type Floor,
  type Point,
  type StickerSuggestion,
  type StudioDoc,
} from '@campus-nav/core';
import { boundsOf, fromLatLng, toLatLng, toLatLngs } from './adapter';

export type Tool = 'select' | 'calibrate' | 'room' | 'path' | 'door' | 'landmark' | 'sticker' | 'gps';
export type Selection = { kind: 'room' | 'node' | 'edge' | 'landmark' | 'sticker'; id: string };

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
}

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
    contextRef.current = L.layerGroup().addTo(map);
    contentRef.current = L.layerGroup().addTo(map);
    draftRef.current = L.layerGroup().addTo(map);
    if (import.meta.env.DEV) (window as unknown as { __studioMap: L.Map }).__studioMap = map;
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
    };
    props.onStatus(hints[props.tool]);
  }, [props.tool]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // ── Content (redrawn on every change; a floor has at most a few hundred shapes) ──
  useEffect(() => {
    const group = contentRef.current!;
    group.clearLayers();
    const { doc, selection, tool, suggestions, routeLine, stickerSpots } = props;
    const sel = (kind: Selection['kind'], id: string) => selection?.kind === kind && selection.id === id;
    const nodes = new Map(doc.floor.nodes.map((n) => [n.id, n]));
    const selectable = tool === 'select';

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
      if (sel('room', room.id) && selectable) addRoomHandles(group, room.id, room.polygon, poly);
    }

    for (const w of doc.floor.walls) {
      for (const [a, b] of wallSegments(w)) L.polyline(toLatLngs([a, b]), { color: UI.wall, weight: 3, interactive: false }).addTo(group);
    }

    for (const e of doc.floor.edges) {
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      if (!a || !b) continue;
      const line = L.polyline(toLatLngs([a, b]), {
        color: sel('edge', e.id) ? UI.accent : e.closed ? theme.ui.warningText : UI.path,
        weight: sel('edge', e.id) ? 6 : 4,
        dashArray: e.closed ? '6 6' : !e.stepFree ? '2 6' : undefined,
        opacity: 0.9,
        bubblingMouseEvents: !selectable,
        className: 'studio-edge',
      }).addTo(group);
      if (selectable)
        line.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stop(ev);
          props.onSelect({ kind: 'edge', id: e.id });
        });
    }

    for (const n of doc.floor.nodes) {
      const isDoor = n.kind === 'door';
      const marker = L.marker(toLatLng(n), {
        icon: divIcon(`studio-node studio-node--${n.kind}${sel('node', n.id) ? ' is-selected' : ''}`, isDoor ? 14 : 12),
        draggable: selectable,
        bubblingMouseEvents: tool === 'path',
        keyboard: false,
        title: isDoor ? 'Door' : `Path point (${n.kind})`,
      }).addTo(group);
      if (tool !== 'path') {
        marker.on('click', (ev: L.LeafletMouseEvent) => {
          L.DomEvent.stop(ev);
          if (selectable) props.onSelect({ kind: 'node', id: n.id });
        });
      }
      marker.on('dragend', () => {
        const to = fromLatLng(marker.getLatLng());
        const d = propsRef.current.doc;
        propsRef.current.onEdit(isDoor ? moveDoor(d, n.id, to) : moveNode(d, n.id, to));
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

    if (routeLine && routeLine.length > 1) {
      L.polyline(toLatLngs(routeLine), { color: theme.route.stepColor, weight: 8, opacity: 0.85, interactive: false, lineCap: 'round', lineJoin: 'round' }).addTo(group);
    }
  }, [props.doc, props.selection, props.tool, props.suggestions, props.routeLine, props.stickerSpots]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Corner handles for the selected room (drag a corner) and a centre handle (drag the whole room). */
  function addRoomHandles(group: L.LayerGroup, roomId: string, polygon: Point[], poly: L.Polygon) {
    const live = polygon.map((p) => ({ ...p }));
    polygon.forEach((p, i) => {
      const h = L.marker(toLatLng(p), { icon: divIcon('studio-handle', 12), draggable: true, keyboard: false, title: 'Drag this corner' }).addTo(group);
      h.on('drag', () => {
        live[i] = snapCorner(withoutRoom(propsRef.current.doc, roomId), fromLatLng(h.getLatLng())).point;
        poly.setLatLngs(toLatLngs(live));
      });
      h.on('dragend', () => propsRef.current.onEdit(setRoomPolygon(propsRef.current.doc, roomId, live)));
    });
    const c = polygon.reduce((s, p) => ({ x: s.x + p.x / polygon.length, y: s.y + p.y / polygon.length }), { x: 0, y: 0 });
    const mover = L.marker(toLatLng(c), { icon: divIcon('studio-mover', 22, '✥'), draggable: true, keyboard: false, title: 'Drag to move the room' }).addTo(group);
    mover.on('drag', () => {
      const now = fromLatLng(mover.getLatLng());
      poly.setLatLngs(toLatLngs(polygon.map((p) => ({ x: p.x + now.x - c.x, y: p.y + now.y - c.y }))));
    });
    mover.on('dragend', () => {
      const now = fromLatLng(mover.getLatLng());
      const dx = now.x - c.x;
      const dy = now.y - c.y;
      let d = setRoomPolygon(propsRef.current.doc, roomId, polygon.map((p) => ({ x: p.x + dx, y: p.y + dy })));
      const room = d.floor.rooms.find((r) => r.id === roomId)!;
      for (const doorId of room.doorNodes) {
        const n = d.floor.nodes.find((x) => x.id === doorId);
        if (n) d = moveNode(d, doorId, { x: n.x + dx, y: n.y + dy }); // doors travel with their room
      }
      propsRef.current.onEdit(d);
    });
  }

  // ── Drawing tools ──
  function onMapClick(at: Point) {
    const { tool, doc } = propsRef.current;
    if (tool === 'select') propsRef.current.onSelect(null);
    else if (tool === 'room') {
      const first = draft.current[0];
      if (first && draft.current.length >= 3 && distance(first, at) < 0.6) return finishDraft();
      draft.current = [...draft.current, snapCorner(doc, at, draft.current).point];
      drawDraft();
    } else if (tool === 'calibrate') {
      draft.current = [...draft.current, at];
      if (draft.current.length === 2) {
        const len = distance(draft.current[0], draft.current[1]);
        drawDraft();
        if (len > 0.01) propsRef.current.onCalibrateLine(len);
        draft.current = [];
      } else drawDraft();
    } else if (tool === 'path') {
      const r = addPathPoint(doc, at, pathPrev.current);
      pathPrev.current = r.nodeId;
      propsRef.current.onEdit(r.doc);
      drawDraft();
    } else if (tool === 'landmark') propsRef.current.onLandmarkAt(at);
    else if (tool === 'sticker') propsRef.current.onStickerAt(at);
    else if (tool === 'gps') propsRef.current.onGpsAt(at);
  }

  function finishDraft() {
    const { tool } = propsRef.current;
    if (tool === 'room' && draft.current.length >= 3) {
      const polygon = draft.current;
      draft.current = [];
      drawDraft();
      propsRef.current.onRoomDrawn(polygon);
    } else if (tool === 'path') {
      pathPrev.current = null;
      drawDraft();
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
      const next = m ? snapCorner(doc, m, draft.current) : null;
      const pts = next ? [...draft.current, next.point] : draft.current;
      L.polygon(toLatLngs(pts), { color: UI.draft, weight: 2, dashArray: '6 4', fillOpacity: 0.1, interactive: false }).addTo(g);
      draft.current.forEach((p, i) => L.circleMarker(toLatLng(p), { radius: i === 0 ? 7 : 4, color: UI.draft, fillOpacity: 1, interactive: false }).addTo(g));
      if (next?.snapped) L.circleMarker(toLatLng(next.point), { radius: 8, color: UI.draft, fill: false, interactive: false }).addTo(g);
    }
    if (tool === 'room' && !draft.current.length && m) {
      const s = snapCorner(doc, m);
      if (s.snapped) L.circleMarker(toLatLng(s.point), { radius: 8, color: UI.draft, fill: false, interactive: false }).addTo(g);
    }
    if (tool === 'calibrate' && draft.current.length === 1 && m) {
      L.polyline(toLatLngs([draft.current[0], m]), { color: UI.door, weight: 3, interactive: false }).addTo(g);
    }
    if (tool === 'path' && m) {
      const snap = snapTarget(doc, m, undefined, ['door']);
      const target = snap?.point ?? m;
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

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

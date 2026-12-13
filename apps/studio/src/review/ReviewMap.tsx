// ReviewMap.tsx — one floor, read-only, with every difference marked: added (+), changed (~) and
// removed (−), in colour and with a sign. The unchanged drawing is faint underneath.
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { decorPolygon, defaultTheme, wallSegments, type Change, type DiffItem, type DiffShape, type Floor } from '@campus-nav/core';
import { boundsOf, toLatLng, toLatLngs } from '../map/adapter';

export type ReviewView = 'both' | 'before' | 'after';
export const CHANGE_SIGN: Record<Change, string> = { added: '+', changed: '~', removed: '−' };
export const CHANGE_COLOR: Record<Change, string> = {
  added: defaultTheme.ui.successText,
  changed: defaultTheme.ui.primary,
  removed: defaultTheme.route.destinationColor,
};
const FAINT = defaultTheme.ui.textMuted;
const FAINT_FILL = defaultTheme.ui.surface;
const NO_SIGN = new Set<DiffItem['kind']>(['path', 'wall', 'door']); // too many of them: the line itself is coloured

interface Props {
  before: Floor | null;
  after: Floor | null;
  items: DiffItem[];
  view: ReviewView;
  selected: string | null;
  onSelect: (key: string) => void;
}

const text = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pointsOf = (s: DiffShape) => (s.type === 'point' ? [s.at] : s.points);

export default function ReviewMap({ before, after, items, view, selected, onSelect }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;

  useEffect(() => {
    const m = L.map(el.current!, { crs: L.CRS.Simple, minZoom: -4, maxZoom: 7, zoomSnap: 0.25, attributionControl: false });
    m.setView([0, 0], 2);
    map.current = m;
    layer.current = L.layerGroup().addTo(m);
    if (import.meta.env.DEV) (window as unknown as { __reviewMap: L.Map }).__reviewMap = m;
    return () => {
      m.stop();
      m.remove();
      map.current = null;
    };
  }, []);

  // Another floor: show all of it.
  useEffect(() => {
    const pts = [before, after].flatMap((f) => (f ? [...f.rooms.flatMap((r) => r.polygon), ...f.nodes, ...f.decor.flatMap((d) => decorPolygon(d.shape))] : []));
    if (pts.length) map.current!.fitBounds(boundsOf(pts), { padding: [40, 40], animate: false });
  }, [before, after]);

  useEffect(() => {
    const item = items.find((i) => i.key === selected);
    if (!item) return;
    const pts = [item.before, item.after].flatMap((s) => (s ? pointsOf(s) : []));
    map.current!.flyToBounds(boundsOf(pts).pad(0.5), { maxZoom: 4, duration: 0.5 });
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const g = layer.current!;
    g.clearLayers();
    const floor = view === 'before' ? before : (after ?? before);
    if (floor) {
      for (const d of floor.decor) L.polygon(toLatLngs(decorPolygon(d.shape)), { color: FAINT, weight: 1, opacity: 0.3, fillOpacity: 0.06, fillColor: FAINT, interactive: false }).addTo(g);
      for (const r of floor.rooms)
        L.polygon(toLatLngs(r.polygon), { color: FAINT, weight: 1, opacity: 0.6, fillColor: FAINT_FILL, fillOpacity: 0.7, interactive: false })
          .bindTooltip(text(r.label), { permanent: true, direction: 'center', className: 'studio-label studio-label--faint' })
          .addTo(g);
      for (const w of floor.walls) for (const [a, b] of wallSegments(w)) L.polyline(toLatLngs([a, b]), { color: FAINT, weight: 2, opacity: 0.5, interactive: false }).addTo(g);
      const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
      for (const e of floor.edges) {
        const [a, b] = [nodes.get(e.from), nodes.get(e.to)];
        if (a && b) L.polyline(toLatLngs([a, b]), { color: FAINT, weight: 2, opacity: 0.4, interactive: false }).addTo(g);
      }
    }
    const draw = (item: DiffItem, shape: DiffShape, old: boolean) => {
      const color = CHANGE_COLOR[item.change];
      const on = item.key === selected;
      const style = { color, weight: on ? 6 : old ? 2 : 4, dashArray: old ? '6 6' : undefined, opacity: old && !on ? 0.7 : 1 };
      const l =
        shape.type === 'area'
          ? L.polygon(toLatLngs(shape.points), { ...style, weight: on ? 5 : old ? 2 : 3, fillColor: color, fillOpacity: old ? 0.08 : 0.22 })
          : shape.type === 'line'
            ? L.polyline(toLatLngs(shape.points), style)
            : L.circleMarker(toLatLng(shape.at), { radius: on ? 10 : item.kind === 'door' ? 5 : 7, color, weight: 2, dashArray: old ? '3 3' : undefined, fillColor: color, fillOpacity: old ? 0.15 : 0.6 });
      l.on('click', () => select.current(item.key));
      l.bindTooltip(`${CHANGE_SIGN[item.change]} ${text(item.label)}`, { className: 'studio-size', sticky: true });
      l.addTo(g);
    };
    for (const item of [...items].sort((a, b) => Number(a.key === selected) - Number(b.key === selected))) {
      const same = view === 'both' && JSON.stringify(item.before) === JSON.stringify(item.after); // only a name or setting changed
      if (item.before && view !== 'after' && !same) draw(item, item.before, view === 'both');
      if (item.after && view !== 'before') draw(item, item.after, false);
      const shown = view === 'both' || (view === 'after' ? item.after : item.before);
      if (shown && (!NO_SIGN.has(item.kind) || item.key === selected))
        L.marker(toLatLng(item.at), { icon: L.divIcon({ className: `studio-change studio-change--${item.change}${item.key === selected ? ' is-selected' : ''}`, iconSize: [20, 20], iconAnchor: [10, item.kind === 'room' ? 24 : 10], html: CHANGE_SIGN[item.change] }), keyboard: false })
          .on('click', () => select.current(item.key))
          .addTo(g);
    }
  }, [before, after, items, view, selected]);

  return <div ref={el} className="studio-map h-full w-full" aria-label="Map of the changes" />;
}

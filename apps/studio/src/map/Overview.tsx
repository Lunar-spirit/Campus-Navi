// Overview.tsx — the small map in the corner: the whole floor, and a frame around the part on screen.
// Click or drag in it to go there.
import { useEffect, useMemo, useRef, useState } from 'react';
import type L from 'leaflet';
import { allItems, decorPolygon, defaultTheme, planSizeM, selectionBox, type Bounds, type Point, type StudioDoc } from '@campus-nav/core';
import { fromLatLng, toLatLng } from './adapter';

const WIDTH_PX = 190;
const HEIGHT_PX = 130;
const ui = defaultTheme;

/** Everything drawn on the floor and its plan (null while the floor is empty). */
export function floorBox(doc: StudioDoc): Bounds | null {
  const drawn = selectionBox(doc.floor, allItems(doc.floor));
  const plan = doc.plan.visible ? planSizeM(doc) : null;
  if (!plan) return drawn;
  const min = { x: Math.min(0, drawn?.min.x ?? 0), y: Math.min(0, drawn?.min.y ?? 0) };
  return { min, max: { x: Math.max(plan.width, drawn?.max.x ?? 0), y: Math.max(plan.height, drawn?.max.y ?? 0) } };
}

export default function Overview({ map, doc }: { map: L.Map; doc: StudioDoc }) {
  const [view, setView] = useState<Bounds | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const b = map.getBounds();
      setView({ min: fromLatLng(b.getSouthWest()), max: fromLatLng(b.getNorthEast()) });
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    map.on('move zoom resize', later);
    return () => {
      cancelAnimationFrame(frame);
      map.off('move zoom resize', later);
    };
  }, [map]);
  const box = useMemo(() => floorBox(doc), [doc.floor, doc.calibration, doc.plan.visible]); // eslint-disable-line react-hooks/exhaustive-deps
  const path = useMemo(() => {
    const ring = (pts: Point[]) => `M${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('L')}Z`;
    const nodes = new Map(doc.floor.nodes.map((n) => [n.id, n]));
    return {
      rooms: doc.floor.rooms.map((r) => ring(r.polygon)).join(''),
      decor: doc.floor.decor.map((d) => ring(decorPolygon(d.shape))).join(''),
      lines: doc.floor.edges
        .map((e) => [nodes.get(e.from), nodes.get(e.to)] as const)
        .map(([a, b]) => (a && b ? `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}` : ''))
        .join(''),
    };
  }, [doc.floor]);
  if (!box || !view) return null;
  const pad = Math.max(box.max.x - box.min.x, box.max.y - box.min.y, 1) * 0.05;
  const [w, h] = [box.max.x - box.min.x + 2 * pad, box.max.y - box.min.y + 2 * pad];
  const go = (e: React.PointerEvent) => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    map.panTo(toLatLng({ x: p.x, y: -p.y }), { animate: false });
  };
  return (
    <div className="studio-overview absolute bottom-3 right-3 z-[900] rounded-lg border border-slate-300 bg-white/95 p-1 shadow" title="The whole floor. Click or drag to go there.">
      <svg
        ref={svg}
        role="img"
        aria-label="Overview of the floor"
        width={WIDTH_PX}
        height={HEIGHT_PX}
        viewBox={`${box.min.x - pad} ${-(box.max.y + pad)} ${w} ${h}`}
        style={{ cursor: 'pointer', touchAction: 'none' }}
        onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), go(e))}
        onPointerMove={(e) => e.buttons === 1 && go(e)}
      >
        <g transform="scale(1,-1)" vectorEffect="non-scaling-stroke">
          <path d={path.decor} fill={ui.ui.border} />
          <path d={path.rooms} fill={ui.outdoor.building} stroke={ui.outdoor.buildingOutline} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <path d={path.lines} fill="none" stroke={ui.route.color} strokeWidth={1} vectorEffect="non-scaling-stroke" />
          <rect data-testid="overview-view" x={view.min.x} y={view.min.y} width={view.max.x - view.min.x} height={view.max.y - view.min.y} fill={ui.ui.primary} fillOpacity={0.08} stroke={ui.ui.primary} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        </g>
      </svg>
    </div>
  );
}

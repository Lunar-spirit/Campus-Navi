// fit.ts — how a floor is placed on the screen: the largest scale at which every point lies inside a
// free box (between the sheet and the buttons), flat or tilted. Pure numbers; the viewer's map adapter
// turns them into its own camera.
import type { Point } from './schema';

/** Screen pixels, from the top left corner. */
export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface FitView {
  width: number;
  height: number;
  pitchDeg: number; // 0 = straight down
  fovDeg: number; // the map camera's vertical field of view
  maxPxPerMeter: number;
}

export interface FloorFit {
  center: Point; // what the middle of the screen shows
  pxPerMeter: number; // scale at that point
}

const MIN_BOX_PX = 40;

/** Fits points (z = height above the floor) into a box on the screen, north up. */
export function fitPoints(points: Array<Point & { z?: number }>, view: FitView, box: ScreenBox): FloorFit {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  let center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
  const pitch = (view.pitchDeg * Math.PI) / 180;
  const [sin, cos] = [Math.sin(pitch), Math.cos(pitch)];
  const eye = view.height / 2 / Math.tan((view.fovDeg * Math.PI) / 360); // camera distance in pixels
  const w = Math.max(MIN_BOX_PX, box.right - box.left);
  const h = Math.max(MIN_BOX_PX, box.bottom - box.top);
  // Where the box's middle is, seen from the middle of the screen (x right, y up).
  const midX = (box.left + box.right) / 2 - view.width / 2;
  const midY = view.height / 2 - (box.top + box.bottom) / 2;

  let scale = Math.min(view.maxPxPerMeter, w / Math.max(0.5, Math.max(...xs) - Math.min(...xs)), h / Math.max(0.5, Math.max(...ys) - Math.min(...ys)));
  // Perspective makes far things smaller, so scale and centre settle over a few rounds (one when flat).
  for (let i = 0; i < 40; i++) {
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of points) {
      const dx = (p.x - center.x) * scale;
      const dy = (p.y - center.y) * scale;
      const z = (p.z ?? 0) * scale;
      const k = eye / Math.max(eye * 0.1, eye + dy * sin - z * cos);
      const sx = dx * k;
      const sy = (dy * cos + z * sin) * k;
      x0 = Math.min(x0, sx);
      x1 = Math.max(x1, sx);
      y0 = Math.min(y0, sy);
      y1 = Math.max(y1, sy);
    }
    const grow = Math.min(w / Math.max(1e-6, x1 - x0), h / Math.max(1e-6, y1 - y0));
    const next = Math.min(view.maxPxPerMeter, scale * grow);
    const offX = midX - (x0 + x1) / 2;
    const offY = midY - (y0 + y1) / 2;
    center = { x: center.x - offX / scale, y: center.y - offY / scale / Math.max(0.2, cos) };
    const settled = Math.abs(next / scale - 1) < 1e-5 && Math.abs(offX) < 0.05 && Math.abs(offY) < 0.05;
    scale = next;
    if (settled) break;
  }
  return { center, pxPerMeter: scale };
}

/** Free boxes on a map with buttons in its top corners: beside them, or below them. `area` is the map above the sheet. */
export function freeBoxes(area: ScreenBox, buttons: ScreenBox[], paddingPx: number): ScreenBox[] {
  const gap = paddingPx / 3; // buttons may sit closer than the screen edge
  const mid = (area.left + area.right) / 2;
  const lefts = [area.left + paddingPx, ...buttons.filter((b) => b.right < mid).map((b) => b.right + gap)];
  const rights = [area.right - paddingPx, ...buttons.filter((b) => b.left > mid).map((b) => b.left - gap)];
  const boxes: ScreenBox[] = [];
  for (const left of new Set(lefts)) {
    for (const right of new Set(rights)) {
      const above = buttons.filter((b) => b.left < right && b.right > left).map((b) => b.bottom + gap);
      const box = { left, right, top: Math.max(area.top + paddingPx, ...above), bottom: area.bottom - paddingPx };
      if (box.right - box.left >= MIN_BOX_PX && box.bottom - box.top >= MIN_BOX_PX) boxes.push(box);
    }
  }
  return boxes.length ? boxes : [{ left: area.left + paddingPx, right: area.right - paddingPx, top: area.top, bottom: Math.max(area.top + MIN_BOX_PX, area.bottom) }];
}

/** The box in which the points show largest. */
export function bestFit(points: Array<Point & { z?: number }>, view: FitView, boxes: ScreenBox[]): FloorFit {
  return boxes.map((b) => fitPoints(points, view, b)).reduce((a, b) => (b.pxPerMeter > a.pxPerMeter * 1.001 ? b : a));
}

/** The furthest zoom out: a share of the fitted size (so a floor never becomes a speck), but never closer than the
 *  fit itself or the walking zoom, which must stay reachable. */
export function furthestPxPerMeter(fitted: number, camera: { minPxPerMeter: number; followPxPerMeter: number; minFitShare: number }): number {
  return Math.min(fitted, camera.followPxPerMeter, Math.max(camera.minPxPerMeter, fitted * camera.minFitShare));
}

/** A scale bar: the longest round distance (1, 2, 5, 10, 20…) that fits in `maxPx`, or null with no scale yet. */
export function scaleBar(pxPerMeter: number, maxPx: number): { meters: number; px: number } | null {
  if (!(pxPerMeter > 0) || !Number.isFinite(pxPerMeter)) return null;
  const most = maxPx / pxPerMeter;
  const ten = 10 ** Math.floor(Math.log10(most));
  const meters = Math.max(1, [5, 2, 1].map((n) => n * ten).find((m) => m <= most) ?? ten);
  const px = Math.round(meters * pxPerMeter);
  return px <= maxPx ? { meters, px } : null; // under a metre fits: no useful bar
}

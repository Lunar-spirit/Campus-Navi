import { describe, expect, it } from 'vitest';
import { bestFit, fitPoints, freeBoxes, furthestPxPerMeter, scaleBar, type FloorFit, type FitView, type ScreenBox } from './fit';

const floor = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 30 }, { x: 0, y: 30 }];
const view = (pitchDeg = 0): FitView => ({ width: 375, height: 812, pitchDeg, fovDeg: 36.87, maxPxPerMeter: 80 });
const box: ScreenBox = { left: 24, right: 351, top: 24, bottom: 450 };

/** The screen box the points take up (an independent projection: rotate, then divide by depth). */
function onScreen(points: Array<{ x: number; y: number; z?: number }>, f: FloorFit, v: FitView): ScreenBox {
  const a = (v.pitchDeg * Math.PI) / 180;
  const d = v.height / 2 / Math.tan((v.fovDeg * Math.PI) / 360);
  const s = points.map((p) => {
    const [x, y, z] = [p.x - f.center.x, p.y - f.center.y, p.z ?? 0].map((m) => m * f.pxPerMeter);
    const depth = d + y * Math.sin(a) - z * Math.cos(a);
    return { x: v.width / 2 + (x * d) / depth, y: v.height / 2 - ((y * Math.cos(a) + z * Math.sin(a)) * d) / depth };
  });
  return { left: Math.min(...s.map((p) => p.x)), right: Math.max(...s.map((p) => p.x)), top: Math.min(...s.map((p) => p.y)), bottom: Math.max(...s.map((p) => p.y)) };
}

describe('fitting a floor on the screen', () => {
  it('flat: fills the width and is centred in the box', () => {
    const f = fitPoints(floor, view(), box);
    const s = onScreen(floor, f, view());
    expect(f.pxPerMeter).toBeCloseTo(327 / 60, 3);
    expect(s.left).toBeCloseTo(24, 0);
    expect(s.right).toBeCloseTo(351, 0);
    expect((s.top + s.bottom) / 2).toBeCloseTo(237, 0);
  });

  it.each([30, 45, 60])('tilted %i°, with room heights: touches the box and stays inside', (pitch) => {
    const tall = [...floor, ...floor.map((p) => ({ ...p, z: 3 }))];
    const s = onScreen(tall, fitPoints(tall, view(pitch), box), view(pitch));
    expect(s.left).toBeGreaterThan(23.5);
    expect(s.right).toBeLessThan(351.5);
    expect(s.top).toBeGreaterThan(23.5);
    expect(s.bottom).toBeLessThan(450.5);
    expect(Math.max((s.right - s.left) / 327, (s.bottom - s.top) / 426)).toBeCloseTo(1, 2);
  });

  it('a tiny floor stops at the closest zoom in', () => {
    expect(fitPoints([{ x: 0, y: 0 }, { x: 1, y: 1 }], view(), box).pxPerMeter).toBe(80);
  });

  it('goes below the buttons for a wide floor and between them for a tall one', () => {
    const buttons = [{ left: 12, right: 56, top: 20, bottom: 180 }, { left: 319, right: 363, top: 20, bottom: 260 }];
    const boxes = freeBoxes({ left: 0, right: 375, top: 0, bottom: 480 }, buttons, 24);
    const clear = (pts: typeof floor) => {
      const f = bestFit(pts, view(), boxes);
      const s = onScreen(pts, f, view());
      return { f, hits: buttons.some((b) => s.left < b.right && s.right > b.left && s.top < b.bottom && s.bottom > b.top) };
    };
    const wide = clear(floor);
    const tall = clear(floor.map((p) => ({ x: p.y, y: p.x })));
    expect(wide.hits || tall.hits).toBe(false);
    expect(wide.f.pxPerMeter).toBeGreaterThan(5);
    expect(tall.f.pxPerMeter).toBeGreaterThan(7);
  });

  it('still gives a box when the sheet leaves almost nothing', () => {
    expect(freeBoxes({ left: 0, right: 375, top: 12, bottom: 40 }, [], 24)).toHaveLength(1);
  });

  it('furthest zoom out: a share of the fit, never past the fit or the walking zoom', () => {
    const camera = { minPxPerMeter: 1, followPxPerMeter: 16, minFitShare: 0.5 };
    expect(furthestPxPerMeter(6, camera)).toBe(3);
    expect(furthestPxPerMeter(70, camera)).toBe(16);
    expect(furthestPxPerMeter(0.8, camera)).toBe(0.8);
  });
});

describe('scale bar', () => {
  it('shows the longest round distance that fits', () => {
    expect(scaleBar(10, 96)).toEqual({ meters: 5, px: 50 });
    expect(scaleBar(4, 96)).toEqual({ meters: 20, px: 80 });
    expect(scaleBar(0.9, 96)).toEqual({ meters: 100, px: 90 });
  });
  it('shows nothing without a scale, or when not even a metre fits', () => {
    for (const s of [0, NaN, Infinity, 200]) expect(scaleBar(s, 96)).toBeNull();
  });
});

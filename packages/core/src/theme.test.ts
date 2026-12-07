import { describe, it, expect } from 'vitest';
import { ThemeSchema, defaultTheme, mergeTheme, resolveTheme } from './theme';
import { CampusManifestSchema, RoomTypeSchema } from './schema';
import { declutterLabels } from './labels';
import { wallSegments, segmentFootprint } from './walls';
import sampleCampusJson from '../samples/sample-campus.json';

describe('theme', () => {
  it('the default theme is valid', () => {
    expect(ThemeSchema.safeParse(defaultTheme).error?.issues ?? []).toEqual([]);
  });

  it('has a style for every room type', () => {
    for (const type of RoomTypeSchema.options) expect(defaultTheme.rooms.types[type]).toBeDefined();
  });

  it('a partial override changes only what it names', () => {
    const t = resolveTheme({ route: { color: '#ff00ff' }, rooms: { types: { lab: { heightM: 5 } } } });
    expect(t.route.color).toBe('#ff00ff');
    expect(t.route.widthPx).toBe(defaultTheme.route.widthPx);
    expect(t.rooms.types.lab).toEqual({ ...defaultTheme.rooms.types.lab, heightM: 5 });
    expect(t.rooms.types.classroom).toEqual(defaultTheme.rooms.types.classroom);
  });

  it('arrays are replaced, not merged', () => {
    expect(resolveTheme({ route: { flowDash: [1, 1] } }).route.flowDash).toEqual([1, 1]);
  });

  it('rejects an invalid override with a clear error', () => {
    expect(() => resolveTheme({ fading: { opacity: 3 } })).toThrow(/opacity/);
  });

  it('merge does not modify the default', () => {
    mergeTheme(defaultTheme, { map: { floor: 'red' } });
    expect(defaultTheme.map.floor).not.toBe('red');
  });

  it('the sample campus theme override resolves', () => {
    const campus = CampusManifestSchema.parse(sampleCampusJson);
    expect(campus.theme).toBeDefined();
    const t = resolveTheme(campus.theme);
    expect(t.name).toBe((campus.theme as { name: string }).name);
    expect(t.ar.turnColor).toBe('#f97316'); // its own AR turn markers…
    expect(t.ar.arrowColor).toBe(defaultTheme.ar.arrowColor); // …the rest from the default
  });

  it('AR values: arrows look 15–20 m ahead by default; nonsense is refused', () => {
    expect(defaultTheme.ar.aheadM).toBeGreaterThanOrEqual(15);
    expect(defaultTheme.ar.aheadM).toBeLessThanOrEqual(20);
    expect(() => resolveTheme({ ar: { arrowOpacity: 2 } })).toThrow(/arrowOpacity/);
    expect(() => resolveTheme({ ar: { arrowSpacingM: 0 } })).toThrow(/arrowSpacingM/);
  });
});

describe('declutterLabels', () => {
  const box = (id: string, x: number, priority = 0) => ({ id, x, y: 0, width: 20, height: 10, priority });

  it('hides the lower-priority label of two that overlap', () => {
    expect([...declutterLabels([box('a', 0, 1), box('b', 10, 2)])]).toEqual(['b']);
  });

  it('keeps labels that do not overlap', () => {
    expect(declutterLabels([box('a', 0), box('b', 30)]).size).toBe(2);
  });

  it('padding pushes close labels apart', () => {
    expect(declutterLabels([box('a', 0), box('b', 22)], 0).size).toBe(2);
    expect(declutterLabels([box('a', 0), box('b', 22)], 2).size).toBe(1);
  });

  it('drops labels outside the viewport', () => {
    expect([...declutterLabels([box('a', 50), box('b', 500)], 0, { width: 100, height: 100 })]).toEqual(['a']);
  });
});

describe('walls', () => {
  const wall = {
    id: 'W',
    start: { x: 0, y: 0 },
    end: { x: 10, y: 0 },
    openings: [
      { doorNodeId: 'D2', startM: 6, endM: 7 },
      { doorNodeId: 'D1', startM: 2, endM: 3 },
    ],
  };

  it('cuts door gaps out of a wall', () => {
    expect(wallSegments(wall)).toEqual([
      [{ x: 0, y: 0 }, { x: 2, y: 0 }],
      [{ x: 3, y: 0 }, { x: 6, y: 0 }],
      [{ x: 7, y: 0 }, { x: 10, y: 0 }],
    ]);
  });

  it('a wall without openings is one piece', () => {
    expect(wallSegments({ ...wall, openings: [] })).toHaveLength(1);
  });

  it('footprint is a closed rectangle of the given thickness', () => {
    const fp = segmentFootprint({ x: 0, y: 0 }, { x: 4, y: 0 }, 0.2);
    expect(fp).toHaveLength(5);
    expect(fp[0]).toEqual(fp[4]);
    expect(fp.map((p) => p.y).sort()).toEqual([-0.1, -0.1, 0.1, 0.1, 0.1].sort());
  });
});

describe('theme: Facing camera values', () => {
  it('has calm walking smoothing and a dead band by default', () => {
    expect(defaultTheme.camera.facingWalkingRate).toBeLessThan(defaultTheme.camera.facingRate);
    expect(defaultTheme.camera.facingDeadbandDeg).toBeGreaterThan(0);
    expect(resolveTheme({ camera: { facingPitchDeg: 30 } }).camera.facingPitchDeg).toBe(30);
  });
});

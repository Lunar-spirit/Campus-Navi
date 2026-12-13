// Decoration blocks and the measuring grid: geometry, look, editing, linting, search and AR, and above
// all that they never change rooms or routes and that older maps and projects still load.
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../samples/sample';
import sampleFloorJson from '../samples/sample-floor.json';
import { arDecorBoxes } from './ar';
import { buildCampus, nodeKey } from './campus';
import { decorCenter, decorLook, decorPalette, decorPlaces, decorPolygon, nearestPathNode, themeColorRef } from './decor';
import { checkReadability } from './design/readability';
import { newDecorPresetId } from './design/fields';
import {
  StudioDocSchema,
  addDecor,
  addFloor,
  addPathPoint,
  addRoom,
  alignGrid,
  calibrate,
  createStudioDoc,
  defaultGrid,
  deleteDecor,
  dragRectCorner,
  exportMap,
  gridLines,
  gridOf,
  historyInit,
  historyPush,
  historyRedo,
  historyUndo,
  importMap,
  lintFloor,
  moveDecor,
  pasteDecor,
  rectFromCorners,
  rectRotation,
  rectSize,
  reorderDecor,
  resizeRect,
  setDecorPreset,
  setGrid,
  snapDrag,
  snapDrawing,
  snapPathPoint,
  snapToGrid,
  switchFloor,
  tidyRotation,
  updateDecor,
  type StudioDoc,
} from './editor';
import { pointInPolygon, polygonArea, segmentInsidePolygon } from './geometry';
import { distance } from './graph';
import { planJourney } from './journey';
import { FloorSchema, type Decor, type DecorShape, type Point } from './schema';
import { defaultTheme, resolveTheme } from './theme';

const rect = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const box = (x0: number, y0: number, x1: number, y1: number): DecorShape => ({ kind: 'rect', points: rect(x0, y0, x1, y1) });
const details = { label: '101', type: 'classroom', aliases: [], hidden: false };

/** A room 0..10 × 0..8, a corridor along y = 10 from x = 0 to 20. */
function drawn(): StudioDoc {
  let d = addRoom(createStudioDoc(), rect(0, 0, 10, 8), details).doc;
  const a = addPathPoint(d, { x: 0, y: 10 }, null);
  const b = addPathPoint(a.doc, { x: 20, y: 10 }, a.nodeId);
  return b.doc;
}

describe('grid', () => {
  const g = { ...defaultGrid, spacingM: 0.5 as const };

  it('snaps to the nearest crossing, also when turned and shifted', () => {
    expect(snapToGrid({ x: 1.2, y: 3.3 }, g)).toEqual({ x: 1, y: 3.5 });
    const turned = { ...g, spacingM: 1 as const, rotationDeg: 30, origin: { x: 2, y: 1 } };
    const p = snapToGrid({ x: 5.1, y: 2.2 }, turned);
    expect(snapToGrid(p, turned)).toEqual(p); // a crossing stays put
    expect(distance(p, { x: 5.1, y: 2.2 })).toBeLessThanOrEqual(Math.SQRT1_2 + 1e-6);
  });

  it('draws true grid lines covering the view, thinned when zoomed out', () => {
    const lines = gridLines({ ...g, spacingM: 1 }, { x: 0, y: 0 }, { x: 10, y: 5 });
    expect(lines).toHaveLength(11 + 6);
    expect(lines.filter((l) => l.major)).toHaveLength(3 + 2); // x = 0, 5, 10 and y = 0, 5
    expect(gridLines({ ...g, spacingM: 0.25 }, { x: 0, y: 0 }, { x: 100, y: 100 }, 2).length).toBeLessThan(110);
  });

  it('lines up with the longest side of a room on a tilted plan', () => {
    const t = (20 * Math.PI) / 180; // clockwise 20°
    const along = { x: Math.cos(t), y: -Math.sin(t) };
    const up = { x: Math.sin(t), y: Math.cos(t) };
    const at = (a: number, b: number) => ({ x: 3 + a * along.x + b * up.x, y: 4 + a * along.y + b * up.y });
    const aligned = alignGrid(defaultGrid, [at(0, 0), at(9, 0), at(9, 5), at(0, 5)]);
    expect(aligned.rotationDeg).toBeCloseTo(20, 2);
    const corner = snapToGrid(at(9, 5), aligned);
    expect(distance(corner, at(9, 5))).toBeLessThan(0.01);
    expect([tidyRotation(90), tidyRotation(100), tidyRotation(-50)]).toEqual([0, 10, 40]);
  });

  it('existing corners and walls win over the grid; Alt switches snapping off', () => {
    const d = setGrid(drawn(), { snap: true, spacingM: 1 });
    expect(snapDrawing(d, { x: 10.2, y: 8.1 })).toEqual({ point: { x: 10, y: 8 }, snapped: 'corner' });
    const wall = snapDrawing(d, { x: 10.2, y: 3.4 });
    expect(wall.snapped).toBe('wall');
    expect(wall.point.x).toBeCloseTo(10);
    expect(wall.point.y).toBeCloseTo(3.4); // on the wall, not on the grid
    expect(snapDrawing(d, { x: 14.3, y: 3.4 })).toEqual({ point: { x: 14, y: 3 }, snapped: 'grid' });
    expect(snapDrawing(d, { x: 14.3, y: 3.4 }, { ignore: true })).toEqual({ point: { x: 14.3, y: 3.4 }, snapped: null });
    expect(snapDrawing(setGrid(d, { snap: false, visible: true }), { x: 14.3, y: 3.4 }).snapped).toBeNull(); // showing is not snapping
  });

  it('path clicks keep joining paths; free ones and drags go to the grid', () => {
    const d = setGrid(drawn(), { snap: true, spacingM: 1 });
    expect(snapPathPoint(d, { x: 5.4, y: 10.2 })).toEqual({ x: 5.4, y: 10.2 }); // near the line: addPathPoint joins it
    expect(snapPathPoint(d, { x: 15.4, y: 14.2 })).toEqual({ x: 15, y: 14 });
    expect(snapDrag(d, { x: 15.4, y: 14.2 })).toEqual({ x: 15, y: 14 });
    expect(snapDrag(d, { x: 15.4, y: 14.2 }, true)).toEqual({ x: 15.4, y: 14.2 });
  });

  it('waits for calibration', () => {
    const d = setGrid({ ...drawn(), calibration: { metersPerPixel: 0.04, imageWidthPx: 1000, imageHeightPx: 600, calibrated: false } }, { snap: true });
    expect(snapDrawing(d, { x: 14.3, y: 3.4 }).snapped).not.toBe('grid');
  });

  it('is saved per floor and survives saving the project', () => {
    let d = setGrid(drawn(), { spacingM: 0.25, visible: true, rotationDeg: 12 });
    const first = d.floor.id;
    d = addFloor(d, d.floor.buildingId);
    expect(gridOf(d)).toEqual(defaultGrid);
    d = setGrid(d, { spacingM: 2 });
    const saved = StudioDocSchema.parse(JSON.parse(JSON.stringify(d)));
    const back = switchFloor(saved, first);
    expect(gridOf(back)).toMatchObject({ spacingM: 0.25, visible: true, rotationDeg: 12 });
    expect(gridOf(switchFloor(back, d.floor.id)).spacingM).toBe(2);
  });
});

describe('decor shapes', () => {
  it('outlines circles and lines as polygons', () => {
    const circle = decorPolygon({ kind: 'circle', center: { x: 1, y: 2 }, radiusM: 3 });
    expect(Math.abs(polygonArea(circle))).toBeGreaterThan(Math.PI * 9 * 0.98);
    const line = decorPolygon({ kind: 'line', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 3 }], widthM: 1 });
    expect(line).toHaveLength(6);
    expect(Math.abs(polygonArea(line))).toBeCloseTo(7, 5); // 4 + 3 m long, 1 m wide
    expect(decorCenter({ kind: 'line', points: [{ x: 0, y: 0 }, { x: 4, y: 0 }], widthM: 1 })).toEqual({ x: 2, y: 0 });
  });

  it('measures how much of a path runs inside a shape', () => {
    const sq = rect(2, 2, 4, 4);
    expect(segmentInsidePolygon({ x: 0, y: 3 }, { x: 6, y: 3 }, sq)).toMatchObject({ lengthM: 2, middle: { x: 3, y: 3 } });
    expect(segmentInsidePolygon({ x: 0, y: 5 }, { x: 6, y: 5 }, sq)).toBeNull();
    expect(segmentInsidePolygon({ x: 2.5, y: 3 }, { x: 3.5, y: 3 }, sq)?.lengthM).toBeCloseTo(1); // wholly inside
    expect(pointInPolygon({ x: 3, y: 3 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 5, y: 3 }, sq)).toBe(false);
  });

  it('keeps rectangles rectangular when a corner is dragged or the size is typed, also when turned', () => {
    const r = rectFromCorners({ x: 0, y: 0 }, { x: 5, y: 2 }, 25);
    expect(rectRotation(rectFromCorners({ x: 0, y: 0 }, { x: 5, y: 2 }))).toBeCloseTo(0);
    const square = (p: Point[]) => {
      for (let i = 0; i < 4; i++) {
        const [a, b, c] = [p[i], p[(i + 1) % 4], p[(i + 2) % 4]];
        expect((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)).toBeCloseTo(0, 6);
      }
    };
    square(r);
    for (let i = 0; i < 4; i++) {
      const to = { x: r[i].x + 0.7, y: r[i].y + 0.4 };
      const dragged = dragRectCorner(r, i, to);
      square(dragged);
      expect(dragged[i]).toEqual(to);
      expect(distance(dragged[(i + 2) % 4], r[(i + 2) % 4])).toBeLessThan(1e-9);
    }
    const sized = resizeRect(r, 6, 3);
    square(sized);
    expect(rectSize(sized).width).toBeCloseTo(6);
    expect(rectSize(sized).depth).toBeCloseTo(3);
  });
});

describe('decor look', () => {
  const d: Decor = { id: 'X-D001', preset: 'lawn', shape: box(0, 0, 4, 4), layer: 'under', searchable: false, solid: false };

  it('follows its preset, its own settings win, and theme colours stay linked', () => {
    expect(decorLook(defaultTheme, d).fill).toBe(defaultTheme.decor.presets.lawn.fill);
    expect(decorLook(defaultTheme, { ...d, fill: '#123456', heightM: 2 })).toMatchObject({ fill: '#123456', heightM: 2 });
    const linked = { ...d, fill: themeColorRef('decor.presets.water.fill') };
    const theme = resolveTheme({ decor: { presets: { water: { fill: '#0000ff' } } } });
    expect(decorLook(theme, linked).fill).toBe('#0000ff');
    expect(decorLook(theme, { ...d, fill: themeColorRef('no.such.colour') }).fill).toBe(theme.decor.presets.lawn.fill);
    expect(decorLook(theme, { ...d, preset: 'gone' }).fill).toBe(theme.decor.presets.marking.fill);
    expect(decorPalette(defaultTheme)[0]).toEqual({ value: 'theme:decor.presets.lawn.fill', name: 'Lawn', color: defaultTheme.decor.presets.lawn.fill });
  });

  it('a campus can add its own presets', () => {
    expect(newDecorPresetId(defaultTheme, 'Flower bed')).toBe('flower-bed');
    expect(newDecorPresetId(defaultTheme, 'Lawn')).toBe('lawn-2');
  });

  it('preset colours count in the readability check', () => {
    const t = resolveTheme({ decor: { presets: { lawn: { fill: defaultTheme.route.color } } } });
    expect(checkReadability(t).find((i) => i.id === 'route-colour')?.message).toContain('Lawn');
  });
});

describe('editing decor', () => {
  it('adds, changes, moves, reorders and deletes without touching rooms and paths', () => {
    const start = drawn();
    const a = addDecor(start, box(12, 0, 16, 4), 'lawn');
    const b = addDecor(a.doc, { kind: 'circle', center: { x: 14, y: 2 }, radiusM: 0.3 }, 'pillar');
    expect([a.decorId, b.decorId]).toEqual(['B1-F1-D001', 'B1-F1-D002']);
    expect(b.doc.floor.decor[1]).toMatchObject({ layer: 'over', solid: true }); // the Pillar preset's switches
    let d = updateDecor(b.doc, a.decorId, { fill: '#ff0000', label: 'Green' });
    d = moveDecor(d, a.decorId, 1, 1);
    expect(d.floor.decor[0]).toMatchObject({ fill: '#ff0000', label: 'Green' });
    expect((d.floor.decor[0].shape as { points: Point[] }).points[0]).toEqual({ x: 13, y: 1 });
    expect('fill' in updateDecor(d, a.decorId, { fill: undefined }).floor.decor[0]).toBe(false); // back to the preset
    expect(setDecorPreset(d, a.decorId, 'water').floor.decor[0]).toMatchObject({ preset: 'water', solid: true, label: 'Green' });
    expect(reorderDecor(d, a.decorId, 'front').floor.decor.map((x) => x.id)).toEqual([b.decorId, a.decorId]);
    d = deleteDecor(d, b.decorId);
    expect(d.floor.decor).toHaveLength(1);
    for (const key of ['rooms', 'nodes', 'edges', 'walls'] as const) expect(d.floor[key]).toBe(start.floor[key]);
  });

  it('pastes copies with new ids, also on another floor; undo and redo work', () => {
    const a = addDecor(drawn(), box(12, 0, 16, 4), 'garden');
    const copied = a.doc.floor.decor[0];
    let h = historyPush(historyInit(a.doc), pasteDecor(a.doc, copied, 1, -1).doc);
    expect(h.present.floor.decor.map((x) => x.id)).toEqual(['B1-F1-D001', 'B1-F1-D002']);
    h = historyUndo(h);
    expect(h.present.floor.decor).toHaveLength(1);
    h = historyRedo(h);
    expect(h.present.floor.decor).toHaveLength(2);
    const up = addFloor(h.present, 'B1');
    expect(pasteDecor(up, copied, 0, 0).decorId).toBe('B1-F2-D001');
  });

  it('is scaled when the plan is calibrated', () => {
    const d = addDecor(drawn(), { kind: 'circle', center: { x: 4, y: 2 }, radiusM: 1 }, 'pillar').doc;
    const c = calibrate(d, 10, 20, { widthPx: 1000, heightPx: 600 });
    expect(c.floor.decor[0].shape).toEqual({ kind: 'circle', center: { x: 8, y: 4 }, radiusM: 2 });
  });
});

describe('checking decor', () => {
  const ids = (d: StudioDoc) => lintFloor(d.floor, d.theme).map((i) => i.id);

  it('warns when a path runs through a solid block, and only then', () => {
    const pillar = addDecor(drawn(), { kind: 'circle', center: { x: 6, y: 10 }, radiusM: 0.3 }, 'pillar');
    const issue = lintFloor(pillar.doc.floor).find((i) => i.id.startsWith('solid-'))!;
    expect(issue).toMatchObject({ severity: 'warning', target: { kind: 'decor', id: pillar.decorId } });
    expect(issue.at.x).toBeCloseTo(6);
    expect(ids(updateDecor(pillar.doc, pillar.decorId, { solid: false })).some((i) => i.startsWith('solid-'))).toBe(false);
    expect(ids(moveDecor(pillar.doc, pillar.decorId, 0, 1)).some((i) => i.startsWith('solid-'))).toBe(false);
  });

  it('warns about search without a label, colours like the route, but never about doors', () => {
    const a = addDecor(drawn(), box(12, 0, 16, 9), 'lawn');
    expect(ids(a.doc).filter((i) => i.includes(a.decorId))).toEqual([]);
    expect(ids(updateDecor(a.doc, a.decorId, { searchable: true }))).toContain(`decor-nolabel-${a.decorId}`);
    expect(ids(updateDecor(a.doc, a.decorId, { fill: defaultTheme.route.color }))).toContain(`decor-colour-${a.decorId}`);
    const middle = addDecor(drawn(), box(8, 11, 12, 13), 'stage'); // beside the middle of the corridor, whose points are at its ends
    const named = updateDecor(middle.doc, middle.decorId, { searchable: true, label: 'Stage' });
    expect(ids(named)).toContain(`decor-past-${middle.decorId}`);
    expect(ids(addPathPoint(named, { x: 10, y: 10 }, null).doc)).not.toContain(`decor-past-${middle.decorId}`);
    const far = moveDecor(updateDecor(a.doc, a.decorId, { searchable: true, label: 'Lawn' }), a.decorId, 5, -30);
    expect(ids(far)).toContain(`decor-far-${a.decorId}`);
  });
});

describe('decor on the campus', () => {
  const without = new Map([...sampleFloors].map(([id, f]) => [id, { ...f, decor: [] }]));

  it('routes are exactly the same with and without decor', () => {
    const solidEverywhere = new Map([...sampleFloors].map(([id, f]) => [id, { ...f, decor: [{ id: `${id}-D9`, preset: 'stage', shape: box(-50, -50, 80, 80), layer: 'over' as const, searchable: true, solid: true, label: 'Wall of decor' }] }]));
    const plan = (floors: typeof sampleFloors) => {
      const j = planJourney(buildCampus(sampleManifest, floors), nodeKey('outdoor', 'OUT-N006'), nodeKey('B1-F2', 'B1-F2-N017'))!;
      return { route: j.route.keys, steps: j.steps };
    };
    expect(plan(sampleFloors)).toEqual(plan(without));
    expect(plan(solidEverywhere)).toEqual(plan(without));
  });

  it('older maps and Studio projects without decor load unchanged', () => {
    const { decor: _none, ...old } = sampleFloorJson;
    expect(FloorSchema.parse(old).decor).toEqual([]);
    const doc = JSON.parse(JSON.stringify(addFloor(drawn(), 'B1')));
    for (const f of [doc, ...doc.project.floors]) {
      delete f.floor.decor;
      delete f.counters.decor;
    }
    doc.theme = JSON.parse(JSON.stringify(defaultTheme));
    delete doc.theme.decor;
    const opened = StudioDocSchema.parse(doc);
    expect(opened.theme).toEqual(defaultTheme);
    expect(addDecor(opened, box(0, 0, 1, 1), 'lawn').decorId).toMatch(/-D001$/);
  });

  it('is published with the map and comes back when the files are opened', () => {
    const r = importMap(JSON.parse(JSON.stringify([...sampleFloors.values()])), JSON.parse(JSON.stringify(sampleManifest)));
    if (!r.ok) throw new Error('sample did not open');
    const out = exportMap(r.doc);
    if (!out.ok) throw new Error('sample did not export');
    const outdoor = out.files.floors.find((f) => f.floor.id === 'outdoor')!;
    expect(outdoor.floor.decor).toEqual(sampleFloors.get('outdoor')!.decor);
    expect(JSON.stringify(out.files)).not.toContain('spacingM'); // the grid is only a drawing aid
  });

  it('moves with its building', () => {
    const local = sampleFloors.get('B2-F1')!;
    const floors = new Map(sampleFloors).set('B2-F1', { ...local, decor: [{ id: 'B2-F1-D001', preset: 'pillar', shape: { kind: 'circle', center: { x: local.nodes[0].x, y: local.nodes[0].y }, radiusM: 0.4 }, layer: 'over', searchable: false, solid: true }] });
    const placed = buildCampus(sampleManifest, floors).floors.get('B2-F1')!;
    expect(decorCenter(placed.decor[0].shape)).toEqual({ x: placed.nodes[0].x, y: placed.nodes[0].y });
  });

  it('"Show in search" turns a block into a place at the nearest path point', () => {
    const outdoor = sampleFloors.get('outdoor')!;
    const places = decorPlaces(outdoor, defaultTheme);
    expect(places.map((p) => p.name)).toEqual(['Main Lawn']); // the pond isn't searchable
    const lawn = outdoor.decor[0];
    expect(places[0].doorNodes).toEqual([nearestPathNode(outdoor, lawn)!.nodeId]);
    expect(outdoor.nodes.find((n) => n.id === places[0].doorNodes[0])!.kind).not.toBe('door');
    expect(decorPlaces({ ...outdoor, edges: [], nodes: [] }, defaultTheme)).toEqual([]);
  });

  it('AR: solid blocks with a height hide arrows, others do not', () => {
    const b2f1 = sampleFloors.get('B1-F2')!;
    const boxes = arDecorBoxes(b2f1, defaultTheme);
    expect(boxes).toHaveLength(12); // a pillar as 12 sides
    expect(boxes[0].heightM).toBe(defaultTheme.decor.presets.pillar.heightM);
    expect(arDecorBoxes(sampleFloors.get('outdoor')!, defaultTheme)).toEqual([]); // a lawn, and a flat pond
  });
});

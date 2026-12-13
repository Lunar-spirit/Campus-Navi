import { describe, it, expect } from 'vitest';
import { buildGraph } from '../graph';
import { findRoute } from '../route';
import { makeSteps } from '../steps';
import { FloorSchema } from '../schema';
import {
  acceptDoor,
  addLandmark,
  addPathPoint,
  addRoom,
  calibrate,
  createStudioDoc,
  deleteNode,
  deleteRoom,
  exportMap,
  generateWalls,
  historyInit,
  historyPush,
  historyRedo,
  historyUndo,
  importMap,
  StudioDocSchema,
  lintFloor,
  moveDoor,
  nextId,
  setRoomPolygon,
  snapTarget,
  suggestDoors,
  updateRoomDetails,
  type StudioDoc,
} from './index';

const rect = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];
const details = (label: string, extra: Partial<{ name: string; aliases: string[]; hidden: boolean }> = {}) => ({
  label,
  type: 'classroom' as const,
  aliases: [],
  hidden: false,
  ...extra,
});

/** A small floor traced the way a person would in the Studio: two rooms each side of a corridor. */
function tracedFloor(): StudioDoc {
  let d = createStudioDoc({ campusId: 'test', buildingId: 'B1', floorId: 'B1-F1' });
  d = addRoom(d, rect(0, 0, 6, 4), details('101')).doc;
  d = addRoom(d, rect(6, 0, 12, 4), details('102', { name: 'Library', aliases: ['books'] })).doc;
  d = addRoom(d, rect(0, 6, 6, 10), details('103')).doc;
  d = addRoom(d, rect(6, 6, 12, 10), details('104', { hidden: true })).doc;
  // Corridor path: three clicks along y = 5 (clicks are a bit off; that's fine).
  let p = addPathPoint(d, { x: 0.5, y: 5.1 }, null);
  p = addPathPoint(p.doc, { x: 6, y: 4.9 }, p.nodeId);
  p = addPathPoint(p.doc, { x: 11.5, y: 5 }, p.nodeId);
  d = p.doc;
  for (const s of suggestDoors(d)) d = acceptDoor(d, s).doc;
  return generateWalls(d);
}

it('several doors on one corridor line can be accepted together', () => {
  let d = createStudioDoc();
  for (const [i, x] of [0, 4, 8].entries()) d = addRoom(d, rect(x, 0, x + 4, 4), details(String(i + 1))).doc;
  const p = addPathPoint(d, { x: 0.5, y: 5 }, null);
  d = addPathPoint(p.doc, { x: 11.5, y: 5 }, p.nodeId).doc;
  for (const s of suggestDoors(d)) d = acceptDoor(d, s).doc;
  expect(d.floor.rooms.map((r) => r.doorNodes.length)).toEqual([1, 1, 1]);
  expect(d.floor.edges).toHaveLength(4 + 3); // the corridor in four parts, and a line to each door
});

describe('stable IDs', () => {
  it('hands out new numbers and never reuses one after a delete', () => {
    let d = createStudioDoc({ floorId: 'B1-F2' });
    d = addRoom(d, rect(0, 0, 4, 4), details('1')).doc;
    d = addRoom(d, rect(4, 0, 8, 4), details('2')).doc;
    expect(d.floor.rooms.map((r) => r.id)).toEqual(['B1-F2-R001', 'B1-F2-R002']);
    d = deleteRoom(d, 'B1-F2-R002');
    const r = addRoom(d, rect(4, 0, 8, 4), details('2'));
    expect(r.roomId).toBe('B1-F2-R003');
  });

  it('continues after IDs from an imported map', () => {
    const d = createStudioDoc({ floorId: 'B1-F2' });
    const withRoom = { ...d, floor: { ...d.floor, rooms: [{ id: 'B1-F2-R041', label: 'x', type: 'other' as const, polygon: rect(0, 0, 1, 1), doorNodes: ['n'], aliases: [], hidden: false }] } };
    expect(nextId(withRoom, 'room').id).toBe('B1-F2-R042');
  });

  it('editing outline or details keeps the room ID', () => {
    let d = createStudioDoc();
    const { doc, roomId } = addRoom(d, rect(0, 0, 4, 4), details('1'));
    d = setRoomPolygon(doc, roomId, rect(0, 0, 5, 5));
    d = updateRoomDetails(d, roomId, details('1A', { name: 'Lab' }));
    expect(d.floor.rooms[0]).toMatchObject({ id: roomId, label: '1A', name: 'Lab', polygon: rect(0, 0, 5, 5) });
  });
});

describe('saving a project', () => {
  it('opens again when a room has no door yet', () => {
    const d = addRoom(createStudioDoc(), rect(0, 0, 4, 4), details('101')).doc;
    expect(StudioDocSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(d);
    expect(exportMap(d).ok).toBe(false); // but it can't be published like that
  });
});

describe('paths with snapping', () => {
  it('a click near an existing point joins it instead of making a new one', () => {
    let p = addPathPoint(createStudioDoc(), { x: 0, y: 0 }, null);
    p = addPathPoint(p.doc, { x: 5, y: 0 }, p.nodeId);
    const again = addPathPoint(p.doc, { x: 0.3, y: 0.2 }, p.nodeId); // back to the start: snaps
    expect(again.doc.floor.nodes).toHaveLength(2);
    expect(again.doc.floor.edges).toHaveLength(1); // the line already existed
  });

  it('a click on a path line splits it', () => {
    let p = addPathPoint(createStudioDoc(), { x: 0, y: 0 }, null);
    p = addPathPoint(p.doc, { x: 10, y: 0 }, p.nodeId);
    const t = addPathPoint(p.doc, { x: 4, y: 0.3 }, null);
    expect(t.doc.floor.nodes.find((n) => n.id === t.nodeId)).toMatchObject({ x: 4, y: 0 });
    expect(t.doc.floor.edges).toHaveLength(2);
    expect(snapTarget(t.doc, { x: 4.2, y: 0 })).toMatchObject({ kind: 'node', nodeId: t.nodeId });
  });
});

describe('doors and walls', () => {
  it('suggests one door per room where the corridor runs past, on the room outline', () => {
    const d = tracedFloor();
    for (const room of d.floor.rooms) {
      expect(room.doorNodes).toHaveLength(1);
      const door = d.floor.nodes.find((n) => n.id === room.doorNodes[0])!;
      expect(door.kind).toBe('door');
      expect([4, 6]).toContain(Math.round(door.y)); // on the corridor-side wall
    }
    expect(suggestDoors(d)).toEqual([]); // no room left without a door
  });

  it('moving a door keeps it on its own room wall', () => {
    const d = tracedFloor();
    const room = d.floor.rooms[0];
    const moved = moveDoor(d, room.doorNodes[0], { x: 3, y: 3.2 });
    expect(moved.floor.nodes.find((n) => n.id === room.doorNodes[0])).toMatchObject({ x: 3, y: 4 });
  });

  it('generates walls with a gap at every door, shared walls only once', () => {
    const d = tracedFloor();
    const openings = d.floor.walls.flatMap((w) => w.openings);
    expect(openings).toHaveLength(4);
    for (const o of openings) expect(o.endM - o.startM).toBeCloseTo(1);
    // Rooms 101 and 102 share the wall x = 6 (0..4): stored once.
    const shared = d.floor.walls.filter((w) => Math.min(w.start.x, w.end.x) === 6 && Math.max(w.start.x, w.end.x) === 6 && Math.max(w.start.y, w.end.y) <= 4);
    expect(shared).toHaveLength(1);
  });

  it('landmarks attach to the nearest path point', () => {
    const d = tracedFloor();
    const r = addLandmark(d, { x: 6.5, y: 5.5 }, 'notice board');
    expect('doc' in r && r.doc.floor.landmarks[0].name).toBe('notice board');
    expect(addLandmark(d, { x: 30, y: 30 }, 'far')).toHaveProperty('error');
  });
});

describe('the traced floor works in the viewer', () => {
  it('is clean, exports, and routes between rooms with core routing', () => {
    const d = tracedFloor();
    expect(lintFloor(d.floor).filter((i) => i.severity === 'error')).toEqual([]);
    const out = exportMap(d);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(FloorSchema.safeParse(out.files.floor).success).toBe(true);
    expect(out.files.campus.buildings[0].floors[0].file).toBe('B1-F1.json');
    const from = out.files.floor.rooms.find((r) => r.label === '101')!;
    const to = out.files.floor.rooms.find((r) => r.label === '102')!;
    const route = findRoute(buildGraph(out.files.floor), from.doorNodes[0], to.doorNodes[0]);
    expect(route).not.toBeNull();
    expect(makeSteps(route!, out.files.floor).at(-1)!.text).toMatch(/Room 102 is on your (left|right)/);
  });

  it('imports its own export (and a saved project) unchanged', () => {
    const d = tracedFloor();
    const out = exportMap(d);
    if (!out.ok) throw new Error('export failed');
    const back = importMap(JSON.parse(JSON.stringify(out.files.floor)), JSON.parse(JSON.stringify(out.files.campus)));
    expect(back.ok && back.doc.floor).toEqual(out.files.floor);
    const project = importMap(JSON.parse(JSON.stringify(d)));
    expect(project.ok && project.doc).toEqual(d);
    expect(importMap({ rooms: 'nope' })).toMatchObject({ ok: false });
  });
});

describe('the linter catches deliberately broken data', () => {
  const messages = (d: StudioDoc) => lintFloor(d.floor).map((i) => `${i.severity}: ${i.message}`);

  it('a room whose door was deleted', () => {
    const d = tracedFloor();
    const broken = deleteNode(d, d.floor.rooms[0].doorNodes[0]);
    expect(messages(broken)).toContainEqual(expect.stringMatching(/^error: Room 101 has no door/));
    const out = exportMap(broken);
    expect(out.ok).toBe(false);
  });

  it('a floating path point', () => {
    const d = addPathPoint(tracedFloor(), { x: 30, y: 30 }, null).doc;
    expect(messages(d)).toContainEqual(expect.stringMatching(/^error: A path point is floating on its own/));
    const issue = lintFloor(d.floor).find((i) => i.id.startsWith('island'))!;
    expect(issue.at).toEqual({ x: 30, y: 30 }); // "Show me" goes there
  });

  it('two rooms with the same label', () => {
    let d = tracedFloor();
    d = updateRoomDetails(d, d.floor.rooms[1].id, details('101'));
    expect(messages(d)).toContainEqual(expect.stringMatching(/^error: Two rooms are labelled “101”/));
  });

  it('a cut-off group of paths and a door with no wall gap', () => {
    let d = tracedFloor();
    let p = addPathPoint(d, { x: 40, y: 0 }, null);
    p = addPathPoint(p.doc, { x: 45, y: 0 }, p.nodeId);
    d = p.doc;
    expect(messages(d)).toContainEqual(expect.stringMatching(/2 path points are cut off/));
    d = moveDoor(d, d.floor.rooms[0].doorNodes[0], { x: 0, y: 2 }); // onto another wall, walls not regenerated
    expect(messages(d)).toContainEqual(expect.stringMatching(/^warning: A door has moved away from its gap in the wall/));
  });

  it('tiny or twisted rooms', () => {
    let d = addRoom(tracedFloor(), rect(20, 20, 20.2, 20.2), details('X')).doc;
    d = addRoom(d, [{ x: 30, y: 0 }, { x: 34, y: 4 }, { x: 34, y: 0 }, { x: 30, y: 4 }], details('Y')).doc;
    expect(messages(d)).toContainEqual(expect.stringMatching(/“X” is too small/));
    expect(messages(d)).toContainEqual(expect.stringMatching(/“Y”'s outline crosses itself/));
  });
});

describe('calibration', () => {
  it('scales the plan and everything drawn on it', () => {
    let d = createStudioDoc();
    d = calibrate(d, 100, 5, { widthPx: 1000, heightPx: 800 }); // a 100 px line is 5 m
    expect(d.calibration).toEqual({ metersPerPixel: 0.05, imageWidthPx: 1000, imageHeightPx: 800, calibrated: true });
    d = addRoom(d, rect(0, 0, 4, 4), details('1')).doc;
    d = calibrate(d, 4, 8, { widthPx: 1000, heightPx: 800 }); // that 4 m wall is really 8 m
    expect(d.calibration!.metersPerPixel).toBeCloseTo(0.1);
    expect(d.floor.rooms[0].polygon[2]).toEqual({ x: 8, y: 8 });
  });
});

describe('undo / redo', () => {
  it('steps back and forward through edits', () => {
    let h = historyInit(createStudioDoc());
    h = historyPush(h, addRoom(h.present, rect(0, 0, 4, 4), details('1')).doc);
    h = historyPush(h, addRoom(h.present, rect(4, 0, 8, 4), details('2')).doc);
    expect(h.present.floor.rooms).toHaveLength(2);
    h = historyUndo(h);
    expect(h.present.floor.rooms).toHaveLength(1);
    h = historyRedo(h);
    expect(h.present.floor.rooms).toHaveLength(2);
    h = historyUndo(historyUndo(h));
    expect(h.present.floor.rooms).toHaveLength(0);
    expect(historyUndo(h)).toBe(h);
    h = historyPush(h, addRoom(h.present, rect(0, 0, 1, 1), details('x')).doc);
    expect(h.future).toEqual([]); // a new edit clears redo
  });
});

describe('Studio helpers: plan upload, manual doors, corner snapping', () => {
  it('a new plan is roughly sized and export is blocked until it is calibrated', async () => {
    const { setPlanImage } = await import('./index');
    let d = setPlanImage(tracedFloor(), { widthPx: 2000, heightPx: 1000 });
    expect(d.calibration).toMatchObject({ metersPerPixel: 0.02, calibrated: false });
    expect(exportMap(d)).toMatchObject({ ok: false, errors: [expect.stringMatching(/isn’t calibrated/)] });
    d = calibrate(d, 10, 10, { widthPx: 2000, heightPx: 1000 });
    expect(exportMap(d).ok).toBe(true);
  });

  it('a door placed by hand sits on the room wall and joins the nearest path', async () => {
    const { doorAt } = await import('./index');
    let d = tracedFloor();
    const room = d.floor.rooms[0];
    d = deleteNode(d, room.doorNodes[0]);
    const s = doorAt(d, room.id, { x: 2, y: 3.8 })!;
    expect(s.at).toEqual({ x: 2, y: 4 });
    d = acceptDoor(d, s).doc;
    expect(lintFloor(d.floor).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('corners snap to other rooms, onto walls, and square up', async () => {
    const { snapCorner } = await import('./index');
    const d = tracedFloor();
    expect(snapCorner(d, { x: 6.2, y: 0.1 })).toEqual({ point: { x: 6, y: 0 }, snapped: 'corner' });
    expect(snapCorner(d, { x: 13, y: 2 }).snapped).toBe(null);
    expect(snapCorner(d, { x: 12.2, y: 2 })).toEqual({ point: { x: 12, y: 2 }, snapped: 'wall' });
    const sq = snapCorner(d, { x: 25.5, y: 5.3 }, [{ x: 20, y: 0 }, { x: 25, y: 0 }]); // 5° off square
    expect(sq.snapped).toBe('square');
    expect(sq.point.x).toBeCloseTo(25);
    expect(sq.point.y).toBeCloseTo(Math.hypot(0.5, 5.3));
  });
});

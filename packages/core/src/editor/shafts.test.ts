import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { nodeKey } from '../campus';
import { changeText, planJourney } from '../journey';
import { CampusManifestSchema } from '../schema';
import { createStudioDoc, type StudioDoc } from './doc';
import { exportMap, importMap, studioCampus } from './exportMap';
import { acceptDoor, addPathPoint, addRoom, deleteRoom, setRoomPolygon, suggestDoors, updateRoomDetails, type RoomDetails } from './ops';
import { addFloor, projectFloors, projectOf, switchFloor } from './project';
import { copyRoomToAllFloors, lintShafts, listShafts, setShaftOptions, shortFloorLabel, syncShafts } from './shafts';

const box = (x: number, y: number, w: number, h: number) => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + h },
  { x, y: y + h },
];

/** A corridor along y = 0 and a classroom with its door on it. */
function drawFloor(d: StudioDoc, label: string): StudioDoc {
  const a = addPathPoint(d, { x: 0, y: 0 }, null);
  d = addPathPoint(a.doc, { x: 20, y: 0 }, a.nodeId).doc;
  const r = addRoom(d, box(2, 1, 4, 4), { label, type: 'classroom', aliases: [], hidden: false });
  return acceptDoor(r.doc, suggestDoors(r.doc, r.roomId)[0]).doc;
}

/** Floors 1–3 of one building, each with a corridor and a classroom (101, 201, 301); Floor 3 open. */
function threeFloors(): StudioDoc {
  let d = drawFloor(createStudioDoc({ buildingName: 'Main Block' }), '101');
  d = drawFloor(addFloor(d, 'B1'), '201');
  d = drawFloor(addFloor(d, 'B1'), '301');
  return d;
}

const stairsA: RoomDetails = { label: 'S1', name: 'Stairs A', type: 'stairs', aliases: [], hidden: false };

const doorOf = (d: StudioDoc, floorId: string, label: string) => {
  const f = projectFloors(d).find((x) => x.floor.id === floorId)!;
  return nodeKey(floorId, f.floor.rooms.find((r) => r.label === label)!.doorNodes[0]);
};

const route = (d: StudioDoc, from: [string, string], to: [string, string], stepFreeOnly = false) =>
  planJourney(studioCampus(d), doorOf(d, ...from), doorOf(d, ...to), { stepFreeOnly });

describe('Stairs and lifts linked by name', () => {
  it('draw "Stairs A" once, copy to all floors: Floor 3 → Floor 2 goes down Stairs A', () => {
    let d = threeFloors();
    const r = addRoom(d, box(10, 1, 3, 4), stairsA);
    d = syncShafts(r.doc);
    // Its connection point: a door on the corridor, marked as stairs.
    const door = d.floor.nodes.find((n) => n.id === d.floor.rooms.find((x) => x.id === r.roomId)!.doorNodes[0])!;
    expect(door.kind).toBe('stairs');
    expect(projectOf(d).connections).toHaveLength(0); // only on one floor so far
    expect(lintShafts(d).map((i) => i.id)).toEqual(['shaft-one-B1|stairs|stairs a']);

    const copied = copyRoomToAllFloors(d, r.roomId);
    expect(copied.floors).toEqual(['Floor 1', 'Floor 2']);
    d = copied.doc;
    const [shaft] = listShafts(d);
    expect(shaft.floors.map((f) => shortFloorLabel(f.floorLabel))).toEqual(['1', '2', '3']);
    expect(shaft.floors.every((f) => f.doorNodeId)).toBe(true);
    expect(shaft.gaps).toEqual([]);
    expect(shaft.options).toEqual({ oneWay: null, closed: false, stepFree: false });
    const links = projectOf(d).connections;
    expect(links.map((c) => [c.from.floorId, c.to.floorId, c.name, c.kind])).toEqual([
      ['B1-F1', 'B1-F2', 'Stairs A', 'stairs'],
      ['B1-F2', 'B1-F3', 'Stairs A', 'stairs'],
    ]);
    expect(lintShafts(d)).toEqual([]);

    const j = route(d, ['B1-F3', '301'], ['B1-F2', '201'])!;
    expect(j).not.toBeNull();
    const texts = j.steps.map((s) => s.text);
    expect(texts).toContain('Take Stairs A down to Floor 2');
    expect(texts.some((t) => t.includes('to Stairs A.'))).toBe(true);
    expect(j.steps.at(-1)!.endAction).toBe('arrive');
    // The exported campus.json carries the links (with their name) and passes the schema.
    const out = exportMap(d);
    expect(out.ok).toBe(true);
    if (out.ok) {
      expect(CampusManifestSchema.parse(out.files.campus).connections.map((c) => c.name)).toEqual(['Stairs A', 'Stairs A']);
      expect(out.files.floors).toHaveLength(3);
    }
  });

  it('syncing again changes nothing; a room renamed or deleted drops its links', () => {
    let d = copyRoomToAllFloors(syncShafts(addRoom(threeFloors(), box(10, 1, 3, 4), stairsA).doc), 'B1-F3-R002').doc;
    expect(syncShafts(d)).toBe(d);
    // Floor 2's copy renamed: Floors 1 and 3 can't use it any more (and are not next to each other).
    d = switchFloor(d, 'B1-F2');
    const mid = d.floor.rooms.find((r) => r.name === 'Stairs A')!;
    d = syncShafts(updateRoomDetails(d, mid.id, { ...stairsA, name: 'Stairs B' }));
    expect(projectOf(d).connections.map((c) => [c.from.floorId, c.to.floorId])).toEqual([['B1-F1', 'B1-F3']]);
    expect(lintShafts(d).map((i) => i.id)).toEqual(['shaft-gap-B1|stairs|stairs a-B1-F2', 'shaft-one-B1|stairs|stairs b']);
    d = syncShafts(deleteRoom(d, mid.id));
    expect(listShafts(d).map((s) => s.name)).toEqual(['Stairs A']);
  });

  it('options: one-way, closed, step-free (lifts step-free by default)', () => {
    let d = copyRoomToAllFloors(syncShafts(addRoom(threeFloors(), box(10, 1, 3, 4), stairsA).doc), 'B1-F3-R002').doc;
    const key = listShafts(d)[0].key;
    expect(route(d, ['B1-F3', '301'], ['B1-F2', '201'], true)).toBeNull(); // stairs aren't step-free

    let up = setShaftOptions(d, key, { oneWay: 'up' });
    expect(listShafts(up)[0].options.oneWay).toBe('up');
    expect(route(up, ['B1-F3', '301'], ['B1-F2', '201'])).toBeNull(); // can't go down
    expect(route(up, ['B1-F1', '101'], ['B1-F3', '301'])).not.toBeNull(); // can go up
    // Options survive adding a floor (the new link copies them).
    up = addFloor(up, 'B1');
    up = drawFloor(up, '401');
    up = copyRoomToAllFloors(switchFloor(up, 'B1-F3'), 'B1-F3-R002').doc;
    expect(projectOf(up).connections.map((c) => c.oneWay)).toEqual(['up', 'up', 'up']);

    const closed = setShaftOptions(d, key, { closed: true });
    expect(route(closed, ['B1-F3', '301'], ['B1-F2', '201'])).toBeNull();
    expect(route(setShaftOptions(closed, key, { closed: false }), ['B1-F3', '301'], ['B1-F2', '201'])).not.toBeNull();
    const ramp = setShaftOptions(d, key, { stepFree: true });
    expect(route(ramp, ['B1-F3', '301'], ['B1-F2', '201'], true)).not.toBeNull();

    // A lift: step-free from the start, "Take Main lift down to Floor 2".
    let l = addRoom(threeFloors(), box(14, 1, 2, 2), { label: 'L1', name: 'Main lift', type: 'elevator', aliases: [], hidden: false });
    l = { ...l, doc: syncShafts(l.doc) };
    const lift = copyRoomToAllFloors(l.doc, l.roomId).doc;
    expect(listShafts(lift)[0].options.stepFree).toBe(true);
    const j = route(lift, ['B1-F3', '301'], ['B1-F2', '201'], true)!;
    expect(j.steps.map((s) => s.text)).toContain('Take Main lift down to Floor 2');
  });

  it('the linter flags stairs more than 3 m apart between floors and two with one name on a floor', () => {
    let d = copyRoomToAllFloors(syncShafts(addRoom(threeFloors(), box(10, 1, 3, 4), stairsA).doc), 'B1-F3-R002').doc;
    d = syncShafts(setRoomPolygon(d, 'B1-F3-R002', box(15, 1, 3, 4)));
    const far = lintShafts(d).find((i) => i.id.startsWith('shaft-far-'))!;
    expect(far.message).toMatch(/on Floor 3 is 5\.0 m away from the one on Floor 2/);
    expect(far.floorId).toBe('B1-F3');
    expect(far.target).toEqual({ kind: 'room', id: 'B1-F3-R002' });
    d = syncShafts(addRoom(d, box(17, 1, 2, 2), { ...stairsA, label: 'S2' }).doc);
    expect(lintShafts(d).some((i) => i.id.startsWith('shaft-dup-'))).toBe(true);
  });

  it('a copy on a floor without a path near it waits for one, then links by itself', () => {
    let d = createStudioDoc();
    d = drawFloor(d, '101');
    d = addFloor(d, 'B1'); // empty Floor 2
    d = switchFloor(d, 'B1-F1');
    const r = addRoom(d, box(10, 1, 3, 4), stairsA);
    d = copyRoomToAllFloors(syncShafts(r.doc), r.roomId).doc;
    expect(projectOf(d).connections).toHaveLength(0);
    expect(lintShafts(d).map((i) => i.id)).toEqual(['shaft-nodoor-B1-F2-R001']);
    d = switchFloor(d, 'B1-F2');
    d = drawFloor(d, '201');
    d = syncShafts(d);
    expect(projectOf(d).connections).toHaveLength(1);
  });

  it('keeps links drawn by hand: the sample campus gets no duplicates', () => {
    const r = importMap(JSON.parse(JSON.stringify([...sampleFloors.values()])), JSON.parse(JSON.stringify(sampleManifest)));
    if (!r.ok) throw new Error(r.errors.join('\n'));
    const d = syncShafts(r.doc);
    expect(projectOf(d).connections.map((c) => c.id).sort()).toEqual(sampleManifest.connections.map((c) => c.id).sort());
    const names = listShafts(d).map((s) => `${s.buildingId} ${s.name}: ${s.floors.map((f) => shortFloorLabel(f.floorLabel)).join(', ')} (${s.connectionIds.length})`);
    expect(names).toEqual(['B1 Stairs: 1, 2 (1)', 'B2 Elevator: 1, 2 (1)', 'B2 Stairs: 1, 2 (1)']);
  });

  it('instruction text: own names, generic names fall back to "the stairs"', () => {
    expect(changeText({ kind: 'stairs', toFloorId: 'x', toName: 'Floor 2', up: false, name: 'Stairs A' })).toBe('Take Stairs A down to Floor 2');
    expect(changeText({ kind: 'stairs', toFloorId: 'x', toName: 'Floor 2', up: true, name: 'Stairs' })).toBe('Take the stairs up to Floor 2');
    expect(changeText({ kind: 'elevator', toFloorId: 'x', toName: 'Floor 2', up: true })).toBe('Take the elevator up to Floor 2');
    expect(shortFloorLabel('Floor 2')).toBe('2');
    expect(shortFloorLabel('Ground')).toBe('Ground');
  });
});

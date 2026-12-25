// Selection, transforms, copy / paste, bulk edits, floors and link repairs in the Studio.
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { nodeKey } from '../campus';
import { distance } from '../graph';
import { planJourney } from '../journey';
import { changedFloors, mergeProjects } from '../team/parts';
import { StudioDocSchema, createStudioDoc, idMaker, nextId, type StudioDoc } from './doc';
import { exportMap, importMap, studioCampus } from './exportMap';
import { historyInit, historyPush, historyUndo } from './history';
import { lintFloor } from './lint';
import { addLandmark, addPathPoint, addRoom, acceptDoor, generateWalls, suggestDoors } from './ops';
import { addDecor } from './decorOps';
import { addFloor, addStickerAt, allShortIds, projectFloors, projectOf, switchFloor } from './project';
import { listShafts, onFloor, syncShafts } from './shafts';
import {
  allItems, clearMarks, connectedPath, countSelection, deleteItems, findItems, groupItems, markItems, pick, pickableItems, pruneItems, sameAsSelected, selectAll, selectRegion, selectionBox, setLayer, ungroupItems, boxRing, arrangeOf, type Item,
} from './selection';
import { alignItems, distributeItems, moveItems, moveSnapper, nudgeStep, transformBearing, transformItems } from './transform';
import { ClipSchema, copyItems, linkableShafts, pasteItems, renumberLabel, suggestRenumber } from './clipboard';
import { bulkUpdate, commonPrefix, renumberRooms, setLabelPrefix, shared } from './bulk';
import { fixIssue, lintLinks } from './links';
import { autoElevations, buildingFloors, duplicateBuilding, duplicateFloor, insertFloor, moveFloorTo, moveFloorToBuilding, removeBuilding, removeFloor, reorderBuildings, reorderFloors } from './floors';

const sampleDoc = (): StudioDoc => {
  const r = importMap(JSON.parse(JSON.stringify([...sampleFloors.values()])), JSON.parse(JSON.stringify(sampleManifest)));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.doc;
};
const floor2 = () => switchFloor(sampleDoc(), 'B1-F2');
const room = (label: string): Item => ({ kind: 'room', id: label });
const details = (label: string, type = 'classroom', name?: string) => ({ label, name, type, aliases: [], hidden: false });
const rect = (x: number, y: number, w: number, h: number) => boxRing({ x, y }, { x: x + w, y: y + h });
const seeded = () => {
  let n = 7;
  return () => (n = (n * 16807) % 2147483647) / 2147483647;
};
const ids = (items: Item[], kind: Item['kind']) => items.filter((i) => i.kind === kind).map((i) => i.id);

/** Two rooms on a corridor with doors, walls, a landmark, a sticker and a block. */
function small(): StudioDoc {
  let d = createStudioDoc();
  d = addRoom(d, rect(0, 2, 6, 4), details('101')).doc;
  d = addRoom(d, rect(6, 2, 6, 4), details('102', 'lab', 'Physics Lab 102')).doc;
  let n = addPathPoint(d, { x: 0, y: 0 }, null);
  n = addPathPoint(n.doc, { x: 12, y: 0 }, n.nodeId);
  d = n.doc;
  for (const s of suggestDoors(d)) d = acceptDoor(d, s).doc;
  d = generateWalls(d);
  const l = addLandmark(d, { x: 0, y: 0 }, 'water cooler');
  if ('error' in l) throw new Error(l.error);
  const q = addStickerAt(l.doc, { x: 1, y: 2 }, { random: seeded() });
  if ('error' in q) throw new Error(q.error);
  return addDecor(q.doc, { kind: 'rect', points: rect(1, -3, 2, 1) }, 'lawn').doc;
}

describe('selection', () => {
  it('a box takes what is completely inside; touching takes the rest too', () => {
    const d = floor2();
    const inside = selectRegion(d, rect(3.5, -0.5, 15, 6), 'inside');
    expect(ids(inside, 'room').sort()).toEqual(['B1-F2-R201', 'B1-F2-R203']);
    expect(ids(inside, 'node')).toContain('B1-F2-N008');
    const touch = selectRegion(d, rect(3.5, -0.5, 15, 7), 'touch');
    expect(ids(touch, 'room')).toEqual(expect.arrayContaining(['B1-F2-R201', 'B1-F2-R202', 'B1-F2-R203', 'B1-F2-R204', 'B1-F2-R205', 'B1-F2-RST1']));
    // A box completely inside one room touches that room only.
    expect(ids(selectRegion(d, rect(5, 1, 1, 1), 'touch'), 'room')).toEqual(['B1-F2-R201']);
    expect(selectRegion(d, rect(5, 1, 1, 1), 'inside')).toEqual([]);
  });

  it('a lasso follows its own shape, not its box', () => {
    const d = small();
    const lasso = [{ x: -1, y: 1 }, { x: 13, y: 1 }, { x: 13, y: 7 }, { x: 6.5, y: 7 }, { x: 6.5, y: 5 }, { x: -1, y: 5 }];
    expect(ids(selectRegion(d, lasso), 'room')).toEqual([]);
    expect(ids(selectRegion(d, [{ x: -1, y: 1 }, { x: 8, y: 1 }, { x: 6.2, y: 8 }, { x: -1, y: 7 }]), 'room')).toEqual(['B1-F1-R001']);
  });

  it('Shift adds and removes; plain clicks replace', () => {
    const d = createStudioDoc();
    let s = pick(d, [], [room('a')]);
    s = pick(d, s, [room('b')], { toggle: true });
    expect(s.map((i) => i.id)).toEqual(['a', 'b']);
    s = pick(d, s, [room('a')], { toggle: true });
    expect(s.map((i) => i.id)).toEqual(['b']);
    expect(pick(d, s, [room('c')]).map((i) => i.id)).toEqual(['c']);
    expect(pick(d, s, [room('b'), room('c')], { add: true }).map((i) => i.id)).toEqual(['b', 'c']);
  });

  it('selects by kind, room type, connected path and same as selected', () => {
    const d = floor2();
    expect(selectAll(d, { kind: 'room' })).toHaveLength(13);
    expect(selectAll(d, { kind: 'room', roomType: 'office' })).toHaveLength(3);
    expect(selectAll(d, { kind: 'door' }).length).toBeGreaterThan(8);
    expect(selectAll(d, { kind: 'everything' })).toHaveLength(allItems(d.floor).length);
    const path = connectedPath(d, [{ kind: 'node', id: 'B1-F2-N003' }]);
    expect(ids(path, 'node')).toHaveLength(d.floor.nodes.length);
    expect(ids(path, 'edge')).toHaveLength(d.floor.edges.length);
    const cut = deleteItems(d, [{ kind: 'node', id: 'B1-F2-N015' }]);
    expect(ids(connectedPath(cut, [{ kind: 'node', id: 'B1-F2-N003' }]), 'node')).not.toContain('B1-F2-N016');
    expect(sameAsSelected(d, [{ kind: 'room', id: 'B1-F2-R204' }]).map((i) => i.id).sort()).toEqual(['B1-F2-R204', 'B1-F2-R210', 'B1-F2-R216']);
    expect(countSelection(d.floor, [{ kind: 'room', id: 'B1-F2-R201' }, { kind: 'node', id: 'B1-F2-N004' }, { kind: 'node', id: 'B1-F2-N005' }])).toEqual([
      { what: 'room', count: 1 },
      { what: 'door', count: 1 },
      { what: 'path point', count: 1 },
    ]);
  });

  it('finds by label, name, alias and ID on every floor, exact and open floor first', () => {
    const d = floor2();
    expect(findItems(d, '214')[0].item).toEqual({ kind: 'room', id: 'B1-F2-R214' });
    expect(findItems(d, 'principal')[0].item.id).toBe('B1-F2-R216');
    expect(findItems(d, 'b1-f2-n017')[0].item).toEqual({ kind: 'node', id: 'B1-F2-N017' });
    expect(findItems(d, 'a3f9')[0].item).toEqual({ kind: 'sticker', id: 'a3f9' });
    expect(findItems(switchFloor(d, 'B2-F1'), '214').some((f) => f.floorId === 'B1-F2')).toBe(true);
    expect(findItems(d, '  ')).toEqual([]);
  });

  it('groups are picked whole, or one by one inside', () => {
    let d = small();
    const [a, b] = d.floor.rooms.map((r): Item => ({ kind: 'room', id: r.id }));
    d = groupItems(d, [a, b]);
    expect(pick(d, [], [a]).map((i) => i.id)).toEqual([a.id, b.id]);
    expect(pick(d, [], [a], { inside: 'G1' })).toEqual([a]);
    expect(arrangeOf(deleteItems(d, [a])).groups).toEqual([]); // one left is no group
    expect(pick(ungroupItems(d, [b]), [], [a])).toEqual([a]);
  });

  it('locked and hidden things and layers can’t be picked', () => {
    let d = small();
    const a: Item = { kind: 'room', id: d.floor.rooms[0].id };
    d = markItems(d, [a], 'locked', true);
    expect(ids(selectAll(d, { kind: 'room' }), 'room')).toEqual([d.floor.rooms[1].id]);
    expect(pruneItems(d, [a])).toEqual([]);
    d = clearMarks(d, 'locked');
    expect(ids(pickableItems(d), 'room')).toHaveLength(2);
    d = setLayer(d, 'paths', 'locked', true);
    expect(selectAll(d, { kind: 'path' })).toEqual([]);
    expect(selectAll(setLayer(d, 'paths', 'locked', false), { kind: 'path' }).length).toBeGreaterThan(0);
  });

  it('deletes everything selected with what depends on it', () => {
    const d = small();
    const out = deleteItems(d, [{ kind: 'room', id: d.floor.rooms[0].id }, { kind: 'node', id: d.floor.landmarks[0].nodeId }]);
    expect(out.floor.rooms.map((r) => r.label)).toEqual(['102']);
    expect(out.floor.nodes.filter((n) => n.kind === 'door')).toHaveLength(1);
    expect(out.floor.landmarks).toEqual([]);
    const nodes = new Set(out.floor.nodes.map((n) => n.id));
    expect(out.floor.edges.every((e) => nodes.has(e.from) && nodes.has(e.to))).toBe(true);
    expect(out.floor.walls.every((w) => w.openings.every((o) => nodes.has(o.doorNodeId)))).toBe(true);
  });
});

describe('transforms', () => {
  it('moves rooms with their doors and walls; connections stay', () => {
    const d = small();
    const [a, b] = d.floor.rooms;
    const out = moveItems(d, [{ kind: 'room', id: a.id }], -10, 5);
    expect(out.floor.rooms[0].polygon[0]).toEqual({ x: -10, y: 7 });
    expect(out.floor.rooms[1]).toBe(b);
    const door = (x: StudioDoc) => x.floor.nodes.find((n) => n.id === a.doorNodes[0])!;
    expect(door(out).x).toBeCloseTo(door(d).x - 10);
    expect(out.floor.edges.map((e) => [e.id, e.from, e.to])).toEqual(d.floor.edges.map((e) => [e.id, e.from, e.to]));
    // The wall between the rooms stays for 102, and 101 takes its own copy along.
    expect(out.floor.walls).toHaveLength(d.floor.walls.length + 1);
    expect(new Set(out.floor.walls.map((w) => w.id)).size).toBe(out.floor.walls.length);
    expect(lintFloor(out.floor).filter((i) => i.id.startsWith('moved-') || i.id.startsWith('nogap-') || i.id.startsWith('opening-'))).toEqual([]);
  });

  it('turning takes everything along: sticker bearings turn, door gaps still fit, four quarter turns are exact', () => {
    const d = small();
    const all = allItems(d.floor);
    const turn = (x: StudioDoc) => transformItems(x, all, { do: 'rotate', deg: 90, center: { x: 6, y: 3 } });
    const once = turn(d);
    const q = d.floor.qrRecords[0];
    expect(q.bearing).toBe(180); // on the wall above the corridor, facing down
    expect(once.floor.qrRecords[0].bearing).toBe(270); // now facing left
    expect(once.floor.qrRecords[0]).toMatchObject({ shortId: q.shortId, nodeId: q.nodeId });
    // Its path point is still straight ahead of it, as before.
    const ahead = (x: StudioDoc) => {
      const s = x.floor.qrRecords[0];
      const n = x.floor.nodes.find((m) => m.id === s.nodeId)!;
      return ((Math.atan2(n.x - s.x, n.y - s.y) * 180) / Math.PI - s.bearing + 720) % 360;
    };
    expect(ahead(once)).toBeCloseTo(ahead(d));
    expect(lintFloor(once.floor).filter((i) => /^(moved|nogap|opening|faraway)-/.test(i.id))).toEqual([]);
    const back = turn(turn(turn(once)));
    expect(back.floor).toEqual(d.floor);
    const free = transformItems(d, all, { do: 'rotate', deg: 15, center: { x: 0, y: 0 } });
    expect(free.floor.qrRecords[0].bearing).toBe(195);
    expect(distance(free.floor.rooms[0].polygon[0], free.floor.rooms[0].polygon[1])).toBeCloseTo(6);
  });

  it('mirrors: bearings mirror too', () => {
    expect(transformBearing({ do: 'flip', axis: 'horizontal', center: { x: 0, y: 0 } }, 90)).toBe(270);
    expect(transformBearing({ do: 'flip', axis: 'horizontal', center: { x: 0, y: 0 } }, 0)).toBe(0);
    expect(transformBearing({ do: 'flip', axis: 'vertical', center: { x: 0, y: 0 } }, 0)).toBe(180);
    expect(transformBearing({ do: 'flip', axis: 'vertical', center: { x: 0, y: 0 } }, 90)).toBe(90);
    expect(transformBearing({ do: 'rotate', deg: -90, center: { x: 0, y: 0 } }, 45)).toBe(315);
    const d = small();
    const out = transformItems(d, allItems(d.floor), { do: 'flip', axis: 'vertical', center: { x: 0, y: 0 } });
    expect(out.floor.qrRecords[0].bearing).toBe(0);
    expect(lintFloor(out.floor).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('scales sizes and door gaps', () => {
    const d = small();
    const out = transformItems(d, allItems(d.floor), { do: 'scale', factor: 2, center: { x: 0, y: 0 } });
    expect(selectionBox(out.floor, [{ kind: 'room', id: d.floor.rooms[0].id }])).toEqual({ min: { x: 0, y: 4 }, max: { x: 12, y: 12 } });
    const gap = (x: StudioDoc) => x.floor.walls.flatMap((w) => w.openings)[0];
    expect(gap(out).endM - gap(out).startM).toBeCloseTo(2 * (gap(d).endM - gap(d).startM));
  });

  it('a line selected on its own takes its two points; one selected with rooms does not', () => {
    const d = small();
    const e = d.floor.edges.find((x) => [x.from, x.to].every((id) => d.floor.nodes.find((n) => n.id === id)!.kind !== 'door'))!;
    const out = moveItems(d, [{ kind: 'edge', id: e.id }], 0, 1);
    expect(out.floor.nodes.filter((n, i) => n.y !== d.floor.nodes[i].y).map((n) => n.id).sort()).toEqual([e.from, e.to].sort());
  });

  it('lines rooms up and spaces them out, doors included', () => {
    let d = createStudioDoc();
    for (const [i, [x, y]] of [[0, 0], [5, 1], [20, 3]].entries()) d = addRoom(d, rect(x, y, 4, 4), details(`${i}`)).doc;
    const items = d.floor.rooms.map((r): Item => ({ kind: 'room', id: r.id }));
    const mins = (x: StudioDoc, k: 'x' | 'y') => x.floor.rooms.map((r) => Math.min(...r.polygon.map((p) => p[k])));
    expect(mins(alignItems(d, items, 'bottom'), 'y')).toEqual([0, 0, 0]);
    expect(mins(alignItems(d, items, 'top'), 'y')).toEqual([3, 3, 3]);
    expect(mins(alignItems(d, items, 'left'), 'x')).toEqual([0, 0, 0]);
    expect(mins(alignItems(d, items, 'center-x'), 'x')).toEqual([10, 10, 10]);
    expect(mins(distributeItems(d, items, 'x'), 'x')).toEqual([0, 10, 20]);
    expect(distributeItems(d, items.slice(0, 2), 'x')).toBe(d);
  });

  it('a dragged selection snaps corner to corner, then to walls, then to the grid; Alt switches it off', () => {
    let d = createStudioDoc();
    d = addRoom(d, rect(0, 0, 4, 4), details('1')).doc;
    d = addRoom(d, rect(10, 10, 4, 4), details('2')).doc;
    d = { ...d, grid: { spacingM: 1, visible: true, snap: true, rotationDeg: 0, origin: { x: 0, y: 0 } } };
    const snap = moveSnapper(d, [{ kind: 'room', id: d.floor.rooms[1].id }]);
    expect(snap(-5.8, -9.9)).toMatchObject({ dx: -6, dy: -10 }); // onto the other room's corner
    expect(snap(-5.9, -8.4).dx).toBeCloseTo(-6); // onto its wall
    expect(snap(3.3, 2.6)).toMatchObject({ dx: 3, dy: 3 });
    expect(snap(3.3, 2.6, true)).toMatchObject({ dx: 3.3, dy: 2.6 });
    expect(nudgeStep(d, true)).toBe(10);
  });
});

describe('copy and paste', () => {
  it('box-select rooms with corridor and doors, paste on another floor with +100: they route there', () => {
    let d = syncShafts(floor2());
    const box = selectRegion(d, rect(3.9, -0.1, 25, 14.3));
    const clip = copyItems(d, box)!;
    expect(ClipSchema.parse(JSON.parse(JSON.stringify(clip)))).toEqual(JSON.parse(JSON.stringify(clip))); // survives another tab
    d = addFloor(d, 'B1');
    expect(suggestRenumber(d, clip)).toBe(100);
    const before = d;
    const r = pasteItems(d, clip, { addToNumbers: 100, random: seeded() });
    d = r.doc;
    // Same position, new numbers, new IDs on the new floor.
    const pasted = d.floor.rooms.find((x) => x.label === '301')!;
    expect(pasted.polygon).toEqual(sampleFloors.get('B1-F2')!.rooms.find((x) => x.label === '201')!.polygon);
    expect(d.floor.rooms.map((x) => x.label)).toEqual(expect.arrayContaining(['301', '302', '303', '304', '305', 'WC']));
    expect(allItems(d.floor).filter((i) => i.kind !== 'sticker').every((i) => i.id.startsWith('B1-F3-'))).toBe(true);
    expect(new Set(allItems(d.floor).map((i) => i.id)).size).toBe(allItems(d.floor).length);
    // Every connection is inside the copy.
    const nodes = new Set(d.floor.nodes.map((n) => n.id));
    expect(d.floor.edges.every((e) => nodes.has(e.from) && nodes.has(e.to))).toBe(true);
    expect(lintFloor(d.floor).filter((i) => i.severity === 'error')).toEqual([]);
    const door = (label: string) => nodeKey('B1-F3', d.floor.rooms.find((x) => x.label === label)!.doorNodes[0]);
    const j = planJourney(studioCampus(d), door('301'), door('304'));
    expect(j).not.toBeNull();
    // ... as long as the same walk one floor down.
    const below = floor2().floor.rooms;
    const k = planJourney(studioCampus(d), nodeKey('B1-F2', below.find((x) => x.label === '201')!.doorNodes[0]), nodeKey('B1-F2', below.find((x) => x.label === '204')!.doorNodes[0]))!;
    const metres = (x: typeof k) => x.steps.reduce((n, s) => n + s.distanceM, 0);
    expect(metres(j!)).toBeCloseTo(metres(k));
    // Undo takes the paste back in one step.
    expect(historyUndo(historyPush(historyInit(before), d)).present).toBe(before);
  });

  it('stickers get new unique codes, keep their path point and size, and say the new floor', () => {
    const d = floor2();
    const r = pasteItems(addFloor(d, 'B1'), copyItems(d, allItems(d.floor))!, { random: seeded() });
    const q = r.doc.floor.qrRecords;
    expect(q).toHaveLength(d.floor.qrRecords.length);
    expect(q[0].shortId).not.toBe('a3f9');
    expect(allShortIds(r.doc).size).toBe(projectFloors(r.doc).reduce((n, f) => n + f.floor.qrRecords.length, 0));
    expect(q[0]).toMatchObject({ floorId: 'B1-F3', bearing: 180, sizeMm: 60, label: 'Main Block, Floor 3, by the stairs' });
    expect(q[0].nodeId).toBe(r.ids.get(d.floor.qrRecords[0].nodeId));
    expect(r.notes.join(' ')).toContain('new code');
    expect(r.doc.floor.landmarks[0].nodeId).toBe(r.ids.get('B1-F2-N015'));
  });

  it('doors and lines to things outside the selection stay behind, with a note', () => {
    const d = small();
    const clip = copyItems(d, [{ kind: 'room', id: d.floor.rooms[1].id }])!;
    expect(clip.nodes).toEqual([]);
    expect(clip.left).toEqual({ edges: 1, doors: 1 });
    const r = pasteItems(d, clip, { move: { x: 0, y: 20 } });
    const pasted = r.doc.floor.rooms.at(-1)!;
    expect(pasted).toMatchObject({ label: '102 copy', doorNodes: [], type: 'lab' });
    expect(r.notes.join(' ')).toMatch(/Not copied: 1 path line and 1 door/);
    expect(r.notes.join(' ')).toMatch(/needs a door/);
    expect(r.doc.floor.walls.length).toBe(d.floor.walls.length + 4);
    expect(r.doc.floor.walls.slice(-4).every((w) => w.openings.length === 0)).toBe(true);
    // The original is untouched.
    expect(r.doc.floor.rooms.slice(0, 2)).toEqual(d.floor.rooms);
  });

  it('ends of a pasted path join existing points they land on', () => {
    let d = createStudioDoc();
    let n = addPathPoint(d, { x: 0, y: 0 }, null);
    n = addPathPoint(n.doc, { x: 5, y: 0 }, n.nodeId);
    n = addPathPoint(n.doc, { x: 10, y: 0 }, n.nodeId);
    d = n.doc;
    const r = pasteItems(d, copyItems(d, allItems(d.floor))!, { move: { x: 10.3, y: 0.1 } });
    expect(r.doc.floor.nodes).toHaveLength(5);
    expect(r.notes[0]).toContain('1 path point joined');
    expect(lintFloor(r.doc.floor).filter((i) => i.id.startsWith('island'))).toEqual([]);
    // Pasted exactly on top of itself nothing is doubled.
    const same = pasteItems(d, copyItems(d, allItems(d.floor))!);
    expect(same.doc.floor.nodes).toHaveLength(3);
    expect(same.doc.floor.edges).toHaveLength(2);
  });

  it('stairs are linked to the originals only when asked', () => {
    let d = createStudioDoc();
    let n = addPathPoint(d, { x: 0, y: 0 }, null);
    n = addPathPoint(n.doc, { x: 10, y: 0 }, n.nodeId);
    d = syncShafts(addRoom(n.doc, rect(1, 1, 3, 3), details('ST', 'stairs', 'Stairs A')).doc);
    const clip = copyItems(d, allItems(d.floor))!;
    d = addFloor(d, 'B1');
    expect(linkableShafts(d, clip)).toEqual(['Stairs A']);
    const apart = syncShafts(pasteItems(d, clip).doc);
    expect(projectOf(apart).connections).toEqual([]);
    expect(listShafts(apart).map((s) => s.name)).toEqual(['Stairs A', 'Stairs A copy']);
    const linked = syncShafts(pasteItems(d, clip, { linkStairs: true, addToNumbers: 100 }).doc);
    expect(projectOf(linked).connections).toHaveLength(1);
    expect(listShafts(linked)[0].floors).toHaveLength(2);
    // On the floor that has it already it can't be the same staircase.
    expect(linkableShafts(switchFloor(d, 'B1-F1'), clip)).toEqual([]);
  });

  it('renumbers labels, and names and aliases that repeat them', () => {
    expect(renumberLabel('214', 100)).toBe('314');
    expect(renumberLabel('B-214A', 100)).toBe('B-314A');
    expect(renumberLabel('Lab 2', 100)).toBe('Lab 2');
    expect(renumberLabel('014', 100)).toBe('114');
    expect(renumberLabel('114', -200)).toBe('114');
    let d = small();
    d = { ...d, floor: { ...d.floor, rooms: d.floor.rooms.map((r) => ({ ...r, aliases: [`Room ${r.label}`, 'x1024'] })) } };
    const out = renumberRooms(d, selectAll(d, { kind: 'room' }), 100)!;
    expect(out.floor.rooms[1]).toMatchObject({ label: '202', name: 'Physics Lab 202', aliases: ['Room 202', 'x1024'] });
  });

  it('IDs handed out in bulk are the ones nextId gives', () => {
    const d = floor2();
    const m = idMaker(d);
    expect(m.next('room')).toBe(nextId(d, 'room').id);
    const second = nextId(m.apply(d), 'room').id;
    expect(m.next('room')).toBe(second);
  });

  it('copies 600 things quickly', { timeout: 20000 }, () => {
    let d = createStudioDoc();
    const rooms = Array.from({ length: 600 }, (_, i) => ({ id: `B1-F1-R${i + 1}`, label: `${1000 + i}`, type: 'classroom', polygon: rect((i % 30) * 5, Math.floor(i / 30) * 5, 4, 4), doorNodes: [], aliases: [], hidden: false }));
    d = { ...d, floor: { ...d.floor, rooms } };
    const all = allItems(d.floor);
    const run = () => {
      const t = performance.now();
      const r = pasteItems(d, copyItems(d, all)!, { move: { x: 200, y: 0 } });
      const snap = moveSnapper(r.doc, r.items);
      for (let i = 0; i < 60; i++) snap(i / 7, i / 9);
      alignItems(r.doc, r.items, 'left');
      expect(r.items).toHaveLength(600);
      return performance.now() - t;
    };
    // The best of three: a busy computer must not fail this, slow code still does.
    expect(Math.min(run(), run(), run())).toBeLessThan(1500);
  });
});

describe('bulk edit', () => {
  it('changes only the selected things and only their own fields', () => {
    const d = small();
    const items = allItems(d.floor);
    const out = bulkUpdate(d, items, { rooms: { type: 'office', hidden: true }, edges: { closed: true }, stickers: { heightM: 1.2, sizeMm: 100 }, decor: { fill: 'theme:ui.primary' }, nodes: { kind: 'junction' } });
    expect(out.floor.rooms.every((r) => r.type === 'office' && r.hidden)).toBe(true);
    expect(out.floor.edges.every((e) => e.closed && e.stepFree)).toBe(true);
    expect(out.floor.qrRecords[0]).toMatchObject({ heightM: 1.2, sizeMm: 100, bearing: 180 });
    expect(out.floor.nodes.filter((n) => n.kind === 'door')).toHaveLength(2);
    expect('fill' in bulkUpdate(out, items, { decor: { fill: undefined } }).floor.decor[0]).toBe(false);
    expect(shared(d.floor.rooms, (r) => r.type)).toBeUndefined();
    expect(shared(out.floor.rooms, (r) => r.type)).toBe('office');
  });

  it('sets the shared start of labels, never making two the same', () => {
    let d = small();
    const all = selectAll(d, { kind: 'room' });
    expect(commonPrefix(['A-101', 'A-102'])).toBe('A-');
    expect(commonPrefix(['Lobby'])).toBe('');
    d = setLabelPrefix(d, all, 'A-')!;
    expect(d.floor.rooms.map((r) => r.label)).toEqual(['A-101', 'A-102']);
    expect(setLabelPrefix(d, all, '')!.floor.rooms.map((r) => r.label)).toEqual(['101', '102']);
    expect(renumberRooms(d, all.slice(0, 1), 1)).toBeNull(); // A-101 + 1 would be a second A-102
  });
});

describe('floors and buildings', () => {
  it('reordering keeps IDs and heights; named staircases relink, hand-made links are caught and fixed', () => {
    // Three floors with stairs points in the same spot, linked by hand 1–2 and 2–3.
    let d = createStudioDoc();
    const stairs = (x: StudioDoc) => {
      const n = addPathPoint(x, { x: 1, y: 1 }, null);
      return { ...n.doc, floor: { ...n.doc.floor, nodes: n.doc.floor.nodes.map((m) => ({ ...m, kind: 'stairs' as const })) } };
    };
    d = stairs(d);
    d = stairs(addFloor(d, 'B1'));
    d = stairs(addFloor(d, 'B1'));
    const c = (a: number, b: number) => ({ id: `C00${a}`, kind: 'stairs' as const, from: { floorId: `B1-F${a}`, nodeId: `B1-F${a}-N001` }, to: { floorId: `B1-F${b}`, nodeId: `B1-F${b}-N001` }, stepFree: false, timeS: 30 });
    d = { ...d, project: { ...projectOf(d), connections: [c(1, 2), c(2, 3)] } };
    expect(lintLinks(d)).toEqual([]);
    const before = d;
    d = moveFloorTo(d, 'B1-F3', 1); // Floor 3 between 1 and 2
    expect(buildingFloors(d, 'B1').map((f) => [f.floor.id, f.elevationM])).toEqual([['B1-F1', 0], ['B1-F3', 3.5], ['B1-F2', 7]]);
    const issues = lintLinks(d);
    expect(issues.map((i) => i.id)).toEqual(['link-order-C001']);
    expect(issues[0].message).toContain('skips Floor 3');
    const fixed = fixIssue(d, issues[0].fix!);
    expect(lintLinks(fixed.doc)).toEqual([]);
    expect(projectOf(fixed.doc).connections.map((x) => [x.from.floorId, x.to.floorId, x.timeS])).toEqual([['B1-F2', 'B1-F3', 30], ['B1-F1', 'B1-F3', 30]]);
    expect(fixed.note).toContain('Linked Floor 1 – Floor 3');
    // Undo, step by step.
    let h = historyPush(historyPush(historyInit(before), d), fixed.doc);
    h = historyUndo(h);
    expect(lintLinks(h.present)).toHaveLength(1);
    expect(historyUndo(h).present).toBe(before);
    // No stairs in between: the link goes, and the note says where to draw them.
    const bare = onFloor(d, 'B1-F3', (x) => ({ ...x, floor: { ...x.floor, nodes: [] } }));
    expect(fixIssue(bare, issues[0].fix!).note).toContain('Floor 3 has no stairs');
    // Deleted point: caught and removed.
    const broken = lintLinks(bare).find((i) => i.id === 'link-broken-C002')!;
    expect(projectOf(fixIssue(bare, broken.fix!).doc).connections.map((x) => x.id)).toEqual(['C001']);
  });

  it('a staircase missing on a floor in between is drawn there by its fix', () => {
    let d = createStudioDoc();
    const path = (x: StudioDoc) => {
      const n = addPathPoint(x, { x: 0, y: 0 }, null);
      return addPathPoint(n.doc, { x: 10, y: 0 }, n.nodeId).doc;
    };
    d = addRoom(path(d), rect(1, 1, 3, 3), details('ST', 'stairs', 'Stairs A')).doc;
    d = addRoom(path(addFloor(d, 'B1')), rect(1, 1, 3, 3), details('ST', 'stairs', 'Stairs A')).doc;
    d = syncShafts(path(addFloor(d, 'B1')));
    expect(projectOf(d).connections).toHaveLength(1);
    d = syncShafts(reorderFloors(d, 'B1', ['B1-F1', 'B1-F3', 'B1-F2']));
    const out = exportMap(d);
    const gap = (out.ok ? out.warnings : []).find((i) => i.id.startsWith('shaft-gap'))!;
    const fixed = fixIssue(d, gap.fix!).doc;
    expect(projectOf(fixed).connections).toHaveLength(2);
  });

  it('inserts floors and works heights out', () => {
    let d = syncShafts(floor2());
    d = insertFloor(d, 'B1-F1', 'above');
    expect(d.floor.id).toBe('B1-F3');
    expect(buildingFloors(d, 'B1').map((f) => [f.floor.id, f.elevationM])).toEqual([['B1-F1', 0], ['B1-F3', 3.5], ['B1-F2', 7]]);
    d = insertFloor(d, 'B1-F1', 'below', 'Basement');
    expect(buildingFloors(d, 'B1')[0]).toMatchObject({ floorLabel: 'Basement', elevationM: -3.5 });
    d = autoElevations(d, 'B1', 4);
    expect(buildingFloors(d, 'B1').map((f) => f.elevationM)).toEqual([-4, 0, 4, 8]);
  });

  it('duplicates a floor with everything on it', () => {
    const d = groupItems(floor2(), [{ kind: 'room', id: 'B1-F2-R201' }, { kind: 'room', id: 'B1-F2-R202' }]);
    const r = duplicateFloor(d, 'B1-F2', { addToNumbers: 100, linkStairs: true, random: seeded() });
    expect(r.floorId).toBe('B1-F3');
    expect(r.doc.floorLabel).toBe('Floor 3');
    expect(r.plans).toEqual([{ from: 'B1-F2', to: 'B1-F3' }]);
    for (const k of ['rooms', 'nodes', 'edges', 'walls', 'landmarks', 'qrRecords', 'decor', 'exits'] as const) expect(r.doc.floor[k]).toHaveLength(d.floor[k].length);
    expect(r.doc.floor.rooms.some((x) => x.label === '314')).toBe(true);
    expect(arrangeOf(r.doc).groups[0].items).toHaveLength(2);
    expect(StudioDocSchema.parse(JSON.parse(JSON.stringify(r.doc)))).toEqual(JSON.parse(JSON.stringify(r.doc)));
    expect(exportMap(syncShafts(r.doc)).ok).toBe(true);
  });

  it('moves, deletes and duplicates between buildings', () => {
    const d = syncShafts(floor2());
    const moved = moveFloorToBuilding(d, 'B1-F2', 'B2');
    expect(moved.buildingName).toBe('Science Block');
    expect(buildingFloors(moved, 'B2').map((f) => f.floor.id)).toEqual(['B2-F1', 'B2-F2', 'B1-F2']);
    expect(lintLinks(moved).map((i) => i.id)).toContain('link-building-C-B1-STAIRS');
    const gone = removeFloor(d, 'B1-F2');
    expect(gone.floor.id).toBe('B1-F1');
    expect(projectFloors(gone).some((f) => f.floor.id === 'B1-F2')).toBe(false);
    const copy = duplicateBuilding(d, 'B2', { random: seeded() });
    expect(copy.doc.buildingName).toBe('Science Block copy');
    const b3 = buildingFloors(copy.doc, 'B3');
    expect(b3.map((f) => f.floorLabel)).toEqual(['Floor 1', 'Floor 2']);
    const inside = (b: string) => projectOf(copy.doc).connections.filter((c) => c.from.floorId.startsWith(b) && c.to.floorId.startsWith(b)).map((c) => c.kind).sort();
    expect(inside('B3-')).toEqual(inside('B2-'));
    expect(inside('B3-').length).toBeGreaterThan(0);
    expect(lintLinks(copy.doc)).toEqual([]);
    expect(reorderBuildings(copy.doc, ['B3', 'B1', 'B2']).project!.buildings.map((b) => b.id)).toEqual(['B3', 'B1', 'B2']);
    const less = removeBuilding(copy.doc, 'B3');
    expect(projectOf(less).buildings.map((b) => b.id)).toEqual(['B1', 'B2']);
    expect(removeBuilding(createStudioDoc(), 'B1').floor.id).toBe('B1-F1'); // never the last one
  });

  it('groups and locks travel with their floor, are never published, and old projects open unchanged', () => {
    let d = floor2();
    expect(StudioDocSchema.parse(JSON.parse(JSON.stringify(d)))).toEqual(JSON.parse(JSON.stringify(d)));
    const plain = d;
    d = groupItems(d, [{ kind: 'room', id: 'B1-F2-R201' }, { kind: 'room', id: 'B1-F2-R202' }]);
    d = switchFloor(d, 'B1-F1');
    expect(arrangeOf(d).groups).toEqual([]);
    d = onFloor(d, 'B1-F2', (x) => ({ ...x, floor: { ...x.floor, landmarks: [] } }));
    expect(arrangeOf(switchFloor(d, 'B1-F2')).groups).toHaveLength(1);
    const merged = mergeProjects(plain, switchFloor(d, 'B1-F2'), plain).doc;
    expect(arrangeOf(merged).groups).toHaveLength(1);
    expect(changedFloors(plain, groupItems(plain, allItems(plain.floor)))).toEqual([]);
    const out = exportMap(setLayer(switchFloor(d, 'B1-F2'), 'decor', 'hidden', true));
    expect(out.ok && JSON.stringify(out.files)).not.toMatch(/arrange|"layers"/);
  });
});

it('numbers copies of copies instead of piling up the word', () => {
  const twice = (doc: StudioDoc, label: string) => pasteItems(doc, copyItems(doc, [{ kind: 'room', id: doc.floor.rooms.find((r) => r.label === label)!.id }])!, { move: { x: 1, y: 1 } }).doc;
  const d = twice(twice(floor2(), '201'), '201 copy');
  expect(d.floor.rooms.map((r) => r.label).filter((l) => l.startsWith('201'))).toEqual(['201', '201 copy', '201 copy 2']);
});

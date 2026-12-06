import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { buildCampus, OUTDOOR_ID } from '../campus';
import { planJourney } from '../journey';
import { CampusManifestSchema, FloorSchema } from '../schema';
import { createStudioDoc, nextId, StudioDocSchema, type StudioDoc } from './doc';
import { exportMap, importMap, versionedFiles } from './exportMap';
import { addPathPoint, deleteNode } from './ops';
import {
  addBuilding,
  addConnection,
  addFloor,
  addStickerAt,
  allShortIds,
  autoLinkConnections,
  brokenConnections,
  deleteFloor,
  deleteSticker,
  ghostFloor,
  gpsControlPoints,
  linkCandidates,
  moveSticker,
  openOutdoor,
  placedBuildings,
  projectFloorName,
  projectFloors,
  projectOf,
  removeConnection,
  renameBuilding,
  setFloorDetails,
  setGpsPoint,
  setPlacement,
  switchFloor,
  updateConnection,
  updateSticker,
} from './project';

const sampleDoc = (): StudioDoc => {
  const r = importMap(JSON.parse(JSON.stringify([...sampleFloors.values()])), JSON.parse(JSON.stringify(sampleManifest)));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.doc;
};

describe('Studio project: buildings and floors', () => {
  it('a one-floor document is a one-building project', () => {
    const d = createStudioDoc({ buildingName: 'Main Block' });
    expect(projectOf(d).buildings).toEqual([{ id: 'B1', name: 'Main Block', placement: { offset: { x: 0, y: 0 }, rotationDeg: 0 } }]);
    expect(projectFloors(d).map((f) => f.floor.id)).toEqual(['B1-F1']);
  });

  it('adds floors above, switches between them and keeps each floor’s drawing', () => {
    let d = createStudioDoc();
    d = addPathPoint(d, { x: 1, y: 1 }, null).doc;
    d = addFloor(d, 'B1');
    expect(d.floor.id).toBe('B1-F2');
    expect(d.elevationM).toBe(3.5);
    expect(d.floor.nodes).toHaveLength(0);
    d = addPathPoint(d, { x: 5, y: 5 }, null).doc;
    expect(nextId(d, 'node').id).toBe('B1-F2-N002');
    d = switchFloor(d, 'B1-F1');
    expect(d.floor.nodes.map((n) => n.id)).toEqual(['B1-F1-N001']);
    expect(projectFloors(d).map((f) => `${f.floor.id}:${f.floorLabel}@${f.elevationM}`)).toEqual(['B1-F1:Floor 1@0', 'B1-F2:Floor 2@3.5']);
    expect(StudioDocSchema.safeParse(d).success).toBe(true);
  });

  it('adds a building beside the others and the outdoor layer', () => {
    let d = createStudioDoc({ buildingName: 'Main Block' });
    d = addPathPoint(d, { x: 30, y: 10 }, null).doc;
    d = addBuilding(d, 'Science Block');
    expect(d.floor.id).toBe('B2-F1');
    expect(d.buildingName).toBe('Science Block');
    expect(projectOf(d).buildings[1].placement.offset.x).toBeGreaterThan(30);
    d = openOutdoor(d);
    expect(d.floor.id).toBe(OUTDOOR_ID);
    expect(projectFloorName(d, OUTDOOR_ID)).toBe('Outside');
    expect(projectFloorName(d, 'B2-F1')).toBe('Science Block, Floor 1');
    d = renameBuilding(d, 'B2', 'Labs');
    expect(projectFloorName(d, 'B2-F1')).toBe('Labs, Floor 1');
  });

  it('renames floors, changes heights and deletes floors (with their links)', () => {
    let d = sampleDoc();
    d = setFloorDetails(d, 'B2-F2', { label: 'Upper floor', elevationM: 4.2 });
    expect(projectFloors(d).find((f) => f.floor.id === 'B2-F2')).toMatchObject({ floorLabel: 'Upper floor', elevationM: 4.2 });
    const links = projectOf(d).connections.length;
    d = deleteFloor(d, 'B2-F2');
    expect(projectFloors(d).some((f) => f.floor.id === 'B2-F2')).toBe(false);
    expect(projectOf(d).connections.length).toBe(links - 2); // its stairs and lift
    expect(deleteFloor(d, d.floor.id)).toBe(d); // the open floor can't be deleted
  });

  it('onion skin shows the floor below (or above, on the lowest floor)', () => {
    let d = sampleDoc();
    expect(d.floor.id).toBe('B1-F1');
    expect(ghostFloor(d)?.floor.id).toBe('B1-F2');
    d = switchFloor(d, 'B1-F2');
    expect(ghostFloor(d)?.floor.id).toBe('B1-F1');
    expect(ghostFloor(switchFloor(d, OUTDOOR_ID))).toBeNull();
  });

  it('places buildings on the site', () => {
    let d = sampleDoc();
    const b2 = placedBuildings(d).find((b) => b.id === 'B2')!;
    expect(b2.placement.rotationDeg).toBe(30);
    expect(b2.outline.length).toBe(4);
    expect(b2.entrances.length).toBeGreaterThan(0);
    d = setPlacement(d, 'B2', { offset: { x: 100, y: 0 }, rotationDeg: 0 });
    expect(placedBuildings(d).find((b) => b.id === 'B2')!.outline.every((q) => q.x >= 99)).toBe(true);
  });
});

describe('Studio project: links between floors', () => {
  it('links stairs and lifts automatically, and entrances to the outdoor layer', () => {
    const plain = (d: StudioDoc): StudioDoc => ({ ...d, project: { ...projectOf(d), connections: [] } });
    const d = plain(sampleDoc());
    const { doc, added } = autoLinkConnections(d);
    expect(added).toBe(sampleManifest.connections.length);
    const pairs = (c: { from: { nodeId: string }; to: { nodeId: string } }) => [c.from.nodeId, c.to.nodeId].sort().join('~');
    expect(projectOf(doc).connections.map(pairs).sort()).toEqual(sampleManifest.connections.map(pairs).sort());
    expect(autoLinkConnections(doc).added).toBe(0); // no duplicates
  });

  it('adds, edits and removes a link; finds broken ones and candidates', () => {
    let d = sampleDoc();
    const stairs = d.floor.nodes.find((n) => n.kind === 'stairs')!;
    const cands = linkCandidates(d, stairs.id);
    expect(cands[0]).toMatchObject({ floorId: 'B1-F2' });
    expect(cands.every((c) => c.floorId.startsWith('B1-'))).toBe(true);
    const c = projectOf(d).connections[0];
    d = updateConnection(d, c.id, { timeS: 40 });
    expect(projectOf(d).connections[0].timeS).toBe(40);
    d = updateConnection(d, c.id, { timeS: undefined });
    expect('timeS' in projectOf(d).connections[0]).toBe(false);
    d = removeConnection(d, c.id);
    expect(projectOf(d).connections.length).toBe(sampleManifest.connections.length - 1);
    d = addConnection(d, { kind: c.kind, from: c.from, to: c.to, stepFree: c.stepFree });
    d = addConnection(d, { kind: c.kind, from: c.to, to: c.from, stepFree: c.stepFree }); // same link reversed: ignored
    expect(projectOf(d).connections.length).toBe(sampleManifest.connections.length);
    const linked = projectOf(d).connections.find((x) => x.from.floorId === d.floor.id || x.to.floorId === d.floor.id)!;
    const mine = linked.from.floorId === d.floor.id ? linked.from.nodeId : linked.to.nodeId;
    d = deleteNode(d, mine);
    expect(brokenConnections(d).map((x) => x.id)).toContain(linked.id);
  });
});

describe('Studio project: GPS and stickers', () => {
  it('needs all three GPS points', () => {
    let d = createStudioDoc();
    d = setGpsPoint(d, 0, { map: { x: 0, y: 0 }, lat: 12.97, lng: 77.59 });
    d = setGpsPoint(d, 1, { map: { x: 100, y: 0 }, lat: 12.97, lng: 77.5909 });
    expect(gpsControlPoints(d)).toBeNull();
    d = setGpsPoint(d, 2, { map: { x: 0, y: 100 }, lat: 12.9709, lng: 77.59 });
    expect(gpsControlPoints(d)).toHaveLength(3);
  });

  it('puts a sticker on a wall facing the corridor, unique across the campus, and moves it keeping its code', () => {
    let d = sampleDoc();
    const existing = allShortIds(d);
    expect(existing.has('m1en') && existing.has('g8te')).toBe(true);
    const r = addStickerAt(d, { x: 9, y: 6.2 }, { heightM: 1.5, sizeMm: 100 });
    if ('error' in r) throw new Error(r.error);
    expect(existing.has(r.shortId)).toBe(false);
    d = r.doc;
    const q = d.floor.qrRecords.find((x) => x.shortId === r.shortId)!;
    expect(q).toMatchObject({ heightM: 1.5, sizeMm: 100, bearing: 180 }); // on room 102's wall, facing the corridor below
    expect(d.floor.nodes.some((n) => n.id === q.nodeId)).toBe(true);
    d = updateSticker(d, r.shortId, { label: 'By the stairs' });
    d = moveSticker(d, r.shortId, { x: 8, y: 3.8 }); // room 101's wall, facing up
    expect(d.floor.qrRecords.find((x) => x.shortId === r.shortId)?.bearing).toBe(0);
    expect(d.floor.qrRecords.find((x) => x.shortId === r.shortId)?.label).toBe('By the stairs');
    d = deleteSticker(d, r.shortId);
    expect(allShortIds(d).has(r.shortId)).toBe(false);
  });

  it('outdoors a sticker goes on a post by the nearest path', () => {
    const d = switchFloor(sampleDoc(), OUTDOOR_ID);
    const n = d.floor.nodes.find((x) => x.kind !== 'door')!;
    const r = addStickerAt(d, { x: n.x + 2, y: n.y });
    if ('error' in r) throw new Error(r.error);
    const q = r.doc.floor.qrRecords.find((x) => x.shortId === r.shortId)!;
    expect(q.nodeId).toBe(n.id);
  });
});

describe('Studio project: export and import of a whole campus', () => {
  it('round-trips the sample campus and the export routes across buildings', () => {
    const d = sampleDoc();
    const out = exportMap(d, 7);
    if (!out.ok) throw new Error(out.errors.join('\n'));
    const { campus, floors } = out.files;
    expect(CampusManifestSchema.safeParse(campus).success).toBe(true);
    expect(floors.map((f) => f.file).sort()).toEqual(['B1-F1.json', 'B1-F2.json', 'B2-F1.json', 'B2-F2.json', 'outdoor.json']);
    expect(campus.outdoor).toEqual({ file: 'outdoor.json' });
    expect(campus.connections).toHaveLength(sampleManifest.connections.length);
    expect(campus.gps?.controlPoints).toHaveLength(3);
    expect(campus.buildings.map((b) => [b.id, b.placement.rotationDeg, b.floors.map((f) => f.elevationM)])).toEqual(
      sampleManifest.buildings.map((b) => [b.id, b.placement.rotationDeg, b.floors.map((f) => f.elevationM)]),
    );
    const built = buildCampus(campus, new Map(floors.map((f) => [f.floor.id, FloorSchema.parse(f.floor)])));
    const j = planJourney(built, 'B1-F1|' + built.floors.get('B1-F1')!.nodes.find((n) => n.kind === 'entrance')!.id, 'B2-F2|' + built.floors.get('B2-F2')!.rooms.find((r) => r.id === 'B2-F2-R201')!.doorNodes[0]);
    expect(j).not.toBeNull();
    expect(j!.steps.filter((s) => s.change)).toHaveLength(3);

    const back = importMap(JSON.parse(JSON.stringify(floors.map((f) => f.floor))), JSON.parse(JSON.stringify(campus)));
    if (!back.ok) throw new Error(back.errors.join('\n'));
    expect(projectFloors(back.doc).map((f) => f.floor)).toEqual(projectFloors(d).map((f) => f.floor));
  });

  it('names versioned files and leaves empty floors and broken links out', () => {
    let d = sampleDoc();
    d = addFloor(d, 'B1'); // empty, open
    d = switchFloor(d, 'B1-F1');
    const out = exportMap(d);
    if (!out.ok) throw new Error(out.errors.join('\n'));
    expect(out.files.floors.some((f) => f.floor.id === 'B1-F3')).toBe(false);
    const v = versionedFiles(out.files, 3);
    expect(v.files.map((f) => f.name)).toContain('B2-F2.v3.json');
    expect(v.files.at(-1)!.name).toBe('campus.json'); // written last
    expect(v.campus.buildings[0].floors[0].file).toBe('B1-F1.v3.json');
    expect(v.campus.outdoor?.file).toBe('outdoor.v3.json');
  });

  it('names the floor when another floor blocks the export', () => {
    let d = sampleDoc();
    d = switchFloor(d, 'B2-F2');
    d = { ...d, floor: { ...d.floor, rooms: d.floor.rooms.map((r) => ({ ...r, doorNodes: ['nope'] })) } };
    d = switchFloor(d, 'B1-F1');
    const out = exportMap(d);
    expect(out.ok).toBe(false);
    if (!out.ok) expect(out.errors.some((e) => e.startsWith('Science Block, Floor 2:'))).toBe(true);
  });
});

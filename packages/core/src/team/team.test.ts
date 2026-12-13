import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { decorCenter } from '../decor';
import { defaultTheme } from '../theme';
import { StudioDocSchema, createStudioDoc, type StudioDoc } from '../editor/doc';
import { addDecor, moveDecor } from '../editor/decorOps';
import { exportMap, importMap } from '../editor/exportMap';
import { acceptDoor, addLandmark, addPathPoint, addRoom, calibrate, deleteRoom, moveNode, suggestDoors, updateRoomDetails } from '../editor/ops';
import { addFloor, addStickerAt, allShortIds, deleteFloor, projectFloors, projectOf, renameBuilding, setFloorDetails, setPlacement, switchFloor } from '../editor/project';
import { syncShafts } from '../editor/shafts';
import { buildPublication } from '../cloud/publish';
import type { CampusManifest, Floor } from '../schema';
import {
  activityText,
  campusChanged,
  campusSlug,
  changedFloors,
  createPracticeDoc,
  diffCampus,
  diffFloor,
  floorGuide,
  isCampusSlug,
  isPractice,
  mergeProjects,
  nextGuideStep,
  PRACTICE_PLAN,
  practicePlanSvg,
  practiceTasks,
  renewStickers,
  restoreFloor,
  sameProject,
  splitCampusPath,
  viewOfProject,
  viewOfPublished,
  withSavedFloors,
} from './index';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const sampleDoc = (): StudioDoc => {
  const r = importMap(copy([...sampleFloors.values()]), copy(sampleManifest));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return syncShafts(r.doc);
};
const on = (doc: StudioDoc, floorId: string, fn: (d: StudioDoc) => StudioDoc) => fn(switchFloor(doc, floorId));
const floorOf = (doc: StudioDoc, id: string) => projectFloors(doc).find((f) => f.floor.id === id)!;
const rename = (doc: StudioDoc, floorId: string, name: string) =>
  on(doc, floorId, (d) => {
    const r = d.floor.rooms.find((x) => x.type !== 'stairs' && x.type !== 'elevator')!;
    return updateRoomDetails(d, r.id, { label: r.label, name, type: r.type, aliases: r.aliases, hidden: r.hidden });
  });
const named = (doc: StudioDoc, floorId: string, name: string) => floorOf(doc, floorId).floor.rooms.some((r) => r.name === name);

describe('which floors changed', () => {
  it('finds only the floors an edit touched', () => {
    const d = sampleDoc();
    expect(changedFloors(d, d)).toEqual([]);
    expect(changedFloors(d, copy(d))).toEqual([]);
    expect(changedFloors(d, switchFloor(d, 'B2-F2'))).toEqual([]); // looking at a floor is not a change
    expect(changedFloors(d, rename(d, 'B1-F2', 'X'))).toEqual(['B1-F2']);
    expect(changedFloors(d, setFloorDetails(d, 'B2-F1', { label: 'Ground' }))).toEqual(['B2-F1']);
    const more = addFloor(d, 'B1');
    expect(changedFloors(d, more)).toEqual([more.floor.id]);
    expect(changedFloors(more, deleteFloor(switchFloor(more, 'B1-F1'), more.floor.id))).toEqual([more.floor.id]);
  });

  it('tells campus settings from floors', () => {
    const d = sampleDoc();
    const moved = setPlacement(d, 'B2', { offset: { x: 1, y: 2 }, rotationDeg: 0 });
    expect([changedFloors(d, moved), campusChanged(d, moved), sameProject(d, moved)]).toEqual([[], true, false]);
    expect(campusChanged(d, rename(d, 'B1-F2', 'X'))).toBe(false);
    expect(sameProject(d, switchFloor(copy(d), 'B1-F2'))).toBe(true);
  });

  it('puts one floor back', () => {
    const d = sampleDoc();
    const edited = rename(rename(d, 'B1-F2', 'Mine'), 'B2-F2', 'Keep');
    const back = restoreFloor(edited, 'B1-F2', d);
    expect(changedFloors(d, back)).toEqual(['B2-F2']);
    expect(back.floor.id).toBe(edited.floor.id);
    const more = addFloor(d, 'B1');
    expect(changedFloors(d, restoreFloor(more, more.floor.id, d))).toEqual([]); // a new floor goes away again
    const gone = deleteFloor(switchFloor(d, 'B1-F1'), 'B2-F2');
    expect(sameProject(d, { ...restoreFloor(gone, 'B2-F2', d), project: { ...projectOf(restoreFloor(gone, 'B2-F2', d)), connections: projectOf(d).connections } })).toBe(true);
    const one = createStudioDoc();
    expect(restoreFloor(one, one.floor.id, { ...one, floor: { ...one.floor, id: 'B9-F1' } })).toBe(one); // never a project without floors
  });
});

describe('putting two people’s work together', () => {
  const base = sampleDoc();

  it('takes each floor from the person who changed it', () => {
    const r = mergeProjects(base, rename(base, 'B1-F2', 'Mine'), rename(base, 'B2-F2', 'Theirs'));
    expect(r.conflicts).toEqual([]);
    expect(r.fromThem).toEqual([{ id: 'B2-F2', label: 'Science Block, Floor 2' }]);
    expect([named(r.doc, 'B1-F2', 'Mine'), named(r.doc, 'B2-F2', 'Theirs')]).toEqual([true, true]);
    expect(changedFloors(base, r.doc).sort()).toEqual(['B1-F2', 'B2-F2']);
    expect(r.doc.floor.id).toBe('B1-F2'); // still looking at my floor
    expect(StudioDocSchema.safeParse(r.doc).success).toBe(true);
  });

  it('asks about a floor both changed, and does what was chosen', () => {
    const [mine, theirs] = [rename(base, 'B1-F2', 'Mine'), rename(base, 'B1-F2', 'Theirs')];
    const r = mergeProjects(base, mine, theirs);
    expect(r.conflicts).toEqual([{ part: 'B1-F2', label: 'Main Block, Floor 2' }]);
    expect(named(r.doc, 'B1-F2', 'Mine')).toBe(true);
    const t = mergeProjects(base, mine, theirs, { 'B1-F2': 'theirs' });
    expect([t.conflicts, named(t.doc, 'B1-F2', 'Theirs'), named(t.doc, 'B1-F2', 'Mine')]).toEqual([[], true, false]);
    expect(mergeProjects(base, mine, copy(mine)).conflicts).toEqual([]); // the same change twice is fine
  });

  it('adds and removes floors, and drops links to floors that are gone', () => {
    const theirs = addFloor(base, 'B2');
    const mine = deleteFloor(switchFloor(base, 'B1-F1'), 'B2-F2');
    const r = mergeProjects(base, mine, theirs);
    const ids = projectFloors(r.doc).map((f) => f.floor.id);
    expect(ids).toContain(theirs.floor.id);
    expect(ids).not.toContain('B2-F2');
    expect(projectOf(r.doc).connections.some((c) => c.from.floorId === 'B2-F2' || c.to.floorId === 'B2-F2')).toBe(false);
    expect(mergeProjects(base, mine, rename(base, 'B2-F2', 'X')).conflicts.map((c) => c.part)).toEqual(['B2-F2']); // deleted here, edited there
  });

  it('merges campus settings one by one; two different looks are a question', () => {
    const mine = { ...setPlacement(base, 'B2', { offset: { x: 5, y: 5 }, rotationDeg: 0 }), campusName: 'My name' };
    const theirs = renameBuilding(base, 'B1', 'Old Block');
    const r = mergeProjects(base, mine, theirs);
    expect(r.doc.campusName).toBe('My name');
    expect(projectOf(r.doc).buildings.map((b) => [b.id, b.name, b.placement.offset.x])).toEqual([['B1', 'Old Block', projectOf(base).buildings[0].placement.offset.x], ['B2', 'Science Block', 5]]);
    const look = (width: number) => ({ ...base, theme: { ...defaultTheme, route: { ...defaultTheme.route, widthPx: width } } });
    expect(mergeProjects(base, base, look(20)).doc.theme?.route.widthPx).toBe(20);
    const both = mergeProjects(base, look(10), look(20));
    expect(both.conflicts.map((c) => c.part)).toEqual(['look']);
    expect(mergeProjects(base, look(10), look(20), { look: 'theirs' }).doc.theme?.route.widthPx).toBe(20);
    expect(mergeProjects(base, look(10), look(20), { look: 'mine' }).doc.theme?.route.widthPx).toBe(10);
  });

  it('sends floors I did not touch back exactly as the server has them', () => {
    const raw = copy(base) as unknown as { project: { floors: Array<{ floor: Record<string, unknown> }> } };
    for (const f of raw.project.floors) delete f.floor.decor; // saved by an older Studio
    const mine = rename(base, projectOf(base).floors[0].floor.id, 'Mine');
    const sent = withSavedFloors(mine, base, raw) as StudioDoc;
    const untouched = projectOf(sent).floors.filter((f) => f.floor.id !== mine.floor.id && f.floor.id !== base.floor.id);
    expect(untouched.length).toBeGreaterThan(0);
    for (const f of untouched) expect(f.floor).not.toHaveProperty('decor');
    expect(sent.floor).toEqual(mine.floor);
    expect(withSavedFloors(mine, base, null)).toBe(mine);
  });

  it('gives new codes only to stickers another campus has', () => {
    const ids = [...allShortIds(base)];
    const r = renewStickers(base, [ids[0], 'zzzz']);
    const after = [...allShortIds(r)];
    expect(after).not.toContain(ids[0]);
    expect(after.filter((x) => ids.includes(x)).length).toBe(ids.length - 1);
    expect(new Set(after).size).toBe(ids.length);
  });
});

describe('what a reviewer sees', () => {
  const base = sampleDoc();
  const published = (doc: StudioDoc) => {
    const r = exportMap(doc);
    if (!r.ok) throw new Error('did not export');
    const { manifest, files } = buildPublication({ exported: r.files, version: 1, campusId: 'city' });
    const json = (name: string) => files.find((f) => f.name === name)!.json;
    const floors = files.filter((f) => /^(B\d|outdoor)/.test(f.name)).map((f) => f.json as Floor);
    return viewOfPublished(json('campus.json') as CampusManifest, floors, manifest.themeFile ? json(manifest.themeFile) : undefined);
  };

  it('an unchanged project has no differences from what is published', () => {
    const d = diffCampus(published(base), viewOfProject(base));
    expect([d.campus, d.floors.flatMap((f) => f.items), d.total]).toEqual([[], [], 0]);
    expect(d.floors.every((f) => f.change === 'same')).toBe(true);
  });

  it('shows rooms, doors, paths, landmarks, stickers and decoration, added, changed and removed', () => {
    let d = switchFloor(base, 'B1-F1');
    const room = d.floor.rooms.find((r) => r.doorNodes.length && r.type !== 'stairs' && r.type !== 'elevator')!;
    d = updateRoomDetails(d, room.id, { label: room.label, name: 'New Lab', type: 'lab', aliases: room.aliases, hidden: room.hidden });
    const node = d.floor.nodes.find((n) => n.kind === 'corridor')!;
    d = moveNode(d, node.id, { x: node.x + 0.4, y: node.y });
    const l = addLandmark(d, node, 'Big clock');
    if ('error' in l) throw new Error(l.error);
    d = l.doc;
    const block = addDecor(d, { kind: 'circle', center: { x: 2, y: 2 }, radiusM: 1 }, 'lawn');
    d = block.doc;
    const items = diffFloor(floorOf(base, 'B1-F1').floor, d.floor);
    const find = (kind: string, change: string) => items.filter((i) => i.kind === kind && i.change === change);
    expect(find('room', 'changed')[0]).toMatchObject({ key: `room:${room.id}`, details: expect.arrayContaining([expect.stringContaining('→ New Lab')]) });
    expect(find('path', 'changed').length).toBeGreaterThan(0);
    expect(find('path', 'changed')[0].details).toEqual(['moved']);
    expect(find('landmark', 'added').map((i) => i.label)).toEqual(['Big clock']);
    expect(find('decor', 'added')[0]).toMatchObject({ label: 'Lawn', at: { x: 2, y: 2 }, after: { type: 'area' } });
    // backwards = removed
    expect(diffFloor(d.floor, floorOf(base, 'B1-F1').floor).filter((i) => i.change === 'removed').map((i) => i.kind).sort()).toEqual(['decor', 'landmark']);
    const moved = moveDecor(d, block.decorId, 1, 0);
    expect(diffFloor(d.floor, moved.floor)).toEqual([expect.objectContaining({ kind: 'decor', change: 'changed', details: ['moved or reshaped'], at: decorCenter(moved.floor.decor.find((x) => x.id === block.decorId)!.shape) })]);
    const gone = deleteRoom(d, room.id);
    expect(diffFloor(d.floor, gone.floor).filter((i) => i.change === 'removed').map((i) => i.kind)).toEqual(expect.arrayContaining(['room', 'door']));
  });

  it('shows a moved or removed sticker', () => {
    const f = [...sampleFloors.values()].find((x) => x.qrRecords.length)!;
    const q = f.qrRecords[0];
    const moved = { ...f, qrRecords: f.qrRecords.map((x) => (x === q ? { ...x, x: x.x + 1 } : x)) };
    expect(diffFloor(f, moved).map((i) => [i.kind, i.change, i.label, i.details])).toEqual([['sticker', 'changed', `Sticker ${q.shortId}`, ['moved']]]);
    expect(diffFloor(f, { ...f, qrRecords: f.qrRecords.slice(1) }).map((i) => i.change)).toEqual(['removed']);
  });

  it('lists campus-wide changes in words, changed floors first', () => {
    let d = setPlacement(base, 'B2', { offset: { x: 1, y: 1 }, rotationDeg: 0 });
    d = renameBuilding(d, 'B1', 'Old Block');
    d = rename(d, 'B2-F2', 'X');
    d = { ...d, theme: { ...(d.theme ?? defaultTheme), route: { ...defaultTheme.route, widthPx: 33 } } };
    d = { ...d, project: { ...projectOf(d), connections: projectOf(d).connections.slice(1) } };
    const r = diffCampus(viewOfProject(base), viewOfProject(d));
    expect(r.campus).toEqual(expect.arrayContaining(['Building renamed: Main Block → Old Block', 'Science Block moved or turned on the site', 'The look changed: route', expect.stringMatching(/^Link removed: .* ↔ /)]));
    expect(r.floors[0]).toMatchObject({ floorId: 'B2-F2', change: 'changed' });
    expect(r.total).toBe(r.campus.length + 1);
  });

  it('a first version and a new floor are all new', () => {
    const r = diffCampus(null, viewOfProject(base));
    expect(r.floors.every((f) => f.change === 'added' && f.items.every((i) => i.change === 'added'))).toBe(true);
    expect(viewOfProject(addFloor(base, 'B1')).floors.length).toBe(projectFloors(base).length); // empty floors aren't shown
  });
});

describe('the change history in words', () => {
  it.each([
    ['save', { version: 12, floors: [{ id: 'B1-F2', label: 'Floor 2', change: 'changed' }], campus: true }, 'changed Floor 2, changed campus settings (version 12)'],
    ['save', { version: 2, floors: [1, 2, 3, 4, 5].map((i) => ({ id: `f${i}`, label: `F${i}`, change: 'added' })) }, 'added F1, F2, F3 and 2 more (version 2)'],
    ['submit', { version: 3, note: 'New wing' }, 'sent version 3 for review: “New wing”'],
    ['role', { email: 'a@x.y', role: 'publisher' }, 'made a@x.y publisher'],
    ['something_new', {}, 'something new'],
  ])('%s', (kind, details, text) => expect(activityText({ kind, details })).toBe(text));
});

describe('the practice floor', () => {
  it('each task is done by doing what it says, one after the other', () => {
    let d = createPracticeDoc();
    const done = (routeTested = false) => practiceTasks(d, { routeTested }).filter((t) => t.done).map((t) => t.id);
    const show = (id: string) => practiceTasks(d).find((t) => t.id === id)!.show!;
    expect(isPractice(d)).toBe(true);
    expect(StudioDocSchema.safeParse(d).success).toBe(true);
    expect(done()).toEqual([]);
    const length = () => Math.hypot(show('calibrate')[1].x - show('calibrate')[0].x, show('calibrate')[1].y - show('calibrate')[0].y);
    d = calibrate(d, length(), 100, PRACTICE_PLAN); // typed the wrong number
    expect(done()).toEqual([]);
    expect(practiceTasks(d)[0].how).toMatch(/^Almost/);
    d = calibrate(d, length(), 10, PRACTICE_PLAN);
    expect(length()).toBeCloseTo(10);
    expect(done()).toEqual(['calibrate']);
    for (const label of ['101', '102']) d = addRoom(d, show(`room-${label}`).slice(0, 4), { label, type: 'classroom', aliases: [], hidden: false }).doc;
    expect(done()).toEqual(['calibrate', 'room-101', 'room-102']);
    const [from, to] = show('path');
    const a = addPathPoint(d, from, null);
    d = addPathPoint(a.doc, to, a.nodeId).doc;
    for (const r of d.floor.rooms) d = acceptDoor(d, suggestDoors(d, r.id)[0]).doc;
    expect(done()).toEqual(['calibrate', 'room-101', 'room-102', 'path', 'doors', 'check']);
    const s = addStickerAt(d, show('room-101')[2]);
    if ('error' in s) throw new Error(s.error);
    d = s.doc;
    expect(done(true)).toEqual(practiceTasks(d).map((t) => t.id));
    const guide = floorGuide(d);
    expect(nextGuideStep(guide)?.id).toBe('publish');
    expect(nextGuideStep(floorGuide(d, { published: true }))).toBeNull();
  });

  it('draws a plan with the rooms and the 10 m line', () => {
    const svg = practicePlanSvg();
    for (const t of ['>101<', '>105<', '>10 m<']) expect(svg).toContain(t);
  });
});

describe('the guided checklist', () => {
  it('starts with the plan and says what is missing', () => {
    const empty = createStudioDoc();
    expect(nextGuideStep(floorGuide(empty))?.id).toBe('plan');
    const d = addRoom(empty, [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }], { label: '1', type: 'office', aliases: [], hidden: false }).doc;
    const steps = floorGuide(d);
    expect(nextGuideStep(steps)?.id).toBe('paths');
    expect(steps.find((s) => s.id === 'doors')?.progress).toBe('1 room without a door');
    expect(steps.find((s) => s.id === 'stairs')?.optional).toBe(true); // only one floor
  });
  it('a finished floor of the sample needs only publishing', () => {
    expect(nextGuideStep(floorGuide(switchFloor(sampleDoc(), 'B1-F1')))?.id).toBe('publish');
  });
});

describe('campus addresses', () => {
  it('makes a slug from a name', () => {
    expect(campusSlug('St. Mary’s College, Mysuru')).toBe('st-marys-college-mysuru');
    expect(campusSlug('École Supérieure')).toBe('ecole-superieure');
    expect(campusSlug('x'.repeat(62) + ' college')).toHaveLength(62);
    expect(isCampusSlug(campusSlug('A'))).toBe(false);
    expect(isCampusSlug('Bad_Slug')).toBe(false);
  });
  it('splits links', () => {
    expect(splitCampusPath('/c/city-college/q/a3f9')).toEqual({ campus: 'city-college', rest: '/q/a3f9' });
    expect(splitCampusPath('/c/City-College')).toEqual({ campus: 'city-college', rest: '/' });
    expect(splitCampusPath('/q/a3f9')).toEqual({ campus: null, rest: '/q/a3f9' });
    expect(splitCampusPath('/c/../q/x')).toEqual({ campus: null, rest: '/c/../q/x' });
  });
});

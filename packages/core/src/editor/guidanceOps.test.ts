// Guidance settings in the Studio: switches on the project, readiness for what a switch turns on, export
// into campus.json (and back), merging with someone else's copy, and "campus settings changed".
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { CampusManifestSchema } from '../schema';
import type { StudioDoc } from './doc';
import { exportMap, importMap } from './exportMap';
import { docGuidance, docReadiness, readinessAfter, setDocGuidance } from './guidanceOps';
import { campusChanged, mergeProjects } from '../team/parts';
import { guidanceForFloor } from '../guidance/settings';

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const sampleDoc = (withGuidance = true): StudioDoc => {
  const m = copy(sampleManifest) as Record<string, unknown>;
  if (!withGuidance) delete m.guidance;
  const r = importMap(copy([...sampleFloors.values()]), m);
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.doc;
};

describe('guidance settings in the Studio', () => {
  it('a campus without settings starts with both off; switches go into the project', () => {
    const doc = sampleDoc(false);
    expect(docGuidance(doc)).toBeUndefined();
    const on = setDocGuidance(doc, { kind: 'floor', id: 'B2-F1' }, 'camera', 'on');
    expect(docGuidance(on)).toEqual({ ar: false, camera: false, buildings: {}, floors: { 'B2-F1': { camera: true } } });
    expect(campusChanged(doc, on)).toBe(true);
  });

  it('the readiness check lists what a switch turns on (warnings, never a block)', () => {
    const doc = sampleDoc(false);
    expect(docReadiness(doc, 'camera')).toEqual([]); // nothing on yet
    const issues = readinessAfter(doc, { kind: 'campus' }, 'camera', 'on');
    // Floors drawn without walls, the Admissions sticker drawn 2 m from any wall, the outdoor layer has stickers.
    expect(issues.filter((i) => i.kind === 'no-walls').map((i) => i.floorId).sort()).toEqual(['B1-F1', 'B2-F1', 'B2-F2']);
    expect(issues.some((i) => i.id === 'p4x8:sticker-position')).toBe(true);
    expect(issues.find((i) => i.kind === 'no-walls')!.message).toMatch(/Main Block · Floor 1|Science Block/);
    // Turning on a floor that is fine adds nothing new.
    const campusOn = setDocGuidance(doc, { kind: 'campus' }, 'camera', 'on');
    expect(readinessAfter(campusOn, { kind: 'floor', id: 'B1-F2' }, 'camera', 'on')).toEqual([]);
  });

  it('published in campus.json, read back on import; older maps import with none', () => {
    const doc = setDocGuidance(setDocGuidance(sampleDoc(false), { kind: 'campus' }, 'camera', 'on'), { kind: 'floor', id: 'B2-F2' }, 'camera', 'off');
    const out = exportMap(doc);
    if (!out.ok) throw new Error(out.errors.join('\n'));
    const m = CampusManifestSchema.parse(out.files.campus);
    expect(guidanceForFloor(m, 'B2-F1').camera).toBe(true);
    expect(guidanceForFloor(m, 'B2-F2').camera).toBe(false);
    expect(guidanceForFloor(m, 'B1-F1').ar).toBe(false);
    const back = importMap(copy(out.files.floors.map((f) => f.floor)), copy(out.files.campus));
    expect(back.ok && docGuidance(back.doc)).toEqual(docGuidance(doc));
    const plain = exportMap(sampleDoc(false));
    expect(plain.ok && 'guidance' in plain.files.campus).toBe(false);
  });

  it('an override for a floor that no longer exists is left out of campus.json', () => {
    const doc = setDocGuidance(sampleDoc(), { kind: 'floor', id: 'B9-F9' }, 'ar', 'on');
    const out = exportMap(doc);
    expect(out.ok && Object.keys(out.files.campus.guidance!.floors)).toEqual(['B2-F2']);
  });

  it('merging: a publisher’s change to the settings comes through; mine wins only when theirs did not change', () => {
    const base = sampleDoc();
    const theirs = setDocGuidance(base, { kind: 'campus' }, 'ar', 'off');
    const mine = { ...base, campusName: 'Renamed' };
    const r = mergeProjects(base, mine, theirs);
    expect(r.conflicts).toEqual([]);
    expect(docGuidance(r.doc)!.ar).toBe(false);
    expect(r.doc.campusName).toBe('Renamed');
    const mineChanged = setDocGuidance(base, { kind: 'floor', id: 'B1-F1' }, 'camera', 'off');
    expect(docGuidance(mergeProjects(base, mineChanged, copy(base)).doc)!.floors['B1-F1']).toEqual({ camera: false });
    // Both changed it: the saved copy wins (the database lets only publishers change it).
    expect(docGuidance(mergeProjects(base, mineChanged, theirs).doc)).toEqual(docGuidance(theirs));
  });
});

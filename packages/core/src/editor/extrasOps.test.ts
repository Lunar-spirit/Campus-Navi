import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { buildCampus, nodeKey } from '../campus';
import { planJourney } from '../journey';
import { StudioDocSchema, type StudioDoc } from './doc';
import { exportMap, importMap } from './exportMap';
import { switchFloor } from './project';
import { mergeProjects } from '../team/parts';
import {
  addClosure,
  addEvent,
  addExit,
  addTour,
  addTourStop,
  closedEdgesHere,
  deleteExit,
  draftExtrasIssues,
  extrasOf,
  isoToLocalInput,
  localInputToIso,
  moveTourStop,
  removeTour,
  setExam,
  setExtras,
  toggleClosureEdge,
  updateClosure,
  updateEvent,
  updateExit,
} from './extrasOps';

const sampleDoc = (): StudioDoc => {
  const r = importMap(JSON.parse(JSON.stringify([...sampleFloors.values()])), JSON.parse(JSON.stringify(sampleManifest)));
  if (!r.ok) throw new Error(r.errors.join('\n'));
  return r.doc;
};

describe('extras in the Studio', () => {
  it('reads the sample campus’s extras back from campus.json', () => {
    const x = extrasOf(sampleDoc());
    expect(x.tours.map((t) => t.id)).toEqual(['campus-tour', 'fest-tour']);
    expect(x.language).toBe('kn-IN');
    expect(x.exitsSignOff?.by).toBeTruthy();
  });

  it('draws a closure on the floor being edited and publishes it; a closure with nothing picked is left out', () => {
    let doc = switchFloor(sampleDoc(), 'B2-F1');
    const edge = doc.floor.edges[0].id;
    const a = addClosure(doc, { reason: 'Floor cleaning', until: '2030-01-01T00:00:00.000Z' });
    const empty = addClosure(a.doc, { until: '2030-01-01T00:00:00.000Z' });
    doc = toggleClosureEdge(empty.doc, a.closureId, edge);
    expect(closedEdgesHere(doc, extrasOf(doc).closures[0])).toEqual([edge]);
    const out = exportMap(doc);
    if (!out.ok) throw new Error(out.errors.join());
    expect(out.files.campus.closures.map((c) => c.id)).toEqual([a.closureId]);
    expect(out.files.campus.closures[0]).toMatchObject({ floorId: 'B2-F1', edgeIds: [edge], reason: 'Floor cleaning' });
    // toggling again takes it out
    expect(extrasOf(toggleClosureEdge(doc, a.closureId, edge)).closures[0].edgeIds).toEqual([]);
  });

  it('an area closure blocks every path line crossing it', () => {
    let doc = sampleDoc();
    const e = doc.floor.edges[0];
    const [p, q] = [doc.floor.nodes.find((n) => n.id === e.from)!, doc.floor.nodes.find((n) => n.id === e.to)!];
    const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    const a = addClosure(doc, { until: '2030-01-01T00:00:00.000Z' });
    doc = updateClosure(a.doc, a.closureId, { area: [{ x: m.x - 0.2, y: m.y - 0.2 }, { x: m.x + 0.2, y: m.y - 0.2 }, { x: m.x, y: m.y + 0.3 }] });
    expect(closedEdgesHere(doc, extrasOf(doc).closures[0])).toContain(e.id);
  });

  it('places exits on the floor with their own ids, and publishes them with the floor', () => {
    let doc = sampleDoc();
    const before = doc.floor.exits.length;
    const r = addExit(doc, { x: 3, y: 3 }, 'extinguisher');
    doc = updateExit(r.doc, r.exitId, { label: 'By the stairs' });
    expect(r.exitId).toMatch(new RegExp(`^${doc.floor.id}-X\\d{3}$`));
    expect(doc.floor.exits.find((x) => x.id === r.exitId)).toMatchObject({ kind: 'extinguisher', label: 'By the stairs' });
    const out = exportMap(doc);
    if (!out.ok) throw new Error(out.errors.join());
    expect(out.files.floors.find((f) => f.floor.id === doc.floor.id)!.floor.exits).toHaveLength(before + 1);
    expect(deleteExit(doc, r.exitId).floor.exits).toHaveLength(before);
  });

  it('builds tours stop by stop; a tour with one stop is not published yet', () => {
    let doc = sampleDoc();
    const t = addTour(doc, 'Library tour');
    doc = addTourStop(t.doc, t.tourId, 'B1-F1-R103', 'Library');
    let out = exportMap(doc);
    if (!out.ok) throw new Error(out.errors.join());
    expect(out.files.campus.tours.map((x) => x.id)).not.toContain(t.tourId);
    doc = addTourStop(doc, t.tourId, 'B1-F2-R214');
    doc = moveTourStop(doc, t.tourId, 1, -1);
    expect(extrasOf(doc).tours.find((x) => x.id === t.tourId)!.stops.map((s) => s.roomId)).toEqual(['B1-F2-R214', 'B1-F1-R103']);
    out = exportMap(doc);
    if (!out.ok) throw new Error(out.errors.join());
    expect(out.files.campus.tours.map((x) => x.id)).toContain(t.tourId);
    // a project with a one-stop tour still saves and opens
    expect(StudioDocSchema.safeParse(JSON.parse(JSON.stringify(t.doc))).success).toBe(true);
  });

  it('events offer tours; deleting a tour takes it out of events', () => {
    let doc = sampleDoc();
    const e = addEvent(doc, { name: 'Open day', from: '2027-01-10', until: '2027-01-10' });
    doc = updateEvent(e.doc, e.eventId, { tourIds: ['campus-tour'], places: [{ roomId: 'B1-F1-R103', label: 'Welcome desk' }] });
    doc = removeTour(doc, 'campus-tour');
    expect(extrasOf(doc).events.find((x) => x.id === e.eventId)!.tourIds).toEqual([]);
  });

  it('exam days are kept sorted without repeats', () => {
    const doc = setExam(sampleDoc(), { days: ['2027-04-02', '2027-04-01', '2027-04-02'] });
    expect(extrasOf(doc).exam!.days).toEqual(['2027-04-01', '2027-04-02']);
  });

  it('the published closure makes the phone route go round it', () => {
    let doc = switchFloor(sampleDoc(), 'B2-F1');
    const stairsDoor = doc.floor.nodes.find((n) => n.kind === 'stairs')!;
    const edge = doc.floor.edges.find((e) => e.from === stairsDoor.id || e.to === stairsDoor.id)!;
    const a = addClosure(doc, { reason: 'Painting', until: '2030-01-01T00:00:00.000Z' });
    doc = toggleClosureEdge(a.doc, a.closureId, edge.id);
    const out = exportMap(doc);
    if (!out.ok) throw new Error(out.errors.join());
    const campus = buildCampus(out.files.campus, new Map(out.files.floors.map((f) => [f.floor.id, f.floor])));
    const from = nodeKey('B2-F1', doc.floor.rooms.find((r) => r.type === 'lab')!.doorNodes[0]);
    const to = nodeKey('B2-F2', sampleFloors.get('B2-F2')!.rooms.find((r) => r.type !== 'stairs' && r.type !== 'elevator')!.doorNodes[0]);
    const during = planJourney(campus, from, to, { now: Date.parse('2029-01-01T00:00:00Z') })!;
    const after = planJourney(campus, from, to, { now: Date.parse('2030-01-01T00:00:01Z') })!;
    expect(during.route.legs[0].exit?.connection.kind).toBe('elevator');
    expect(during.detours.map((c) => c.id)).toEqual([a.closureId]);
    expect(after.route.legs[0].exit?.connection.kind).toBe('stairs');
  });

  it('the Check tab warns about unfinished or ended extras, and exits without a sign-off', () => {
    const now = Date.parse('2027-01-01T00:00:00Z');
    let doc = setExtras(sampleDoc(), { exitsSignOff: undefined });
    doc = addClosure(switchFloor(doc, 'B2-F1'), { reason: 'Painting', until: '2026-12-01T00:00:00.000Z' }).doc;
    doc = addTour(doc, 'Short').doc;
    const text = draftExtrasIssues(doc, now).map((i) => i.message).join('\n');
    expect(text).toMatch(/Painting.*closes nothing yet/);
    expect(text).toMatch(/Painting.*has ended/);
    expect(text).toMatch(/Short.*at least 2 stops/);
    expect(text).toMatch(/exit\(s\) drawn.*signs them off/);
    expect(draftExtrasIssues(sampleDoc(), now)).toEqual([]);
  });

  it('date-time boxes and ISO times convert both ways', () => {
    const iso = localInputToIso('2026-12-21T18:00');
    expect(isoToLocalInput(iso)).toBe('2026-12-21T18:00');
    expect(localInputToIso('')).toBe('');
  });

  it('two people editing different extras both keep their changes', () => {
    const base = sampleDoc();
    const mine = setExtras(base, { language: 'hi-IN' });
    const theirs = addTour(base, 'Their tour').doc;
    const r = mergeProjects(base, mine, theirs);
    expect(r.conflicts).toEqual([]);
    expect(extrasOf(r.doc).language).toBe('hi-IN');
    expect(extrasOf(r.doc).tours.map((t) => t.name)).toContain('Their tour');
  });
});

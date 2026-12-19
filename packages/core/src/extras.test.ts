// Closures, events, exam days, tours and exits — with a fake clock (times are passed in).
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../samples/sample';
import { buildCampus, nodeKey, splitKey, type Campus } from './campus';
import { planJourney } from './journey';
import {
  activeClosures,
  activeEvents,
  availableTours,
  blockedBy,
  closureActive,
  exitsShown,
  extrasIssues,
  isExamDay,
  localDay,
  nextClosureChange,
  tourProgress,
  tourStops,
} from './extras';
import { CampusManifestSchema, ClosureSchema, FloorSchema, type CampusManifest, type Closure } from './schema';

const base = buildCampus(sampleManifest, sampleFloors);
const T = (s: string) => Date.parse(s);
const withManifest = (patch: Partial<CampusManifest>): Campus => buildCampus(CampusManifestSchema.parse({ ...sampleManifest, ...patch }), sampleFloors);

/** A start and destination whose route has a corridor with another way round (Science Block: stairs or lift). */
function detourCase(): { from: string; to: string; floorId: string; edgeId: string } {
  const doors = (floorId: string) => base.floors.get(floorId)!.rooms.map((r) => nodeKey(floorId, r.doorNodes[0]));
  for (const from of doors('B2-F1')) {
    for (const to of doors('B2-F2')) {
      const j = planJourney(base, from, to, { now: 0 })!;
      const keys = j.route.keys;
      for (let i = 1; i < keys.length - 2; i++) {
        const [a, b] = [splitKey(keys[i]), splitKey(keys[i + 1])];
        if (a.floorId !== b.floorId) continue;
        const e = base.floors.get(a.floorId)!.edges.find((x) => (x.from === a.nodeId && x.to === b.nodeId) || (x.to === a.nodeId && x.from === b.nodeId))!;
        const closed = withManifest({ closures: [ClosureSchema.parse({ id: 'c', floorId: a.floorId, edgeIds: [e.id], reason: 'x', until: '2030-01-01T00:00:00Z' })] });
        if (planJourney(closed, from, to, { now: 0 })) return { from, to, floorId: a.floorId, edgeId: e.id };
      }
    }
  }
  throw new Error('the sample campus has no corridor with a way round');
}

describe('closures', () => {
  const { from, to, floorId, edgeId } = detourCase();
  const closure: Closure = ClosureSchema.parse({ id: 'clean', floorId, edgeIds: [edgeId], reason: 'Floor cleaning', from: '2026-12-21T09:00:00+05:30', until: '2026-12-21T18:00:00+05:30' });
  const campus = withManifest({ closures: [closure] });
  const uses = (j: ReturnType<typeof planJourney>) => {
    const ids = j!.route.keys;
    const e = campus.floors.get(floorId)!.edges.find((x) => x.id === edgeId)!;
    const [f, t] = [nodeKey(floorId, e.from), nodeKey(floorId, e.to)];
    return ids.some((id, i) => (id === f && ids[i + 1] === t) || (id === t && ids[i + 1] === f));
  };

  it('is in force only between from and until (until itself is open again)', () => {
    expect(closureActive(closure, T('2026-12-21T08:59:59+05:30'))).toBe(false);
    expect(closureActive(closure, T('2026-12-21T09:00:00+05:30'))).toBe(true);
    expect(closureActive(closure, T('2026-12-21T17:59:59+05:30'))).toBe(true);
    expect(closureActive(closure, T('2026-12-21T18:00:00+05:30'))).toBe(false);
  });

  it('causes a detour while it lasts and stops once its end time passes', () => {
    const before = planJourney(campus, from, to, { now: T('2026-12-21T08:00:00+05:30') })!;
    const during = planJourney(campus, from, to, { now: T('2026-12-21T12:00:00+05:30') })!;
    const after = planJourney(campus, from, to, { now: T('2026-12-21T18:00:01+05:30') })!;
    expect(uses(before)).toBe(true);
    expect(before.detours).toEqual([]);
    expect(uses(during)).toBe(false);
    expect(during.route.timeS).toBeGreaterThan(before.route.timeS);
    expect(during.detours.map((c) => c.id)).toEqual(['clean']);
    expect(uses(after)).toBe(true);
    expect(after.route.keys).toEqual(before.route.keys);
    expect(after.detours).toEqual([]);
  });

  it('says when phones must re-plan next', () => {
    expect(nextClosureChange(campus.manifest, T('2026-12-21T08:00:00+05:30'))).toBe(T('2026-12-21T09:00:00+05:30'));
    expect(nextClosureChange(campus.manifest, T('2026-12-21T12:00:00+05:30'))).toBe(T('2026-12-21T18:00:00+05:30'));
    expect(nextClosureChange(campus.manifest, T('2026-12-22T00:00:00+05:30'))).toBeNull();
    expect(activeClosures(campus.manifest, T('2026-12-21T12:00:00+05:30'))).toHaveLength(1);
  });

  it('an area closes every path line crossing it (drawn in the floor’s own meters, on a turned building)', () => {
    const floor = sampleFloors.get('B2-F1')!;
    const e = floor.edges[0];
    const [a, b] = [floor.nodes.find((n) => n.id === e.from)!, floor.nodes.find((n) => n.id === e.to)!];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const area = [{ x: mid.x - 0.3, y: mid.y - 0.3 }, { x: mid.x + 0.3, y: mid.y - 0.3 }, { x: mid.x + 0.3, y: mid.y + 0.3 }, { x: mid.x - 0.3, y: mid.y + 0.3 }];
    const c = ClosureSchema.parse({ id: 'area', floorId: 'B2-F1', area, reason: 'Works', until: '2030-01-01T00:00:00Z' });
    const blocked = blockedBy(withManifest({ closures: [c] }), [c]);
    expect([...blocked.edges]).toContain(nodeKey('B2-F1', e.id));
  });

  it('can close stairs: the route takes another way or there is none', () => {
    const stairs = sampleManifest.connections.find((c) => c.kind === 'stairs')!;
    const c = ClosureSchema.parse({ id: 's', floorId: stairs.from.floorId, connectionIds: [stairs.id], reason: 'Repairs', until: '2030-01-01T00:00:00Z' });
    const closed = withManifest({ closures: [c] });
    const from = nodeKey(stairs.from.floorId, stairs.from.nodeId);
    const to = nodeKey(stairs.to.floorId, stairs.to.nodeId);
    const j = planJourney(closed, from, to, { now: 0 });
    expect(j === null || !j.route.legs.some((l) => l.exit?.connection.id === stairs.id)).toBe(true);
  });

  it('needs something to close and an end', () => {
    expect(ClosureSchema.safeParse({ id: 'x', floorId: 'B1-F2', reason: 'x', until: '2030-01-01T00:00:00Z' }).success).toBe(false);
    expect(ClosureSchema.safeParse({ id: 'x', floorId: 'B1-F2', edgeIds: ['e'], reason: 'x' }).success).toBe(false);
    expect(ClosureSchema.safeParse({ id: 'x', floorId: 'B1-F2', edgeIds: ['e'], reason: 'x', until: '21/12/2026' }).success).toBe(false);
  });
});

describe('events, exam days and tours', () => {
  const at = (day: string) => new Date(`${day}T10:00:00`).getTime(); // the phone's own time
  const manifest = CampusManifestSchema.parse({
    ...sampleManifest,
    events: [{ id: 'fest', name: 'Tech Fest', from: '2027-02-10', until: '2027-02-12', places: [{ roomId: 'B1-F2-R214', label: 'Robotics' }], tourIds: ['fest-tour'] }],
    tours: [
      { id: 'open', name: 'Campus tour', stops: [{ roomId: 'B1-F2-R214' }, { roomId: 'gone' }, { roomId: 'B1-F2-R201', note: 'Library' }] },
      { id: 'fest-tour', name: 'Fest tour', stops: [{ roomId: 'B1-F2-R214' }, { roomId: 'B1-F2-R201' }] },
    ],
    exam: { days: ['2027-03-01', '2027-03-03'], hallIds: ['B1-F2-R214'] },
  });

  it('shows an event on its days only (first and last day included)', () => {
    expect(activeEvents(manifest, at('2027-02-09'))).toEqual([]);
    expect(activeEvents(manifest, at('2027-02-10')).map((e) => e.id)).toEqual(['fest']);
    expect(activeEvents(manifest, at('2027-02-12')).map((e) => e.id)).toEqual(['fest']);
    expect(activeEvents(manifest, at('2027-02-13'))).toEqual([]);
  });

  it('knows exam days by the phone’s date', () => {
    expect(localDay(at('2027-03-01'))).toBe('2027-03-01');
    expect(isExamDay(manifest, at('2027-03-01'))).toBe(true);
    expect(isExamDay(manifest, at('2027-03-02'))).toBe(false);
    expect(isExamDay({ ...sampleManifest, exam: undefined }, at('2027-03-01'))).toBe(false);
  });

  it('offers an event’s tours only during the event', () => {
    expect(availableTours(manifest, at('2027-01-01')).map((t) => t.id)).toEqual(['open']);
    expect(availableTours(manifest, at('2027-02-11')).map((t) => t.id)).toEqual(['open', 'fest-tour']);
  });

  it('skips stops whose room is gone and walks a tour to its end', () => {
    const rooms = [...base.floors.values()].flatMap((f) => f.rooms);
    const stops = tourStops(manifest.tours[0], rooms);
    expect(stops.map((s) => s.roomId)).toEqual(['B1-F2-R214', 'B1-F2-R201']);
    expect(tourProgress(stops, 0)).toEqual({ stop: 1, of: 2, next: 1, finished: false });
    expect(tourProgress(stops, 1)).toEqual({ stop: 2, of: 2, next: null, finished: true });
  });

  it('lists problems for the Studio', () => {
    const floors = [...sampleFloors.values()];
    const msgs = extrasIssues(manifest, floors, at('2027-01-01')).map((i) => i.message);
    expect(msgs.some((m) => m.includes('Campus tour') && m.includes('1 stop'))).toBe(true);
    const ended = CampusManifestSchema.parse({ ...sampleManifest, closures: [{ id: 'c', floorId: 'B1-F2', edgeIds: [sampleFloors.get('B1-F2')!.edges[0].id], reason: 'Old', until: '2020-01-01T00:00:00Z' }] });
    expect(extrasIssues(ended, floors, at('2027-01-01')).map((i) => i.message)).toEqual(['Closure “Old” has ended; phones ignore it. Delete it.']);
  });
});

describe('exits', () => {
  it('are shown only with a safety officer’s sign-off, and drawn exits without one get a warning', () => {
    const floor = FloorSchema.parse({ ...sampleFloors.get('B1-F2'), exits: [{ id: 'X1', kind: 'exit', x: 1, y: 1, label: 'East stairs' }] });
    const unsigned = { ...sampleManifest, exitsSignOff: undefined };
    expect(exitsShown(unsigned)).toBe(false);
    expect(extrasIssues(unsigned, [floor], 0).some((i) => i.message.includes('signs them off'))).toBe(true);
    const signed = CampusManifestSchema.parse({ ...sampleManifest, exitsSignOff: { by: 'R. Rao, safety officer', on: '2026-12-01' } });
    expect(exitsShown(signed)).toBe(true);
    expect(extrasIssues(signed, [...sampleFloors.values()].map((f) => (f.id === floor.id ? floor : f)), 0)).toEqual([]);
  });

  it('move with their building on the campus map', () => {
    const b2 = FloorSchema.parse({ ...sampleFloors.get('B2-F1'), exits: [{ id: 'X1', kind: 'exit', x: 0, y: 0 }] });
    const campus = buildCampus(sampleManifest, new Map([...sampleFloors, ['B2-F1', b2]]));
    const placed = campus.floors.get('B2-F1')!.exits[0];
    const offset = sampleManifest.buildings.find((b) => b.id === 'B2')!.placement.offset;
    expect(placed.x).toBeCloseTo(offset.x);
    expect(placed.y).toBeCloseTo(offset.y);
  });
});

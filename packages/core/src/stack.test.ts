import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../samples/sample';
import { buildCampus, nodeKey } from './campus';
import { planJourney } from './journey';
import { defaultTheme } from './theme';
import { achievements, EMPTY_LOG, exploreTour, logArrival, newAchievements, readExploreLog } from './explore';
import { buildStack, changePath, fitStack, floorChangeFrame, floorsBetween, frontEdges, levelZ, paintOrder, projectStack, routeFloors, type StackView } from './stack';

const campus = buildCampus(sampleManifest, sampleFloors);
const room = (id: string) => [...campus.floors.values()].flatMap((f) => f.rooms).find((r) => r.id === id)!;
const key = (id: string) => nodeKey(id.split('-').slice(0, 2).join('-'), room(id).doorNodes[0]);
const journey = planJourney(campus, key('B1-F1-R102'), key('B1-F2-R214'))!;
const view = (over: Partial<StackView> = {}): StackView => ({ yawDeg: 30, tiltDeg: 38, scale: 4, x: 180, y: 300, gapM: 16, ...over });

describe('floor stack', () => {
  const stack = buildStack(campus, defaultTheme, ['B1-F2', 'B1-F1'], journey.track);
  it('puts the floors above each other with the route through them', () => {
    expect(routeFloors(journey.track)).toEqual(['B1-F1', 'B1-F2']);
    expect(stack.floors.map((f) => [f.floorId, f.level])).toEqual([['B1-F1', 0], ['B1-F2', 1]]);
    expect(stack.route[0].level).toBe(0);
    expect(stack.route.at(-1)!.level).toBe(1);
    expect(levelZ(stack, { gapM: 16 }, 1) - levelZ(stack, { gapM: 16 }, 0)).toBe(16);
  });
  it('higher floors are higher on the screen, and the stack fits its box from every side', () => {
    const p = stack.floors[0].slab[0];
    expect(projectStack(stack, view(), p, 10).y).toBeLessThan(projectStack(stack, view(), p, 0).y);
    const scale = fitStack(stack, { width: 360, height: 600 }, 38, 16, 16);
    for (let yawDeg = 0; yawDeg < 360; yawDeg += 15)
      for (const f of stack.floors)
        for (const c of f.slab) {
          const q = projectStack(stack, view({ yawDeg, scale }), c, levelZ(stack, { gapM: 16 }, f.level));
          expect(q.x).toBeGreaterThanOrEqual(15.9);
          expect(q.x).toBeLessThanOrEqual(344.1);
          expect(q.y).toBeGreaterThanOrEqual(0);
          expect(q.y).toBeLessThanOrEqual(600);
        }
  });
  it('a box shows its near sides only, whichever way round it was drawn', () => {
    const ring = [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }];
    for (const r of [ring, [...ring].reverse()]) {
      const front = frontEdges(stack, view({ yawDeg: 0 }), r);
      expect(front).toHaveLength(1);
      expect(front[0].every((p) => p.y === 0)).toBe(true); // the bottom edge of the drawing is nearest
      expect(frontEdges(stack, view({ yawDeg: 30 }), r)).toHaveLength(2);
    }
  });
  it('paints far rooms first', () => {
    const order = paintOrder(stack, view(), stack.floors[0].rooms);
    const depth = (r: (typeof order)[number]) => r.ring.reduce((s, p) => s + projectStack(stack, view(), p, 0).depth, 0) / r.ring.length;
    expect(depth(order[0])).toBeGreaterThan(depth(order.at(-1)!));
  });
  it('opens, climbs and closes', () => {
    expect(floorChangeFrame(0)).toMatchObject({ open: 0, climb: 0, veil: 0 });
    expect(floorChangeFrame(0.5)).toMatchObject({ open: 1, old: 1, veil: 1 });
    expect(floorChangeFrame(1)).toMatchObject({ open: 0, climb: 1, old: 0 });
    expect(floorChangeFrame(1).veil).toBeCloseTo(0);
  });
  it('knows where the stairs are, both ways, and shows nothing for an entrance', () => {
    const up = changePath(journey.track, 'B1-F1', 'B1-F2')!;
    expect(changePath(journey.track, 'B1-F2', 'B1-F1')).toEqual({ at: up.land, land: up.at });
    expect(floorsBetween(campus, 'B1-F1', 'B1-F2')).toEqual(['B1-F1', 'B1-F2']);
    expect(floorsBetween(campus, 'B1-F1', 'outdoor')).toEqual([]);
    expect(floorsBetween(campus, 'B1-F1', 'B2-F2')).toEqual([]);
  });
});

describe('explore', () => {
  const tours = sampleManifest.tours;
  it('counts places, floors, buildings and tours', () => {
    const one = logArrival(EMPTY_LOG, 'B1-F1-R102');
    expect(newAchievements(campus, tours, EMPTY_LOG, one).map((a) => a.id)).toEqual(['first']);
    expect(logArrival(one, 'B1-F1-R102')).toBe(one);
    const two = logArrival(one, 'B2-F1-R102', tours[0].id);
    expect(newAchievements(campus, tours, one, two).map((a) => a.id)).toEqual(['buildings', `tour:${tours[0].id}`]);
    expect(achievements(campus, tours, two).find((a) => a.id === 'floors')).toMatchObject({ have: 2, of: 4, done: false });
  });
  it('rooms no longer on the map don’t count, odd data is ignored', () => {
    expect(achievements(campus, [], { rooms: ['gone'], tours: [] }).every((a) => a.have === 0)).toBe(true);
    expect(readExploreLog({ rooms: ['a', 1, 'a'], tours: 'x' })).toEqual({ rooms: ['a'], tours: [] });
    expect(readExploreLog(null)).toEqual(EMPTY_LOG);
  });
  it('makes a tour of its own from named places', () => {
    const t = exploreTour(campus, [...campus.floors.values()].flatMap((f) => f.rooms))!;
    expect(t.stops.length).toBeGreaterThan(1);
    expect(t.stops.length).toBeLessThanOrEqual(5);
    expect(exploreTour(campus, [])).toBeNull();
  });
});

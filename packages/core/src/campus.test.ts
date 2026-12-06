// Whole-campus routing: placement maths, the campus graph, journeys across floors, buildings and
// outdoor paths, floor-change steps, walking pauses at floor changes, GPS and stickers.
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest, sampleFloorFiles } from '../samples/sample';
import {
  allStickers,
  buildCampus,
  findRoom,
  findSticker,
  floorName,
  floorSlab,
  nodeKey,
  placeBearing,
  placePoint,
  unplacePoint,
  OUTDOOR_ID,
} from './campus';
import { planJourney } from './journey';
import { NavigationState } from './navigation';
import { floorAtDistance, pointAtDistance, stepAtDistance, trackPartsOnFloor, upcomingText } from './track';
import { gpsLink, parseLatLng } from './gps';
import { makeSteps } from './steps';
import { headingFacingSticker } from './heading';
import { newShortId, placeStickerOnWall, suggestStickerSpots, makeSticker } from './stickers';
import { distance } from './graph';
import { FloorSchema, type Floor } from './schema';
import { lintFloor } from './editor/lint';

const campus = buildCampus(sampleManifest, sampleFloors);
const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;

describe('placement (building meters ↔ campus meters)', () => {
  const placement = { offset: { x: 60, y: -10 }, rotationDeg: 30 };
  it('turns clockwise and shifts', () => {
    const p = placePoint({ x: 10, y: 0 }, placement); // "right" in the building, turned 30° clockwise
    expect(close(p.x, 60 + 10 * Math.cos(Math.PI / 6))).toBe(true);
    expect(close(p.y, -10 - 10 * Math.sin(Math.PI / 6))).toBe(true);
  });
  it('round-trips', () => {
    const q = unplacePoint(placePoint({ x: 3.2, y: -7.5 }, placement), placement);
    expect(close(q.x, 3.2) && close(q.y, -7.5)).toBe(true);
  });
  it('turns bearings with the building', () => {
    expect(placeBearing(350, placement)).toBe(20);
  });
  it('keeps distances (routes are the same length on the campus)', () => {
    const a = placePoint({ x: 0, y: 4 }, placement);
    const b = placePoint({ x: 24, y: 4 }, placement);
    expect(close(distance(a, b), 24)).toBe(true);
  });
});

describe('the sample campus', () => {
  it('loads every floor and the outdoor layer, bottom to top', () => {
    expect(campus.order).toEqual(['B1-F1', 'B1-F2', 'B2-F1', 'B2-F2', OUTDOOR_ID]);
    expect(campus.info.get('B2-F2')).toMatchObject({ buildingName: 'Science Block', label: 'Floor 2', level: 1 });
    expect(floorName(campus, 'B2-F2')).toBe('Science Block, Floor 2');
  });
  it('lists every floor file', () => {
    const files = sampleManifest.buildings.flatMap((b) => b.floors.map((f) => f.file));
    for (const f of [...files, sampleManifest.outdoor!.file]) expect(sampleFloorFiles[f]).toBeDefined();
  });
  it('places the Science Block on the site, and its entrance meets the outdoor path', () => {
    const inside = campus.floors.get('B2-F1')!.nodes.find((n) => n.kind === 'entrance')!;
    const c = sampleManifest.connections.find((x) => x.id === 'C-B2-ENTRANCE')!;
    const outside = campus.floors.get(OUTDOOR_ID)!.nodes.find((n) => n.id === c.from.nodeId)!;
    expect(distance(inside, outside)).toBeLessThan(2);
  });
  it('every connection points at real nodes of the right kind', () => {
    for (const c of sampleManifest.connections) {
      for (const end of [c.from, c.to]) {
        const node = campus.floors.get(end.floorId)?.nodes.find((n) => n.id === end.nodeId);
        expect(node, `${c.id} → ${end.floorId}/${end.nodeId}`).toBeDefined();
        if (c.kind !== 'entrance') expect(node!.kind).toBe(c.kind);
      }
    }
  });
  it('sticker ids are unique across the campus and stickers turn with their building', () => {
    const ids = allStickers(campus).map((q) => q.shortId);
    expect(new Set(ids).size).toBe(ids.length);
    const local = sampleFloors.get('B2-F1')!.qrRecords[0];
    expect(findSticker(campus, local.shortId)!.bearing).toBe(placeBearing(local.bearing, sampleManifest.buildings[1].placement));
  });
  it('every sample floor passes the linter without errors', () => {
    for (const [id, f] of sampleFloors) {
      const errors = lintFloor(f).filter((i) => i.severity === 'error');
      expect(errors, id).toEqual([]);
    }
  });
  it('the slab of a turned building turns with it', () => {
    const slab = floorSlab(campus, 'B2-F1', 1);
    expect(slab).toHaveLength(4);
    const edge = Math.atan2(slab[1].y - slab[0].y, slab[1].x - slab[0].x) * (180 / Math.PI);
    expect(Math.round(edge)).toBe(-30);
  });
});

describe('journeys across floors and buildings', () => {
  const b1Entrance = sampleFloors.get('B1-F1')!.qrRecords[0]; // inside Main Block's entrance
  const robotics = findRoom(campus, 'B2-F2-R201')!;
  const from = nodeKey('B1-F1', b1Entrance.nodeId);
  const to = nodeKey(robotics.floorId, robotics.room.doorNodes[0]);

  it('Main Block Floor 1 → Science Block Floor 2: out, across, in, up', () => {
    const j = planJourney(campus, from, to)!;
    expect(j).not.toBeNull();
    expect(j.route.legs.map((l) => l.floorId)).toEqual(['B1-F1', OUTDOOR_ID, 'B2-F1', 'B2-F2']);
    const changes = j.steps.filter((s) => s.change).map((s) => s.text);
    expect(changes).toEqual(['Go outside through the entrance', 'Go in through the entrance to Science Block', 'Take the stairs up to Floor 2']);
    expect(j.steps[j.steps.length - 1].text).toMatch(/Robotics Lab is on your (left|right)\.$/);
    // Every walking step before a floor change says where it leads.
    j.steps.forEach((s, i) => {
      if (j.steps[i + 1]?.change) expect(s.text).toMatch(/to the (entrance|stairs|elevator)\.$/);
    });
  });

  it('step-free routing takes the elevator instead', () => {
    const j = planJourney(campus, from, to, { stepFreeOnly: true })!;
    expect(j.steps.filter((s) => s.change).map((s) => s.change!.kind)).toEqual(['entrance', 'entrance', 'elevator']);
    expect(j.steps.some((s) => s.text === 'Take the elevator up to Floor 2')).toBe(true);
  });

  it('no step-free way to Main Block Floor 2 (stairs only)', () => {
    const room = findRoom(campus, 'B1-F2-R214')!;
    expect(planJourney(campus, from, nodeKey(room.floorId, room.room.doorNodes[0]), { stepFreeOnly: true })).toBeNull();
    expect(planJourney(campus, from, nodeKey(room.floorId, room.room.doorNodes[0]))).not.toBeNull();
  });

  it('the track switches floor exactly at each floor change; the marker never leaves the line', () => {
    const j = planJourney(campus, from, to)!;
    const t = j.track;
    expect(t.stops).toHaveLength(3);
    const floors: string[] = [];
    for (let d = 0; d <= t.length; d += 0.25) {
      const f = floorAtDistance(t, d);
      if (floors[floors.length - 1] !== f) floors.push(f);
    }
    expect(floors).toEqual(['B1-F1', OUTDOOR_ID, 'B2-F1', 'B2-F2']);
    for (const stop of t.stops) {
      const i = stepAtDistance(t, stop);
      expect(t.steps[i].change).toBeDefined(); // the step that starts at a stop is the floor change
    }
    // Parts drawn per floor join up into the whole route.
    const parts = trackPartsOnFloor(t, 'B2-F2');
    expect(parts).toHaveLength(1);
    expect(distance(parts[0][parts[0].length - 1], t.points[t.points.length - 1])).toBeLessThan(1e-9);
  });

  it('walking pauses at the stairs until "Next" (the tap)', () => {
    const j = planJourney(campus, from, to)!;
    const nav = new NavigationState();
    nav.setTrack(j.track);
    nav.startHold(1);
    for (let i = 0; i < 2000 && nav.moving; i++) nav.update(i * 16, 0.016);
    expect(nav.distance).toBeCloseTo(j.track.stops[0], 6);
    expect(nav.atStop).toBe(true);
    expect(nav.moving).toBe(false);
    nav.instant = true;
    nav.next(0);
    expect(floorAtDistance(j.track, nav.distance)).toBe(OUTDOOR_ID);
    expect(nav.atStop).toBe(false);
  });

  it('the card says what happens at floor changes', () => {
    const j = planJourney(campus, from, to)!;
    const toStairs = j.steps.find((s) => s.text.endsWith('to the stairs.'))!;
    expect(upcomingText(toStairs, 5)).toBe('In 5 m, reach the stairs');
    const up = j.steps.find((s) => s.change?.kind === 'stairs')!;
    expect(upcomingText(up, 0)).toBe('Now go up to Floor 2');
  });

  it('a one-floor journey matches the one-floor steps', () => {
    const f = sampleFloors.get('B1-F2')!;
    const j = planJourney(campus, nodeKey('B1-F2', 'B1-F2-N002'), nodeKey('B1-F2', f.rooms.find((r) => r.id === 'B1-F2-R214')!.doorNodes[0]))!;
    expect(j.route.legs).toHaveLength(1);
    const local = makeSteps({ nodeIds: j.route.legs[0].nodeIds, length: j.route.walkM }, f);
    expect(j.steps.map((s) => s.text)).toEqual(local.map((s) => s.text));
    expect(pointAtDistance(j.track, 0).floorId).toBe('B1-F2');
  });

  it('starts facing a sticker in a turned building: the first instruction turns away from its wall', () => {
    const sticker = findSticker(campus, 's1en')!; // Science Block, by the entrance, on the north wall
    const j = planJourney(campus, nodeKey(sticker.floorId, sticker.nodeId), to, { startFacingDeg: headingFacingSticker(sticker.bearing) })!;
    expect(j.steps[0].text).toMatch(/^Turn (left|right)/);
  });
});

describe('GPS link from 3 control points', () => {
  it('maps the control points exactly and reads true north', () => {
    const r = gpsLink(sampleManifest.gps!.controlPoints);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    for (const p of sampleManifest.gps!.controlPoints) {
      const m = r.link.toMap(p.lat, p.lng);
      expect(distance(m, p.map)).toBeLessThan(0.01);
      const g = r.link.toGps(p.map);
      expect(Math.abs(g.lat - p.lat) + Math.abs(g.lng - p.lng)).toBeLessThan(1e-7);
    }
    expect(r.link.scale).toBeCloseTo(1, 2);
    expect(Math.min(r.link.northDeg, 360 - r.link.northDeg)).toBeLessThan(0.5);
    expect(r.link.shapeErrorM).toBeLessThan(0.5);
  });
  it('refuses points in a line', () => {
    const pts = [0, 50, 100].map((x) => ({ map: { x, y: 0 }, lat: 12.97, lng: 77.59 + x / 1e5 }));
    expect(gpsLink(pts).ok).toBe(false);
  });
  it('reads typed coordinates', () => {
    expect(parseLatLng('12.9716, 77.5946')).toEqual({ lat: 12.9716, lng: 77.5946 });
    expect(parseLatLng('12.97 77.59')).toEqual({ lat: 12.97, lng: 77.59 });
    expect(parseLatLng('north')).toBeNull();
    expect(parseLatLng('100, 10')).toBeNull();
  });
});

describe('sticker placement', () => {
  const f2: Floor = sampleFloors.get('B1-F2')!;

  it('snaps to the nearest wall and faces away from it, towards the corridor', () => {
    const p = placeStickerOnWall(f2, { x: 15, y: 5.7 })!; // near the north corridor wall (y = 6)
    expect(p.at.y).toBeCloseTo(6, 6);
    expect(p.bearing).toBe(180); // facing down, into the corridor
    const q = placeStickerOnWall(f2, { x: 15, y: 4.3 })!; // near the south wall (y = 4)
    expect(q.at.y).toBeCloseTo(4, 6);
    expect(q.bearing).toBe(0);
  });

  it("a placed sticker's first instruction points away from its wall", () => {
    const p = placeStickerOnWall(f2, { x: 15, y: 5.8 })!;
    const nodeId = p.node.kind === 'node' ? p.node.nodeId : null;
    expect(nodeId).not.toBeNull();
    const dest = f2.rooms.find((r) => r.id === 'B1-F2-R214')!;
    const j = planJourney(campus, nodeKey('B1-F2', nodeId!), nodeKey('B1-F2', dest.doorNodes[0]), { startFacingDeg: headingFacingSticker(p.bearing) })!;
    expect(j.steps[0].text).toMatch(/^Turn (left|right|around)/); // never "go straight" into the wall
    const away = p.bearing;
    const firstWalk = j.track.headings[0];
    const diff = Math.abs(((firstWalk - away + 540) % 360) - 180);
    expect(diff).toBeLessThanOrEqual(90); // walking never heads into the wall
  });

  it('suggests spots at stairs, junctions, entrances and along long corridors, skipping covered ones', () => {
    const f1 = sampleFloors.get('B1-F1')!;
    const spots = suggestStickerSpots(f1);
    const reasons = new Set(spots.map((s) => s.reason));
    expect(reasons.has('stairs')).toBe(true);
    // no two suggestions on top of each other, and every one is on a wall facing a path
    for (const a of spots) for (const b of spots) if (a !== b) expect(distance(a.at, b.at)).toBeGreaterThan(1);
    const bare = FloorSchema.parse({ ...f1, qrRecords: [] });
    const all = suggestStickerSpots(bare);
    expect(all.length).toBeGreaterThan(spots.length);
    // corridor spacing: every path point is within 20 m of a suggestion or a key sticker
    const pts = all.map((s) => s.at);
    for (const n of bare.nodes) expect(Math.min(...pts.map((p) => distance(p, n)))).toBeLessThanOrEqual(21);
  });

  it('makes random, unique short ids', () => {
    const taken = new Set(['aaaaaa']);
    let calls = 0;
    const id = newShortId(taken, () => (calls++ < 6 ? 0 : 0.5));
    expect(id).not.toBe('aaaaaa');
    expect(id).toMatch(/^[a-z0-9]{6}$/);
  });

  it('builds a valid sticker record', () => {
    const p = placeStickerOnWall(f2, { x: 15, y: 5.7 })!;
    const q = makeSticker({ shortId: 'abc234', campusId: 'demo-campus', floorId: 'B1-F2', nodeId: 'B1-F2-N002', placement: p, label: 'Test' });
    expect(FloorSchema.shape.qrRecords.parse([q])).toHaveLength(1);
  });
});

describe('sticker beside the stairs', () => {
  it('leads to the corridor spot in front of it, not to the stairs a few meters away', () => {
    const nodes = [
      { id: 'S', x: 5.5, y: 15.35, kind: 'stairs' as const },
      { id: 'J', x: 10, y: 15.35, kind: 'corridor' as const },
      { id: 'E', x: 20, y: 15.35, kind: 'corridor' as const },
    ];
    const edges = [
      { id: 'E1', from: 'S', to: 'J' },
      { id: 'E2', from: 'J', to: 'E' },
    ];
    const floor = FloorSchema.parse({ campusId: 'c', buildingId: 'b', id: 'f', nodes, edges, walls: [{ id: 'W1', start: { x: 0, y: 17.5 }, end: { x: 30, y: 17.5 } }] });
    const p = placeStickerOnWall(floor, { x: 7.5, y: 17.55 })!;
    expect(p.node).toMatchObject({ kind: 'edge', edgeId: 'E1' });
    expect(p.node.point.x).toBeCloseTo(7.5, 1);
    expect(p.bearing).toBe(180);
    const near = placeStickerOnWall(floor, { x: 6.2, y: 17.55 })!; // within 1 m of the stairs along the path
    expect(near.node).toMatchObject({ kind: 'node', nodeId: 'S' });
  });
});

describe('sticker spacing along a long corridor', () => {
  it('suggests one every 15–20 m', () => {
    const nodes = [0, 25, 50, 75].map((x, i) => ({ id: `N${i}`, x, y: 2, kind: 'corridor' as const }));
    const edges = [0, 1, 2].map((i) => ({ id: `E${i}`, from: `N${i}`, to: `N${i + 1}` }));
    const floor = FloorSchema.parse({ campusId: 'c', buildingId: 'b', id: 'f', nodes, edges, walls: [{ id: 'W1', start: { x: 0, y: 3 }, end: { x: 75, y: 3 } }] });
    const xs = suggestStickerSpots(floor).map((s) => s.at.x).sort((a, b) => a - b);
    expect(xs.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1]).toBeLessThanOrEqual(21);
    expect(suggestStickerSpots(floor).every((s) => s.bearing === 180)).toBe(true);
  });
});

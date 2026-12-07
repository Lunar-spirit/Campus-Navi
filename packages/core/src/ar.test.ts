// AR maths: lining AR space up with the map at a sticker, drift, QR size refinement, following the
// route from the AR position, trusting the tracking, and what to draw on the floor.
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../samples/sample';
import { buildCampus, findSticker, nodeKey, findRoom } from './campus';
import { planJourney } from './journey';
import {
  ArFollower,
  ArTrackingGate,
  alignToSticker,
  alignmentDrift,
  applyMatrix,
  arSceneItems,
  arWallBoxes,
  extendTrace,
  intrinsicsFromProjection,
  mapBearingToXr,
  mapToXr,
  nearestSticker,
  projectOntoTrack,
  qrCameraPosition,
  refineWithSticker,
  xrBearingDeg,
  xrBearingToMap,
  xrDirection,
  xrToMap,
  yawRadiansForXrBearing,
  type ArAlignment,
} from './ar';
import { pointAtDistance } from './track';
import { distance } from './graph';

const campus = buildCampus(sampleManifest, sampleFloors);
const sticker = findSticker(campus, 'a3f9')!; // B1-F2 by the stairs, facing 180 (down the drawing)

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('AR space ↔ map', () => {
  it('AR bearings: −z is 0, +x is 90, like a map seen from above', () => {
    close(xrBearingDeg({ x: 0, z: -1 }), 0);
    close(xrBearingDeg({ x: 1, z: 0 }), 90);
    close(xrBearingDeg({ x: 0, z: 1 }), 180);
    close(xrBearingDeg({ x: -1, z: 0 }), 270);
    const d = xrDirection(135);
    close(xrBearingDeg(d), 135);
    // three.js: an object turned by this yaw points its −z along the bearing
    const yaw = yawRadiansForXrBearing(90);
    close(-Math.sin(yaw), 1); // −z rotated by yaw about y: (−sin, 0, −cos)
  });

  it('tap below the sticker + face it: the sticker lands on the tap, the facing direction matches', () => {
    // The phone looks along AR bearing 30° while facing a sticker whose face points 180° on the map.
    const al = alignToSticker(sticker, { floorTap: { x: 2, y: -1.4, z: -3 }, cameraForward: xrDirection(30) });
    const at = mapToXr(al, sticker);
    close(at.x, 2);
    close(at.z, -3);
    close(al.floorY, -1.4);
    close(mapBearingToXr(al, (sticker.bearing + 180) % 360), 30);
    // One meter "out of the wall" on the map is one meter towards the phone in AR.
    const out = mapToXr(al, { x: sticker.x + Math.sin((sticker.bearing * Math.PI) / 180), y: sticker.y + Math.cos((sticker.bearing * Math.PI) / 180) });
    close(xrBearingDeg({ x: out.x - 2, z: out.z + 3 }), 210);
    close(Math.hypot(out.x - 2, out.z + 3), 1);
  });

  it('map → AR → map is the identity, and distances keep their length', () => {
    const al: ArAlignment = { floorId: 'B1-F2', mapOrigin: { x: 4, y: 6 }, xrOrigin: { x: 0.5, z: -2 }, yawDeg: 73, floorY: -1.3, stickerId: 'a3f9' };
    for (const p of [{ x: 0, y: 0 }, { x: 10, y: -3 }, { x: 31, y: 5 }]) {
      const back = xrToMap(al, mapToXr(al, p));
      close(back.x, p.x);
      close(back.y, p.y);
    }
    const a = mapToXr(al, { x: 0, y: 0 });
    const b = mapToXr(al, { x: 3, y: 4 });
    close(Math.hypot(a.x - b.x, a.z - b.z), 5);
    close(xrBearingToMap(al, mapBearingToXr(al, 250)), 250);
  });

  it('the camera→tap direction refines the facing only when it agrees', () => {
    const forward = xrDirection(10);
    const agree = alignToSticker(sticker, { floorTap: { x: 0, y: 0, z: -1 }, cameraForward: forward, cameraAt: { x: -Math.sin(Math.PI / 9), z: Math.cos(Math.PI / 9) - 1 } }); // tap seen at 20°
    close(mapBearingToXr(agree, 0), 15 - 0, 1e-6); // halfway between 10° and 20°, for map bearing 0 (= facing 180+180)
    const disagree = alignToSticker(sticker, { floorTap: { x: 0, y: 0, z: -1 }, cameraForward: forward, cameraAt: { x: -1, z: -1 } }); // tap seen at 90°
    close(mapBearingToXr(disagree, 0), 10);
    const tooNear = alignToSticker(sticker, { floorTap: { x: 0, y: 0, z: -1 }, cameraForward: forward, cameraAt: { x: 0.1, z: -1 } });
    close(mapBearingToXr(tooNear, 0), 10);
  });

  it('drift: lining up again at another sticker says how far the old alignment was off', () => {
    const other = findSticker(campus, 'k7m2')!;
    const old = alignToSticker(sticker, { floorTap: { x: 0, y: 0, z: 0 }, cameraForward: xrDirection(0) });
    const truth = mapToXr(old, other);
    // The phone's idea of the world slid 0.8 m sideways and turned 3° on the way there.
    const fresh = alignToSticker(other, {
      floorTap: { x: truth.x + 0.8, y: 0, z: truth.z },
      cameraForward: xrDirection(mapBearingToXr(old, (other.bearing + 180) % 360) + 3),
    });
    const drift = alignmentDrift(old, fresh);
    expect(drift.stickerId).toBe('k7m2');
    close(drift.positionM, 0.8, 0.01);
    close(drift.headingDeg, 3, 0.05);
  });
});

describe('refining with the QR code’s printed size', () => {
  // A 1000×800 camera image with a 60° vertical field of view.
  const fy = 400 / Math.tan(Math.PI / 6);
  const proj = [fy / 500, 0, 0, 0, 0, fy / 400, 0, 0, 0, 0, -1, -1, 0, 0, -0.2, 0];
  const k = intrinsicsFromProjection(proj, 1000, 800);

  it('intrinsics from a projection matrix', () => {
    close(k.fx, fy, 1e-9);
    close(k.fy, fy, 1e-9);
    close(k.cx, 500);
    close(k.cy, 400);
  });

  it('a 60 mm code seen 1.5 m ahead, a little right and up', () => {
    const size = 0.06;
    const centre = { x: 0.2, y: 0.1, z: -1.5 };
    const px = (x: number, y: number) => ({ x: k.cx + (k.fx * x) / 1.5, y: k.cy - (k.fy * y) / 1.5 });
    const corners = [px(0.17, 0.13), px(0.23, 0.13), px(0.23, 0.07), px(0.17, 0.07)];
    const p = qrCameraPosition(corners, k, size * 1000)!;
    close(p.x, centre.x, 1e-6);
    close(p.y, centre.y, 1e-6);
    close(p.z, centre.z, 1e-6);
    expect(qrCameraPosition(corners.slice(0, 3), k, 60)).toBeNull();
  });

  it('seen at an angle the vertical edges still give the distance', () => {
    // The wall is turned: horizontal edges shrink, vertical ones don't.
    const px = (x: number, y: number) => ({ x: k.cx + (k.fx * x) / 2, y: k.cy - (k.fy * y) / 2 });
    const corners = [px(-0.02, 0.03), px(0.02, 0.03), px(0.02, -0.03), px(-0.02, -0.03)];
    close(qrCameraPosition(corners, k, 60)!.z, -2, 1e-6);
  });

  it('camera space → AR space with the view matrix, then the alignment moves towards it', () => {
    // Camera 1.4 m up, turned to look along +x (AR bearing 90).
    const m = [0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, 3, 1.4, 2, 1];
    const w = applyMatrix(m, { x: 0, y: 0, z: -1.5 });
    close(w.x, 4.5);
    close(w.y, 1.4);
    close(w.z, 2);
    const al = alignToSticker(sticker, { floorTap: { x: 0, y: 0, z: 0 }, cameraForward: xrDirection(0) });
    const half = refineWithSticker(al, sticker, { x: 1, z: 0 }, 0.5);
    close(mapToXr(half, sticker).x, 0.5);
    const full = refineWithSticker(al, sticker, { x: 1, z: -2 }, 1);
    close(mapToXr(full, sticker).x, 1);
    close(mapToXr(full, sticker).z, -2);
    expect(full.yawDeg).toBe(al.yawDeg);
  });
});

describe('following the route from the AR position', () => {
  const room = findRoom(campus, 'B1-F2-R214')!;
  const j = planJourney(campus, nodeKey('B1-F2', sticker.nodeId), nodeKey(room.floorId, room.room.doorNodes[0]))!;
  const t = j.track;

  it('standing on the route gives that distance; a step aside keeps it', () => {
    const at = pointAtDistance(t, Math.min(5, t.length / 2));
    const hit = projectOntoTrack(t, at, 'B1-F2', 0, 6, 12)!;
    close(hit.distance, Math.min(5, t.length / 2), 1e-6);
    close(hit.offM, 0, 1e-6);
    const n = { x: Math.cos((at.headingDeg * Math.PI) / 180), y: -Math.sin((at.headingDeg * Math.PI) / 180) }; // sideways
    const aside = projectOntoTrack(t, { x: at.x + n.x, y: at.y + n.y }, 'B1-F2', 0, 6, 12)!;
    close(aside.distance, Math.min(5, t.length / 2), 1e-6);
    close(aside.offM, 1, 1e-6);
  });

  it('the follower walks along, stays within its window, and says when you are off the route', () => {
    const f = new ArFollower(t, 0);
    let time = 0;
    for (let d = 0; d <= t.length; d += 0.5) {
      const p = pointAtDistance(t, d);
      const r = f.update((time += 0.4), p, 'B1-F2');
      close(r.distance, d, 0.05);
      expect(r.offRoute).toBe(false);
    }
    // Far from the route for a while: off the route.
    const g = new ArFollower(t, 0);
    const away = { x: sticker.x + 10, y: sticker.y + 10 };
    expect(g.update(0, away, 'B1-F2').offRoute).toBe(false);
    expect(g.update(4, away, 'B1-F2').offRoute).toBe(true);
    // A point on the route far ahead isn't jumped to.
    const h = new ArFollower(t, 0, { backM: 2, aheadM: 3, offRouteM: 3, offRouteAfterS: 3 });
    expect(h.update(0, pointAtDistance(t, t.length), 'B1-F2').distance).toBeLessThanOrEqual(3 + 1e-9);
  });

  it('never runs past a floor change you haven’t confirmed', () => {
    const b1 = findSticker(campus, 'm1en')!;
    const robotics = findRoom(campus, 'B2-F2-R201')!;
    const long = planJourney(campus, nodeKey('B1-F1', b1.nodeId), nodeKey(robotics.floorId, robotics.room.doorNodes[0]))!.track;
    const stop = long.stops[0];
    const f = new ArFollower(long, Math.max(0, stop - 2));
    const near = f.update(0, pointAtDistance(long, stop - 0.3), 'B1-F1');
    expect(near.distance).toBe(stop); // half a meter from the stairs counts as there
    expect(near.atStop).toBe(true);
    f.setDistance(Math.max(0, stop - 2));
    const beyond = pointAtDistance(long, stop - 0.01);
    const r = f.update(0, { x: beyond.x, y: beyond.y }, 'B1-F1');
    expect(r.distance).toBeLessThanOrEqual(stop + 1e-9);
    expect(r.atStop).toBe(true);
    // Confirmed: carry on from the other side.
    f.setDistance(stop + 2);
    expect(f.distance).toBeCloseTo(stop + 2);
  });
});

describe('trusting the tracking', () => {
  it('arrows wait for steady positions, hide on lost or guessed poses and on jumps', () => {
    const g = new ArTrackingGate({ jumpM: 1, maxSpeedMps: 4, settleS: 0.5 });
    expect(g.update(0, { x: 0, z: 0 }, false)).toBe(false); // just started
    expect(g.update(0.3, { x: 0.1, z: 0 }, false)).toBe(false);
    expect(g.update(0.6, { x: 0.2, z: 0 }, false)).toBe(true);
    expect(g.update(0.7, null, false)).toBe(false); // lost
    expect(g.update(0.8, { x: 0.3, z: 0 }, true)).toBe(false); // only guessed
    expect(g.update(0.9, { x: 0.3, z: 0 }, false)).toBe(false);
    expect(g.update(1.5, { x: 0.4, z: 0 }, false)).toBe(true);
    expect(g.update(1.55, { x: 3, z: 0 }, false)).toBe(false); // 2.6 m in 50 ms: re-found itself
    expect(g.update(1.7, { x: 3.1, z: 0 }, false)).toBe(false);
    expect(g.update(2.3, { x: 3.2, z: 0 }, false)).toBe(true);
  });
});

describe('what to draw on the floor', () => {
  const room = findRoom(campus, 'B1-F2-R214')!;
  const j = planJourney(campus, nodeKey('B1-F2', sticker.nodeId), nodeKey(room.floorId, room.room.doorNodes[0]))!;
  const t = j.track;
  const o = { aheadM: 18, spacingM: 1.5, startGapM: 1, fadeShare: 0.35 };

  it('arrows every 1.5 m for the next 18 m, on the route line, pointing along it', () => {
    const items = arSceneItems(t, 0, 'B1-F2', o);
    expect(items.arrows.length).toBeGreaterThan(5);
    for (const a of items.arrows) {
      const d = items.arrows.indexOf(a);
      expect(a.fade).toBeGreaterThanOrEqual(0);
      expect(a.fade).toBeLessThanOrEqual(1);
      void d;
    }
    const first = items.arrows[0];
    const hit = projectOntoTrack(t, first, 'B1-F2', 0, 0, 20)!;
    close(hit.offM, 0, 1e-6);
    expect(hit.distance).toBeGreaterThanOrEqual(1 - 1e-9);
    for (const a of items.arrows) {
      const h = projectOntoTrack(t, a, 'B1-F2', 0, 0, 20)!;
      expect(h.distance).toBeLessThanOrEqual(18 + 1e-6);
      close(pointAtDistance(t, h.distance).headingDeg, a.headingDeg, 1e-6);
    }
  });

  it('arrows stay put on the floor as you walk past them', () => {
    const a = arSceneItems(t, 0, 'B1-F2', o).arrows;
    const b = arSceneItems(t, 0.7, 'B1-F2', o).arrows;
    const key = (p: { x: number; y: number }) => `${p.x.toFixed(4)},${p.y.toFixed(4)}`;
    const common = b.filter((p) => a.some((q) => key(q) === key(p)));
    expect(common.length).toBeGreaterThanOrEqual(b.length - 1);
  });

  it('turn markers at the corners ahead, the destination pin when it is near', () => {
    const items = arSceneItems(t, 0, 'B1-F2', { ...o, aheadM: t.length + 1 });
    const turns = t.steps.filter((s) => s.endAction === 'left' || s.endAction === 'right' || s.endAction === 'uturn').length;
    expect(items.turns.length).toBe(turns);
    expect(items.destination).not.toBeNull();
    const end = pointAtDistance(t, t.length);
    close(items.destination!.x, end.x);
    expect(arSceneItems(t, 0, 'B1-F2', { ...o, aheadM: 2 }).destination).toBeNull();
  });

  it('stops at a floor change: arrows end there and the stairs are marked', () => {
    const b1 = findSticker(campus, 'm1en')!;
    const robotics = findRoom(campus, 'B2-F2-R201')!;
    const long = planJourney(campus, nodeKey('B1-F1', b1.nodeId), nodeKey(robotics.floorId, robotics.room.doorNodes[0]))!.track;
    const stop = long.stops[0];
    const items = arSceneItems(long, Math.max(0, stop - 5), 'B1-F1', o);
    expect(items.untilM).toBeCloseTo(stop);
    expect(items.stop).not.toBeNull();
    expect(items.destination).toBeNull();
    for (const a of items.arrows) expect(projectOntoTrack(long, a, 'B1-F1', stop - 5, 0, 5)!.offM).toBeLessThan(1e-6);
  });

  it('walls become boxes with the door gaps left open', () => {
    const floor = campus.floors.get('B1-F2')!;
    const boxes = arWallBoxes(floor);
    expect(boxes.length).toBeGreaterThan(5);
    for (const b of boxes) expect(b.lengthM).toBeGreaterThan(0.01);
    const total = boxes.reduce((s, b) => s + b.lengthM, 0);
    const drawn = floor.walls.reduce((s, w) => s + distance(w.start, w.end), 0);
    if (floor.walls.length) expect(total).toBeLessThan(drawn); // doors cut out
  });

  it('the nearest sticker within reach; the walked trace keeps one point per meter', () => {
    const floor = campus.floors.get('B1-F2')!;
    expect(nearestSticker(floor, { x: sticker.x + 1, y: sticker.y }, 3)?.shortId).toBe('a3f9');
    expect(nearestSticker(floor, { x: -100, y: -100 }, 3)).toBeNull();
    let trace: Array<{ x: number; y: number }> = [];
    for (let x = 0; x <= 5; x += 0.25) trace = extendTrace(trace, { x, y: 0 });
    expect(trace.map((p) => p.x)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

// Camera guidance: settings resolution (campus → building → floor, missing = off), Studio switches,
// readiness check, the camera projection of the route, sticker poses from corners, AR re-anchoring,
// corridor snapping, raise / lower, reminders and the small map.
import { describe, expect, it } from 'vitest';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import campusJson from '../../samples/sample-campus.json';
import { buildCampus, findSticker, nodeKey, findRoom } from '../campus';
import { planJourney } from '../journey';
import { CampusManifestSchema, type Floor, type QrRecord } from '../schema';
import { mapToXr, type ArAlignment, type CameraIntrinsics } from '../ar';
import { pointAtDistance } from '../track';
import {
  effectiveGuidance,
  emptyGuidance,
  guidanceForFloor,
  guidanceReadiness,
  guidanceTable,
  overrideChoice,
  pruneGuidance,
  resolve,
  setGuidance,
} from './settings';
import { cameraGuideFrame, chevronOnFloor, coverCamera, phoneCameraAngles, projectPoint, screenCamera, toCamera, vanishingPoint, type CameraPose } from './camera';
import { cameraFixFromSticker, fixQuality, reanchorFromSticker, stickerInXr, stickerPoseFromCorners } from './stickerPose';
import { LookUpReminder, RaiseDetector, StraightWalk, gpsGuideFix, minimapItems, snapToCorridor, stairsAhead } from './comfort';

const campus = buildCampus(sampleManifest, sampleFloors);
const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);
const angleClose = (a: number, b: number, eps: number) => expect(Math.abs(((a - b + 540) % 360) - 180)).toBeLessThan(eps);

describe('guidance settings', () => {
  it('an older map without settings offers neither mode anywhere', () => {
    const { guidance: _g, ...old } = campusJson as Record<string, unknown>;
    const m = CampusManifestSchema.parse(old);
    expect(m.guidance).toBeUndefined();
    expect(guidanceForFloor(m, 'B1-F2')).toEqual({ ar: false, camera: false });
    expect(guidanceTable(m).every((r) => !r.ar.on && !r.camera.on && r.ar.source === 'none')).toBe(true);
  });

  it('campus default, then building, then floor; missing values follow the level above', () => {
    let g = setGuidance(undefined, { kind: 'campus' }, 'camera', 'on');
    expect(effectiveGuidance(g, 'B1', 'B1-F1')).toEqual({ ar: false, camera: true });
    g = setGuidance(g, { kind: 'building', id: 'B1' }, 'camera', 'off');
    expect(effectiveGuidance(g, 'B1', 'B1-F1').camera).toBe(false);
    expect(effectiveGuidance(g, 'B2', 'B2-F1').camera).toBe(true);
    g = setGuidance(g, { kind: 'floor', id: 'B1-F2' }, 'camera', 'on');
    expect(resolve(g, 'B1', 'B1-F2', 'camera')).toEqual({ on: true, source: 'floor' });
    expect(resolve(g, 'B1', 'B1-F1', 'camera')).toEqual({ on: false, source: 'building' });
    expect(resolve(g, 'B2', 'B2-F1', 'camera')).toEqual({ on: true, source: 'campus' });
    expect(overrideChoice(g, { kind: 'floor', id: 'B1-F2' }, 'camera')).toBe('on');
    expect(overrideChoice(g, { kind: 'floor', id: 'B1-F2' }, 'ar')).toBe('inherit');
    // Back to "inherit" removes the empty override.
    g = setGuidance(g, { kind: 'floor', id: 'B1-F2' }, 'camera', 'inherit');
    expect(g.floors).toEqual({});
    expect(pruneGuidance(setGuidance(g, { kind: 'floor', id: 'gone' }, 'ar', 'on'), new Set(['B1']), new Set(['B1-F1'])).floors).toEqual({});
  });

  it('the sample campus: both on, Camera guide off on Science Block Floor 2', () => {
    expect(guidanceForFloor(sampleManifest, 'B2-F1')).toEqual({ ar: true, camera: true });
    expect(guidanceForFloor(sampleManifest, 'B2-F2')).toEqual({ ar: true, camera: false });
    expect(guidanceForFloor(sampleManifest, 'outdoor')).toEqual({ ar: true, camera: true });
    expect(emptyGuidance()).toEqual({ ar: false, camera: false, buildings: {}, floors: {} });
  });
});

describe('readiness check', () => {
  const floor = sampleFloors.get('B1-F2')!;
  const label = 'Main Block · Floor 2';
  const on = setGuidance(undefined, { kind: 'campus' }, 'ar', 'on');

  it('the sample floor: only the Admissions sticker, drawn 2 m from any wall, is flagged; floors where the mode is off are not checked', () => {
    expect(guidanceReadiness(on, [{ floor, label }], 'ar').map((i) => i.id)).toEqual(['p4x8:sticker-position']);
    const bad = { ...floor, walls: [], qrRecords: [] };
    expect(guidanceReadiness(on, [{ floor: bad, label }], 'camera')).toEqual([]);
  });

  it('stickers off the wall, facing wrong, with an odd height or size; floors without walls or stickers', () => {
    const q = floor.qrRecords[0];
    const stickers: QrRecord[] = [
      { ...q, shortId: 'off1', x: q.x, y: q.y + 1.2 },
      { ...q, shortId: 'turn', bearing: (q.bearing + 40) % 360 },
      { ...q, shortId: 'tall', heightM: 3.2 },
      { ...q, shortId: 'tiny', sizeMm: 20 },
    ];
    const issues = guidanceReadiness(on, [{ floor: { ...floor, qrRecords: stickers }, label }], 'ar');
    expect(issues.map((i) => i.id).sort()).toEqual(['off1:sticker-position', 'tall:sticker-height', 'tiny:sticker-size', 'turn:sticker-bearing']);
    expect(issues.every((i) => i.target.kind === 'sticker' && i.at)).toBe(true);
    const bare = guidanceReadiness(on, [{ floor: { ...floor, walls: [], qrRecords: [] }, label }], 'ar');
    expect(bare.map((i) => i.kind)).toEqual(['no-walls', 'no-stickers']);
    expect(bare[0].message).toContain('Main Block · Floor 2');
    expect(bare.every((i) => i.target.kind === 'floor')).toBe(true);
  });
});

// A straight corridor along +y from (0,0) to (0,30), with a left turn at the end to (-10,30).
const corridorTrack = () => {
  const pts: Record<string, { x: number; y: number; floorId: string }> = { a: { x: 0, y: 0, floorId: 'F' }, b: { x: 0, y: 30, floorId: 'F' }, c: { x: -10, y: 30, floorId: 'F' } };
  const at = (id: string) => pts[id];
  return import('../track').then(({ buildTrackFrom }) =>
    buildTrackFrom(['a', 'b', 'c'], at, [
      { text: 'Walk 30 m, then turn left', nodeIds: ['a', 'b'], endNodeId: 'b', distanceM: 30, endAction: 'left' },
      { text: 'Walk 10 m', nodeIds: ['b', 'c'], endNodeId: 'c', distanceM: 10, endAction: 'arrive' },
    ] as never),
  );
};

describe('camera projection', () => {
  const cam = screenCamera(375, 812);
  const pose = (headingDeg: number, pitchDeg = 25, rollDeg = 0): CameraPose => ({ x: 0, y: 2, heightM: 1.35, headingDeg, pitchDeg, rollDeg });

  it('a point straight ahead on the floor is in the middle column, below the centre; behind = not drawn', () => {
    const p = projectPoint(pose(0), cam, { x: 0, y: 4 })!; // 2 m ahead: steeper than the 25° tilt
    close(p.x, cam.cx);
    expect(p.y).toBeGreaterThan(cam.cy - 1);
    expect(projectPoint(pose(0), cam, { x: 0, y: -3 })).toBeNull();
    const [, , depth] = toCamera(pose(0, 0), { x: 0, y: 7, z: 1.35 });
    close(depth, 5);
    expect(coverCamera(1280, 720, 375, 812).fx).toBeGreaterThan(cam.fx); // cropping a landscape picture zooms in
  });

  it('turning the phone right moves the corridor to the left of the picture, and back', () => {
    const v0 = vanishingPoint(pose(0), cam, 0)!;
    const v20 = vanishingPoint(pose(20), cam, 0)!;
    const vm20 = vanishingPoint(pose(-20), cam, 0)!;
    close(v0.x, cam.cx);
    expect(v20.x).toBeLessThan(cam.cx - 50);
    expect(vm20.x).toBeGreaterThan(cam.cx + 50);
    close(v20.x - cam.cx, -(vm20.x - cam.cx), 1e-6);
  });

  it('the arrows keep pointing down the corridor (at its vanishing point) as the heading turns', async () => {
    const track = await corridorTrack();
    for (const heading of [-30, -15, 0, 10, 25, 30]) {
      const p = pose(heading);
      const frame = cameraGuideFrame(track, 2, 'F', { ...p, x: 0, y: 2 }, cam, { aheadM: 14, pathWidthM: 0.9, arrowSizeM: 0.55, arrowSpacingM: 2 });
      expect(frame.arrows.length).toBeGreaterThan(2);
      expect(frame.bands.length).toBeGreaterThan(0);
      const vp = vanishingPoint(p, cam, 0)!;
      for (const a of frame.arrows) {
        const tip = a.points[0]; // chevron tip
        const tail = { x: (a.points[2].x + a.points[4].x) / 2, y: (a.points[2].y + a.points[4].y) / 2 };
        // tail → tip points at the vanishing point of the corridor
        const toVp = Math.atan2(vp.y - tail.y, vp.x - tail.x);
        const dir = Math.atan2(tip.y - tail.y, tip.x - tail.x);
        expect(Math.abs(Math.atan2(Math.sin(toVp - dir), Math.cos(toVp - dir)))).toBeLessThan(0.03);
      }
      if (Math.abs(heading) <= 10) expect(frame.hint).toBeNull();
    }
  });

  it('hints which way to turn when the route is out of the picture', async () => {
    const track = await corridorTrack();
    const style = { aheadM: 14, pathWidthM: 0.9, arrowSizeM: 0.55, arrowSpacingM: 2 };
    expect(cameraGuideFrame(track, 2, 'F', pose(-90), cam, style).hint).toBe('right');
    expect(cameraGuideFrame(track, 2, 'F', pose(90), cam, style).hint).toBe('left');
    expect(cameraGuideFrame(track, 2, 'F', pose(180), cam, style).hint).toBe('behind');
    // Near the corner the turn marker shows up, and the route end ring once it's within reach.
    const near = cameraGuideFrame(track, 26, 'F', { ...pose(0), y: 26 }, cam, style);
    expect(near.turns.map((t) => t.turn)).toEqual(['left']);
    expect(cameraGuideFrame(track, 30, 'F', { ...pose(270), x: 0, y: 30 }, cam, style).destination).not.toBeNull();
    expect(chevronOnFloor({ x: 0, y: 0 }, 0, 1)[0]).toEqual({ x: 0, y: 0.5 });
  });

  it('phone angles: upright = level, flat = straight down, tilted back 30° from upright = 30° down', () => {
    expect(phoneCameraAngles(90, 0).pitchDeg).toBeCloseTo(0, 6);
    expect(phoneCameraAngles(90, 0).rollDeg).toBeCloseTo(0, 6);
    expect(phoneCameraAngles(0, 0).pitchDeg).toBeCloseTo(90, 6);
    expect(phoneCameraAngles(60, 0).pitchDeg).toBeCloseTo(30, 6);
  });
});

/** The four corners (TL, TR, BR, BL) of a sticker as a camera at `pose` sees them. */
function seeSticker(q: QrRecord, pose: CameraPose, k: CameraIntrinsics) {
  const b = (q.bearing * Math.PI) / 180;
  const right = { x: -Math.cos(b), y: Math.sin(b) };
  const a = q.sizeMm / 2000;
  return [
    [-a, a],
    [a, a],
    [a, -a],
    [-a, -a],
  ].map(([X, Y]) => {
    const [xc, yc, zc] = toCamera(pose, { x: q.x + right.x * X, y: q.y + right.y * X, z: q.heightM + Y });
    return { x: k.cx + (k.fx * xc) / zc, y: k.cy - (k.fy * yc) / zc };
  });
}

describe('sticker pose from the picture', () => {
  const k = { fx: 600, fy: 600, cx: 360, cy: 640 };
  const q = findSticker(campus, 'a3f9')!; // (4, 6), facing 180, 1.4 m up, 60 mm

  it('recovers where the camera stands, how high, which way it looks and its tilt', () => {
    for (const truth of [
      { x: 4, y: 4.5, heightM: 1.35, headingDeg: 0, pitchDeg: 2 },
      { x: 4.6, y: 4.8, heightM: 1.2, headingDeg: 340, pitchDeg: -8 },
      { x: 3.2, y: 5, heightM: 1.5, headingDeg: 35, pitchDeg: 10 },
    ]) {
      const pose = stickerPoseFromCorners(seeSticker(q, truth, k), k, q.sizeMm)!;
      expect(fixQuality(pose).ok).toBe(true);
      const fix = cameraFixFromSticker(q, pose);
      close(fix.x, truth.x, 0.01);
      close(fix.y, truth.y, 0.01);
      close(fix.heightM, truth.heightM, 0.01);
      angleClose(fix.headingDeg, truth.headingDeg, 0.3);
      close(fix.pitchDeg, truth.pitchDeg, 0.3);
      expect(fix.stickerId).toBe('a3f9');
    }
  });

  it('a tiny or edge-on code is not trusted; nonsense corners give nothing', () => {
    const far = stickerPoseFromCorners(seeSticker(q, { x: 4, y: -2, heightM: 1.4, headingDeg: 0, pitchDeg: 0 }, k), k, q.sizeMm)!;
    expect(fixQuality(far).ok).toBe(false);
    expect(stickerPoseFromCorners([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }, { x: 1, y: 1 }], k, 60)).toBeNull();
  });

  it('AR: a sticker read by the camera puts the drifted line-up back', () => {
    const truth: ArAlignment = { floorId: 'B1-F2', mapOrigin: { x: 4, y: 6 }, xrOrigin: { x: 0, z: 0 }, yawDeg: 30, floorY: 0, stickerId: 'a3f9' };
    const drifted: ArAlignment = { ...truth, xrOrigin: { x: 0.6, z: -0.5 }, yawDeg: 38 };
    // The camera sees the sticker where the true line-up has it, facing its true AR bearing.
    const seen = { floor: mapToXr(truth, q), bearingXr: (q.bearing + truth.yawDeg) % 360 };
    const r = reanchorFromSticker(drifted, q, seen, 1, 1);
    expect(r.accepted).toBe(true);
    close(r.positionM, Math.hypot(0.6, 0.5), 0.02);
    close(r.headingDeg, -8, 0.05);
    const back = mapToXr(r.alignment, { x: 7, y: 2 });
    const want = mapToXr(truth, { x: 7, y: 2 });
    close(back.x, want.x, 1e-6);
    close(back.z, want.z, 1e-6);
    expect(reanchorFromSticker(drifted, q, { floor: { x: 20, z: 0 }, bearingXr: 0 }).accepted).toBe(false);
  });

  it('AR: the sticker pose in camera terms lands in AR space through the camera matrix', () => {
    // Camera at the AR origin looking along −z (identity), sticker 2 m ahead facing the camera.
    const pose = { right: [1, 0, 0] as [number, number, number], up: [0, -1, 0] as [number, number, number], out: [0, 0, -1] as [number, number, number], t: [0, 0.1, 2] as [number, number, number], distanceM: 2, sidePx: 40 };
    const s = stickerInXr(pose, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    close(s.floor.x, 0);
    close(s.floor.z, -2);
    close(s.bearingXr, 180); // facing back towards +z, the camera
  });
});

describe('shared accuracy and comfort', () => {
  const from = nodeKey('B1-F2', findSticker(campus, 'a3f9')!.nodeId);
  const track = planJourney(campus, from, nodeKey('B1-F2', findRoom(campus, 'B1-F2-R214')!.room.doorNodes[0]))!.track;
  const downstairs = planJourney(campus, nodeKey('B1-F2', findSticker(campus, 'k7m2')!.nodeId), nodeKey('B1-F1', findRoom(campus, 'B1-F1-R101')!.room.doorNodes[0]))!.track;

  it('a measured point snaps onto the corridor being walked, not far along the route', () => {
    const at = pointAtDistance(track, 5);
    const s = snapToCorridor(track, { x: at.x + 0.8, y: at.y }, 'B1-F2', 4)!;
    expect(Math.abs(s.distance - 5)).toBeLessThan(1);
    close(s.corridorDeg, at.headingDeg, 1e-6);
    expect(snapToCorridor(track, { x: at.x + 30, y: at.y + 30 }, 'B1-F2', 4)).toBeNull();
    expect(snapToCorridor(track, at, 'B2-F1', 4)).toBeNull();
  });

  it('walking straight: a steady heading for the whole window', () => {
    const w = new StraightWalk(2, 12);
    for (let t = 0; t <= 2; t += 0.1) w.add(t, 90 + Math.sin(t * 5) * 4);
    expect(w.isStraight(2)).toBe(true);
    w.add(2.1, 150);
    expect(w.isStraight(2.1)).toBe(false);
  });

  it('raise to see the camera, lower to see the map, without flicker', () => {
    const r = new RaiseDetector(false);
    expect(r.update(0, 20)).toBe(false);
    expect(r.update(0.3, 20)).toBe(false);
    expect(r.update(0.5, 20)).toBe(true);
    expect(r.raised).toBe(true);
    expect(r.update(0.6, 70)).toBe(false);
    expect(r.update(0.7, 30)).toBe(false); // a wobble back up resets the wait
    expect(r.update(0.8, 70)).toBe(false);
    expect(r.update(1.3, 70)).toBe(true);
    expect(r.raised).toBe(false);
  });

  it('"Look up" after 30 s of walking with the camera; lowering the phone counts as looking up', () => {
    const l = new LookUpReminder(30, 6);
    let shown = false;
    for (let t = 0; t <= 29; t += 0.5) shown = l.update(t, true, true);
    expect(shown).toBe(false);
    expect(l.update(30.5, true, true)).toBe(true);
    expect(l.update(33, false, true)).toBe(true);
    expect(l.update(37, true, true)).toBe(false); // shown for 6 s, then counting again
    for (let t = 37; t <= 60; t += 0.5) l.update(t, true, t < 50 ? true : false);
    expect(l.update(61, true, true)).toBe(false);
  });

  it('"Stairs ahead" within reach of a floor change', () => {
    const stop = downstairs.stops[0];
    expect(stop).toBeGreaterThan(20);
    expect(stairsAhead(downstairs, stop - 20, 10)).toBeNull();
    expect(stairsAhead(downstairs, stop - 6, 10)).toMatchObject({ meters: 6, kind: 'stairs', up: false });
    expect(stairsAhead(downstairs, downstairs.length, 10)).toBeNull();
    expect(stairsAhead(track, 0, 100)).toBeNull();
  });

  it('outdoors only: GPS moves you along the outdoor part of the route; the compass gives a heading', () => {
    const out = planJourney(campus, nodeKey('B1-F1', 'B1-F1-N003'), nodeKey('B2-F2', findRoom(campus, 'B2-F2-R201')!.room.doorNodes[0]))!.track;
    const firstOut = out.floorIds.indexOf('outdoor');
    expect(firstOut).toBeGreaterThan(0);
    const d0 = out.cumulative[firstOut] + 1;
    const ahead = pointAtDistance(out, d0 + 15);
    const fix = gpsGuideFix(out, d0, { point: ahead, accuracyM: 6 }, 10, 350)!;
    expect(Math.abs(fix.distance - (d0 + 15))).toBeLessThan(1);
    expect(fix.headingDeg).toBe(0);
    expect(gpsGuideFix(out, d0, { point: ahead, accuracyM: 40 }, null, 0)).toBeNull(); // too rough
    expect(gpsGuideFix(out, 1, { point: ahead, accuracyM: 5 }, null, 0)).toBeNull(); // indoors
    // A fix close to the estimate doesn't nudge it.
    expect(gpsGuideFix(out, d0, { point: pointAtDistance(out, d0 + 1), accuracyM: 6 }, null, 0)!.distance).toBe(d0);
  });

  it('the small map: heading up, you in the middle, walls and the route around you', () => {
    const floor = sampleFloors.get('B1-F2') as Floor;
    const d = 3;
    const here = pointAtDistance(track, d);
    const m = minimapItems(floor, track, d, 'B1-F2', here.headingDeg, 18);
    expect(m.walls.length).toBeGreaterThan(3);
    expect(m.route.length).toBeGreaterThan(0);
    const first = m.route[0][0];
    close(first.x, 0, 1e-6);
    close(first.y, 0, 1e-6);
    // The way ahead points up the small map.
    const next = m.route[0][1];
    expect(Math.abs(next.x)).toBeLessThan(1e-6);
    expect(next.y).toBeGreaterThan(0);
    expect(m.done.length).toBe(1);
    // A long wall whose ends are both far away still shows where it passes close by.
    const long = { ...floor, walls: [{ id: 'W-long', start: { x: here.x - 60, y: here.y + 2 }, end: { x: here.x + 60, y: here.y + 2 }, openings: [] }] } as Floor;
    expect(minimapItems(long, track, d, 'B1-F2', here.headingDeg, 18).walls.length).toBe(1);
  });
});

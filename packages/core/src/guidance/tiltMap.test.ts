// The tilt-down mini map: when it shows, how it unfolds, what is where on it, the pill and the edge arrow.
import { describe, expect, it } from 'vitest';
import { buildCampus, findRoom, nodeKey } from '../campus';
import { planJourney } from '../journey';
import { sampleFloors, sampleManifest } from '../../samples/sample';
import { themePresets } from '../design';
import { parseColor } from '../colors';
import { defaultTheme, resolveTheme } from '../theme';
import { bearingDeg, pointAtDistance } from '../track';
import { TiltMapDetector, cameraTiltAndFacing, edgePointer, nextTurnPill, onTiltMap, tiltMapLook, tiltMapMatrix, tiltMapPlace, tiltMapTarget, tiltMapTurn, tiltMapView, unfoldFrame } from './tiltMap';

const campus = buildCampus(sampleManifest, sampleFloors);
const door = (id: string) => findRoom(campus, id)!.room.doorNodes[0];
const track = planJourney(campus, nodeKey('B1-F2', door('B1-F2-R201')), nodeKey('B1-F2', door('B1-F2-R214')))!.track;
const downstairs = planJourney(campus, nodeKey('B1-F2', door('B1-F2-R201')), nodeKey('B1-F1', 'B1-F1-N003'))!.track;
const D = 2; // in the corridor, past the turn at the door
const settings = { showBelowDeg: 60, holdMs: 300, hideAboveDeg: 45 };

describe('when the mini map shows', () => {
  it('more than 60° down for 300 ms shows it, above 45° hides it', () => {
    const d = new TiltMapDetector(settings);
    expect(d.update(0, 65)).toBe(false);
    expect(d.update(290, 65)).toBe(false);
    expect(d.update(300, 65)).toBe(true);
    expect(d.shown).toBe(true);
    for (let t = 310; t < 3000; t += 16) expect(d.update(t, 46 + (t % 20))).toBe(false); // between the two: stays
    d.update(3000, 40);
    expect(d.update(3100, 40)).toBe(true);
    expect(d.shown).toBe(false);
  });

  it('shaking around the limits while walking never flickers', () => {
    const d = new TiltMapDetector(settings);
    let changes = 0;
    for (let t = 0; t < 10_000; t += 16) if (d.update(t, 60 + 6 * Math.sin(t / 80))) changes++;
    expect(changes).toBe(0); // dips below 60° restart the wait
    for (let t = 10_000; t < 20_000; t += 16) if (d.update(t, 68 + 8 * Math.sin(t / 80))) changes++;
    expect(changes).toBe(1);
  });

  it('thresholds set too close together still leave room between them', () => {
    const d = new TiltMapDetector({ showBelowDeg: 50, holdMs: 0, hideAboveDeg: 70 });
    expect(d.update(0, 52)).toBe(true);
    expect(d.update(10, 52)).toBe(false);
    expect(d.update(500, 47)).toBe(false);
  });

  it('AR: tilt and facing from the camera, also looking straight down', () => {
    const at = (pitch: number) => {
      const p = (pitch * Math.PI) / 180;
      return cameraTiltAndFacing({ x: Math.cos(p), y: -Math.sin(p), z: 0 }, { x: Math.sin(p), y: Math.cos(p), z: 0 });
    };
    for (const pitch of [0, 30, 60, 85, 90]) {
      expect(at(pitch).pitchDeg).toBeCloseTo(pitch, 4);
      expect(at(pitch).facing.x).toBeCloseTo(1, 6);
    }
    expect(at(-20).pitchDeg).toBeCloseTo(-20, 4);
  });
});

describe('unfold from the floor', () => {
  it('starts flat and faded, ends face-on, the path leaves first', () => {
    expect(unfoldFrame(0, 78)).toMatchObject({ opacity: 0, tiltDeg: 78, drop: 1, dim: 0, path: 1 });
    expect(unfoldFrame(1, 78)).toMatchObject({ opacity: 1, tiltDeg: 0, drop: 0, scale: 1, dim: 1, path: 0 });
    let last = 79;
    for (let t = 0; t <= 1; t += 0.05) {
      const f = unfoldFrame(t, 78);
      expect(f.tiltDeg).toBeLessThan(last);
      last = f.tiltDeg;
    }
  });
  it('reduced motion: only a fade', () => {
    expect(unfoldFrame(0.5, 78, true)).toMatchObject({ opacity: 0.5, tiltDeg: 0, drop: 0, scale: 1, sink: 0 });
  });
});

describe('the view', () => {
  const here = pointAtDistance(track, 3);
  const v = tiltMapView(here, here.headingDeg, 280, 18, 0.62);
  it('you at your place, what is in front at the top; the canvas transform agrees', () => {
    expect(onTiltMap(v, here)).toEqual(v.me);
    const h = (here.headingDeg * Math.PI) / 180;
    const ahead = onTiltMap(v, { x: here.x + 18 * Math.sin(h), y: here.y + 18 * Math.cos(h) });
    expect(ahead.x).toBeCloseTo(140, 6);
    expect(ahead.y).toBeCloseTo(0, 6);
    const right = onTiltMap(v, { x: here.x + Math.cos(h), y: here.y - Math.sin(h) });
    expect(right.x).toBeGreaterThan(140);
    const turned = tiltMapView(here, 37, 280, 18, 0.62);
    const [a, b, c, d, e, f] = tiltMapMatrix(turned);
    const p = { x: here.x + 4, y: here.y - 7 };
    const q = onTiltMap(turned, p);
    expect(a * p.x + c * p.y + e).toBeCloseTo(q.x, 6);
    expect(b * p.x + d * p.y + f).toBeCloseTo(q.y, 6);
  });
  it('a point off the card sits on the rim, in its direction', () => {
    const h = (here.headingDeg * Math.PI) / 180;
    const far = { x: here.x + 60 * Math.cos(h), y: here.y - 60 * Math.sin(h) }; // to the right
    const r = tiltMapPlace(v, far, 20);
    expect(r.off).toBe(true);
    expect(r.angleDeg).toBeCloseTo(90, 4);
    expect(Math.hypot(r.at.x - 140, r.at.y - 140)).toBeCloseTo(120, 6);
    expect(tiltMapPlace(v, here, 20).off).toBe(false);
  });
});

describe('what it marks and says', () => {
  it('the destination, or the stairs when the route leaves the floor first', () => {
    expect(tiltMapTarget(track, 0)).toMatchObject({ kind: 'destination', meters: track.length });
    const s = tiltMapTarget(downstairs, 0);
    expect(s.kind).toBe('stairs');
    expect(s.meters).toBeCloseTo(downstairs.stops[0], 6);
    expect(tiltMapTarget(downstairs, downstairs.length).kind).toBe('destination');
  });
  it('the next corner with its distance', () => {
    const t = tiltMapTurn(track, D)!;
    expect(t.meters).toBeGreaterThan(0);
    expect(tiltMapTurn(track, D + 1)!.meters).toBeCloseTo(t.meters - 1, 6);
    expect(tiltMapTurn(track, track.length)).toBeNull();
  });
  it('the pill: "Turn right in 6 m"', () => {
    const t = tiltMapTurn(track, D)!;
    const p = nextTurnPill(track, D + t.meters - 6);
    expect(p.icon).toBe(t.turn);
    expect(p.text).toBe(`Turn ${t.turn} in 6 m`);
    expect(nextTurnPill(track, D + t.meters - 0.2).text).toBe(`Turn ${t.turn} now`);
    expect(nextTurnPill(track, track.length - 4)).toEqual({ icon: 'arrive', text: 'Arrive in 4 m' });
    expect(nextTurnPill(downstairs, downstairs.stops[0] - 0.8).icon).toBe('stairs');
  });
  it('the edge arrow: the path out of view first, then the destination behind or to the side, without flicker', () => {
    const at = pointAtDistance(track, D);
    expect(edgePointer(track, D, at.headingDeg - 90)).toEqual({ kind: 'route', side: 'right' });
    expect(edgePointer(track, D, at.headingDeg + 90)).toEqual({ kind: 'route', side: 'left' });
    expect(edgePointer(track, D, at.headingDeg + 180)).toEqual({ kind: 'route', side: 'behind' });
    const shown = edgePointer(track, D, at.headingDeg - 34);
    expect(shown).toEqual({ kind: 'route', side: 'right' });
    expect(edgePointer(track, D, at.headingDeg - 30)?.kind).not.toBe('route');
    expect(edgePointer(track, D, at.headingDeg - 30, shown)).toEqual(shown);
    // Somewhere on the way the destination lies well to the side while the path is straight ahead.
    let side = false;
    for (let d = 0; d < track.length - 2; d += 0.5) {
      const h = pointAtDistance(track, d);
      const e = edgePointer(track, d, h.headingDeg);
      const off = Math.abs(((bearingDeg(h, tiltMapTarget(track, d).point) - h.headingDeg + 540) % 360) - 180);
      if (e?.kind === 'destination') expect(off).toBeGreaterThan(60);
      side ||= e !== null;
    }
    expect(side).toBe(true);
    expect(edgePointer(track, track.length, 0)).toBeNull();
  });
});

describe('the look', () => {
  it('every theme styles the mini map: links lead to its own colours', () => {
    for (const t of [defaultTheme, ...themePresets.map((p) => p.theme), resolveTheme({ ui: { primary: '#b91c1c' } })]) {
      const look = tiltMapLook(t);
      expect(look.glowColor, t.name).toBe(t.ui.primary);
      for (const [k, v] of Object.entries(look)) if (typeof v === 'string') expect(parseColor(v), `${t.name} ${k}`).not.toBeNull();
    }
    expect(tiltMapLook(resolveTheme({ tiltMap: { glowColor: '#00ff00' } })).glowColor).toBe('#00ff00');
  });
});

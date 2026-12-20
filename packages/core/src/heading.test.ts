import { describe, it, expect } from 'vitest';
import { HeadingFilter, WalkDetector, deviceYawDeg, headingFacingSticker, smoothBearing } from './heading';
import { angleDiffDeg } from './track';

const close = (a: number | null, b: number, tol = 1e-6) => expect(Math.abs(angleDiffDeg(a!, b))).toBeLessThan(tol);

describe('deviceYawDeg', () => {
  it('phone flat, top pointing north → 0; turned 90° anticlockwise (alpha 90) → 270', () => {
    close(deviceYawDeg(0, 0, 0), 0);
    close(deviceYawDeg(90, 0, 0), 270);
    close(deviceYawDeg(270, 0, 0), 90);
  });

  it('phone upright or tilted keeps the same direction as flat', () => {
    close(deviceYawDeg(30, 90, 0), deviceYawDeg(30, 0, 0)!);
    close(deviceYawDeg(30, 45, 0), deviceYawDeg(30, 0, 0)!);
    close(deviceYawDeg(30, 70, 5), deviceYawDeg(30, 70, 0)!, 6);
  });

  it('turning the phone clockwise increases the yaw', () => {
    const a = deviceYawDeg(10, 60, 0)!;
    const b = deviceYawDeg(0, 60, 0)!;
    expect(angleDiffDeg(a, b)).toBeCloseTo(10, 6);
  });
});

describe('HeadingFilter', () => {
  it('a sticker sets the heading to face its wall', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180); // sticker faces down the drawing → you face up
    close(f.heading, 0);
    expect(headingFacingSticker(270)).toBe(90);
    expect(f.source).toBe('sticker');
  });

  it('the gyro tracks turning on the spot', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180);
    for (let yaw = 137; yaw <= 227; yaw += 3) f.updateGyro(yaw); // sensor's own zero is arbitrary
    close(f.heading, 90);
  });

  it('wraps across 0/360 and ignores single-sample glitches', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180);
    f.updateGyro(350);
    f.updateGyro(10); // +20°
    close(f.heading, 20);
    f.updateGyro(200); // 170° jump in one sample: glitch
    f.updateGyro(205); // +5° from the glitch value is still applied as a turn
    close(f.heading, 25);
  });

  it('after a sensor restart the first reading only sets a new zero', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180);
    f.updateGyro(10);
    f.resetGyro();
    f.updateGyro(50); // would have been +40°
    close(f.heading, 0);
  });

  it('the compass is learned at a sticker and only nudges gently', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180); // heading 0
    f.updateCompass(73, 0.1); // learns offset: map 0 = compass 73
    f.updateGyro(0);
    f.updateGyro(-10); // gyro drifts 10° the wrong way
    close(f.heading, 350);
    for (let i = 0; i < 10; i++) f.updateCompass(73, 0.1); // one second of compass saying "still 0"
    const err = Math.abs(angleDiffDeg(f.heading!, 0));
    expect(err).toBeLessThan(10);
    expect(err).toBeGreaterThan(9); // only a light hint: about 0.3° per second
  });

  it('ignores compass readings that disagree a lot (magnetic noise indoors)', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180);
    f.updateCompass(73, 0.1);
    f.updateCompass(173, 10); // 100° off: steel beam, ignore
    close(f.heading, 0);
  });

  it('without a sticker the compass is not trusted at all', () => {
    const f = new HeadingFilter();
    f.assumeRouteDirection(90);
    f.updateCompass(10, 1);
    f.updateCompass(10, 1);
    close(f.heading, 90);
  });

  it('walking along a corridor pulls the heading onto it, but not a perpendicular one', () => {
    const f = new HeadingFilter();
    f.anchorToSticker(180 + 100); // heading 100
    for (let i = 0; i < 50; i++) f.alignToCorridor(90, 0.1); // 5 s walking east
    expect(Math.abs(angleDiffDeg(f.heading!, 90))).toBeLessThan(0.5);
    expect(f.alignToCorridor(180, 0.1)).toBe(false); // 90° away: not this corridor
  });

  it('stays correct after walking round two corners with a drifting, swaying gyro', () => {
    // Route from the sticker on the north wall: face the wall (0°), turn right (90°), walk 26 m east,
    // turn left (0°), walk 11 m north, turn right (90°) into the room.
    const run = (withCorridor: boolean) => {
      const f = new HeadingFilter();
      const dt = 1 / 60;
      let t = 0;
      let truth = 0;
      const gyroZero = 137; // sensor's arbitrary zero
      const driftPerS = 1.5; // a poor gyro
      const yaw = () => gyroZero + truth + driftPerS * t + 6 * Math.sin(2 * Math.PI * 2 * t); // + step sway
      f.anchorToSticker(180);
      f.updateGyro(yaw());
      const turn = (to: number, seconds: number) => {
        const from = truth;
        const n = Math.round(seconds / dt);
        for (let i = 1; i <= n; i++) {
          t += dt;
          truth = from + angleDiffDeg(from, to) * (i / n);
          f.updateGyro(yaw());
        }
      };
      const walk = (meters: number, corridor: number) => {
        const n = Math.round(meters / 1.4 / dt);
        for (let i = 0; i < n; i++) {
          t += dt;
          f.updateGyro(yaw());
          if (withCorridor) f.alignToCorridor(corridor, dt);
        }
      };
      turn(90, 1.5);
      walk(26, 90);
      const afterFirstLeg = angleDiffDeg(f.heading!, 90);
      turn(0, 1.5);
      walk(11, 0);
      const afterSecondLeg = angleDiffDeg(f.heading!, 0);
      turn(90, 1.5);
      return { afterFirstLeg, afterSecondLeg, final: angleDiffDeg(f.heading!, 90) };
    };
    const corrected = run(true);
    // The sway (±6°) is still in the raw estimate; the display smoothing removes it.
    expect(Math.abs(corrected.afterFirstLeg)).toBeLessThan(8);
    expect(Math.abs(corrected.afterSecondLeg)).toBeLessThan(8);
    expect(Math.abs(corrected.final)).toBeLessThan(10);
    const raw = run(false); // proof the corridor correction is what keeps it right
    expect(Math.abs(raw.final)).toBeGreaterThan(40);
  });
});

describe('smoothBearing', () => {
  it('ignores wobble inside the dead band', () => {
    expect(smoothBearing(90, 91.5, 1 / 60, 6, 2)).toBe(90);
  });

  it('eases towards real turns, the short way round', () => {
    let d = 350;
    for (let i = 0; i < 120; i++) d = smoothBearing(d, 20, 1 / 60, 6, 1);
    expect(Math.abs(angleDiffDeg(d, 20))).toBeLessThanOrEqual(1.01);
  });

  it('keeps the map steady while walking with ±6° sway', () => {
    let d = 90;
    let min = 90;
    let max = 90;
    for (let i = 0; i < 600; i++) {
      const t = i / 60;
      d = smoothBearing(d, 90 + 6 * Math.sin(2 * Math.PI * 2 * t), 1 / 60, 1.5, 2);
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
    expect(max - min).toBeLessThan(3);
  });
});

describe('WalkDetector', () => {
  it('tells walking from standing still and from turning on the spot', () => {
    const w = new WalkDetector();
    for (let i = 0; i < 90; i++) w.add(i * 16, 9.81 + 0.05 * Math.sin(i)); // still
    expect(w.isWalking(90 * 16)).toBe(false);
    const w2 = new WalkDetector();
    for (let i = 0; i < 90; i++) w2.add(i * 16, 9.81 + 2 * Math.sin(2 * Math.PI * 2 * (i * 0.016))); // steps at 2 Hz
    expect(w2.isWalking(90 * 16)).toBe(true);
  });

  it('needs enough recent samples', () => {
    const w = new WalkDetector();
    w.add(0, 12);
    w.add(16, 7);
    expect(w.isWalking(32)).toBe(false);
  });
});

describe('HeadingFilter.anchorToHeading', () => {
  it('sets a measured heading, or blends towards it; remembers the compass', () => {
    const f = new HeadingFilter();
    f.anchorToHeading(370);
    expect(f.heading).toBe(10);
    expect(f.source).toBe('sticker');
    f.anchorToHeading(50, 0.5);
    expect(f.heading).toBeCloseTo(30, 6);
    f.updateCompass(123, 0.1);
    expect(f.compassDeg).toBe(123);
  });
});

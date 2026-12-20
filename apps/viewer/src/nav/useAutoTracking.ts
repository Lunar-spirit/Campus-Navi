// useAutoTracking — Auto mode: the phone's motion sensors (no camera, no GPS) move the marker along
// the route. Steps and turns go into the core AutoTracker; every frame the marker eases towards its
// distance. Next/Back, dragging the scrubber or confirming a floor change correct it. Sensors run only
// while Auto is the chosen mode, the Camera guide is on, or AR has lost its tracking (otherwise AR drives
// the distance itself).
import { useCallback, useEffect, useRef, useState } from 'react';
import { AutoTracker, StepCounter, TurnDetector, deviceYawDeg, routeCorners, simulateWalk, type AutoWarning, type RouteTrack } from '@campus-nav/core';
import type { NavEngine } from './useNavEngine';

export type AutoStatus = 'off' | 'starting' | 'needs-permission' | 'active' | 'denied' | 'no-data';

const STEP_KEY = 'campus-nav:step-length';
const NO_DATA_AFTER_MS = 2500;
const STANDING_AFTER_MS = 3000; // no step for this long = standing still
const EASE_PER_S = 6; // how quickly the marker catches up with the tracker

type PermissionApi = { requestPermission?: () => Promise<'granted' | 'denied'> };
const motionApi = () => (typeof window === 'undefined' ? undefined : (window.DeviceMotionEvent as unknown as PermissionApi | undefined));

/** iPhone: motion sensors need a "yes" given from a tap. */
export function motionNeedsPermission(): boolean {
  return typeof motionApi()?.requestPermission === 'function';
}

/** Asks for motion access (call it from a tap). True when allowed or not needed. */
export async function requestMotionPermission(): Promise<boolean> {
  try {
    const api = motionApi();
    if (typeof api?.requestPermission !== 'function') return true;
    const motion = await api.requestPermission();
    await (window.DeviceOrientationEvent as unknown as PermissionApi | undefined)?.requestPermission?.().catch(() => 'denied');
    return motion === 'granted';
  } catch {
    return false;
  }
}

function loadStepLength(): number | undefined {
  try {
    const v = Number(localStorage.getItem(STEP_KEY));
    return v > 0 ? v : undefined;
  } catch {
    return undefined;
  }
}

function saveStepLength(m: number): void {
  try {
    localStorage.setItem(STEP_KEY, m.toFixed(3));
  } catch {
    /* not remembered */
  }
}

export interface AutoInfo {
  steps: number;
  uncertaintyM: number;
  stepLengthM: number;
}

export interface AutoTracking {
  status: AutoStatus;
  warning: AutoWarning;
  info: AutoInfo;
  /** Halo radius in meters while Auto is running (null otherwise). Read every frame by the map. */
  haloM: () => number | null;
  /** A sticker on this route was scanned at this distance: learn the step length there. */
  scannedAt: (distanceM: number) => void;
  retry: () => void;
}

export function useAutoTracking(enabled: boolean, engine: NavEngine, track: RouteTrack | null): AutoTracking {
  const [status, setStatus] = useState<AutoStatus>('off');
  const [warning, setWarning] = useState<AutoWarning>(null);
  const [info, setInfo] = useState<AutoInfo>({ steps: 0, uncertaintyM: 1, stepLengthM: loadStepLength() ?? 0.7 });
  const [attempt, setAttempt] = useState(0);
  const trackerRef = useRef<AutoTracker | null>(null);
  const stepsRef = useRef(0);
  const activeRef = useRef(false);

  // A new route (also after every sticker scan: the route starts at the sticker) = a fresh tracker.
  useEffect(() => {
    trackerRef.current = track ? new AutoTracker(track, undefined, loadStepLength()) : null;
    stepsRef.current = 0;
    setWarning(null);
  }, [track]);

  // Sensors: only while Auto is chosen and a route is showing.
  useEffect(() => {
    if (!enabled || !track) {
      setStatus('off');
      activeRef.current = false;
      return;
    }
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      setStatus('no-data');
      return;
    }
    const counter = new StepCounter();
    const turns = new TurnDetector();
    let gotMotion = false;
    let lastStepAt = -Infinity;
    setStatus('starting');
    const sync = () => {
      const t = trackerRef.current;
      if (!t) return;
      setWarning(t.warning);
      setInfo({ steps: stepsRef.current, uncertaintyM: t.uncertaintyM, stepLengthM: t.stepLength });
    };
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x == null || a.y == null || a.z == null) return;
      if (!gotMotion) {
        gotMotion = true;
        activeRef.current = true;
        setStatus('active');
      }
      const n = counter.add(e.timeStamp || performance.now(), Math.hypot(a.x, a.y, a.z));
      if (n > 0 && trackerRef.current) {
        lastStepAt = performance.now();
        stepsRef.current += n;
        trackerRef.current.step(n);
        sync();
      }
    };
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.alpha === null || e.beta === null || e.gamma === null) return;
      const yaw = deviceYawDeg(e.alpha, e.beta, e.gamma);
      if (yaw === null) return;
      const turn = turns.add(e.timeStamp || performance.now(), yaw);
      const t = trackerRef.current;
      if (turn && t) {
        const before = t.stepLength;
        const warned = t.warning;
        const r = t.turn(turn.angleDeg);
        // Turning while standing still is looking around (or at a sticker through the camera), not a wrong turn.
        if (!r.snapped && performance.now() - lastStepAt > STANDING_AFTER_MS) t.warning = warned;
        if (t.stepLength !== before) saveStepLength(t.stepLength);
        sync();
      }
    };
    window.addEventListener('devicemotion', onMotion);
    window.addEventListener('deviceorientation', onOrientation);
    const timer = window.setTimeout(() => {
      if (!gotMotion) setStatus(motionNeedsPermission() ? 'needs-permission' : 'no-data');
    }, NO_DATA_AFTER_MS);
    return () => {
      activeRef.current = false;
      window.clearTimeout(timer);
      window.removeEventListener('devicemotion', onMotion);
      window.removeEventListener('deviceorientation', onOrientation);
    };
  }, [enabled, track, attempt]);

  // Every frame: the marker eases towards the tracker; a move made by hand corrects the tracker.
  useEffect(() => {
    if (!enabled) return;
    let shown: number | null = null; // the distance this hook last put on the engine
    let byHand = false;
    return engine.subscribe(({ dt }) => {
      const t = trackerRef.current;
      const s = engine.state;
      if (!t || !activeRef.current || s.track !== t.track) {
        shown = null;
        return;
      }
      if (s.moving) {
        byHand = true; // a Next/Back glide (or a floor-change tap) is running
        return;
      }
      if (byHand || (shown !== null && Math.abs(s.distance - shown) > 0.05)) {
        byHand = false;
        t.correct(s.distance); // dragged, Next/Back, or "I'm on Floor 2"
        shown = s.distance;
        setWarning(null);
        setInfo((i) => ({ ...i, uncertaintyM: t.uncertaintyM }));
        return;
      }
      if (shown === null && Math.abs(t.distance - s.distance) > 0.05) t.correct(s.distance); // started mid-route (Camera guide, AR fallback)
      shown ??= s.distance;
      const next = Math.abs(t.distance - shown) < 0.01 ? t.distance : shown + (t.distance - shown) * (1 - Math.exp(-dt * EASE_PER_S));
      if (next !== s.distance) s.setDistance(next);
      shown = s.distance;
    });
  }, [enabled, engine]);

  const haloM = useCallback(() => (activeRef.current && trackerRef.current ? trackerRef.current.uncertaintyM : null), []);
  const scannedAt = useCallback((d: number) => {
    const t = trackerRef.current;
    if (!t) return;
    t.scannedAt(d);
    saveStepLength(t.stepLength);
  }, []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  if (import.meta.env.DEV) (window as unknown as { __auto: unknown }).__auto = { status, tracker: trackerRef.current, steps: stepsRef.current, simulateWalk, routeCorners }; // for automated checks

  return { status, warning, info, haloM, scannedAt, retry };
}

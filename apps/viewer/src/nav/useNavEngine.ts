// useNavEngine — runs the core NavigationState on requestAnimationFrame and lets the map and
// the instruction card listen to every frame without re-rendering React each time.
import { useEffect, useRef } from 'react';
import { NavigationState, type RouteTrack } from '@campus-nav/core';

export interface NavFrame {
  distance: number; // meters along the route
  dt: number; // seconds since the previous frame
  now: number; // clock time in ms
}

type Listener = (frame: NavFrame) => void;

export interface NavEngine {
  state: NavigationState;
  subscribe(listener: Listener): () => void;
}

function createEngine(): NavEngine & { listeners: Set<Listener> } {
  const listeners = new Set<Listener>();
  return {
    state: new NavigationState(),
    listeners,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useNavEngine(track: RouteTrack | null, reducedMotion: boolean): NavEngine {
  const engineRef = useRef<ReturnType<typeof createEngine> | null>(null);
  if (!engineRef.current) engineRef.current = createEngine();
  const engine = engineRef.current;

  useEffect(() => {
    engine.state.setTrack(track); // new route → marker back to the start
  }, [engine, track]);

  useEffect(() => {
    engine.state.instant = reducedMotion; // "Reduce motion" → Next/Back jump instead of gliding
  }, [engine, reducedMotion]);

  // One frame loop for the whole app; cancelled when the app unmounts.
  useEffect(() => {
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); // cap long pauses (tab in background)
      last = now;
      engine.state.update(now, dt);
      const frame = { distance: engine.state.distance, dt, now };
      engine.listeners.forEach((listener) => listener(frame));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [engine]);

  return engine;
}

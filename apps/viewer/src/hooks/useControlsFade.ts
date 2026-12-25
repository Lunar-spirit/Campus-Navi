// useControlsFade.ts — the map's buttons fade back while the marker walks and nothing was touched for a while;
// a touch on the map or the buttons brings them back (using the directions does not: that is walking).
import { useEffect, useState } from 'react';
import type { NavEngine } from '../nav/useNavEngine';

const MOVED_M = 0.02; // less than this per frame is standing still
const STILL_MS = 1500; // walking = moved within this time

export function useControlsFade(engine: NavEngine, enabled: boolean, delayS: number): boolean {
  const [faded, setFaded] = useState(false);
  useEffect(() => {
    if (!enabled) return setFaded(false);
    let on = false;
    let touchedAt = performance.now();
    let movedAt = -Infinity;
    let last = engine.state.distance;
    const set = (v: boolean) => {
      if (v !== on) setFaded((on = v));
    };
    const stop = engine.subscribe(({ distance }) => {
      const now = performance.now();
      if (Math.abs(distance - last) >= MOVED_M) {
        last = distance;
        movedAt = now;
      }
      if (now - movedAt < STILL_MS && now - touchedAt > delayS * 1000) set(true);
    });
    const touch = (e: Event) => {
      if ((e.target as Element).closest?.('[data-sheet]')) return;
      touchedAt = performance.now();
      set(false);
    };
    document.addEventListener('pointerdown', touch, true);
    document.addEventListener('focusin', touch, true);
    return () => {
      stop();
      document.removeEventListener('pointerdown', touch, true);
      document.removeEventListener('focusin', touch, true);
    };
  }, [engine, enabled, delayS]);
  return faded;
}

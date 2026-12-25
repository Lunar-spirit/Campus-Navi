// usePhoneTilt — the back camera's tilt and roll from the phone's orientation sensor, for the Camera guide
// (the path on the floor, and the mini map when the phone points down). Runs only while enabled; tiny and
// always loaded (the Camera guide itself is lazy).
import { useEffect, useMemo, useRef } from 'react';
import { phoneCameraAngles } from '@campus-nav/core';

export interface PhoneTilt {
  /** Latest camera tilt (degrees down from level) and roll, or null before any reading. */
  read: () => { pitchDeg: number; rollDeg: number } | null;
}

export function usePhoneTilt(enabled: boolean): PhoneTilt {
  const last = useRef<{ pitchDeg: number; rollDeg: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      last.current = phoneCameraAngles(e.beta, e.gamma);
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onOrientation);
      last.current = null;
    };
  }, [enabled]);
  return useMemo(() => ({ read: () => last.current }), []);
}

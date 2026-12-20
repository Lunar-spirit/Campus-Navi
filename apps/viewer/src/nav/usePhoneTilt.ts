// usePhoneTilt — the back camera's tilt and roll from the phone's orientation sensor, and whether the
// phone is held up (camera view) or low (map), for the Camera guide. Runs only while enabled; tiny and
// always loaded (the Camera guide itself is lazy).
import { useEffect, useRef, useState } from 'react';
import { RaiseDetector, phoneCameraAngles } from '@campus-nav/core';

export interface PhoneTilt {
  /** Held up (true) or low (false); true until the sensor says otherwise. */
  raised: boolean;
  /** Latest camera tilt (degrees down from level) and roll, or null before any reading. */
  read: () => { pitchDeg: number; rollDeg: number } | null;
}

export function usePhoneTilt(enabled: boolean): PhoneTilt {
  const [raised, setRaised] = useState(true);
  const last = useRef<{ pitchDeg: number; rollDeg: number } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const detector = new RaiseDetector(true);
    setRaised(true);
    const onOrientation = (e: DeviceOrientationEvent) => {
      if (e.beta === null || e.gamma === null) return;
      const a = phoneCameraAngles(e.beta, e.gamma);
      last.current = a;
      if (detector.update(performance.now() / 1000, a.pitchDeg)) setRaised(detector.raised);
    };
    window.addEventListener('deviceorientation', onOrientation);
    return () => window.removeEventListener('deviceorientation', onOrientation);
  }, [enabled]);
  return { raised, read: () => last.current };
}

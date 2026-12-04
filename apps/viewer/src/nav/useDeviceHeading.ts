// useDeviceHeading — reads the phone's motion sensors for the Facing camera mode and feeds the core
// HeadingFilter (gyro turning, light compass hint) and WalkDetector. Sensors only run while enabled.
import { useCallback, useEffect, useRef, useState } from 'react';
import { HeadingFilter, WalkDetector, deviceYawDeg } from '@campus-nav/core';

export type SensorStatus = 'unsupported' | 'needs-permission' | 'starting' | 'active' | 'denied' | 'no-data';

const NO_DATA_AFTER_MS = 2000; // no usable orientation event by then → this device has no gyro/compass

type OrientationEventWithCompass = DeviceOrientationEvent & { webkitCompassHeading?: number };
type PermissionApi = { requestPermission?: () => Promise<'granted' | 'denied'> };

function needsPermission(): boolean {
  return typeof (window.DeviceOrientationEvent as unknown as PermissionApi | undefined)?.requestPermission === 'function';
}

export interface DeviceHeading {
  status: SensorStatus;
  filter: HeadingFilter;
  isWalking: () => boolean;
  requestPermission: () => Promise<void>;
}

export function useDeviceHeading(enabled: boolean): DeviceHeading {
  const filterRef = useRef(new HeadingFilter());
  const walkRef = useRef(new WalkDetector());
  // Listening starts straight away (Android sends data without asking). Only if nothing arrives and the
  // browser has requestPermission (iPhone) do we ask for a tap; after a grant we listen again.
  const [attempt, setAttempt] = useState(0);
  const [granted, setGranted] = useState(false);
  const [status, setStatus] = useState<SensorStatus>(() =>
    typeof window === 'undefined' || !('DeviceOrientationEvent' in window) ? 'unsupported' : 'starting',
  );

  // iPhone: motion access must be asked for from a tap.
  const requestPermission = useCallback(async () => {
    try {
      const orientation = await (window.DeviceOrientationEvent as unknown as PermissionApi).requestPermission?.();
      await (window.DeviceMotionEvent as unknown as PermissionApi | undefined)?.requestPermission?.().catch(() => 'denied');
      if (orientation === 'granted') {
        setGranted(true);
        setStatus('starting');
        setAttempt((n) => n + 1); // listen again now that it's allowed
      } else setStatus('denied');
    } catch {
      setStatus('denied');
    }
  }, []);

  useEffect(() => {
    if (!enabled || status === 'unsupported' || status === 'denied') return;
    const filter = filterRef.current;
    const walk = walkRef.current;
    let gotData = false;
    let lastCompassAt = 0;
    filter.resetGyro();
    setStatus((s) => (s === 'active' ? s : 'starting'));

    const compass = (deg: number) => {
      const now = performance.now();
      const dt = lastCompassAt ? Math.min(0.5, (now - lastCompassAt) / 1000) : 0;
      lastCompassAt = now;
      filter.updateCompass(deg, dt);
    };

    const onOrientation = (e: Event) => {
      const o = e as OrientationEventWithCompass;
      if (o.alpha === null || o.beta === null || o.gamma === null) return;
      const yaw = deviceYawDeg(o.alpha, o.beta, o.gamma);
      if (yaw === null) return;
      filter.updateGyro(yaw); // relative orientation: gyro-based, no magnetometer
      if (typeof o.webkitCompassHeading === 'number' && o.webkitCompassHeading >= 0) compass(o.webkitCompassHeading); // iPhone
      if (!gotData) {
        gotData = true;
        setStatus('active');
      }
    };
    const onAbsolute = (e: Event) => {
      const o = e as DeviceOrientationEvent;
      if (o.alpha === null || o.beta === null || o.gamma === null) return;
      const yaw = deviceYawDeg(o.alpha, o.beta, o.gamma);
      if (yaw !== null) compass(yaw); // Android magnetic heading: a hint only
    };
    const onMotion = (e: DeviceMotionEvent) => {
      const a = e.accelerationIncludingGravity;
      if (a?.x == null || a.y == null || a.z == null) return;
      walk.add(performance.now(), Math.hypot(a.x, a.y, a.z));
    };

    window.addEventListener('deviceorientation', onOrientation);
    window.addEventListener('deviceorientationabsolute', onAbsolute);
    window.addEventListener('devicemotion', onMotion);
    const timer = window.setTimeout(() => {
      if (!gotData) setStatus(needsPermission() && !granted ? 'needs-permission' : 'no-data');
    }, NO_DATA_AFTER_MS);

    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('deviceorientation', onOrientation);
      window.removeEventListener('deviceorientationabsolute', onAbsolute);
      window.removeEventListener('devicemotion', onMotion);
    };
  }, [enabled, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  if (import.meta.env.DEV) (window as unknown as { __sensors: unknown }).__sensors = { status, filter: filterRef.current };

  const isWalking = useCallback(() => walkRef.current.isWalking(performance.now()), []);

  return { status, filter: filterRef.current, isWalking, requestPermission };
}

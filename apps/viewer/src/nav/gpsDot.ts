// gpsDot.ts — the GPS dot, outdoors only (indoors GPS is tens of meters off, so it is never shown
// there). Runs only while switched on and the outdoor map is showing; the position is used on the
// phone only, never stored or sent anywhere.
import { useEffect, useMemo, useState } from 'react';
import { gpsLink, type GpsControlPoint, type Point } from '@campus-nav/core';

export type GpsState =
  | { status: 'off' }
  | { status: 'waiting' }
  | { status: 'on'; point: Point; accuracyM: number }
  | { status: 'denied' | 'unavailable' };

export function useGpsDot(controlPoints: GpsControlPoint[] | undefined, active: boolean): GpsState {
  const link = useMemo(() => {
    if (!controlPoints) return null;
    const r = gpsLink(controlPoints);
    return r.ok ? r.link : null;
  }, [controlPoints]);
  const [state, setState] = useState<GpsState>({ status: 'off' });

  useEffect(() => {
    if (!active || !link) {
      setState({ status: 'off' });
      return;
    }
    if (!('geolocation' in navigator)) {
      setState({ status: 'unavailable' });
      return;
    }
    setState({ status: 'waiting' });
    const id = navigator.geolocation.watchPosition(
      (pos) => setState({ status: 'on', point: link.toMap(pos.coords.latitude, pos.coords.longitude), accuracyM: pos.coords.accuracy * link.scale }),
      (err) => setState({ status: err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable' }),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [active, link]);

  return link ? state : { status: 'off' };
}

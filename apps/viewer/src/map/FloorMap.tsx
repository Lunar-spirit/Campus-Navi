// FloorMap.tsx — the full-screen Leaflet map.
// Layers (rooms, route, marker) are created once per floor/route. Every animation frame only
// moves the marker, rotates its cone and nudges the camera — nothing is recreated per frame.

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import L from 'leaflet';
import {
  distanceToPath,
  lerpAngleDeg,
  angleDiffDeg,
  pointAtDistance,
  polygonCenter,
  stepAtDistance,
  stepStart,
  trackSlice,
  type Floor,
  type RouteTrack,
} from '@campus-nav/core';
import { boundsOf, toLatLng, toLatLngs } from './adapter';
import { roomColours } from './roomStyles';
import type { NavEngine } from '../nav/useNavEngine';

const FOLLOW_ZOOM = 4; // fixed comfortable zoom while navigating (16 px per meter)
const LOOK_AHEAD_M = 6; // camera looks this far ahead along the route...
const LOOK_AHEAD_SHARE = 0.6; // ...by this share
const MARKER_SCREEN_Y = 0.62; // marker sits this far down the visible map area (lower-middle)
const CAMERA_RATE = 5; // camera smoothing (higher = snappier)
const HEADING_RATE = 10; // cone rotation smoothing
const FADE_DISTANCE_M = 14; // rooms further than this from the route around you fade
const FADE_BEHIND_M = 3; // route window used for fading: a little behind...
const FADE_AHEAD_M = 10; // ...and a stretch ahead
const FADE_INTERVAL_MS = 200; // fading is recalculated at most this often
const MOVEEND_INTERVAL_MS = 300; // while following, tell Leaflet the view moved this often
const LABEL_MIN_ZOOM = 1.5; // hide room labels when zoomed out further

export interface FloorMapHandle {
  overview(): void; // show the whole route
  recenter(): void; // go back to following the marker
}

interface Props {
  floor: Floor;
  track: RouteTrack | null;
  engine: NavEngine;
  destRoomId: string | null;
  keepRoomsForStep: (stepIndex: number) => Set<string>; // rooms that must not fade on this step
  reducedMotion: boolean;
  padTop: number; // pixels covered at the top (dev panel)
  padBottom: number; // pixels covered at the bottom (sheet)
  onFollowChange: (following: boolean) => void;
}

type QuietPanMap = L.Map & { _rawPanBy(offset: L.Point): void };

const FloorMap = forwardRef<FloorMapHandle, Props>(function FloorMap(props, ref) {
  const propsRef = useRef(props);
  propsRef.current = props; // the frame loop always reads the latest props

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const roomLayersRef = useRef(new Map<string, L.Polygon>());
  const routeGroupRef = useRef<L.LayerGroup | null>(null);
  const stepLineRef = useRef<L.Polyline | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const coneRef = useRef<HTMLElement | null>(null);

  // Frame-loop state (refs, so changing them never re-renders React).
  const following = useRef(false);
  const programmatic = useRef(false); // true while WE move the camera (so it isn't mistaken for the user)
  const zooming = useRef(false);
  const heading = useRef(0);
  const lastDrawn = useRef({ x: NaN, y: NaN, heading: NaN });
  const lastStep = useRef(-1);
  const lastFade = useRef({ at: 0, distance: NaN, force: true });
  const faded = useRef(new Set<string>());
  const arrived = useRef(false);
  const lastMoveEnd = useRef({ at: 0, pending: false });

  const setFollowing = (value: boolean) => {
    if (following.current === value) return;
    following.current = value;
    propsRef.current.onFollowChange(value);
  };

  /** Runs a camera move we started ourselves; `after` runs when Leaflet says it finished. */
  const programmaticMove = (move: () => void, after?: () => void) => {
    const map = mapRef.current!;
    programmatic.current = true;
    map.once('moveend', () => {
      programmatic.current = false;
      after?.();
    });
    move();
  };

  /** Where the map's centre should be (in pixels at `zoom`) so the marker sits lower-middle, looking ahead. */
  const followCenterPx = (zoom: number, distance: number): L.Point => {
    const map = mapRef.current!;
    const { track, padTop, padBottom } = propsRef.current;
    const size = map.getSize();
    const here = map.project(toLatLng(pointAtDistance(track!, distance)), zoom);
    const ahead = map.project(toLatLng(pointAtDistance(track!, distance + LOOK_AHEAD_M)), zoom);
    const visibleTop = padTop;
    const visibleBottom = Math.max(visibleTop + 50, size.y - padBottom);
    const desired = L.point(size.x / 2, visibleTop + (visibleBottom - visibleTop) * MARKER_SCREEN_Y);
    return here
      .add(size.divideBy(2))
      .subtract(desired)
      .add(ahead.subtract(here).multiplyBy(LOOK_AHEAD_SHARE));
  };

  /** Pans by whole pixels without making Leaflet redraw everything on every frame. */
  const quietPan = (offset: L.Point, now: number) => {
    const map = mapRef.current as QuietPanMap;
    map._rawPanBy(offset); // moves the map pane (a cheap CSS transform)
    map.fire('move');
    lastMoveEnd.current.pending = true;
    if (now - lastMoveEnd.current.at > MOVEEND_INTERVAL_MS) {
      map.fire('moveend'); // lets the shape renderer cover the newly visible area
      lastMoveEnd.current = { at: now, pending: false };
    }
  };

  useImperativeHandle(ref, () => ({
    overview() {
      const map = mapRef.current;
      const { track, floor, destRoomId, padTop, padBottom, reducedMotion } = propsRef.current;
      if (!map || !track) return;
      setFollowing(false);
      const dest = floor.rooms.find((r) => r.id === destRoomId);
      const bounds = boundsOf([...track.points, ...(dest?.polygon ?? [])]);
      const options = { paddingTopLeft: [24, padTop + 8] as L.PointTuple, paddingBottomRight: [24, padBottom + 8] as L.PointTuple };
      programmaticMove(() =>
        reducedMotion ? map.fitBounds(bounds, { ...options, animate: false }) : map.flyToBounds(bounds, { ...options, duration: 0.7 }),
      );
    },
    recenter() {
      const map = mapRef.current;
      if (!map || !propsRef.current.track || following.current) return;
      const center = map.unproject(followCenterPx(FOLLOW_ZOOM, propsRef.current.engine.state.distance), FOLLOW_ZOOM);
      programmaticMove(
        () =>
          propsRef.current.reducedMotion
            ? map.setView(center, FOLLOW_ZOOM, { animate: false })
            : map.flyTo(center, FOLLOW_ZOOM, { duration: 0.6 }),
        () => setFollowing(true),
      );
    },
  }));

  // 1. Create the map, the rooms and the marker (once per floor).
  useEffect(() => {
    const { floor } = propsRef.current;
    const el = containerRef.current!;
    const map = L.map(el, {
      crs: L.CRS.Simple,
      minZoom: -2,
      maxZoom: 6,
      zoomSnap: 0.25,
      zoomControl: false,
      attributionControl: false,
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map: L.Map }).__map = map;

    map.createPane('route').style.zIndex = '420';
    map.createPane('routeFlow').style.zIndex = '430';
    map.createPane('marker').style.zIndex = '650';

    const layers = new Map<string, L.Polygon>();
    for (const room of floor.rooms) {
      const colours = roomColours[room.type];
      const polygon = L.polygon(toLatLngs(room.polygon), {
        color: colours.stroke,
        weight: 1.5,
        fillColor: colours.fill,
        fillOpacity: 1,
        className: 'room',
      }).addTo(map);
      polygon.bindTooltip(room.label, { permanent: true, direction: 'center', className: 'room-label', opacity: 1 });
      layers.set(room.id, polygon);
    }
    roomLayersRef.current = layers;

    map.fitBounds(boundsOf([...floor.rooms.flatMap((r) => r.polygon), ...floor.nodes]), { padding: [16, 16] });

    // The "you are here" marker: a dot with a white ring and a direction cone.
    const marker = L.marker([0, 0], {
      pane: 'marker',
      interactive: false,
      keyboard: false,
      icon: L.divIcon({
        className: 'nav-marker',
        iconSize: [72, 72],
        iconAnchor: [36, 36],
        html: '<div class="nav-marker__cone"></div><div class="nav-marker__dot"></div>',
      }),
    });
    markerRef.current = marker;

    // Labels: hide when far out; re-place after any view reset (Leaflet doesn't always move them).
    let origin = map.getPixelOrigin();
    const relabel = () => {
      el.classList.toggle('labels-hidden', map.getZoom() < LABEL_MIN_ZOOM);
      const now = map.getPixelOrigin();
      if (!now.equals(origin)) {
        origin = now;
        layers.forEach((polygon) => polygon.getTooltip()?.update());
      }
    };
    map.on('zoomend moveend', relabel);
    relabel();

    // The user taking over the map stops following (a Recenter button appears).
    map.on('dragstart', () => setFollowing(false));
    map.on('zoomstart', () => {
      zooming.current = true;
      if (!programmatic.current) setFollowing(false);
    });
    map.on('zoomend', () => (zooming.current = false));

    return () => {
      map.remove();
      mapRef.current = null;
      routeGroupRef.current = null;
      stepLineRef.current = null;
      markerRef.current = null;
      coneRef.current = null;
    };
  }, [props.floor]);

  // 2. Draw the route once per route, and put the camera on its start.
  useEffect(() => {
    const map = mapRef.current!;
    const { track } = props;
    routeGroupRef.current?.remove();
    routeGroupRef.current = null;
    stepLineRef.current = null;
    lastStep.current = -1;
    lastFade.current.force = true;
    lastDrawn.current = { x: NaN, y: NaN, heading: NaN };
    arrived.current = false;
    roomLayersRef.current.forEach((p) => p.getElement()?.classList.remove('room--arrived'));
    const marker = markerRef.current!;
    if (!track) {
      marker.remove();
      return;
    }

    const latLngs = toLatLngs(track.points);
    const group = L.layerGroup().addTo(map);
    L.polyline(latLngs, { pane: 'route', color: '#6366f1', weight: 6, opacity: 0.3, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
    stepLineRef.current = L.polyline(latLngs, { pane: 'route', color: '#4f46e5', weight: 7, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
    L.polyline(latLngs, { pane: 'routeFlow', color: '#ffffff', weight: 2.5, dashArray: '2 10', className: 'route-flow', interactive: false }).addTo(group);
    L.circleMarker(latLngs[latLngs.length - 1], { pane: 'routeFlow', radius: 7, color: '#ffffff', weight: 2, fillColor: '#ef4444', fillOpacity: 1, interactive: false }).addTo(group);
    routeGroupRef.current = group;

    const start = pointAtDistance(track, 0);
    heading.current = start.headingDeg;
    marker.setLatLng(toLatLng(start)).addTo(map);
    coneRef.current = marker.getElement()?.querySelector('.nav-marker__cone') ?? null;

    // First view of a new route: place the camera directly (no flight from somewhere random).
    const center = map.unproject(followCenterPx(FOLLOW_ZOOM, 0), FOLLOW_ZOOM); // a new route starts at 0 m
    programmaticMove(() => map.setView(center, FOLLOW_ZOOM, { animate: false }));
    following.current = false;
    setFollowing(true);
  }, [props.track]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3. Every frame: marker, cone, current-step line, camera, fading, arrival.
  useEffect(() => {
    return props.engine.subscribe(({ distance, dt, now }) => {
      const map = mapRef.current;
      const { track, reducedMotion, keepRoomsForStep, destRoomId } = propsRef.current;
      const marker = markerRef.current;
      if (!map || !track || !marker) return;

      // Marker position (always ON the route) and smoothly turning cone.
      const pos = pointAtDistance(track, distance);
      const k = reducedMotion ? 1 : 1 - Math.exp(-dt * HEADING_RATE);
      heading.current = lerpAngleDeg(heading.current, pos.headingDeg, k);
      if (Math.abs(angleDiffDeg(heading.current, pos.headingDeg)) < 0.05) heading.current = pos.headingDeg;
      const drawn = lastDrawn.current;
      if (pos.x !== drawn.x || pos.y !== drawn.y) marker.setLatLng(toLatLng(pos));
      if (heading.current !== drawn.heading && coneRef.current) coneRef.current.style.transform = `rotate(${heading.current}deg)`;
      lastDrawn.current = { x: pos.x, y: pos.y, heading: heading.current };

      // Highlight only the current step on the route line (changes a few times per route).
      const stepIndex = stepAtDistance(track, distance);
      if (stepIndex !== lastStep.current) {
        lastStep.current = stepIndex;
        stepLineRef.current?.setLatLngs(toLatLngs(trackSlice(track, stepStart(track, stepIndex), track.stepEnds[stepIndex])));
        lastFade.current.force = true;
      }

      // Camera follow: ease towards the target every frame; no per-step flights.
      if (following.current && !zooming.current && !programmatic.current) {
        const zoom = map.getZoom();
        const target = followCenterPx(zoom, distance);
        const current = map.project(map.getCenter(), zoom);
        const ck = reducedMotion ? 1 : 1 - Math.exp(-dt * CAMERA_RATE);
        const step = target.subtract(current).multiplyBy(ck).round();
        if (step.x !== 0 || step.y !== 0) quietPan(step, now);
        else if (lastMoveEnd.current.pending) {
          map.fire('moveend'); // camera settled: final renderer update
          lastMoveEnd.current = { at: now, pending: false };
        }
      }

      // Room fading, throttled; based on the route around the current distance.
      const fade = lastFade.current;
      if (fade.force || (now - fade.at > FADE_INTERVAL_MS && Math.abs(distance - fade.distance) > 0.05)) {
        lastFade.current = { at: now, distance, force: false };
        const window = trackSlice(track, distance - FADE_BEHIND_M, distance + FADE_AHEAD_M);
        const keep = keepRoomsForStep(stepIndex);
        const next = new Set<string>();
        for (const room of propsRef.current.floor.rooms) {
          if (keep.has(room.id)) continue;
          const spots = [polygonCenter(room.polygon), ...room.polygon];
          if (Math.min(...spots.map((p) => distanceToPath(p, window))) > FADE_DISTANCE_M) next.add(room.id);
        }
        for (const [id, polygon] of roomLayersRef.current) {
          const isFaded = next.has(id);
          if (isFaded === faded.current.has(id)) continue; // only touch rooms that changed
          polygon.getElement()?.classList.toggle('room--faded', isFaded);
          polygon.getTooltip()?.getElement()?.classList.toggle('room--faded', isFaded);
        }
        faded.current = next;
      }

      // Arrival: highlight the destination room.
      const isArrived = distance >= track.length - 0.01;
      if (isArrived !== arrived.current) {
        arrived.current = isArrived;
        const dest = destRoomId ? roomLayersRef.current.get(destRoomId) : undefined;
        dest?.getElement()?.classList.toggle('room--arrived', isArrived);
      }
    });
  }, [props.engine]); // eslint-disable-line react-hooks/exhaustive-deps

  return <div ref={containerRef} className="absolute inset-0" aria-label="Floor map" />;
});

export default FloorMap;

// MapView.tsx — the MapLibre map (loaded lazily, so it isn't in the first download).
// Sources and layers are created once per floor; a new theme restyles them in place (the Design
// Studio preview). Every animation frame only moves the marker, eases the camera, steps the route
// dashes and blends room fading.

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { Map as MapLibreMap, Marker, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  angleDiffDeg,
  bestFit,
  bearingDeg,
  decorPolygon,
  distanceToPath,
  distanceToPolygon,
  freeBoxes,
  furthestPxPerMeter,
  lerpAngleDeg,
  pointAtDistance,
  smoothBearing,
  polygonCenter,
  stepAtDistance,
  stepStart,
  trackPartsOnFloor,
  type Floor,
  type Point,
  type RouteTrack,
  type Theme,
} from '@campus-nav/core';
import { boundsOf, fromLngLat, pxPerMeterAtZoom, toLngLat, zoomForPxPerMeter } from './adapter';
import { buildStyle, circleFeature, gpsFeature, flowLayerId, FLOW_FRAMES, layerVisibility, linesFeature, restyle, SOURCES, emptyCollection } from './style';
import { sceneRoomStyle, type Scene } from './scene';
import { LabelLayer } from './LabelLayer';
import { keyboardOpen, subscribeKeyboard } from '../data/keyboard';
import type { NavEngine } from '../nav/useNavEngine';

// MapLibre's worker is served as a plain file next to the app (see vite.config.ts).
setWorkerUrl(new URL(`${import.meta.env.BASE_URL}maplibre-gl-worker.mjs`, location.href).href);

/** facing = turns with the phone; north = north up; heading = route up; free = gestures. */
export type CameraMode = 'facing' | 'north' | 'heading' | 'free';

export interface MapViewHandle {
  overview(): void;
  recenter(): void;
  resetNorth(): void;
  bearing(): number;
}

interface Props {
  scene: Scene; // the floor being shown (or outdoors)
  theme: Theme;
  track: RouteTrack | null;
  engine: NavEngine;
  destRoomId: string | null;
  keepRoomsForStep: (stepIndex: number) => Set<string>;
  reducedMotion: boolean;
  padTop: number;
  padBottom: number;
  cameraMode: CameraMode;
  threeD: boolean;
  onFollowChange: (following: boolean) => void;
  onBearingChange: (bearingDeg: number) => void;
  onScaleChange: (pxPerMeter: number) => void; // for the scale bar
  facingHeading: () => number | null; // phone direction in map degrees (Facing mode), null if unknown
  here: { point: Point; headingDeg: number; floorId: string } | null; // where you are when there is no route yet (e.g. a scanned sticker)
  isWalking: () => boolean;
  gps: { point: Point; accuracyM: number } | null; // the GPS dot (outdoors only)
  padLeft?: number; // covered by a panel at the left (kiosk)
  covered?: boolean; // the floor-change picture hides the map: it keeps up at a third of the frames
  still?: boolean; // nobody walks with this screen (kiosk): show the whole floor, or the whole way on it, instead of following
  orbit?: 'awhile' | 'forever' | null; // turn slowly around the whole floor (home hero, kiosk idle)
  focusRoomId?: string | null; // live search preview: glide to this room and lift it
  fly?: boolean; // glide to a new place instead of jumping there
  arrivalFx?: boolean; // the destination rises, glows and sends out ripples
  onReady?: () => void; // the first picture is there
  halo?: () => number | null; // Auto mode: uncertainty radius in meters, read every frame
}

const FADE_CHECK_MS = 150; // how often far-room fading is recalculated
const KEYBOARD_SETTLE_MS = 150; // the keyboard slides away and the sheet takes its normal height
const CAMERA_EPSILON_M = 0.0005;
const ORBIT_AWHILE_MS = 90_000; // the home screen's campus stops turning after this (battery)
const FOCUS_SHARE = 0.4; // a previewed room takes this much of the free map
const COVERED_FRAMES = 3;
const LIFT_DONE_M = 0.01;

/** Every decoration block's outline, worked out once per floor (used by the fading check). */
const ringCache = new WeakMap<Floor, Array<{ id: string; ring: Point[] }>>();
function decorRings(floor: Floor): Array<{ id: string; ring: Point[] }> {
  let rings = ringCache.get(floor);
  if (!rings) ringCache.set(floor, (rings = floor.decor.map((d) => ({ id: d.id, ring: decorPolygon(d.shape) })).filter((d) => d.ring.length > 2)));
  return rings;
}

interface Cam {
  x: number;
  y: number;
  bearing: number;
  pitch: number;
}

const MapView = forwardRef<MapViewHandle, Props>(function MapView(props, ref) {
  const propsRef = useRef(props);
  propsRef.current = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const readyRef = useRef(false);
  const labelsRef = useRef<LabelLayer | null>(null);
  const markerRef = useRef<Marker | null>(null);

  const following = useRef(true);
  const cam = useRef<Cam | null>(null);
  const heading = useRef(0);
  const lastMarker = useRef({ x: NaN, y: NaN, heading: NaN });
  const lastStep = useRef(-1);
  const dashFrame = useRef(-1);
  const fadeCheckAt = useRef(0);
  const fade = useRef(new Map<string, { value: number; target: number; source: string }>());
  const arrivedRoom = useRef<string | null>(null);
  const facingDisplay = useRef<number | null>(null); // smoothed phone direction shown by the map
  const appliedStyle = useRef<ReturnType<typeof buildStyle> | null>(null); // the style the map shows now
  const styledTheme = useRef(props.theme);
  const shownScene = useRef(props.scene); // the scene the map shows now
  const markerOnFloor = useRef(true);
  const placeAgain = useRef<'fit' | 'follow' | null>(null); // the view was set while the keyboard made the screen short
  const placed = useRef(false); // the camera has been placed once: from now on it may glide
  const lifts = useRef(new Map<string, { value: number; source: string }>()); // rooms risen or on their way
  const ripple = useRef<Marker | null>(null);
  const lastHalo = useRef<{ x: number; y: number; r: number } | null>(null);

  const setFollowing = (value: boolean) => {
    if (following.current === value) return;
    following.current = value;
    propsRef.current.onFollowChange(value);
  };

  /** Runs now if the style is loaded, otherwise once it is. */
  const whenReady = (fn: (map: MapLibreMap) => void) => {
    const map = mapRef.current;
    if (!map) return;
    if (readyRef.current) fn(map);
    else map.once('load', () => fn(map));
  };

  const mapHeight = useRef(0); // read only when it changes: reading it every frame makes the browser lay out the page

  /** Padding that puts the map centre at the marker's screen height (lower-middle of the visible map). */
  const cameraPadding = () => {
    const { padTop, padBottom, theme } = propsRef.current;
    const h = mapHeight.current;
    const visible = Math.max(50, h - padTop - padBottom);
    const desiredY = padTop + visible * theme.camera.markerScreenY;
    return { top: Math.max(0, 2 * desiredY - h + padBottom), bottom: padBottom, left: propsRef.current.padLeft ?? 0, right: 0 };
  };

  /** Glide to a new view? Not for the first one, nor with reduced motion. */
  const flies = () => !!propsRef.current.fly && !propsRef.current.reducedMotion && placed.current;

  /** Where the camera wants to be for distance d in the current mode. */
  const targetCam = (d: number): Cam => {
    const { track, theme, cameraMode, threeD, here } = propsRef.current;
    const map = mapRef.current!;
    const pos = track ? pointAtDistance(track, d) : { ...here!.point, headingDeg: here!.headingDeg };
    const ahead = track ? pointAtDistance(track, d + theme.camera.lookAheadM) : pos;
    const share = theme.camera.lookAheadShare;
    const routeBearing = Math.hypot(ahead.x - pos.x, ahead.y - pos.y) > 0.05 ? bearingDeg(pos, ahead) : pos.headingDeg;
    const facing = facingDisplay.current ?? propsRef.current.facingHeading();
    const bearing =
      cameraMode === 'north'
        ? 0
        : cameraMode === 'heading'
          ? routeBearing
          : cameraMode === 'facing'
            ? (facing ?? routeBearing)
            : map.getBearing();
    // Free mode keeps the user's angle, but a flat view in 3D starts tilted.
    const freePitch = threeD && map.getPitch() < 5 ? theme.camera.threeDPitchDeg : map.getPitch();
    const pitch =
      cameraMode === 'free'
        ? freePitch
        : cameraMode === 'heading'
          ? Math.max(theme.camera.headingUpPitchDeg, threeD ? theme.camera.threeDPitchDeg : 0)
          : cameraMode === 'facing'
            ? Math.max(theme.camera.facingPitchDeg, threeD ? theme.camera.threeDPitchDeg : 0)
          : threeD
            ? theme.camera.threeDPitchDeg
            : theme.camera.northUpPitchDeg;
    return { x: pos.x + (ahead.x - pos.x) * share, y: pos.y + (ahead.y - pos.y) * share, bearing, pitch };
  };

  const applyCam = (c: Cam) => {
    mapRef.current!.jumpTo({ center: toLngLat(c), bearing: c.bearing, pitch: c.pitch, padding: cameraPadding() });
  };

  /** Smoothly moves the camera to the follow position (Recenter / first view / mode change). */
  const easeToFollow = (animate: boolean, duration = propsRef.current.theme.camera.transitionMs) => {
    const map = mapRef.current;
    const { track, here, theme, reducedMotion, engine } = propsRef.current;
    if (!map || (!track && !here)) return;
    if (propsRef.current.still) return showWhole(map, animate);
    if (keyboardOpen()) placeAgain.current = 'follow';
    const target = targetCam(engine.state.distance);
    const done = () => {
      cam.current = target;
      setFollowing(true);
    };
    const options = {
      center: toLngLat(target),
      bearing: target.bearing,
      pitch: target.pitch,
      zoom: zoomForPxPerMeter(theme.camera.followPxPerMeter),
      padding: cameraPadding(),
    };
    placed.current = true;
    if (!animate || reducedMotion) {
      map.jumpTo(options);
      done();
    } else {
      map.once('moveend', done);
      map.easeTo({ ...options, duration });
    }
  };

  /** The camera that shows some points as large as possible, clear of the sheet and the buttons, north up. */
  const cameraFor = (map: MapLibreMap, pts: Array<Point & { z?: number }>) => {
    const { theme, threeD, padTop, padBottom } = propsRef.current;
    const frame = map.getContainer().getBoundingClientRect();
    const buttons = [...document.querySelectorAll('.map-chrome')]
      .map((el) => el.getBoundingClientRect())
      .filter((r) => r.width > 0)
      .map((r) => ({ left: r.left - frame.left, right: r.right - frame.left, top: r.top - frame.top, bottom: r.bottom - frame.top }));
    const pitchDeg = threeD ? theme.camera.threeDPitchDeg : 0;
    const fit = bestFit(
      pts,
      { width: frame.width, height: frame.height, pitchDeg, fovDeg: map.getVerticalFieldOfView(), maxPxPerMeter: theme.camera.maxPxPerMeter },
      freeBoxes({ left: propsRef.current.padLeft ?? 0, right: frame.width, top: padTop, bottom: frame.height - padBottom }, buttons, theme.camera.overviewPaddingPx),
    );
    return { center: toLngLat(fit.center), zoom: zoomForPxPerMeter(fit.pxPerMeter), bearing: 0, pitch: pitchDeg, padding: { top: 0, bottom: 0, left: 0, right: 0 } };
  };

  /** The outline of the floor being shown, with room heights in 3D. */
  const floorPoints = (): Array<Point & { z?: number }> => {
    const { scene, theme, threeD } = propsRef.current;
    return [
      ...scene.floor.nodes,
      ...scene.floor.rooms.flatMap((r) => (threeD ? [...r.polygon, ...r.polygon.map((p) => ({ ...p, z: sceneRoomStyle(theme, r).heightM }))] : r.polygon)),
    ];
  };

  const sourceOf = (id: string) => (shownScene.current.floor.decor.some((d) => d.id === id) ? SOURCES.decor : SOURCES.rooms);
  const ringOf = (id: string): Point[] => {
    const { floor } = shownScene.current;
    const block = floor.decor.find((d) => d.id === id);
    return floor.rooms.find((r) => r.id === id)?.polygon ?? (block ? decorPolygon(block.shape) : []);
  };

  /** The whole floor from the side, at a size that fits whichever way it is turned. */
  const orbitCamera = (map: MapLibreMap) => {
    const { theme, padTop, padBottom, padLeft = 0 } = propsRef.current;
    const pts = floorPoints();
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const center = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
    const radius = Math.max(1, ...pts.map((p) => Math.hypot(p.x - center.x, p.y - center.y)));
    const box = map.getContainer();
    const pitch = theme.effects.heroPitchDeg;
    const tall = (box.clientHeight - padTop - padBottom) / Math.cos((pitch * Math.PI) / 180);
    const pxPerMeter = Math.min(theme.camera.maxPxPerMeter, Math.min(box.clientWidth - padLeft, tall) / (2 * radius));
    return { center: toLngLat(center), zoom: zoomForPxPerMeter(pxPerMeter), pitch, padding: { top: padTop, bottom: padBottom, left: padLeft, right: 0 } };
  };

  /** Kiosk: the way on this floor, or the whole floor. Counts as following, so Recenter shows once it is moved away. */
  const showWhole = (map: MapLibreMap, animate: boolean) => {
    const { track, theme, reducedMotion, destRoomId } = propsRef.current;
    const way = track ? trackPartsOnFloor(track, shownScene.current.floorId).flat() : [];
    const pts = way.length ? [...way, ...(destRoomId ? ringOf(destRoomId) : [])] : floorPoints();
    if (!pts.length) return;
    map.easeTo({ ...cameraFor(map, pts), duration: animate && !reducedMotion ? theme.camera.transitionMs : 0 });
    placed.current = true;
    setFollowing(true);
  };

  /** How far out this floor can be zoomed: it never becomes a speck. */
  const limitZoomOut = (map: MapLibreMap) => {
    const { theme } = propsRef.current;
    const pts = floorPoints();
    const fitted = pts.length ? pxPerMeterAtZoom(cameraFor(map, pts).zoom) : theme.camera.minPxPerMeter;
    map.setMinZoom(zoomForPxPerMeter(furthestPxPerMeter(fitted, theme.camera)));
  };

  useImperativeHandle(ref, () => ({
    bearing: () => mapRef.current?.getBearing() ?? 0,
    overview() {
      const map = mapRef.current;
      const { track, scene, destRoomId, theme, reducedMotion } = propsRef.current;
      if (!map || !track) return;
      setFollowing(false);
      const dest = scene.floor.rooms.find((r) => r.id === destRoomId);
      // Fit the route + destination (north up) into the area between the panels.
      const onFloor = trackPartsOnFloor(track, scene.floorId).flat();
      const block = scene.floor.decor.find((d) => d.id === destRoomId); // a searchable decoration block
      const pts = [...(onFloor.length ? onFloor : track.points), ...(dest?.polygon ?? []), ...(block ? decorPolygon(block.shape) : [])];
      map.easeTo({
        ...cameraFor(map, pts),
        duration: reducedMotion ? 0 : theme.camera.transitionMs,
      });
    },
    recenter() {
      if (!following.current) easeToFollow(true);
    },
    resetNorth() {
      const map = mapRef.current;
      const { theme, threeD, reducedMotion } = propsRef.current;
      map?.easeTo({ bearing: 0, pitch: threeD ? theme.camera.threeDPitchDeg : 0, duration: reducedMotion ? 0 : theme.camera.transitionMs });
    },
  }));

  // 1. Create the map once; other floors swap their data in (1c).
  useEffect(() => {
    const { scene, theme, threeD } = propsRef.current;
    const allPoints: Point[] = scene.slab.length ? scene.slab : [...scene.floor.rooms.flatMap((r) => r.polygon), ...scene.floor.nodes];
    shownScene.current = scene;
    appliedStyle.current = buildStyle(scene, theme, threeD);
    styledTheme.current = theme;
    const map = new MapLibreMap({
      container: containerRef.current!,
      style: appliedStyle.current,
      bounds: boundsOf(allPoints),
      fitBoundsOptions: { padding: 24 },
      maxZoom: zoomForPxPerMeter(theme.camera.maxPxPerMeter),
      maxPitch: 85,
      attributionControl: false,
      renderWorldCopies: false,
      fadeDuration: 0,
      pitchWithRotate: true,
    });
    mapRef.current = map;
    const measure = () => void (mapHeight.current = map.getContainer().clientHeight);
    measure();
    map.on('resize', measure);
    if (import.meta.env.DEV) (window as unknown as { __map: MapLibreMap }).__map = map;

    // The "you are here" marker: lies flat on the map and rotates with it.
    const el = document.createElement('div');
    el.className = 'nav-marker';
    el.innerHTML = '<div class="nav-marker__cone"></div><div class="nav-marker__dot"></div>';
    const marker = new Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    markerRef.current = marker;

    map.on('load', () => {
      readyRef.current = true;
      labelsRef.current = new LabelLayer(map, shownScene.current.floor, propsRef.current.theme, shownScene.current.pins);
      labelsRef.current.setThreeD(propsRef.current.threeD);
      marker.setLngLat(toLngLat(allPoints[0])).addTo(map);
      propsRef.current.onReady?.();
    });

    // A finger or mouse panning the map stops following (a Recenter button appears).
    map.on('dragstart', (e: { originalEvent?: Event }) => {
      if (e.originalEvent) setFollowing(false);
    });
    map.on('rotate', () => propsRef.current.onBearingChange(map.getBearing()));
    const scale = () => propsRef.current.onScaleChange(Math.round(pxPerMeterAtZoom(map.getZoom()) * 10) / 10);
    map.on('zoomend', scale);
    map.on('load', scale);
    map.on('contextmenu', (e: MapMouseEvent) => e.preventDefault());

    return () => {
      labelsRef.current?.destroy();
      labelsRef.current = null;
      marker.remove();
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
      cam.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 1b. A new theme (Design Studio preview): restyle in place, changing only what differs.
  useEffect(() => {
    if (styledTheme.current === props.theme) return;
    styledTheme.current = props.theme;
    whenReady((map) => {
      const { theme, threeD } = propsRef.current;
      if (styledTheme.current !== theme) return; // a newer theme is already on its way
      const style = buildStyle(shownScene.current, theme, threeD);
      if (appliedStyle.current) restyle(map, appliedStyle.current, style);
      appliedStyle.current = style;
      if (import.meta.env.DEV) Object.assign(window, { __restyledAt: performance.now() }); // for automated checks
      limitZoomOut(map);
      map.setMaxZoom(zoomForPxPerMeter(theme.camera.maxPxPerMeter));
      labelsRef.current?.setTheme(shownScene.current.floor, theme);
      lastStep.current = -1; // redraw the current step and label priorities next frame
      dashFrame.current = -1;
      fadeCheckAt.current = 0;
    });
  }, [props.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // 1c. Another floor (or outdoors): swap the geometry, labels and route parts in place.
  useEffect(() => {
    if (shownScene.current === props.scene) return;
    whenReady((map) => {
      const { scene, theme, threeD } = propsRef.current;
      if (shownScene.current === scene) return;
      shownScene.current = scene;
      const style = buildStyle(scene, theme, threeD);
      if (appliedStyle.current) restyle(map, appliedStyle.current, style);
      appliedStyle.current = style;
      labelsRef.current?.destroy();
      labelsRef.current = new LabelLayer(map, scene.floor, theme, scene.pins);
      labelsRef.current.setThreeD(threeD);
      if (arrivedRoom.current) arrivedRoom.current = null;
      ripple.current?.remove();
      ripple.current = null;
      for (const [id, l] of lifts.current) map.setFeatureState({ source: l.source, id }, { lift: 0 });
      lifts.current.clear();
      fade.current.clear();
      drawRoute(map);
      lastStep.current = -1;
      fadeCheckAt.current = 0;
      if (import.meta.env.DEV) Object.assign(window, { __shownFloor: scene.floorId }); // for automated checks
    });
  }, [props.scene]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The route parts and destination on the floor being shown. */
  const drawRoute = (map: MapLibreMap) => {
    const { track } = propsRef.current;
    const floorId = shownScene.current.floorId;
    const route = map.getSource(SOURCES.route) as GeoJSONSource;
    const dest = map.getSource(SOURCES.destination) as GeoJSONSource;
    if (!track) {
      route.setData(emptyCollection());
      dest.setData(emptyCollection());
      return;
    }
    route.setData(linesFeature(trackPartsOnFloor(track, floorId)));
    const end = track.points[track.points.length - 1];
    const endFloor = track.floorIds[track.floorIds.length - 1];
    dest.setData(
      endFloor === floorId ? { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: toLngLat(end) } }] } : emptyCollection(),
    );
  };

  // 1d. The GPS dot (outdoors only; the app passes null indoors).
  useEffect(() => {
    whenReady((map) => {
      const gps = propsRef.current.gps;
      (map.getSource(SOURCES.gps) as GeoJSONSource).setData(gps && shownScene.current.outdoor ? gpsFeature(gps.point, gps.accuracyM) : emptyCollection());
    });
  }, [props.gps, props.scene]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2. Gestures allowed in each camera mode.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const free = props.cameraMode === 'free';
    if (free) {
      map.dragRotate.enable();
      map.touchZoomRotate.enableRotation();
      map.touchPitch.enable();
      map.keyboard.enableRotation();
    } else {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
      map.touchPitch.disable();
      map.keyboard.disableRotation();
    }
    if (!following.current && !free) {
      // Not following: still apply the new mode's angle once.
      const { theme, threeD } = propsRef.current;
      map.easeTo({ bearing: props.cameraMode === 'north' ? 0 : map.getBearing(), pitch: threeD ? theme.camera.threeDPitchDeg : 0, duration: theme.camera.transitionMs });
    }
  }, [props.cameraMode]);

  // 3. 2D / 3D: switch layer sets (the camera eases its pitch in the frame loop).
  useEffect(() => {
    whenReady((map) => {
      for (const [id, visibility] of Object.entries(layerVisibility(props.threeD))) map.setLayoutProperty(id, 'visibility', visibility);
      labelsRef.current?.setThreeD(props.threeD);
      const { track, here, orbit, focusRoomId } = propsRef.current;
      const nobody = !track && !here; // nothing to follow: the frame loop leaves the camera alone
      if (nobody && placed.current && !orbit && !focusRoomId && !propsRef.current.still) requestAnimationFrame(() => fitFloor(map, propsRef.current.theme.camera.transitionMs));
      else if (!following.current || propsRef.current.cameraMode === 'free') {
        const { theme } = propsRef.current;
        map.easeTo({ pitch: props.threeD ? theme.camera.threeDPitchDeg : 0, duration: theme.camera.transitionMs });
      }
    });
  }, [props.threeD]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4. A new route: draw it once and put the camera on its start.
  useEffect(() => {
    const track = props.track;
    lastStep.current = -1;
    lastMarker.current = { x: NaN, y: NaN, heading: NaN };
    fadeCheckAt.current = 0;
    whenReady((map) => {
      const step = map.getSource(SOURCES.routeStep) as GeoJSONSource;
      drawRoute(map);
      if (!track) {
        step.setData(emptyCollection());
        const here = propsRef.current.here;
        if (!here) {
          markerRef.current?.remove();
          return;
        }
        heading.current = here.headingDeg;
        markerRef.current?.setLngLat(toLngLat(here.point)).setRotation(here.headingDeg).addTo(map);
        following.current = false;
        if (!propsRef.current.orbit) easeToFollow(flies(), propsRef.current.theme.effects.flyMs);
        return;
      }
      const start = pointAtDistance(track, 0);
      heading.current = start.headingDeg;
      markerRef.current?.setLngLat(toLngLat(start)).setRotation(start.headingDeg).addTo(map);
      following.current = false;
      easeToFollow(flies(), propsRef.current.theme.effects.flyMs); // first view of a route: no flight from somewhere random, unless the campus wants it
    });
  }, [props.track, props.here?.point.x, props.here?.point.y, props.here?.headingDeg]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Shows the whole floor being shown above the sheet. */
  const fitFloor = (map: MapLibreMap, ms = flies() ? propsRef.current.theme.effects.flyMs : 0) => {
    if (keyboardOpen()) placeAgain.current = 'fit';
    const pts = floorPoints();
    if (pts.length) map.easeTo({ ...cameraFor(map, pts), duration: propsRef.current.reducedMotion ? 0 : ms });
    placed.current = true;
  };

  /** Where "you are" is: on the route, or the spot you scanned. */
  const youFloor = () => {
    const { track, here, engine } = propsRef.current;
    return track ? pointAtDistance(track, engine.state.distance).floorId : (here?.floorId ?? null);
  };

  // 4b. No route and no position yet (start screen, shared link), or looking at another floor than
  // yours: show the whole floor above the sheet. Only then: a keyboard, a turned phone, browser bars or a
  // sheet that grows never move the camera (MapLibre resizes itself and keeps centre, zoom, bearing and pitch).
  const { floorId } = props.scene;
  const focusing = !!props.focusRoomId;
  const wasFocusing = useRef(false);
  useEffect(() => {
    const backFromPreview = wasFocusing.current && !focusing;
    wasFocusing.current = focusing;
    const wanted = !((props.track || props.here) && youFloor() === floorId);
    // Next frame: by then a new screen's sheet and buttons have been measured.
    const frame = requestAnimationFrame(() => {
      const map = mapRef.current;
      if (!map) return;
      limitZoomOut(map);
      if (propsRef.current.orbit || propsRef.current.focusRoomId) return; // those place the camera themselves
      if (backFromPreview && !wanted && !map.isMoving()) return easeToFollow(true);
      if (!wanted) return;
      if (propsRef.current.track || propsRef.current.here) setFollowing(false);
      fitFloor(map);
    });
    return () => cancelAnimationFrame(frame);
  }, [props.track, props.here, props.destRoomId, floorId, focusing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Kiosk: placed again when the screen, the panel, the floor or the route changes (the next frame has them measured).
  useEffect(() => {
    if (!props.still || props.orbit) return;
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => whenReady((map) => !propsRef.current.focusRoomId && !keyboardOpen() && showWhole(map, true)));
    };
    place();
    const map = mapRef.current;
    map?.on('resize', place); // the screen turned (a kiosk has no route to lose)
    return () => {
      cancelAnimationFrame(frame);
      map?.off('resize', place);
    };
  }, [props.still, props.orbit, props.track, props.padLeft, props.padBottom, floorId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4d. Turning slowly around the whole floor, until the map is touched.
  useEffect(() => {
    const forever = props.orbit === 'forever';
    const map = mapRef.current;
    if (!props.orbit || !map) return;
    let raf = 0;
    let stopped = false;
    const stop = () => {
      stopped = true;
      cancelAnimationFrame(raf);
    };
    const canvas = map.getCanvasContainer();
    canvas.addEventListener('pointerdown', stop);
    whenReady((m) => {
      if (stopped) return;
      raf = requestAnimationFrame(() => {
        setFollowing(false);
        m.easeTo({ ...orbitCamera(m), duration: placed.current ? propsRef.current.theme.effects.flyMs : 0 });
        placed.current = true;
        const startedAt = performance.now();
        let last = startedAt;
        const turn = (now: number) => {
          const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
          last = now;
          if (!m.isMoving()) m.jumpTo({ bearing: m.getBearing() + propsRef.current.theme.effects.heroTurnDegPerS * dt });
          if (forever || now - startedAt < ORBIT_AWHILE_MS) raf = requestAnimationFrame(turn);
        };
        raf = requestAnimationFrame(turn);
      });
    });
    return () => {
      stop();
      canvas.removeEventListener('pointerdown', stop);
      const { here, track, orbit } = propsRef.current;
      if (mapRef.current && !orbit && (here || track)) easeToFollow(true);
    };
  }, [props.orbit, floorId]); // eslint-disable-line react-hooks/exhaustive-deps

  // 4e. Live search preview: glide to the room (the frame loop lifts it).
  useEffect(() => {
    const id = props.focusRoomId;
    if (!id) return;
    const frame = requestAnimationFrame(() =>
      whenReady((map) => {
        const { theme, padTop, padLeft = 0, reducedMotion } = propsRef.current;
        const ring = ringOf(id);
        if (!ring.length) return;
        setFollowing(false);
        const box = map.getContainer().getBoundingClientRect();
        const sheet = document.querySelector('[data-sheet]')?.getBoundingClientRect();
        const bottom = sheet && sheet.left <= box.left + padLeft && sheet.height < box.height * 0.9 ? Math.max(0, box.bottom - sheet.top) : 0;
        const center = polygonCenter(ring);
        const size = 2 * Math.max(1, ...ring.map((p) => Math.hypot(p.x - center.x, p.y - center.y)));
        const free = Math.min(box.width - padLeft, box.height - padTop - bottom);
        map.easeTo({
          center: toLngLat(center),
          zoom: zoomForPxPerMeter(Math.min(theme.camera.followPxPerMeter, (free * FOCUS_SHARE) / size)),
          pitch: theme.camera.threeDPitchDeg,
          padding: { top: padTop, bottom, left: padLeft, right: 0 },
          duration: reducedMotion ? 0 : theme.effects.flyMs,
        });
        placed.current = true;
      }),
    );
    return () => cancelAnimationFrame(frame);
  }, [props.focusRoomId, floorId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Rooms picked out rise (and sink back) a little every frame; without motion they stay flat. */
  const stepLifts = (map: MapLibreMap, dt: number) => {
    const { theme, focusRoomId, reducedMotion, arrivalFx } = propsRef.current;
    const up = new Set(reducedMotion ? [] : [focusRoomId, arrivalFx ? arrivedRoom.current : null].filter((id): id is string => !!id && ringOf(id).length > 0));
    for (const id of up) if (!lifts.current.has(id)) lifts.current.set(id, { value: 0, source: sourceOf(id) });
    const share = 1 - Math.exp((-dt * 4000) / Math.max(1, theme.effects.arrivalMs));
    for (const [id, l] of lifts.current) {
      const target = up.has(id) ? theme.effects.liftM : 0;
      if (l.value === target) continue;
      l.value = Math.abs(target - l.value) < LIFT_DONE_M ? target : l.value + (target - l.value) * share;
      map.setFeatureState({ source: l.source, id }, { lift: l.value });
      labelsRef.current?.setLift(id, l.value);
      if (l.value === 0) lifts.current.delete(id);
    }
  };

  // 4c. A room picked with the keyboard still open put the new view on a short screen: once the keyboard is
  // gone, place that same view again on the whole one. A view from before the keyboard is left alone.
  useEffect(() => {
    let timer = 0;
    const stop = subscribeKeyboard(() => {
      window.clearTimeout(timer);
      if (keyboardOpen() || !placeAgain.current) return;
      timer = window.setTimeout(() => {
        const map = mapRef.current;
        const what = placeAgain.current;
        placeAgain.current = null;
        if (!map) return;
        limitZoomOut(map);
        if (what === 'fit') fitFloor(map);
        else if (following.current) easeToFollow(false);
      }, KEYBOARD_SETTLE_MS);
    });
    return () => {
      stop();
      window.clearTimeout(timer);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 5. Every frame.
  useEffect(() => {
    let hidden = 0;
    let waited = 0;
    return props.engine.subscribe(({ distance, dt: frameS, now }) => {
      waited += frameS;
      if (propsRef.current.covered && hidden++ % COVERED_FRAMES) return;
      const dt = waited;
      waited = 0;
      const map = mapRef.current;
      const { track, here, theme, reducedMotion, keepRoomsForStep, destRoomId } = propsRef.current;
      const floor = shownScene.current.floor;
      if (!map || !readyRef.current) return;
      stepLifts(map, dt);
      if (!track && !here) return;

      // Facing mode: smooth the phone direction (dead band; calmer while walking).
      const facingMode = propsRef.current.cameraMode === 'facing';
      const rawFacing = facingMode ? propsRef.current.facingHeading() : null;
      if (rawFacing === null) facingDisplay.current = null;
      else {
        const rate = propsRef.current.isWalking() ? theme.camera.facingWalkingRate : theme.camera.facingRate;
        facingDisplay.current =
          facingDisplay.current === null ? map.getBearing() : smoothBearing(facingDisplay.current, rawFacing, dt, rate, theme.camera.facingDeadbandDeg);
      }

      // Marker: on the route; the cone shows the walking direction, or where the phone faces in Facing mode.
      const pos = track ? pointAtDistance(track, distance) : { ...here!.point, headingDeg: here!.headingDeg, floorId: here!.floorId };
      // The marker shows only on its own floor (looking at another floor, it's elsewhere).
      const onFloor = pos.floorId === shownScene.current.floorId;
      if (onFloor !== markerOnFloor.current) {
        markerOnFloor.current = onFloor;
        markerRef.current?.getElement().classList.toggle('nav-marker--elsewhere', !onFloor);
      }
      const coneTarget = facingDisplay.current ?? pos.headingDeg;
      const hk = reducedMotion || facingDisplay.current !== null ? 1 : 1 - Math.exp(-dt * theme.marker.headingRate);
      heading.current = lerpAngleDeg(heading.current, coneTarget, hk);
      if (Math.abs(angleDiffDeg(heading.current, coneTarget)) < 0.05) heading.current = coneTarget;
      const lm = lastMarker.current;
      if (pos.x !== lm.x || pos.y !== lm.y) markerRef.current?.setLngLat(toLngLat(pos));
      if (heading.current !== lm.heading) markerRef.current?.setRotation(heading.current);
      lastMarker.current = { x: pos.x, y: pos.y, heading: heading.current };

      // Auto mode: the halo around the marker (only redrawn when it moves or grows noticeably).
      const haloM = onFloor ? (propsRef.current.halo?.() ?? null) : null;
      const lh = lastHalo.current;
      if (haloM === null ? lh !== null : !lh || Math.abs(lh.r - haloM) > 0.1 || Math.hypot(lh.x - pos.x, lh.y - pos.y) > 0.15) {
        lastHalo.current = haloM === null ? null : { x: pos.x, y: pos.y, r: haloM };
        (map.getSource(SOURCES.halo) as GeoJSONSource | undefined)?.setData(haloM === null ? emptyCollection() : circleFeature(pos, haloM));
      }

      // Current step highlight + label priorities (a few times per route).
      const stepIndex = track ? stepAtDistance(track, distance) : -1;
      if (track && stepIndex !== lastStep.current) {
        lastStep.current = stepIndex;
        (map.getSource(SOURCES.routeStep) as GeoJSONSource).setData(linesFeature(trackPartsOnFloor(track, shownScene.current.floorId, stepStart(track, stepIndex), track.stepEnds[stepIndex])));
        const priorities = new Map<string, number>();
        for (const id of keepRoomsForStep(stepIndex)) priorities.set(id, 1e6);
        if (destRoomId) priorities.set(destRoomId, 2e6);
        labelsRef.current?.setImportant(priorities);
        fadeCheckAt.current = 0;
      }

      // Camera follow: ease centre, bearing and pitch every frame; never a per-step flight.
      if (following.current && !map.isMoving() && !propsRef.current.still) {
        const current = cam.current ?? { ...fromLngLat(map.getCenter()), bearing: map.getBearing(), pitch: map.getPitch() };
        if (propsRef.current.cameraMode === 'free') {
          current.bearing = map.getBearing(); // the user owns the angle in Free mode
          current.pitch = map.getPitch();
        }
        const target = targetCam(distance);
        const pk = reducedMotion ? 1 : 1 - Math.exp(-dt * theme.camera.positionRate);
        // Facing mode is already smoothed above, so the map turns exactly with it.
        const bk = reducedMotion || facingDisplay.current !== null ? 1 : 1 - Math.exp(-dt * theme.camera.bearingRate);
        const next: Cam = {
          x: current.x + (target.x - current.x) * pk,
          y: current.y + (target.y - current.y) * pk,
          bearing: lerpAngleDeg(current.bearing, target.bearing, bk),
          pitch: current.pitch + (target.pitch - current.pitch) * pk,
        };
        const moved =
          Math.abs(next.x - current.x) > CAMERA_EPSILON_M ||
          Math.abs(next.y - current.y) > CAMERA_EPSILON_M ||
          Math.abs(angleDiffDeg(current.bearing, next.bearing)) > 0.01 ||
          Math.abs(next.pitch - current.pitch) > 0.01;
        cam.current = next;
        if (moved) applyCam(next);
      } else {
        cam.current = null; // something else moved the camera: re-read it from the map next frame
      }

      // Flowing dashes (a handful of pattern swaps per second; off for reduced motion).
      if (track && !reducedMotion && theme.route.flowSpeed > 0) {
        const i = Math.floor((now / 1000) * theme.route.flowSpeed * FLOW_FRAMES) % FLOW_FRAMES;
        if (i !== dashFrame.current) {
          // Show one prebuilt dash layer, hide the one before: an opacity change needs no tile rebuild.
          // After a restyle (-1) which one shows is unknown, so set them all once.
          if (dashFrame.current < 0) for (let k = 0; k < FLOW_FRAMES; k++) map.setPaintProperty(flowLayerId(k), 'line-opacity', k === i ? 1 : 0);
          else {
            map.setPaintProperty(flowLayerId(dashFrame.current), 'line-opacity', 0);
            map.setPaintProperty(flowLayerId(i), 'line-opacity', 1);
          }
          dashFrame.current = i;
        }
      }

      // Far-room fading: targets a few times a second, smooth blend every frame.
      if (now - fadeCheckAt.current > FADE_CHECK_MS) {
        fadeCheckAt.current = now;
        const keep = track ? keepRoomsForStep(stepIndex) : new Set<string>();
        if (destRoomId) keep.add(destRoomId);
        const setFar = (id: string, source: string, distanceM: number) => {
          const far = !propsRef.current.still && !keep.has(id) && distanceM > theme.fading.distanceM;
          const f = fade.current.get(id) ?? { value: 0, target: 0, source };
          if (f.target !== (far ? 1 : 0)) labelsRef.current?.setFaded(id, far);
          f.target = far ? 1 : 0;
          fade.current.set(id, f);
        };
        for (const room of floor.rooms) {
          const spots = [polygonCenter(room.polygon), ...room.polygon];
          setFar(room.id, SOURCES.rooms, Math.min(...spots.map((p) => distanceToPath(p, [pos]))));
        }
        for (const { id, ring } of decorRings(floor)) setFar(id, SOURCES.decor, distanceToPolygon(pos, ring));
      }
      const rate = reducedMotion || theme.fading.transitionMs === 0 ? Infinity : (dt * 1000) / theme.fading.transitionMs;
      for (const [id, f] of fade.current) {
        if (f.value === f.target) continue;
        f.value = f.target > f.value ? Math.min(f.target, f.value + rate) : Math.max(f.target, f.value - rate);
        map.setFeatureState({ source: f.source, id }, { fade: f.value });
      }

      // Arrival: highlight the destination room.
      const arrived = track && distance >= track.length - 0.01 ? destRoomId : null;
      if (arrived !== arrivedRoom.current) {
        if (arrivedRoom.current) map.setFeatureState({ source: sourceOf(arrivedRoom.current), id: arrivedRoom.current }, { arrived: false });
        if (arrived) map.setFeatureState({ source: sourceOf(arrived), id: arrived }, { arrived: true });
        arrivedRoom.current = arrived;
        ripple.current?.remove();
        ripple.current = null;
        if (arrived && propsRef.current.arrivalFx && !reducedMotion && ringOf(arrived).length) {
          const el = document.createElement('div');
          el.className = 'arrival-ripple';
          el.innerHTML = '<i></i><i></i><i></i>';
          ripple.current = new Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' }).setLngLat(toLngLat(polygonCenter(ringOf(arrived)))).addTo(map);
        }
      }
    });
  }, [props.engine, props.theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // MapLibre makes its container position:relative, so the full-screen box is a wrapper around it.
  return (
    <div className="absolute inset-0">
      <div ref={containerRef} className="h-full w-full" aria-label="Floor map" />
    </div>
  );
});

export default MapView;

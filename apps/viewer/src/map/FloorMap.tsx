// FloorMap.tsx — the full-screen Leaflet map: rooms, the route line, the "you are here" marker,
// the camera moves and the fading of far-away rooms.
//
// Leaflet isn't a React library, so we create the map once (in a useEffect) and then
// update its layers ourselves whenever the props change.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { distanceToPath, polygonCenter, type Floor, type Node, type Step } from '@campus-nav/core';
import { boundsOf, toLatLng, toLatLngs } from './adapter';
import { roomColours } from './roomStyles';
import { slideMarker } from './slideMarker';

const FADE_DISTANCE_M = 18; // rooms further than this from the current step fade out
const LABEL_MIN_ZOOM = 1.5; // below this zoom level, room labels are hidden (too small to read)
const MAX_STEP_ZOOM = 5; // never zoom in closer than this when showing a step
const SLIDE_MS = 700; // how long the marker slide takes

interface Props {
  floor: Floor;
  routeNodeIds: string[] | null; // the whole route, or null when there's no route
  step: Step | null; // the step being shown, or null
  keepRoomIds: Set<string>; // rooms that must never fade (destination, rooms named in the step)
  overview: boolean; // true = show the whole route instead of the current step
  reducedMotion: boolean; // true = no fly-overs or slides
  padTop: number; // pixels hidden by things over the top of the map (dev panel)
  padBottom: number; // pixels hidden by the bottom sheet
}

export default function FloorMap(props: Props) {
  const { floor, routeNodeIds, step, keepRoomIds, overview, reducedMotion, padTop, padBottom } = props;

  const containerRef = useRef<HTMLDivElement>(null); // the <div> Leaflet draws into
  const mapRef = useRef<L.Map | null>(null); // the Leaflet map, once created
  const roomLayersRef = useRef(new Map<string, L.Polygon>()); // room ID → its drawn polygon
  const routeGroupRef = useRef<L.LayerGroup | null>(null); // the route lines + destination dot
  const stepLineRef = useRef<L.Polyline | null>(null); // the highlighted current-step line
  const markerRef = useRef<L.CircleMarker | null>(null); // the "you are here" dot
  const cancelSlideRef = useRef<() => void>(() => {}); // stops a running marker slide

  // Quick "node ID → node" lookup.
  const nodeById = useRef(new Map<string, Node>());
  nodeById.current = new Map(floor.nodes.map((n) => [n.id, n]));
  const pointsOf = (ids: string[]) => ids.map((id) => nodeById.current.get(id)!); // nodes have x, y

  // 1. Create the map and draw the rooms (once per floor).
  useEffect(() => {
    const el = containerRef.current!;
    const map = L.map(el, {
      crs: L.CRS.Simple, // flat map: 1 unit = 1 meter, no globe
      minZoom: -2,
      maxZoom: 6,
      zoomSnap: 0.25, // allow in-between zoom levels so things fit nicely
      zoomControl: false, // phones pinch to zoom; no +/- buttons needed
      attributionControl: false,
    });
    mapRef.current = map;
    if (import.meta.env.DEV) (window as unknown as { __map: L.Map }).__map = map; // lets us inspect the map in the browser console while developing

    // Separate layers ("panes") so the route is above rooms and the marker above the route.
    map.createPane('route').style.zIndex = '420';
    map.createPane('routeFlow').style.zIndex = '430';
    map.createPane('marker').style.zIndex = '650';

    // Draw every room as a coloured shape with its label in the middle.
    const layers = new Map<string, L.Polygon>();
    for (const room of floor.rooms) {
      const colours = roomColours[room.type];
      const polygon = L.polygon(toLatLngs(room.polygon), {
        color: colours.stroke, // outline colour
        weight: 1.5, // outline thickness in pixels
        fillColor: colours.fill, // inside colour
        fillOpacity: 1,
        className: 'room', // CSS class used for fading
      }).addTo(map);
      polygon.bindTooltip(room.label, {
        permanent: true, // always visible, not just on hover
        direction: 'center', // centred on the room
        className: 'room-label',
        opacity: 1,
      });
      layers.set(room.id, polygon);
    }
    roomLayersRef.current = layers;

    // Show the whole floor to start with.
    const allPoints = [...floor.rooms.flatMap((r) => r.polygon), ...floor.nodes];
    map.fitBounds(boundsOf(allPoints), { padding: [16, 16] });

    // Hide labels when zoomed far out.
    const updateLabels = () => el.classList.toggle('labels-hidden', map.getZoom() < LABEL_MIN_ZOOM);
    map.on('zoomend', updateLabels);
    updateLabels();

    // Leaflet quirk: when a fly-over ends at the same zoom it started at, the room shapes move
    // but the labels don't. Re-placing the labels on every move keeps them inside their rooms.
    const relabel = () => layers.forEach((polygon) => polygon.getTooltip()?.update());
    map.on('move', relabel);

    return () => {
      // when this component goes away: clean up everything
      cancelSlideRef.current();
      map.remove();
      mapRef.current = null;
      routeGroupRef.current = null;
      stepLineRef.current = null;
      markerRef.current = null;
    };
  }, [floor]);

  // 2. Draw the whole route whenever it changes.
  useEffect(() => {
    const map = mapRef.current!;
    routeGroupRef.current?.remove(); // remove the old route, if any
    routeGroupRef.current = null;
    if (!routeNodeIds) return; // no route: nothing to draw

    const latLngs = toLatLngs(pointsOf(routeNodeIds));
    const group = L.layerGroup().addTo(map);
    // Soft wide line for the whole route.
    L.polyline(latLngs, { pane: 'route', color: '#6366f1', weight: 6, opacity: 0.35, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(group);
    // White dashes on top that "flow" towards the destination (CSS animation).
    L.polyline(latLngs, { pane: 'routeFlow', color: '#ffffff', weight: 2.5, dashArray: '2 10', className: 'route-flow', interactive: false }).addTo(group);
    // Red dot at the destination.
    L.circleMarker(latLngs[latLngs.length - 1], { pane: 'marker', radius: 7, color: '#ffffff', weight: 2, fillColor: '#ef4444', fillOpacity: 1, interactive: false }).addTo(group);
    routeGroupRef.current = group;

    // The "you are here" marker jumps to the new start (no slide for a brand-new route).
    cancelSlideRef.current();
    const start = toLatLng(pointsOf([routeNodeIds[0]])[0]);
    if (!markerRef.current) {
      markerRef.current = L.circleMarker(start, { pane: 'marker', radius: 9, color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false }).addTo(map);
    } else {
      markerRef.current.setLatLng(start);
    }
  }, [routeNodeIds]); // eslint-disable-line react-hooks/exhaustive-deps

  // 3. On every step (or Overview): highlight the step, move the camera, slide the marker, fade rooms.
  useEffect(() => {
    const map = mapRef.current!;
    stepLineRef.current?.remove();
    stepLineRef.current = null;

    if (!step || !routeNodeIds) {
      // nothing selected: show every room normally
      setFaded(new Set());
      return;
    }

    const stepPoints = pointsOf(step.nodeIds);

    // Bold line for the current step only.
    stepLineRef.current = L.polyline(toLatLngs(stepPoints), { pane: 'route', color: '#4f46e5', weight: 7, lineCap: 'round', lineJoin: 'round', interactive: false }).addTo(map);

    // Camera: zoom to this step (or the whole route in Overview), leaving room for the panels.
    // In Overview, also fit the destination room's whole shape, so it isn't cut off at the edge.
    const destRoom = floor.rooms.find((r) => r.doorNodes.includes(routeNodeIds[routeNodeIds.length - 1]));
    const bounds = boundsOf(overview ? [...pointsOf(routeNodeIds), ...(destRoom?.polygon ?? [])] : stepPoints);
    const options = { paddingTopLeft: [32, padTop] as L.PointTuple, paddingBottomRight: [32, padBottom] as L.PointTuple, maxZoom: MAX_STEP_ZOOM };
    // Jump (no animation) for "Reduce motion" and for the very first view when the map opens;
    // otherwise a smooth 0.8 s flight.
    if (reducedMotion || !map.getPane('route')?.dataset.shown) map.fitBounds(bounds, { ...options, animate: false });
    else map.flyToBounds(bounds, { ...options, duration: 0.8 });
    map.getPane('route')!.dataset.shown = 'yes'; // remember that the first view has been shown

    // Marker: slide to where this step starts.
    cancelSlideRef.current(); // stop any slide still running (e.g. Next tapped quickly)
    const marker = markerRef.current!;
    if (reducedMotion) marker.setLatLng(toLatLng(stepPoints[0]));
    else cancelSlideRef.current = slideMarker(marker, stepPoints[0], SLIDE_MS);

    // Fading: in Overview nothing fades; otherwise fade rooms far from this step.
    const faded = new Set<string>();
    if (!overview) {
      for (const room of floor.rooms) {
        if (keepRoomIds.has(room.id)) continue; // destination / named rooms always stay visible
        const spots = [polygonCenter(room.polygon), ...room.polygon]; // middle + corners
        const nearest = Math.min(...spots.map((p) => distanceToPath(p, stepPoints))); // closest one, in meters
        if (nearest > FADE_DISTANCE_M) faded.add(room.id);
      }
    }
    setFaded(faded);
  }, [step, overview, keepRoomIds, reducedMotion, padTop, padBottom]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Adds or removes the "faded" CSS class on each room shape and its label. */
  function setFaded(faded: Set<string>) {
    for (const [id, polygon] of roomLayersRef.current) {
      const isFaded = faded.has(id);
      polygon.getElement()?.classList.toggle('room--faded', isFaded);
      polygon.getTooltip()?.getElement()?.classList.toggle('room--faded', isFaded);
    }
  }

  return <div ref={containerRef} className="absolute inset-0" aria-label="Floor map" />;
}

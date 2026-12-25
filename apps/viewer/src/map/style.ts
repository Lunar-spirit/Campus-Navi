// style.ts — builds the MapLibre style (sources + layers) from the theme and the floor.
// No colour, size or height is written here: they all come from the theme.

import type { FeatureCollection, Feature, Polygon, LineString } from 'geojson';
import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';
import { decorLook, decorPolygon, mixColors, segmentFootprint, wallSegments, type Point, type Theme } from '@campus-nav/core';
import { toLngLats, toRing } from './adapter';
import { decorHeights, sceneRoomStyle, type Scene } from './scene';

export const SOURCES = {
  slab: 'floor-slab',
  paths: 'paths',
  context: 'context',
  rooms: 'rooms',
  decor: 'decor',
  wallLines: 'wall-lines',
  wallBlocks: 'wall-blocks',
  route: 'route',
  routeStep: 'route-step',
  destination: 'destination',
  gps: 'gps',
  halo: 'halo',
  closureLines: 'closure-lines',
  closureAreas: 'closure-areas',
} as const;

export const LAYERS = {
  roomsFill: 'rooms-fill',
  roomsOutline: 'rooms-outline',
  walls2d: 'walls-2d',
  rooms3d: 'rooms-3d',
  walls3d: 'walls-3d',
  routeFlow: 'route-flow', // + frame number: one layer per dash frame (see flowLayerId)
  // Decoration. 2D: everything flat, under or over the rooms. 3D: flat blocks under the rooms stay
  // painted on the floor, all others become blocks.
  decorUnderFill: 'decor-under-fill',
  decorUnderLine: 'decor-under-line',
  decorOverFill: 'decor-over-fill',
  decorOverLine: 'decor-over-line',
  decorGroundFill: 'decor-ground-fill',
  decorGroundLine: 'decor-ground-line',
  decor3d: 'decor-3d',
} as const;

const FLAT_LAYERS = [LAYERS.roomsFill, LAYERS.roomsOutline, LAYERS.walls2d, LAYERS.decorUnderFill, LAYERS.decorUnderLine, LAYERS.decorOverFill, LAYERS.decorOverLine];
const SOLID_LAYERS = [LAYERS.rooms3d, LAYERS.walls3d, LAYERS.decorGroundFill, LAYERS.decorGroundLine, LAYERS.decor3d];

/** Layers to show / hide for 2D or 3D. */
export function layerVisibility(threeD: boolean): Record<string, 'visible' | 'none'> {
  const out: Record<string, 'visible' | 'none'> = {};
  for (const id of FLAT_LAYERS) out[id] = threeD ? 'none' : 'visible';
  for (const id of SOLID_LAYERS) out[id] = threeD ? 'visible' : 'none';
  return out;
}

export const emptyCollection = (): FeatureCollection => ({ type: 'FeatureCollection', features: [] });

/** A GeoJSON line for some points (used for the route sources). */
export function lineFeature(points: Point[]): FeatureCollection<LineString> {
  return linesFeature([points]);
}

/** Several separate lines (a route's parts on the floor being shown). */
export function linesFeature(parts: Point[][]): FeatureCollection<LineString> {
  return {
    type: 'FeatureCollection',
    features: parts.filter((p) => p.length >= 2).map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: toLngLats(p) } })),
  };
}

/** All geometry of a scene as GeoJSON, with per-feature colours taken from the theme. */
export function floorSources(scene: Scene, theme: Theme) {
  const floor = scene.floor;
  const slab: Feature<Polygon>[] = scene.slab.length
    ? [
        {
          type: 'Feature',
          properties: { fill: scene.outdoor ? theme.outdoor.ground : theme.map.floor, outline: scene.outdoor ? theme.outdoor.ground : theme.map.floorOutline },
          geometry: { type: 'Polygon', coordinates: [toRing(scene.slab)] },
        },
      ]
    : [];
  const paths: FeatureCollection<LineString> = {
    type: 'FeatureCollection',
    features: scene.paths.map(([a, b]) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: toLngLats([a, b]) } })),
  };
  const context: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: scene.context.map((ring) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [toRing(ring)] } })),
  };

  const rooms: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: floor.rooms.map((room) => {
      const style = sceneRoomStyle(theme, room);
      return {
        type: 'Feature',
        properties: {
          id: room.id,
          fill: style.fill,
          outline: style.outline,
          height: style.heightM,
          // 3D blocks can't fade per room in MapLibre, so they blend towards the floor colour instead.
          fadedFill: mixColors(style.fill, theme.map.floor, 1 - theme.fading.opacity),
          arrivedFill: mixColors(theme.ui.success, theme.map.floor, 0.65),
        },
        geometry: { type: 'Polygon', coordinates: [toRing(room.polygon)] },
      };
    }),
  };

  const decor: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: floor.decor
      .map((d) => ({ d, ring: decorPolygon(d.shape) }))
      .filter(({ ring }) => ring.length >= 3)
      .map(({ d, ring }) => {
        const look = decorLook(theme, d);
        const { base, top } = decorHeights(floor, theme, d);
        const solid = mixColors(look.fill, theme.map.floor, 1 - look.opacity); // 3D blocks have one opacity for all, so see-through ones blend
        return {
          type: 'Feature',
          properties: {
            id: d.id,
            layer: d.layer,
            fill: look.fill,
            opacity: look.opacity,
            outline: look.outline,
            lineWidth: look.outlineWidthPx,
            base,
            top,
            blockFill: solid,
            fadedFill: mixColors(solid, theme.map.floor, 1 - theme.fading.opacity),
            arrivedFill: mixColors(theme.ui.success, theme.map.floor, 0.65),
          },
          geometry: { type: 'Polygon', coordinates: [toRing(ring)] },
        };
      }),
  };

  const pieces = floor.walls.flatMap((w) => wallSegments(w));
  const wallLines: FeatureCollection<LineString> = {
    type: 'FeatureCollection',
    features: pieces.map(([a, b]) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: toLngLats([a, b]) } })),
  };
  const wallBlocks: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: pieces
      .map(([a, b]) => segmentFootprint(a, b, theme.walls.thicknessM))
      .filter((ring) => ring.length > 0)
      .map((ring) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [toRing(ring)] } })),
  };

  const closureLines: FeatureCollection<LineString> = {
    type: 'FeatureCollection',
    features: scene.closures.lines.map(([a, b]) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: toLngLats([a, b]) } })),
  };
  const closureAreas: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: scene.closures.areas.map((ring) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [toRing(ring)] } })),
  };

  return { slab: { type: 'FeatureCollection', features: slab } as FeatureCollection<Polygon>, paths, context, rooms, decor, wallLines, wallBlocks, closureLines, closureAreas };
}

/** Light direction in MapLibre's [radial, azimuth, polar] form. */
function lightPosition(theme: Theme): [number, number, number] {
  return [1.5, theme.map.light.azimuthDeg, 90 - theme.map.light.altitudeDeg];
}

/** How many dash frames the flowing route line cycles through. */
export const FLOW_FRAMES = 16;

/** The layer that draws dash frame `k` of the flowing route line. */
export function flowLayerId(k: number): string {
  return `${LAYERS.routeFlow}-${k}`;
}

/** Dash patterns that, shown one after another, make the dashes flow along the route. */
export function flowDashFrames(dash: [number, number], frames = FLOW_FRAMES): number[][] {
  const [d, g] = dash;
  const total = d + g;
  const out: number[][] = [];
  for (let k = 0; k < frames; k++) {
    const s = (total * k) / frames; // where the dash starts in this frame
    if (s + d <= total) out.push([0, s, d, total - s - d]);
    else {
      const wrap = s + d - total; // part of the dash that wrapped to the start of the period
      out.push([wrap, g, d - wrap, 0]);
    }
  }
  return out;
}

/** The complete MapLibre style for one floor and theme (no network resources: works offline). */
export function buildStyle(scene: Scene, theme: Theme, threeD: boolean): StyleSpecification {
  const data = floorSources(scene, theme);
  const o = theme.outdoor;
  const around = scene.outdoor ? 1 : o.contextOpacity; // walkways seen from inside are faint
  const vis = layerVisibility(threeD);
  const fade = ['coalesce', ['feature-state', 'fade'], 0]; // 0 = normal, 1 = fully faded
  const arrived = ['boolean', ['feature-state', 'arrived'], false]; // destination reached
  const lifted = (height: unknown) => ['+', height, ['coalesce', ['feature-state', 'lift'], 0]]; // a room picked out: it rises
  const r = theme.route;

  /** A fill and a border layer for the decoration blocks matching a filter. */
  const flatDecor = (fillId: string, lineId: string, filter: unknown) => [
    {
      id: fillId,
      type: 'fill',
      source: SOURCES.decor,
      filter,
      layout: { visibility: vis[fillId] },
      paint: {
        'fill-color': ['case', arrived, ['get', 'arrivedFill'], ['get', 'fill']],
        'fill-opacity': ['interpolate', ['linear'], fade, 0, ['get', 'opacity'], 1, ['*', ['get', 'opacity'], theme.fading.opacity]],
      },
    },
    {
      id: lineId,
      type: 'line',
      source: SOURCES.decor,
      filter,
      layout: { visibility: vis[lineId], 'line-join': 'round' },
      paint: {
        'line-color': ['case', arrived, theme.ui.success, ['get', 'outline']],
        'line-width': ['get', 'lineWidth'],
        'line-opacity': ['interpolate', ['linear'], fade, 0, 1, 1, theme.fading.opacity],
      },
    },
  ];
  const under = ['==', ['get', 'layer'], 'under'];
  const over = ['==', ['get', 'layer'], 'over'];

  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': theme.map.background } },
    { id: 'floor-slab', type: 'fill', source: SOURCES.slab, paint: { 'fill-color': ['get', 'fill'], 'fill-outline-color': ['get', 'outline'] } },
    { id: 'context', type: 'fill', source: SOURCES.context, paint: { 'fill-color': o.building, 'fill-outline-color': o.buildingOutline, 'fill-opacity': o.contextOpacity } },
    ...flatDecor(LAYERS.decorUnderFill, LAYERS.decorUnderLine, under),
    ...flatDecor(LAYERS.decorGroundFill, LAYERS.decorGroundLine, ['all', under, ['==', ['get', 'top'], 0]]),
    {
      id: 'paths-casing',
      type: 'line',
      source: SOURCES.paths,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': o.pathOutline, 'line-width': o.pathWidthPx + 2, 'line-opacity': around },
    },
    {
      id: 'paths',
      type: 'line',
      source: SOURCES.paths,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': o.path, 'line-width': o.pathWidthPx, 'line-opacity': around },
    },
    {
      id: LAYERS.roomsFill,
      type: 'fill',
      source: SOURCES.rooms,
      layout: { visibility: vis[LAYERS.roomsFill] },
      paint: {
        'fill-color': ['case', arrived, ['get', 'arrivedFill'], ['get', 'fill']],
        'fill-opacity': ['interpolate', ['linear'], fade, 0, theme.rooms.fillOpacity, 1, theme.rooms.fillOpacity * theme.fading.opacity],
      },
    },
    {
      id: LAYERS.roomsOutline,
      type: 'line',
      source: SOURCES.rooms,
      layout: { visibility: vis[LAYERS.roomsOutline], 'line-join': 'round' },
      paint: {
        'line-color': ['case', arrived, theme.ui.success, ['get', 'outline']],
        'line-width': ['case', arrived, theme.rooms.outlineWidthPx * 3, theme.rooms.outlineWidthPx],
        'line-opacity': ['interpolate', ['linear'], fade, 0, 1, 1, theme.fading.opacity],
      },
    },
    ...flatDecor(LAYERS.decorOverFill, LAYERS.decorOverLine, over),
    {
      id: LAYERS.walls2d,
      type: 'line',
      source: SOURCES.wallLines,
      layout: { visibility: vis[LAYERS.walls2d], 'line-cap': 'butt' },
      paint: { 'line-color': theme.walls.color, 'line-width': theme.walls.width2dPx },
    },
    // 3D blocks come before the route, so the route is drawn on top and never hidden behind them.
    {
      id: LAYERS.rooms3d,
      type: 'fill-extrusion',
      source: SOURCES.rooms,
      layout: { visibility: vis[LAYERS.rooms3d] },
      paint: {
        'fill-extrusion-color': ['case', arrived, ['get', 'arrivedFill'], ['interpolate', ['linear'], fade, 0, ['get', 'fill'], 1, ['get', 'fadedFill']]],
        'fill-extrusion-height': lifted(['get', 'height']),
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': theme.rooms.extrusionOpacity,
        'fill-extrusion-vertical-gradient': theme.rooms.verticalGradient,
      },
    },
    {
      id: LAYERS.decor3d,
      type: 'fill-extrusion',
      source: SOURCES.decor,
      filter: ['>', ['get', 'top'], 0],
      layout: { visibility: vis[LAYERS.decor3d] },
      paint: {
        'fill-extrusion-color': ['case', arrived, ['get', 'arrivedFill'], ['interpolate', ['linear'], fade, 0, ['get', 'blockFill'], 1, ['get', 'fadedFill']]],
        'fill-extrusion-height': lifted(['get', 'top']),
        'fill-extrusion-base': ['get', 'base'],
        'fill-extrusion-opacity': theme.rooms.extrusionOpacity,
        'fill-extrusion-vertical-gradient': theme.rooms.verticalGradient,
      },
    },
    {
      id: LAYERS.walls3d,
      type: 'fill-extrusion',
      source: SOURCES.wallBlocks,
      layout: { visibility: vis[LAYERS.walls3d] },
      paint: {
        'fill-extrusion-color': theme.walls.color,
        'fill-extrusion-height': theme.walls.heightM,
        'fill-extrusion-opacity': theme.rooms.extrusionOpacity,
      },
    },
    // Closed corridors (in force now): drawn over the floor, under the route.
    { id: 'closure-areas', type: 'fill', source: SOURCES.closureAreas, paint: { 'fill-color': theme.extras.closureColor, 'fill-opacity': theme.extras.closureAreaOpacity } },
    {
      id: 'closure-lines',
      type: 'line',
      source: SOURCES.closureLines,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': theme.extras.closureColor, 'line-width': theme.extras.closureWidthPx },
    },
    {
      id: 'route-casing',
      type: 'line',
      source: SOURCES.route,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': r.casingColor, 'line-width': r.casingWidthPx, 'line-opacity': r.opacity },
    },
    {
      id: 'route-line',
      type: 'line',
      source: SOURCES.route,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': r.color, 'line-width': r.widthPx, 'line-opacity': r.opacity },
    },
    {
      id: 'route-step',
      type: 'line',
      source: SOURCES.routeStep,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': r.stepColor, 'line-width': r.stepWidthPx },
    },
    // Flowing dashes: one layer per dash frame, built once per route; the animation only switches which
    // one is opaque. (Changing line-dasharray instead makes MapLibre rebuild the route tiles on every
    // frame, ~20 times a second, which grinds a phone down and eventually kills the tab.)
    ...flowDashFrames(r.flowDash).map(
      (dash, k): LayerSpecification => ({
        id: flowLayerId(k),
        type: 'line',
        source: SOURCES.route,
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': r.flowColor,
          'line-width': r.flowWidthPx,
          'line-dasharray': dash,
          'line-opacity': k === 0 ? 1 : 0,
          'line-opacity-transition': { duration: 0, delay: 0 }, // frames swap, never blend
        },
      }),
    ),
    {
      id: 'destination',
      type: 'circle',
      source: SOURCES.destination,
      paint: {
        'circle-color': r.destinationColor,
        'circle-radius': r.destinationRadiusPx,
        'circle-stroke-color': r.destinationStroke,
        'circle-stroke-width': 2,
        'circle-pitch-alignment': 'map',
      },
    },
    {
      id: 'auto-halo', // Auto mode: how far off the marker may be
      type: 'fill',
      source: SOURCES.halo,
      paint: { 'fill-color': theme.marker.color, 'fill-opacity': theme.marker.haloOpacity },
    },
    {
      id: 'gps-accuracy',
      type: 'fill',
      source: SOURCES.gps,
      filter: ['==', ['geometry-type'], 'Polygon'],
      paint: { 'fill-color': o.gpsColor, 'fill-opacity': o.gpsAccuracyOpacity },
    },
    {
      id: 'gps-dot',
      type: 'circle',
      source: SOURCES.gps,
      filter: ['==', ['geometry-type'], 'Point'],
      paint: {
        'circle-color': o.gpsColor,
        'circle-radius': theme.marker.dotSizePx / 2,
        'circle-stroke-color': theme.marker.ringColor,
        'circle-stroke-width': theme.marker.ringWidthPx,
        'circle-pitch-alignment': 'map',
      },
    },
  ] as LayerSpecification[];

  return {
    version: 8,
    name: theme.name,
    light: { anchor: 'map', color: theme.map.light.color, intensity: theme.map.light.intensity, position: lightPosition(theme) },
    sources: {
      [SOURCES.slab]: { type: 'geojson', data: data.slab },
      [SOURCES.paths]: { type: 'geojson', data: data.paths },
      [SOURCES.context]: { type: 'geojson', data: data.context },
      [SOURCES.rooms]: { type: 'geojson', data: data.rooms, promoteId: 'id' },
      [SOURCES.decor]: { type: 'geojson', data: data.decor, promoteId: 'id' },
      [SOURCES.wallLines]: { type: 'geojson', data: data.wallLines },
      [SOURCES.wallBlocks]: { type: 'geojson', data: data.wallBlocks },
      [SOURCES.closureLines]: { type: 'geojson', data: data.closureLines },
      [SOURCES.closureAreas]: { type: 'geojson', data: data.closureAreas },
      [SOURCES.route]: { type: 'geojson', data: emptyCollection() },
      [SOURCES.routeStep]: { type: 'geojson', data: emptyCollection() },
      [SOURCES.destination]: { type: 'geojson', data: emptyCollection() },
      [SOURCES.gps]: { type: 'geojson', data: emptyCollection() },
      [SOURCES.halo]: { type: 'geojson', data: emptyCollection() },
    },
    layers,
  };
}

/** The parts of a map that restyle() uses (so tests can pass a fake). */
export interface RestylableMap {
  setPaintProperty(layer: string, name: string, value: unknown): unknown;
  setLayoutProperty(layer: string, name: string, value: unknown): unknown;
  setLight(light: NonNullable<StyleSpecification['light']>): unknown;
  getSource(id: string): unknown;
}

const LIVE_SOURCES = new Set<string>([SOURCES.route, SOURCES.routeStep, SOURCES.destination, SOURCES.gps, SOURCES.halo]); // set by navigation, not the theme
const isFlowLayer = (id: string) => id.startsWith(`${LAYERS.routeFlow}-`);

/**
 * Applies a new theme's style to a running map by changing only what differs (paint, layout, light,
 * floor geometry). No style reload, so the camera, route, fading and arrival highlight stay as they are.
 */
export function restyle(map: RestylableMap, prev: StyleSpecification, next: StyleSpecification): number {
  let changes = 0;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const prevLayers = new Map(prev.layers.map((l) => [l.id, l]));
  for (const layer of next.layers) {
    const before = prevLayers.get(layer.id) as { paint?: Record<string, unknown>; layout?: Record<string, unknown> } | undefined;
    const after = layer as { paint?: Record<string, unknown>; layout?: Record<string, unknown> };
    for (const [key, value] of Object.entries(after.paint ?? {})) {
      if ((key === 'line-opacity' && isFlowLayer(layer.id)) || same(before?.paint?.[key], value)) continue; // which dash frame shows is the animation's
      map.setPaintProperty(layer.id, key, value);
      changes++;
    }
    for (const [key, value] of Object.entries(after.layout ?? {})) {
      if (key === 'visibility' || same(before?.layout?.[key], value)) continue; // 2D/3D is switched separately
      map.setLayoutProperty(layer.id, key, value);
      changes++;
    }
  }
  if (next.light && !same(prev.light, next.light)) {
    map.setLight(next.light);
    changes++;
  }
  for (const [id, source] of Object.entries(next.sources)) {
    if (LIVE_SOURCES.has(id)) continue;
    const data = (source as { data?: unknown }).data;
    if (same((prev.sources[id] as { data?: unknown } | undefined)?.data, data)) continue;
    (map.getSource(id) as { setData?: (d: unknown) => void } | undefined)?.setData?.(data);
    changes++;
  }
  return changes;
}

/** The GPS dot and its accuracy circle (a 48-sided ring, in meters around the dot). */
/** A circle of this radius around a point (meters), as a polygon. */
export function circleFeature(point: Point, radiusM: number): FeatureCollection {
  const ring: Point[] = [];
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * 2 * Math.PI;
    ring.push({ x: point.x + radiusM * Math.cos(a), y: point.y + radiusM * Math.sin(a) });
  }
  return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [toRing(ring)] } }] };
}

export function gpsFeature(point: Point, accuracyM: number): FeatureCollection {
  const ring: Point[] = [];
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * 2 * Math.PI;
    ring.push({ x: point.x + accuracyM * Math.cos(a), y: point.y + accuracyM * Math.sin(a) });
  }
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [toRing(ring)] } },
      { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: toLngLats([point])[0] } },
    ],
  };
}

// style.ts — builds the MapLibre style (sources + layers) from the theme and the floor.
// No colour, size or height is written here: they all come from the theme.

import type { FeatureCollection, Feature, Polygon, LineString } from 'geojson';
import type { StyleSpecification, LayerSpecification } from 'maplibre-gl';
import { mixColors, roomStyle, segmentFootprint, wallSegments, type Floor, type Point, type Theme } from '@campus-nav/core';
import { toLngLats, toRing } from './adapter';

export const SOURCES = {
  slab: 'floor-slab',
  rooms: 'rooms',
  wallLines: 'wall-lines',
  wallBlocks: 'wall-blocks',
  route: 'route',
  routeStep: 'route-step',
  destination: 'destination',
} as const;

export const LAYERS = {
  roomsFill: 'rooms-fill',
  roomsOutline: 'rooms-outline',
  walls2d: 'walls-2d',
  rooms3d: 'rooms-3d',
  walls3d: 'walls-3d',
  routeFlow: 'route-flow',
} as const;

const FLAT_LAYERS = [LAYERS.roomsFill, LAYERS.roomsOutline, LAYERS.walls2d];
const SOLID_LAYERS = [LAYERS.rooms3d, LAYERS.walls3d];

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
  return {
    type: 'FeatureCollection',
    features: points.length < 2 ? [] : [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: toLngLats(points) } }],
  };
}

/** All floor geometry as GeoJSON, with per-feature colours taken from the theme. */
export function floorSources(floor: Floor, theme: Theme) {
  const all = [...floor.rooms.flatMap((r) => r.polygon), ...floor.nodes];
  const m = theme.map.floorMarginM;
  const minX = Math.min(...all.map((p) => p.x)) - m;
  const minY = Math.min(...all.map((p) => p.y)) - m;
  const maxX = Math.max(...all.map((p) => p.x)) + m;
  const maxY = Math.max(...all.map((p) => p.y)) + m;
  const slab: Feature<Polygon> = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Polygon', coordinates: [toRing([{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }])] },
  };

  const rooms: FeatureCollection<Polygon> = {
    type: 'FeatureCollection',
    features: floor.rooms.map((room) => {
      const style = roomStyle(theme, room.type);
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

  return { slab: { type: 'FeatureCollection', features: [slab] } as FeatureCollection<Polygon>, rooms, wallLines, wallBlocks };
}

/** Light direction in MapLibre's [radial, azimuth, polar] form. */
function lightPosition(theme: Theme): [number, number, number] {
  return [1.5, theme.map.light.azimuthDeg, 90 - theme.map.light.altitudeDeg];
}

/** Dash patterns that, shown one after another, make the dashes flow along the route. */
export function flowDashFrames(dash: [number, number], frames = 16): number[][] {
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
export function buildStyle(floor: Floor, theme: Theme, threeD: boolean): StyleSpecification {
  const data = floorSources(floor, theme);
  const vis = layerVisibility(threeD);
  const fade = ['coalesce', ['feature-state', 'fade'], 0]; // 0 = normal, 1 = fully faded
  const arrived = ['boolean', ['feature-state', 'arrived'], false]; // destination reached
  const r = theme.route;

  const layers: LayerSpecification[] = [
    { id: 'background', type: 'background', paint: { 'background-color': theme.map.background } },
    { id: 'floor-slab', type: 'fill', source: SOURCES.slab, paint: { 'fill-color': theme.map.floor, 'fill-outline-color': theme.map.floorOutline } },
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
        'fill-extrusion-height': ['get', 'height'],
        'fill-extrusion-base': 0,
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
    {
      id: LAYERS.routeFlow,
      type: 'line',
      source: SOURCES.route,
      layout: { 'line-cap': 'butt', 'line-join': 'round' },
      paint: { 'line-color': r.flowColor, 'line-width': r.flowWidthPx, 'line-dasharray': flowDashFrames(r.flowDash)[0] },
    },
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
  ] as LayerSpecification[];

  return {
    version: 8,
    name: theme.name,
    light: { anchor: 'map', color: theme.map.light.color, intensity: theme.map.light.intensity, position: lightPosition(theme) },
    sources: {
      [SOURCES.slab]: { type: 'geojson', data: data.slab },
      [SOURCES.rooms]: { type: 'geojson', data: data.rooms, promoteId: 'id' },
      [SOURCES.wallLines]: { type: 'geojson', data: data.wallLines },
      [SOURCES.wallBlocks]: { type: 'geojson', data: data.wallBlocks },
      [SOURCES.route]: { type: 'geojson', data: emptyCollection() },
      [SOURCES.routeStep]: { type: 'geojson', data: emptyCollection() },
      [SOURCES.destination]: { type: 'geojson', data: emptyCollection() },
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

const LIVE_SOURCES = new Set<string>([SOURCES.route, SOURCES.routeStep, SOURCES.destination]); // set by navigation, not the theme
const ANIMATED_PAINT = new Set(['line-dasharray']); // the flowing dashes are stepped every frame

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
      if (ANIMATED_PAINT.has(key) || same(before?.paint?.[key], value)) continue;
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

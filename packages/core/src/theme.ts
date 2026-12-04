// theme.ts — every visual value of the viewer in one place.
// A campus can override any part of it from campus.json ("theme": { ... }); missing values
// come from the default. Changing defaultTheme restyles the viewer with no other code edits.

import { z } from 'zod';
import { RoomTypeSchema, type RoomType } from './schema';

const Colour = z.string().min(1); // any CSS colour: "#rrggbb", "rgba(...)", "hsl(...)"
const Px = z.number().min(0);
const Meters = z.number().min(0);
const Fraction = z.number().min(0).max(1);

export const RoomStyleSchema = z.object({
  fill: Colour, // 2D fill and 3D block colour
  outline: Colour, // edge colour
  heightM: Meters, // block height in 3D
});
export type RoomStyle = z.infer<typeof RoomStyleSchema>;

const roomTypeShape = Object.fromEntries(RoomTypeSchema.options.map((t) => [t, RoomStyleSchema])) as Record<
  RoomType,
  typeof RoomStyleSchema
>;

export const ThemeSchema = z.object({
  name: z.string().min(1),
  map: z.object({
    background: Colour, // outside the building
    floor: Colour, // corridors / building slab
    floorOutline: Colour,
    floorMarginM: Meters, // slab margin around the drawing
    light: z.object({
      color: Colour,
      intensity: Fraction,
      azimuthDeg: z.number(), // where the light comes from (clockwise from up)
      altitudeDeg: z.number().min(0).max(90),
    }),
  }),
  rooms: z.object({
    types: z.object(roomTypeShape),
    outlineWidthPx: Px,
    fillOpacity: Fraction,
    extrusionOpacity: Fraction,
    verticalGradient: z.boolean(), // soft shading down the sides of 3D blocks
  }),
  labels: z.object({
    color: Colour,
    haloColor: Colour,
    haloWidthPx: Px,
    fontFamily: z.string().min(1),
    fontSizePx: Px,
    fontWeight: z.number().int().min(100).max(900),
    minPxPerMeter: Px, // hide labels when the map is zoomed out further than this
    paddingPx: Px, // gap kept between labels when decluttering
  }),
  walls: z.object({
    color: Colour,
    width2dPx: Px,
    heightM: Meters,
    thicknessM: Meters,
  }),
  route: z.object({
    color: Colour,
    widthPx: Px,
    casingColor: Colour,
    casingWidthPx: Px,
    opacity: Fraction, // whole-route line
    stepColor: Colour, // current step highlight
    stepWidthPx: Px,
    flowColor: Colour, // moving dashes
    flowWidthPx: Px,
    flowDash: z.tuple([z.number().positive(), z.number().positive()]),
    flowSpeed: z.number().min(0), // dash cycles per second (0 = still)
    destinationColor: Colour,
    destinationRadiusPx: Px,
    destinationStroke: Colour,
  }),
  marker: z.object({
    color: Colour,
    ringColor: Colour,
    ringWidthPx: Px,
    dotSizePx: Px,
    coneColor: Colour,
    coneOpacity: Fraction,
    coneAngleDeg: z.number().min(10).max(180),
    coneSizePx: Px,
    shadow: z.string(),
    headingRate: z.number().positive(), // cone turning smoothness (higher = snappier)
  }),
  fading: z.object({
    distanceM: Meters, // rooms further than this from the marker fade
    opacity: Fraction, // faded rooms and labels
    transitionMs: z.number().min(0),
  }),
  camera: z.object({
    followPxPerMeter: z.number().positive(), // fixed zoom while navigating
    minPxPerMeter: z.number().positive(),
    maxPxPerMeter: z.number().positive(),
    lookAheadM: Meters,
    lookAheadShare: Fraction,
    markerScreenY: Fraction, // marker height in the visible map (0 top, 1 bottom)
    positionRate: z.number().positive(), // camera smoothing
    bearingRate: z.number().positive(), // route-up turning smoothness
    facingRate: z.number().positive(), // Facing mode: how quickly the map follows the phone when standing
    facingWalkingRate: z.number().positive(), // ...and while walking (calmer: the phone sways with each step)
    facingDeadbandDeg: z.number().min(0), // Facing mode ignores wobble smaller than this
    facingPitchDeg: z.number().min(0).max(85),
    northUpPitchDeg: z.number().min(0).max(85),
    headingUpPitchDeg: z.number().min(0).max(85),
    threeDPitchDeg: z.number().min(0).max(85),
    overviewPaddingPx: Px,
    transitionMs: z.number().min(0), // Overview / Recenter / mode-change moves
  }),
  ui: z.object({
    fontFamily: z.string().min(1),
    sheet: Colour,
    surface: Colour, // pills, toggles
    text: Colour,
    textMuted: Colour,
    primary: Colour,
    primaryText: Colour,
    primarySoft: Colour,
    border: Colour,
    success: Colour,
    successSoft: Colour,
    successText: Colour,
    warning: Colour,
    warningText: Colour,
    radiusPx: Px,
    buttonRadiusPx: Px,
    shadow: z.string(),
    instructionSizePx: Px,
  }),
});
export type Theme = z.infer<typeof ThemeSchema>;

/** The polished default look: warm floor, pastel blocks, indigo route. */
export const defaultTheme: Theme = {
  name: 'Campus default',
  map: {
    background: '#e9e4da',
    floor: '#f8f5ee',
    floorOutline: '#d6cfc1',
    floorMarginM: 3,
    light: { color: '#ffffff', intensity: 0.35, azimuthDeg: 210, altitudeDeg: 40 },
  },
  rooms: {
    types: {
      classroom: { fill: '#bfd7ff', outline: '#7ea6e8', heightM: 1.6 },
      lab: { fill: '#d9c8ff', outline: '#a88be8', heightM: 1.9 },
      office: { fill: '#ffe2a8', outline: '#e3b459', heightM: 1.6 },
      restroom: { fill: '#b8eadf', outline: '#5fc0aa', heightM: 1.3 },
      canteen: { fill: '#ffcfa6', outline: '#eb9a5a', heightM: 1.8 },
      library: { fill: '#c6ecc0', outline: '#79c46c', heightM: 2 },
      hall: { fill: '#ffc9df', outline: '#e584ad', heightM: 2.4 },
      stairs: { fill: '#d5d8de', outline: '#9aa1ad', heightM: 0.8 },
      elevator: { fill: '#d5d8de', outline: '#9aa1ad', heightM: 0.8 },
      entrance: { fill: '#c3f0d6', outline: '#62c58d', heightM: 0.6 },
      other: { fill: '#e2e5ea', outline: '#b4bac4', heightM: 1.2 },
    },
    outlineWidthPx: 1.5,
    fillOpacity: 1,
    extrusionOpacity: 0.96,
    verticalGradient: true,
  },
  labels: {
    color: '#1f2a44',
    haloColor: 'rgba(255,255,255,0.85)',
    haloWidthPx: 3,
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    fontSizePx: 12,
    fontWeight: 700,
    minPxPerMeter: 5,
    paddingPx: 4,
  },
  walls: {
    color: '#a59c8f',
    width2dPx: 2,
    heightM: 1.0,
    thicknessM: 0.15,
  },
  route: {
    color: '#5b5bf0',
    widthPx: 8,
    casingColor: '#ffffff',
    casingWidthPx: 12,
    opacity: 0.7,
    stepColor: '#3f3ce0',
    stepWidthPx: 8,
    flowColor: '#ffffff',
    flowWidthPx: 3,
    flowDash: [1, 3],
    flowSpeed: 1.2,
    destinationColor: '#ef4444',
    destinationRadiusPx: 8,
    destinationStroke: '#ffffff',
  },
  marker: {
    color: '#2563eb',
    ringColor: '#ffffff',
    ringWidthPx: 3,
    dotSizePx: 20,
    coneColor: '#2563eb',
    coneOpacity: 0.4,
    coneAngleDeg: 70,
    coneSizePx: 76,
    shadow: '0 1px 6px rgba(15,23,42,0.35)',
    headingRate: 10,
  },
  fading: {
    distanceM: 15,
    opacity: 0.2,
    transitionMs: 400,
  },
  camera: {
    followPxPerMeter: 16,
    minPxPerMeter: 1,
    maxPxPerMeter: 80,
    lookAheadM: 6,
    lookAheadShare: 0.6,
    markerScreenY: 0.62,
    positionRate: 5,
    bearingRate: 3,
    facingRate: 6,
    facingWalkingRate: 1.5,
    facingDeadbandDeg: 2,
    facingPitchDeg: 50,
    northUpPitchDeg: 0,
    headingUpPitchDeg: 50,
    threeDPitchDeg: 45,
    overviewPaddingPx: 32,
    transitionMs: 700,
  },
  ui: {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    sheet: '#ffffff',
    surface: '#f1f2f6',
    text: '#111827',
    textMuted: '#6b7280',
    primary: '#4f46e5',
    primaryText: '#ffffff',
    primarySoft: '#eef0ff',
    border: '#d7dae2',
    success: '#10b981',
    successSoft: '#e7f8f1',
    successText: '#065f46',
    warning: '#fde68a',
    warningText: '#78350f',
    radiusPx: 24,
    buttonRadiusPx: 16,
    shadow: '0 -4px 24px rgba(15,23,42,0.12)',
    instructionSizePx: 19,
  },
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Deep-merges an override onto a base (arrays and values replace; objects merge). */
export function mergeTheme(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) return override === undefined ? base : override;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) out[key] = mergeTheme(base[key], value);
  return out;
}

/** The theme a campus uses: default + its override, validated. Throws a clear Zod error if invalid. */
export function resolveTheme(override?: unknown, base: Theme = defaultTheme): Theme {
  return ThemeSchema.parse(override === undefined ? base : mergeTheme(base, override));
}

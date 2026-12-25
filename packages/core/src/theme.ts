// theme.ts — every visual value of the viewer in one place.
// A campus can override any part of it from campus.json ("theme": { ... }); missing values
// come from the default. Changing defaultTheme restyles the viewer with no other code edits.

import { z } from 'zod';
import { RoomTypeSchema, type RoomType, type RoomTypeId } from './schema';

const Colour = z.string().min(1); // any CSS colour: "#rrggbb", "rgba(...)", "hsl(...)"
const Px = z.number().min(0);
const Meters = z.number().min(0);
const Fraction = z.number().min(0).max(1);

export const RoomStyleSchema = z.object({
  fill: Colour, // 2D fill and 3D block colour
  outline: Colour, // edge colour
  heightM: Meters, // block height in 3D
  icon: z.string().max(16).default(''), // shown before the room label, e.g. "🚻" (an emoji: no downloads)
  name: z.string().max(40).optional(), // what the Studio calls a campus's own type, e.g. "Prayer room"
});
export type RoomStyle = z.infer<typeof RoomStyleSchema>;

const roomTypeShape = Object.fromEntries(RoomTypeSchema.options.map((t) => [t, RoomStyleSchema])) as Record<
  RoomType,
  typeof RoomStyleSchema
>;

/** A decoration preset (Lawn, Pillar...): the look and the switches a new block starts with. */
export const DecorStyleSchema = z.object({
  name: z.string().min(1).max(40), // shown in the Studio
  fill: Colour,
  opacity: Fraction,
  outline: Colour,
  outlineWidthPx: Px, // 0 = no border
  heightM: Meters, // height in 3D (0 = flat)
  icon: z.string().max(16).default(''), // shown on the block, e.g. "🅿"
  layer: z.enum(['under', 'over']).default('under'), // new blocks go under or over the rooms
  solid: z.boolean().default(false), // new blocks can't be walked through
});
export type DecorStyle = z.infer<typeof DecorStyleSchema>;

export const builtInDecorPresets = ['lawn', 'garden', 'pillar', 'parking', 'water', 'stage', 'marking'] as const;
export type BuiltInDecorPreset = (typeof builtInDecorPresets)[number];
const decorPresetShape = Object.fromEntries(builtInDecorPresets.map((t) => [t, DecorStyleSchema])) as Record<BuiltInDecorPreset, typeof DecorStyleSchema>;

/** The spacing of one density. */
export const DensitySizesSchema = z.object({
  padPx: Px, // sheet edges
  gapPx: Px, // between things
  rowPx: z.number().min(44), // list rows, search bar
  actionPx: z.number().min(44), // the main buttons
});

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
    // Built-in types are always there; a campus can add its own (e.g. "gym") with any id.
    types: z.object(roomTypeShape).catchall(RoomStyleSchema),
    outlineWidthPx: Px,
    fillOpacity: Fraction,
    extrusionOpacity: Fraction,
    verticalGradient: z.boolean(), // soft shading down the sides of 3D blocks
  }),
  decor: z.object({
    // Built-in presets are always there; a campus can add its own (e.g. "flower-bed").
    presets: z.object(decorPresetShape).catchall(DecorStyleSchema),
    flatThicknessM: Meters, // 3D: how far a flat block drawn over a room stands above that room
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
    showIcons: z.boolean(), // room type icons before the labels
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
    haloOpacity: Fraction, // Auto mode: the circle showing how far off the marker may be (marker colour)
  }),
  outdoor: z.object({
    ground: Colour, // the campus grounds on the outdoor map
    path: Colour, // outdoor walkways
    pathOutline: Colour,
    pathWidthPx: Px,
    building: Colour, // buildings seen from outside
    buildingOutline: Colour,
    buildingHeightM: Meters, // building blocks in 3D
    contextOpacity: Fraction, // walkways and other buildings, faint, while looking at a floor inside
    gpsColor: Colour, // the GPS dot (outdoors only)
    gpsAccuracyOpacity: Fraction, // the circle showing how exact the GPS is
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
    minFitShare: Fraction, // furthest zoom out, as a share of the size at which the floor fills the screen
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
  ar: z.object({
    arrowColor: Colour, // the arrows painted on the real floor
    arrowOpacity: Fraction,
    arrowSizeM: z.number().positive(), // arrow length on the floor
    arrowSpacingM: z.number().min(0.3), // one arrow every…
    aheadM: z.number().min(3).max(40), // how far ahead the arrows run (15–20 m reads best)
    fadeShare: Fraction, // the far end of the arrows fades out over this share of the look-ahead
    turnColor: Colour, // the marker at each corner
    turnSizeM: z.number().positive(),
    destinationColor: Colour, // the pin at the destination
    destinationHeightM: Meters, // how high the pin floats
    floorLiftM: Meters, // arrows float this far above the floor (stops flicker)
    wallHeightM: Meters, // invisible walls hide arrows up to this height
    pulseSpeed: z.number().min(0), // arrows ripple forward this many times per second (0 = still)
  }),
  cameraGuide: z.object({
    pathColor: Colour, // the soft band along the floor ahead (Camera guide: position is estimated)
    pathOpacity: Fraction,
    pathWidthM: z.number().positive(), // band width on the floor
    edgeColor: Colour, // a faint outline so the band reads on light floors
    arrowColor: Colour, // chevrons on the band
    arrowOpacity: Fraction,
    arrowSizeM: z.number().positive(),
    arrowSpacingM: z.number().min(0.5),
    aheadM: z.number().min(3).max(40), // how far ahead the band runs
    turnColor: Colour, // the arrow at the next corner, and the turn hint at the screen edge
    destinationColor: Colour, // the ring at the destination
    lookUpAfterS: z.number().min(5), // walking with the camera this long → "look up" reminder
    stairsWarnM: z.number().min(2).max(40), // "Stairs ahead" this far before a floor change
  }),
  // The mini map that comes up when the phone points at the floor (AR and Camera guide). Rooms, labels, walls,
  // the marker and the destination come from their own sections; colours here may be links ("theme:ui.primary").
  tiltMap: z.object({
    sizeShare: z.number().min(0.4).max(0.95), // card width, as a share of the screen's
    radiusM: z.number().min(5).max(80), // meters from you to the top of the card
    markerY: z.number().min(0.4).max(0.85), // your height on the card (0 top, 1 bottom)
    background: Colour, // the frosted glass
    backgroundOpacity: Fraction,
    roomOpacity: Fraction, // floor, rooms and decoration on the glass
    borderColor: Colour,
    borderWidthPx: Px,
    glowColor: Colour, // the soft light round the card
    glowPx: Px,
    glowOpacity: Fraction,
    routeColor: Colour, // the way ahead
    routeCasingColor: Colour,
    routeWidthPx: Px,
    doneOpacity: Fraction, // the part already walked
    turnColor: Colour, // the next corner and its distance
    dotSizePx: Px, // you
    coneSizePx: Px, // the way you face
    pillBackground: Colour, // the "Turn right in 6 m" pill (camera view, and under the map)
    pillText: Colour,
    pillIconBackground: Colour,
    pillIcon: Colour,
    dimColor: Colour, // over the camera picture while the map shows
    dimOpacity: Fraction,
    blurPx: Px, // frosted camera picture (AR: the phone draws the picture itself, so it is only dimmed)
    showBelowDeg: z.number().min(30).max(85), // the camera points further below the horizon than this…
    holdMs: z.number().min(0).max(2000), // …for this long → the map
    hideAboveDeg: z.number().min(10).max(80), // higher than this → the path again
    unfoldFromDeg: z.number().min(0).max(89), // how flat the card lies when it starts to rise
    unfoldMs: z.number().min(0).max(3000),
    fadeMs: z.number().min(0).max(3000), // with "Reduce motion": only this quick fade
    routeDrawMs: z.number().min(0).max(5000), // the route line draws itself forward
    pulseMs: z.number().min(0).max(5000), // one soft pulse of the marker
    vibrateMs: z.number().min(0).max(100), // a light tap when the map appears (0 = none)
  }),
  extras: z.object({
    closureColor: Colour, // closed corridors and areas on the map
    closureWidthPx: Px,
    closureAreaOpacity: Fraction, // fill of a closed area
    eventColor: Colour, // places of today's event
    eventIcon: z.string().max(16), // before an event place's name
    tourColor: Colour, // tour stops
    exitColor: Colour, // exits and safety equipment (shown, never routed to)
    exitIcons: z.object({ exit: z.string().max(16), assembly: z.string().max(16), extinguisher: z.string().max(16), 'first-aid': z.string().max(16), alarm: z.string().max(16) }),
  }),
  access: z.object({
    largeTextScale: z.number().min(1).max(2), // "Large text": everything written grows this much
    largestTextScale: z.number().min(1).max(3), // "Largest text"
  }),
  // Sizes of the app's own interface: one type scale, one spacing scale (multiples of 4 px) per density.
  layout: z.object({
    captionPx: Px, // small print
    bodyPx: Px, // secondary text
    strongPx: Px, // rows, buttons
    titlePx: Px, // headings
    largeInstructionScale: z.number().min(1).max(2), // "Instruction text: large"
    controlPx: z.number().min(44), // round buttons on the map (never smaller than a fingertip)
    controlsFadeOpacity: z.number().min(0.1).max(1), // the map's buttons while walking
    controlsFadeMs: z.number().min(0).max(3000),
    density: z.object({ compact: DensitySizesSchema, comfortable: DensitySizesSchema, spacious: DensitySizesSchema }),
  }),
  // Sizes and timings of the effects (which ones are on: Interface → Effects). Colours come from the rest of the look.
  effects: z.object({
    splashMs: z.number().min(300).max(3000),
    heroTurnDegPerS: z.number().min(0).max(30), // how fast the campus turns behind the search
    heroPitchDeg: z.number().min(0).max(75),
    springMs: z.number().min(0).max(1500), // quick chips and cards coming in
    morphMs: z.number().min(0).max(1000), // search result → destination
    flyMs: z.number().min(0).max(3000), // the map gliding to a room
    liftM: Meters, // how far a previewed or reached room rises
    glassOpacity: z.number().min(0.4).max(1), // at least this solid (more where text needs it)
    glassBlurPx: Px,
    turnArrowPx: Px,
    ringPx: Px,
    stackMs: z.number().min(500).max(6000), // floor change
    stackGapM: Meters, // floors apart
    stackTiltDeg: z.number().min(20).max(80),
    arrivalMs: z.number().min(0).max(4000),
    ripplePx: Px,
    soundVolume: Fraction,
    kioskTextScale: z.number().min(1).max(4), // kiosk layout, on a tablet; a large TV grows further by itself
    kioskAttractS: z.number().min(3).max(60), // each picture of the idle loop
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
      classroom: { fill: '#bfd7ff', outline: '#7ea6e8', heightM: 1.6, icon: '' },
      lab: { fill: '#d9c8ff', outline: '#a88be8', heightM: 1.9, icon: '🧪' },
      office: { fill: '#ffe2a8', outline: '#e3b459', heightM: 1.6, icon: '' },
      restroom: { fill: '#b8eadf', outline: '#5fc0aa', heightM: 1.3, icon: '🚻' },
      canteen: { fill: '#ffcfa6', outline: '#eb9a5a', heightM: 1.8, icon: '🍴' },
      library: { fill: '#c6ecc0', outline: '#79c46c', heightM: 2, icon: '📚' },
      hall: { fill: '#ffc9df', outline: '#e584ad', heightM: 2.4, icon: '' },
      stairs: { fill: '#d5d8de', outline: '#9aa1ad', heightM: 0.8, icon: '↕' },
      elevator: { fill: '#d5d8de', outline: '#9aa1ad', heightM: 0.8, icon: '⇅' },
      entrance: { fill: '#c3f0d6', outline: '#62c58d', heightM: 0.6, icon: '🚪' },
      other: { fill: '#e2e5ea', outline: '#b4bac4', heightM: 1.2, icon: '' },
    },
    outlineWidthPx: 1.5,
    fillOpacity: 1,
    extrusionOpacity: 0.96,
    verticalGradient: true,
  },
  decor: {
    presets: {
      lawn: { name: 'Lawn', fill: '#cfe6b4', opacity: 1, outline: '#a3c67f', outlineWidthPx: 1, heightM: 0, icon: '', layer: 'under', solid: false },
      garden: { name: 'Garden', fill: '#b4d99a', opacity: 1, outline: '#7fae5f', outlineWidthPx: 1.5, heightM: 0.3, icon: '🌷', layer: 'under', solid: false },
      pillar: { name: 'Pillar', fill: '#a8a29a', opacity: 1, outline: '#7a746b', outlineWidthPx: 1.5, heightM: 2.2, icon: '', layer: 'over', solid: true },
      parking: { name: 'Parking', fill: '#d4d7dc', opacity: 1, outline: '#a9aeb8', outlineWidthPx: 1, heightM: 0, icon: '🅿', layer: 'under', solid: false },
      water: { name: 'Water', fill: '#a8dcee', opacity: 1, outline: '#6db5d0', outlineWidthPx: 1, heightM: 0, icon: '', layer: 'under', solid: true },
      stage: { name: 'Stage', fill: '#e6c8a0', opacity: 1, outline: '#b98f58', outlineWidthPx: 1.5, heightM: 0.6, icon: '🎤', layer: 'over', solid: true },
      marking: { name: 'Floor marking', fill: '#f4d35e', opacity: 0.8, outline: '#d4ac2b', outlineWidthPx: 0, heightM: 0, icon: '', layer: 'under', solid: false },
    },
    flatThicknessM: 0.05,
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
    showIcons: true,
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
    haloOpacity: 0.14,
  },
  outdoor: {
    ground: '#dfe9d2',
    path: '#fbf8f1',
    pathOutline: '#c9bfae',
    pathWidthPx: 9,
    building: '#d8d2c6',
    buildingOutline: '#a59c8f',
    buildingHeightM: 6,
    contextOpacity: 0.35,
    gpsColor: '#0ea5e9',
    gpsAccuracyOpacity: 0.15,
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
    minFitShare: 0.5,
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
    overviewPaddingPx: 24,
    transitionMs: 700,
  },
  ar: {
    arrowColor: '#4f46e5',
    arrowOpacity: 0.9,
    arrowSizeM: 0.7,
    arrowSpacingM: 1.5,
    aheadM: 18,
    fadeShare: 0.35,
    turnColor: '#f59e0b',
    turnSizeM: 1.1,
    destinationColor: '#ef4444',
    destinationHeightM: 1.5,
    floorLiftM: 0.02,
    wallHeightM: 2.6,
    pulseSpeed: 0.8,
  },
  cameraGuide: {
    pathColor: '#4f46e5',
    pathOpacity: 0.35,
    pathWidthM: 0.9,
    edgeColor: '#ffffff',
    arrowColor: '#ffffff',
    arrowOpacity: 0.85,
    arrowSizeM: 0.55,
    arrowSpacingM: 2,
    aheadM: 14,
    turnColor: '#f59e0b',
    destinationColor: '#ef4444',
    lookUpAfterS: 30,
    stairsWarnM: 10,
  },
  tiltMap: {
    sizeShare: 0.78,
    radiusM: 18,
    markerY: 0.62,
    background: 'theme:map.background',
    backgroundOpacity: 0.72,
    roomOpacity: 0.94,
    borderColor: 'theme:ui.sheet',
    borderWidthPx: 2,
    glowColor: 'theme:ui.primary',
    glowPx: 34,
    glowOpacity: 0.6,
    routeColor: 'theme:route.stepColor',
    routeCasingColor: 'theme:route.casingColor',
    routeWidthPx: 7,
    doneOpacity: 0.35,
    turnColor: 'theme:cameraGuide.turnColor',
    dotSizePx: 18,
    coneSizePx: 62,
    pillBackground: 'theme:ui.sheet',
    pillText: 'theme:ui.text',
    pillIconBackground: 'theme:ui.primary',
    pillIcon: 'theme:ui.primaryText',
    dimColor: '#0b1020',
    dimOpacity: 0.42,
    blurPx: 14,
    showBelowDeg: 60,
    holdMs: 300,
    hideAboveDeg: 45,
    unfoldFromDeg: 78,
    unfoldMs: 400,
    fadeMs: 140,
    routeDrawMs: 550,
    pulseMs: 900,
    vibrateMs: 15,
  },
  extras: {
    closureColor: '#dc2626',
    closureWidthPx: 6,
    closureAreaOpacity: 0.25,
    eventColor: '#be185d',
    eventIcon: '🎪',
    tourColor: '#0e7490',
    exitColor: '#15803d',
    exitIcons: { exit: '🚪', assembly: '🟢', extinguisher: '🧯', 'first-aid': '⛑️', alarm: '🔔' },
  },
  access: { largeTextScale: 1.25, largestTextScale: 1.5 },
  layout: {
    captionPx: 12,
    bodyPx: 14,
    strongPx: 16,
    titlePx: 20,
    largeInstructionScale: 1.3,
    controlPx: 44,
    controlsFadeOpacity: 0.4,
    controlsFadeMs: 400,
    density: {
      compact: { padPx: 12, gapPx: 4, rowPx: 44, actionPx: 48 },
      comfortable: { padPx: 16, gapPx: 8, rowPx: 48, actionPx: 56 },
      spacious: { padPx: 20, gapPx: 12, rowPx: 56, actionPx: 64 },
    },
  },
  effects: {
    splashMs: 1500,
    heroTurnDegPerS: 4,
    heroPitchDeg: 55,
    springMs: 450,
    morphMs: 380,
    flyMs: 700,
    liftM: 2.5,
    glassOpacity: 0.72,
    glassBlurPx: 18,
    turnArrowPx: 56,
    ringPx: 64,
    stackMs: 2200,
    stackGapM: 16,
    stackTiltDeg: 38,
    arrivalMs: 900,
    ripplePx: 180,
    soundVolume: 0.12,
    kioskTextScale: 1.5,
    kioskAttractS: 8,
  },
  ui: {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    sheet: '#ffffff',
    surface: '#f1f2f6',
    text: '#111827',
    textMuted: '#596170', // 4.5:1 or better on the sheet and on button backgrounds (WCAG AA)
    primary: '#4f46e5',
    primaryText: '#ffffff',
    primarySoft: '#eef0ff',
    border: '#d7dae2',
    success: '#047857', // white text on it reads at 5.5:1 (WCAG AA)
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

/** The style for a room type; types the theme doesn't know look like "other". */
export function roomStyle(theme: Theme, type: RoomTypeId): RoomStyle {
  return theme.rooms.types[type] ?? theme.rooms.types.other;
}

/** True for the built-in room types (they can't be removed from a theme). */
export function isBuiltInRoomType(type: string): type is RoomType {
  return (RoomTypeSchema.options as readonly string[]).includes(type);
}

/** A decoration preset by id; presets the theme doesn't know look like a floor marking. */
export function decorPresetStyle(theme: Theme, preset: string): DecorStyle {
  return theme.decor.presets[preset] ?? theme.decor.presets.marking;
}

/** True for the built-in decoration presets (they can't be removed from a theme). */
export function isBuiltInDecorPreset(id: string): id is BuiltInDecorPreset {
  return (builtInDecorPresets as readonly string[]).includes(id);
}

/** A room's label as shown on the map: icon + label when icons are on. */
export function roomMapLabel(theme: Theme, room: { label: string; type: RoomTypeId }): string {
  const icon = theme.labels.showIcons ? roomStyle(theme, room.type).icon : '';
  return icon ? `${icon} ${room.label}` : room.label;
}

/**
 * The smallest override that turns `base` into `theme` (what campus.json stores). Arrays and values
 * that differ are written whole; equal parts are left out. resolveTheme(themeOverride(t)) equals t.
 */
export function themeOverride(theme: Theme, base: Theme = defaultTheme): Record<string, unknown> {
  const diff = (a: unknown, b: unknown): unknown => {
    if (isPlainObject(a) && isPlainObject(b)) {
      const out: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(a)) {
        if (value === undefined) continue;
        const d = diff(value, b[key]);
        if (d !== undefined) out[key] = d;
      }
      return Object.keys(out).length ? out : undefined;
    }
    return JSON.stringify(a) === JSON.stringify(b) ? undefined : a;
  };
  return (diff(theme, base) as Record<string, unknown> | undefined) ?? {};
}

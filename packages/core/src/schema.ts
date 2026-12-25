// schema.ts — the shape of ALL map data in this project.
//
// Each "...Schema" below is a Zod checker: give it some JSON and it says
// "yes, this is valid" or "no, here's what's wrong".
// Each `type` is made FROM its schema with z.infer, so the TypeScript type and
// the checker can never disagree.
//
// ⚠️ Rule from CLAUDE.md: never change this file without asking first.
//
// Data rules followed here:
//   - Coordinates are meters, stored as { x, y } (never [y, x] arrays).
//   - IDs are stable strings, never array positions.
//   - Manifest, Floor and QrRecord carry campusId; everything nested inside a
//     Floor (rooms, nodes, edges, walls, landmarks) belongs to that floor's campus.
//   - Bearing = degrees clockwise from the top of the drawing.
//   - Edge length is NOT stored; it is always calculated from coordinates.

import { z } from 'zod';

// ─────────────────────────────────────────────────────────────
// Small building blocks used everywhere
// ─────────────────────────────────────────────────────────────

/** A stable ID, e.g. "B1-F2-R014". Any non-empty text; never an array index. */
export const IdSchema = z.string().min(1);

/** A position in METERS on the drawing. x grows to the right, y grows upwards. */
export const PointSchema = z.object({
  x: z.number(), // meters from the left edge (0) of the drawing
  y: z.number(), // meters from the bottom edge (0) of the drawing
});
export type Point = z.infer<typeof PointSchema>;

/** Degrees clockwise from the top of the drawing: 0 = up, 90 = right, 180 = down, 270 = left. */
export const BearingSchema = z.number().min(0).lt(360);

// ─────────────────────────────────────────────────────────────
// Graph: nodes and edges (what A* routes on)
// ─────────────────────────────────────────────────────────────

/** What kind of spot a node is. */
export const NodeKindSchema = z.enum([
  'corridor', // a point along a corridor where it bends
  'junction', // where corridors meet (3+ ways to go)
  'door', // a room's door, sitting on the corridor
  'stairs', // the stairs on this floor (linked to other floors in the manifest)
  'elevator', // the elevator on this floor
  'entrance', // a building entrance (links outdoor layer ↔ ground floor)
  'qr', // where a QR sticker is; routes can start here
]);
export type NodeKind = z.infer<typeof NodeKindSchema>;

/** A dot in the routing graph. */
export const NodeSchema = z.object({
  id: IdSchema, // stable ID, e.g. "B1-F2-N007"
  x: z.number(), // meters from the left
  y: z.number(), // meters from the bottom
  kind: NodeKindSchema, // what this dot is (see NodeKindSchema)
});
export type Node = z.infer<typeof NodeSchema>;

/** A line between two nodes that people can walk along. No length field on purpose. */
export const EdgeSchema = z.object({
  id: IdSchema, // stable ID, e.g. "B1-F2-E012"
  from: IdSchema, // node ID at one end
  to: IdSchema, // node ID at the other end
  stepFree: z.boolean().default(true), // true = no steps (wheelchair-friendly)
  closed: z.boolean().default(false), // true = temporarily blocked, routing skips it
  oneWay: z.boolean().default(false), // true = only walkable from `from` to `to`
});
export type Edge = z.infer<typeof EdgeSchema>;

// ─────────────────────────────────────────────────────────────
// Rooms, walls, landmarks (what people see / what instructions mention)
// ─────────────────────────────────────────────────────────────

/** What a room is used for. Decides its colour and icon on the map. */
export const RoomTypeSchema = z.enum([
  'classroom',
  'lab',
  'office',
  'restroom',
  'canteen',
  'library',
  'hall',
  'stairs',
  'elevator',
  'entrance',
  'other',
]);
export type RoomType = z.infer<typeof RoomTypeSchema>;

/**
 * The type a room uses: one of the built-in types above, or a campus's own type defined in its theme
 * (e.g. "gym", "prayer-room"). Lowercase letters, digits and dashes. Unknown types look like "other".
 */
export const RoomTypeIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'Use lowercase letters, digits and dashes, e.g. "prayer-room"');
export type RoomTypeId = z.infer<typeof RoomTypeIdSchema>;

/** A room drawn as a shape. */
export const RoomSchema = z.object({
  id: IdSchema, // stable ID, e.g. "B1-F2-R014" (never changes)
  label: z.string().min(1), // what's printed on the door, e.g. "214"
  name: z.string().optional(), // optional longer name, e.g. "Physics Lab"
  type: RoomTypeIdSchema, // what the room is used for (built-in, or a campus type from the theme)
  polygon: z.array(PointSchema).min(3), // the room's outline, corner by corner (at least 3)
  doorNodes: z.array(IdSchema).min(1), // node IDs of its doors; at least one, can be several
  aliases: z.array(z.string()).default([]), // other names people search for
  hidden: z.boolean().default(false), // true = never shown in search
});
export type Room = z.infer<typeof RoomSchema>;

/** A gap in a wall where a door is. Measured along the wall from its `start` point. */
export const WallOpeningSchema = z.object({
  doorNodeId: IdSchema, // the door node this gap belongs to
  startM: z.number().min(0), // where the gap begins, meters from the wall's start
  endM: z.number().min(0), // where the gap ends, meters from the wall's start
});
export type WallOpening = z.infer<typeof WallOpeningSchema>;

/** A straight wall segment. Used by the linter and AR later, NOT by routing. */
export const WallSchema = z.object({
  id: IdSchema, // stable ID
  start: PointSchema, // one end of the wall (meters)
  end: PointSchema, // the other end (meters)
  openings: z.array(WallOpeningSchema).default([]), // door gaps in this wall
});
export type Wall = z.infer<typeof WallSchema>;

/** Something easy to spot, used in instructions ("turn left after the water cooler"). */
export const LandmarkSchema = z.object({
  id: IdSchema, // stable ID
  nodeId: IdSchema, // the node it's next to
  name: z.string().min(1), // e.g. "water cooler"
});
export type Landmark = z.infer<typeof LandmarkSchema>;

/**
 * Safety equipment and ways out, SHOWN on the map (never routed to: an out-of-date map must not send
 * anyone the wrong way in an emergency). Phones show them only once the campus records a safety
 * officer's sign-off (CampusManifest.exitsSignOff).
 */
export const ExitKindSchema = z.enum([
  'exit', // emergency exit door
  'assembly', // assembly point (usually outdoors)
  'extinguisher', // fire extinguisher
  'first-aid', // first-aid kit
  'alarm', // fire alarm call point
]);
export type ExitKind = z.infer<typeof ExitKindSchema>;

export const ExitSchema = z.object({
  id: IdSchema, // stable ID, e.g. "B1-F2-X002"
  kind: ExitKindSchema,
  x: z.number(), // meters from the left
  y: z.number(), // meters from the bottom
  label: z.string().min(1).optional(), // e.g. "East stairs exit"
});
export type Exit = z.infer<typeof ExitSchema>;

// ─────────────────────────────────────────────────────────────
// Decoration blocks: lawns, pillars, parking, floor markings... Only for looks (and, when "solid",
// for the linter and AR). Never part of routing, and they never need doors.
// ─────────────────────────────────────────────────────────────

/** The outline of a decoration block, in meters. */
export const DecorShapeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('polygon'), points: z.array(PointSchema).min(3) }), // any shape, corner by corner
  z.object({ kind: z.literal('rect'), points: z.array(PointSchema).length(4) }), // a rectangle (may be turned), corner by corner
  z.object({ kind: z.literal('circle'), center: PointSchema, radiusM: z.number().positive() }),
  z.object({ kind: z.literal('line'), points: z.array(PointSchema).min(2), widthM: z.number().positive() }), // a band along some points
]);
export type DecorShape = z.infer<typeof DecorShapeSchema>;

/** A decoration preset from the theme, e.g. "lawn" (same id rules as room types). */
export const DecorPresetIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, 'Use lowercase letters, digits and dashes, e.g. "flower-bed"');

/** One decoration block. Missing colours, opacity, border, height and icon come from its preset in the theme. */
export const DecorSchema = z.object({
  id: IdSchema, // stable ID, e.g. "B1-F2-D003"
  preset: DecorPresetIdSchema, // which theme preset it starts from; unknown presets look like a floor marking
  shape: DecorShapeSchema,
  fill: z.string().min(1).optional(), // its own colour: a CSS colour, or "theme:<path>" for a colour of the theme
  opacity: z.number().min(0).max(1).optional(),
  outline: z.string().min(1).optional(), // border colour (same forms as fill)
  outlineWidthPx: z.number().min(0).optional(), // border width (0 = none)
  heightM: z.number().min(0).optional(), // height in 3D (0 = flat on the floor)
  label: z.string().min(1).optional(), // shown on the map
  icon: z.string().max(16).optional(), // an emoji before the label ("" = none)
  layer: z.enum(['under', 'over']).default('under'), // drawn under or over the rooms
  searchable: z.boolean().default(false), // true = people can search for it and be guided near it
  solid: z.boolean().default(false), // true = can't be walked through: the linter checks paths, AR hides arrows behind it
});
export type Decor = z.infer<typeof DecorSchema>;

// ─────────────────────────────────────────────────────────────
// QR stickers
// ─────────────────────────────────────────────────────────────

/** One QR sticker on a wall. Its shortId never changes, so stickers are never reprinted. */
export const QrRecordSchema = z.object({
  shortId: z
    .string()
    .regex(/^[a-z0-9]{4,12}$/, 'shortId must be 4–12 lowercase letters or digits'), // in the link: /q/a3f9
  campusId: IdSchema, // which campus
  nodeId: IdSchema, // graph node where a route starts after scanning
  floorId: IdSchema, // which floor the sticker is on
  x: z.number(), // sticker position on the wall, meters from the left
  y: z.number(), // sticker position on the wall, meters from the bottom
  heightM: z.number().positive(), // height above the floor, in meters (e.g. 1.4)
  bearing: BearingSchema, // direction the sticker FACES (away from the wall, into the corridor)
  sizeMm: z.number().positive(), // printed size in millimetres
  label: z.string().min(1), // human-readable, e.g. "Block 1, Floor 2, near stairs"
});
export type QrRecord = z.infer<typeof QrRecordSchema>;

// ─────────────────────────────────────────────────────────────
// Floor file (one per floor, plus one for the outdoor layer with id "outdoor")
// ─────────────────────────────────────────────────────────────

export const FloorSchema = z.object({
  campusId: IdSchema, // which campus this floor belongs to
  buildingId: IdSchema, // which building (use "outdoor" for the outdoor layer)
  id: IdSchema, // this floor's ID, e.g. "B1-F2" (or "outdoor")
  rooms: z.array(RoomSchema).default([]), // room shapes
  walls: z.array(WallSchema).default([]), // wall lines (linter + AR)
  nodes: z.array(NodeSchema).default([]), // routing dots
  edges: z.array(EdgeSchema).default([]), // routing lines
  landmarks: z.array(LandmarkSchema).default([]), // named spots for instructions
  qrRecords: z.array(QrRecordSchema).default([]), // stickers on this floor (published copy)
  decor: z.array(DecorSchema).default([]), // decoration blocks, drawn in this order (not rooms, not routed on)
  exits: z.array(ExitSchema).default([]), // exits and safety equipment, shown only (never routed to)
});
export type Floor = z.infer<typeof FloorSchema>;

// ─────────────────────────────────────────────────────────────
// Campus manifest (campus.json) — the "table of contents" for a campus
// ─────────────────────────────────────────────────────────────

/** One floor listed in the manifest (the floor's data lives in its own file). */
export const FloorEntrySchema = z.object({
  id: IdSchema, // floor ID, must match the `id` inside the floor file
  label: z.string().min(1), // shown to people, e.g. "Floor 2"
  file: z.string().min(1), // file name, e.g. "B1-F2.json"
  elevationM: z.number(), // height above ground in meters (ground floor = 0)
});
export type FloorEntry = z.infer<typeof FloorEntrySchema>;

/** Where a building sits on the campus map. */
export const PlacementSchema = z.object({
  offset: PointSchema, // where the building's (0,0) is on the campus map, in meters
  rotationDeg: z.number(), // how far the building is turned, in degrees clockwise
});
export type Placement = z.infer<typeof PlacementSchema>;

export const BuildingSchema = z.object({
  id: IdSchema, // e.g. "B1"
  name: z.string().min(1), // e.g. "Main Block"
  placement: PlacementSchema, // position + rotation on the campus map
  floors: z.array(FloorEntrySchema).min(1), // its floors (at least one)
});
export type Building = z.infer<typeof BuildingSchema>;

/** A point in the graph on a specific floor. */
export const FloorNodeRefSchema = z.object({
  floorId: IdSchema, // which floor
  nodeId: IdSchema, // which node on that floor
});
export type FloorNodeRef = z.infer<typeof FloorNodeRefSchema>;

/** A link between floors (stairs, elevator) or between outdoor and a building (entrance). */
export const ConnectionSchema = z.object({
  id: IdSchema, // stable ID
  kind: z.enum(['stairs', 'elevator', 'entrance']), // what kind of link
  from: FloorNodeRefSchema, // one end
  to: FloorNodeRefSchema, // other end
  stepFree: z.boolean(), // true for elevators and level entrances
  timeS: z.number().positive().optional(), // time cost in seconds; routing picks a default if missing
  name: z.string().min(1).optional(), // the staircase / lift it belongs to, e.g. "Stairs A" (used in instructions)
  oneWay: z.enum(['up', 'down']).optional(), // only usable going up (or down); missing = both ways
  closed: z.boolean().optional(), // true = temporarily out of use, routing skips it
});
export type Connection = z.infer<typeof ConnectionSchema>;

/** Ties a spot on the drawing to a real GPS position. */
export const GpsControlPointSchema = z.object({
  map: PointSchema, // spot on the campus drawing, in meters
  lat: z.number().min(-90).max(90), // real latitude
  lng: z.number().min(-180).max(180), // real longitude
});
export type GpsControlPoint = z.infer<typeof GpsControlPointSchema>;

/** A visitor shortcut button ("Restrooms", "Admissions"): rooms of a type, or rooms whose name/alias has a word. */
export const PresetSchema = z
  .object({
    id: IdSchema, // stable ID, e.g. "restrooms"
    label: z.string().min(1), // button text
    roomType: RoomTypeIdSchema.optional(), // every room of this type...
    match: z.string().min(1).optional(), // ...or rooms whose name or alias contains this word
  })
  .refine((p) => p.roomType !== undefined || p.match !== undefined, { message: 'A preset needs roomType or match' });
export type Preset = z.infer<typeof PresetSchema>;

// ─────────────────────────────────────────────────────────────
// Visitor extras: closures, events, tours, exam days (all in campus.json, so a change reaches phones
// without new floor files)
// ─────────────────────────────────────────────────────────────

/** A calendar day, "2026-12-21" (the phone's own date decides "today"). */
export const CalendarDaySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-12-21');
/** A moment, as an ISO time with its offset, e.g. "2026-12-21T18:00:00+05:30" or "...Z". */
export const MomentSchema = z.string().refine((s) => /^\d{4}-\d{2}-\d{2}T/.test(s) && !Number.isNaN(Date.parse(s)), 'Use a date and time like 2026-12-21T18:00:00Z');

/**
 * A corridor closure until a set time: path lines (by id) and/or an area (every path line crossing it)
 * on one floor, and/or stairs / lifts. Routing goes around it while it lasts, then it simply stops.
 */
export const ClosureFieldsSchema = z.object({
    id: IdSchema,
    floorId: IdSchema, // the floor of edgeIds and area
    edgeIds: z.array(IdSchema).default([]), // closed path lines on that floor
    area: z.array(PointSchema).min(3).optional(), // closed area, in that floor's own meters
    connectionIds: z.array(IdSchema).default([]), // closed stairs / elevators / entrances
    reason: z.string().min(1), // shown to visitors, e.g. "Floor cleaning"
    from: MomentSchema.optional(), // missing = closed now
    until: MomentSchema, // always ends: open-ended closures are a map change, not a closure
});
export const ClosureSchema = ClosureFieldsSchema.refine((c) => c.edgeIds.length > 0 || c.area !== undefined || c.connectionIds.length > 0, { message: 'A closure needs path lines, an area or stairs/lifts' });
export type Closure = z.infer<typeof ClosureSchema>;

/** A guided tour: rooms in order, each with an optional note shown on arrival. */
export const TourSchema = z.object({
  id: IdSchema,
  name: z.string().min(1), // e.g. "Open day tour"
  description: z.string().optional(),
  stops: z.array(z.object({ roomId: IdSchema, note: z.string().optional() })).min(2),
});
export type Tour = z.infer<typeof TourSchema>;

/** A dated event layer (fest, open day): highlighted places on the map and its tours, shown only on its days. */
export const EventSchema = z.object({
  id: IdSchema,
  name: z.string().min(1), // e.g. "Tech Fest"
  description: z.string().optional(),
  from: CalendarDaySchema, // first day (inclusive)
  until: CalendarDaySchema, // last day (inclusive)
  places: z.array(z.object({ roomId: IdSchema, label: z.string().min(1).optional() })).default([]), // e.g. "Robotics stall"
  tourIds: z.array(IdSchema).default([]), // tours offered during the event
});
export type CampusEvent = z.infer<typeof EventSchema>;

/** Exam mode: on these days the app opens with the exam halls first (and the seat lookup, when turned on). */
export const ExamModeSchema = z.object({
  days: z.array(CalendarDaySchema).default([]),
  hallIds: z.array(IdSchema).default([]), // exam halls (room ids)
  message: z.string().optional(), // e.g. "Arrive 30 minutes early with your hall ticket."
});
export type ExamMode = z.infer<typeof ExamModeSchema>;

/**
 * Camera guidance switches for one building or floor: missing = follow the level above (campus →
 * building → floor). Used by GuidanceSchema.
 */
export const GuidanceOverrideSchema = z.object({
  ar: z.boolean().optional(), // AR arrows on the real floor (phones with WebXR immersive-ar)
  camera: z.boolean().optional(), // Camera guide (every phone with a camera)
});
export type GuidanceOverride = z.infer<typeof GuidanceOverrideSchema>;

/**
 * Which camera guidance modes phones offer, set by the campus's owners / publishers in the Studio. A map
 * without it (published before guidance settings existed) offers neither.
 */
export const GuidanceSchema = z.object({
  ar: z.boolean().default(false), // campus-wide default for AR
  camera: z.boolean().default(false), // campus-wide default for Camera guide
  buildings: z.record(IdSchema, GuidanceOverrideSchema).default({}), // building id → override
  floors: z.record(IdSchema, GuidanceOverrideSchema).default({}), // floor id → override (wins over its building)
});
export type Guidance = z.infer<typeof GuidanceSchema>;

/** A look phones can offer: "campus" (the campus's own look), a built-in theme id ("dark") or a custom one ("custom-…"). */
export const ViewerThemeIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/, 'Use a theme id like "dark" or "custom-night-shift"');

/** A campus's own theme for viewers: made in the Design tab, usually by duplicating a built-in one. */
export const CustomThemeSchema = z.object({
  id: z.string().regex(/^custom-[a-z0-9-]{1,40}$/, 'Custom theme ids start with "custom-"'),
  name: z.string().min(1).max(40),
  description: z.string().max(160).default(''),
  dark: z.boolean().default(false), // a dark look (for "follow the phone's light/dark setting")
  theme: z.record(z.string(), z.unknown()), // what differs from the built-in default look (checked by resolveTheme)
});
export type CustomTheme = z.infer<typeof CustomThemeSchema>;

/** Which of the other Display & accessibility options visitors see (each on unless turned off). */
export const DisplayOptionsSchema = z.object({
  largeText: z.boolean().default(true), // Text size
  reduceMotion: z.boolean().default(true), // Reduce motion
  highContrast: z.boolean().default(true), // High contrast switch
});
export type DisplayOptions = z.infer<typeof DisplayOptionsSchema>;
export const ALL_DISPLAY_OPTIONS: DisplayOptions = { largeText: true, reduceMotion: true, highContrast: true };

/**
 * "Viewer display options", set by owners / publishers in the Studio's Design tab: whether phones show the
 * Display & accessibility settings at all, whether visitors may pick a look and from which ones, the default
 * look, the light/dark pair, which other options show, and "keep campus brand". No look is compulsory. A map
 * without it (published before this existed) shows only the campus look, with the section and its options.
 */
export const ViewerThemeSettingsSchema = z.object({
  showSettings: z.boolean().default(true), // "Show Display & accessibility settings to viewers"
  themeChoice: z.boolean().default(true), // "Let viewers choose a theme" (only while the section shows)
  allowed: z.array(ViewerThemeIdSchema).max(64).default(['campus']), // the looks visitors may pick
  default: ViewerThemeIdSchema.default('campus'), // what phones show until the visitor picks one (one of the allowed)
  followPhone: z.object({ light: ViewerThemeIdSchema, dark: ViewerThemeIdSchema }).optional(), // "Automatic": light / dark by the phone's setting (both allowed)
  options: DisplayOptionsSchema.default(() => ({ ...ALL_DISPLAY_OPTIONS })),
  keepBrand: z.boolean().default(false), // every look keeps the campus accent colour (and typeface)
});
export type ViewerThemeSettings = z.infer<typeof ViewerThemeSettingsSchema>;

/** As published in campus.json: the settings plus the custom looks they name. */
export const ViewerThemesSchema = ViewerThemeSettingsSchema.extend({
  custom: z.array(CustomThemeSchema).max(32).default([]),
});
export type ViewerThemes = z.infer<typeof ViewerThemesSchema>;

/** The viewer's layouts: whole arrangements of the same search, map and directions. */
export const LAYOUT_IDS = ['classic', 'minimal', 'dashboard', 'immersive', 'kiosk'] as const;
export const LayoutIdSchema = z.enum(LAYOUT_IDS);
export type LayoutId = z.infer<typeof LayoutIdSchema>;
export const DensitySchema = z.enum(['compact', 'comfortable', 'spacious']);
export type Density = z.infer<typeof DensitySchema>;

/** Optional parts of the viewer's interface, each shown unless turned off (the scale bar: only when turned on). */
export const InterfaceElementsSchema = z.object({
  quickChips: z.boolean().default(true),
  recents: z.boolean().default(true), // recents and favourites
  floorChip: z.boolean().default(true),
  modeSwitch: z.boolean().default(true),
  threeD: z.boolean().default(true),
  compass: z.boolean().default(true),
  scaleBar: z.boolean().default(false),
  distance: z.boolean().default(true), // distance and arrival time
  progressBar: z.boolean().default(true),
  nextTurn: z.boolean().default(true), // "In 6 m, turn left"
  share: z.boolean().default(true),
});
export type InterfaceElements = z.infer<typeof InterfaceElementsSchema>;
export type InterfaceElement = keyof InterfaceElements;

/** The viewer's effects, each switched on or off by the campus (design/effects.ts). Missing: only the essential ones. */
export const EFFECT_IDS = ['splash', 'hero', 'skeleton', 'morph', 'searchPreview', 'glass', 'turnArrow', 'progressRing', 'floorStack', 'xray', 'arrival', 'explore', 'sounds'] as const;
export type EffectId = (typeof EFFECT_IDS)[number];
const off = z.boolean().default(false);
export const EffectsSchema = z.object({
  splash: off,
  hero: off,
  skeleton: z.boolean().default(true),
  morph: off,
  searchPreview: off,
  glass: off,
  turnArrow: off,
  progressRing: off,
  floorStack: off,
  xray: off,
  arrival: off,
  explore: off,
  sounds: off,
} satisfies Record<EffectId, z.ZodType>);
export type Effects = z.infer<typeof EffectsSchema>;

/**
 * "Interface", set by owners / publishers in the Studio's Design tab: exactly what viewers see. A map without it
 * (published before this existed) gets these defaults. Rules: design/viewerInterface.ts.
 */
export const ViewerInterfaceSchema = z.object({
  layouts: z.array(LayoutIdSchema).min(1).max(LAYOUT_IDS.length).default(['classic']), // the layouts phones may use
  defaultLayout: LayoutIdSchema.default('classic'),
  layoutChoice: z.boolean().default(true), // "Let viewers choose a layout" (needs two layouts)
  density: DensitySchema.default('comfortable'),
  show: InterfaceElementsSchema.default(() => InterfaceElementsSchema.parse({})),
  buttons: z.enum(['icons', 'labels']).default('labels'), // floating and header buttons
  instructionText: z.enum(['normal', 'large']).default('normal'),
  sheetStart: z.enum(['small', 'medium']).default('medium'), // how high the bottom sheet starts
  fadeControls: z.boolean().default(true), // the map's buttons fade back while walking
  fadeDelayS: z.number().min(1).max(30).default(4), // …this long after the last touch
  viewerChoices: z.boolean().default(true), // "Let viewers change density and text size"
  effects: EffectsSchema.default(() => EffectsSchema.parse({})),
  kioskResetS: z.number().int().min(20).max(600).default(60), // a kiosk starts over after this long without a touch
});
export type ViewerInterface = z.infer<typeof ViewerInterfaceSchema>;
export const DEFAULT_VIEWER_INTERFACE: ViewerInterface = ViewerInterfaceSchema.parse({});

export const CampusManifestSchema = z.object({
  schemaVersion: z.literal(1), // version of THIS data format (bump only if the format changes)
  mapVersion: z.number().int().min(1), // goes up by 1 on every publish
  campusId: IdSchema, // e.g. "main-campus"
  name: z.string().min(1), // e.g. "City Engineering College"
  buildings: z.array(BuildingSchema).default([]), // all buildings
  outdoor: z.object({ file: z.string().min(1) }).optional(), // outdoor layer file (floor id "outdoor")
  connections: z.array(ConnectionSchema).default([]), // stairs / elevators / entrances between floors
  gps: z
    .object({
      controlPoints: z.array(GpsControlPointSchema).length(3), // exactly 3 points
    })
    .optional(), // only needed for the GPS dot outdoors
  // Optional look for this campus: any part of the theme (see theme.ts); missing values use the
  // default. Checked in full by resolveTheme(), so a typo gives a clear error.
  theme: z.record(z.string(), z.unknown()).optional(),
  presets: z.array(PresetSchema).optional(), // visitor shortcuts; a sensible default set is used when missing
  // Published from the Studio (Supabase): the look and the section timetables as their own versioned
  // files next to the floor files, and which student features phones should offer.
  themeFile: z.string().min(1).optional(), // e.g. "theme.v7.json" (wins over an inline theme)
  timetableFile: z.string().min(1).optional(), // e.g. "timetable.v7.json" (see cloud/timetable.ts)
  features: z
    .object({
      examLookup: z.boolean().default(false), // exam hall + seat lookup (the server also checks its own flag)
      reports: z.boolean().default(false), // "Report wrong info"
    })
    .optional(),
  // Visitor extras (step 12).
  closures: z.array(ClosureSchema).default([]), // temporary closures; expired ones are ignored by routing
  events: z.array(EventSchema).default([]), // dated event layers
  tours: z.array(TourSchema).default([]), // guided tours
  exam: ExamModeSchema.optional(), // exam days
  language: z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/, 'Use a language code like kn-IN').optional(), // local language for voice guidance (besides English)
  exitsSignOff: z.object({ by: z.string().min(1), on: CalendarDaySchema }).optional(), // safety officer's sign-off; without it phones show no exits
  guidance: GuidanceSchema.optional(), // AR / Camera guide on or off per campus, building, floor; missing = both off
  viewerThemes: ViewerThemesSchema.optional(), // looks visitors may pick (Display & accessibility); missing = only the campus look
  viewerInterface: ViewerInterfaceSchema.optional(), // layouts, density and which elements viewers see; missing = the standard interface
});
export type CampusManifest = z.infer<typeof CampusManifestSchema>;

// doc.ts — the Studio's working document: one floor being traced, plus how the plan image maps to
// meters and the counters that hand out stable IDs (numbers are never reused after a delete).
import { z } from 'zod';
import { CampusManifestSchema, ClosureFieldsSchema, ConnectionSchema, GuidanceSchema, ViewerThemeSettingsSchema, ViewerInterfaceSchema, CustomThemeSchema, TourSchema, FloorSchema, IdSchema, PlacementSchema, PointSchema, RoomSchema, type Floor } from '../schema';
import { defaultTheme, mergeTheme, ThemeSchema } from '../theme';

export const CalibrationSchema = z.object({
  metersPerPixel: z.number().positive(), // plan image scale
  imageWidthPx: z.number().positive(),
  imageHeightPx: z.number().positive(),
  calibrated: z.boolean().default(true), // false = still the rough size guessed at upload
});
export type Calibration = z.infer<typeof CalibrationSchema>;

export const CountersSchema = z.object({
  room: z.number().int().min(0),
  node: z.number().int().min(0),
  edge: z.number().int().min(0),
  wall: z.number().int().min(0),
  landmark: z.number().int().min(0),
  decor: z.number().int().min(0).default(0),
  exit: z.number().int().min(0).default(0),
});
export type Counters = z.infer<typeof CountersSchema>;
export type IdKind = keyof Counters;

export const GRID_SPACINGS_M = [0.25, 0.5, 1, 2] as const;

/** The measuring grid of one floor (see grid.ts). Only used while drawing; never published. */
export const GridSchema = z.object({
  spacingM: z.union([z.literal(0.25), z.literal(0.5), z.literal(1), z.literal(2)]).default(1),
  visible: z.boolean().default(false),
  snap: z.boolean().default(false), // clicks and drags land on the grid's crossings
  rotationDeg: z.number().default(0), // clockwise, to match a plan that isn't straight
  origin: PointSchema.default({ x: 0, y: 0 }), // a crossing of the grid
});
export type Grid = z.infer<typeof GridSchema>;
export const defaultGrid: Grid = GridSchema.parse({});

// ─── A whole campus (see project.ts) ───

/**
 * A floor being drawn: rooms may still be waiting for their door (the export and the phone app insist
 * on one). Without this, a project saved between drawing a room and adding its door would not open.
 */
const DraftFloorSchema = FloorSchema.extend({ rooms: z.array(RoomSchema.extend({ doorNodes: z.array(IdSchema) })).default([]) });

/**
 * How one floor is arranged for editing: groups that move together, and things locked or hidden so they
 * can't be picked by accident. Ids are those of the floor's own things. Only used in the Studio; never published.
 */
export const ArrangeSchema = z.object({
  groups: z.array(z.object({ id: IdSchema, items: z.array(IdSchema) })).default([]),
  locked: z.array(IdSchema).default([]),
  hidden: z.array(IdSchema).default([]),
});
export type Arrange = z.infer<typeof ArrangeSchema>;

/** The Layers panel. The plan image and the grid keep their own switches (plan.visible, grid.visible). */
export const LayerIdSchema = z.enum(['rooms', 'paths', 'walls', 'decor', 'stickers', 'places', 'labels']);
export type LayerId = z.infer<typeof LayerIdSchema>;
export const LayersSchema = z.object({ hidden: z.array(LayerIdSchema).default([]), locked: z.array(LayerIdSchema).default([]) });
export type Layers = z.infer<typeof LayersSchema>;

export const ParkedFloorSchema = z.object({
  floor: DraftFloorSchema,
  counters: CountersSchema,
  calibration: CalibrationSchema.nullable(),
  plan: z.object({ opacity: z.number().min(0).max(1), visible: z.boolean() }),
  floorLabel: z.string().min(1),
  elevationM: z.number(),
  grid: GridSchema.optional(), // missing = the default grid, hidden
  arrange: ArrangeSchema.optional(), // groups, locked and hidden things (missing = none)
});
export type ParkedFloor = z.infer<typeof ParkedFloorSchema>;

export const ProjectBuildingSchema = z.object({ id: z.string().min(1), name: z.string().min(1), placement: PlacementSchema });
export type ProjectBuilding = z.infer<typeof ProjectBuildingSchema>;

/** A GPS point being entered: a spot on the campus map and (once typed) its latitude/longitude. */
export const GpsDraftSchema = z.object({ map: PointSchema.nullable(), lat: z.number().nullable(), lng: z.number().nullable() });
export type GpsDraft = z.infer<typeof GpsDraftSchema>;

export const ProjectSchema = z.object({
  buildings: z.array(ProjectBuildingSchema).default([]),
  floors: z.array(ParkedFloorSchema).default([]), // every floor except the one being edited
  connections: z.array(ConnectionSchema).default([]),
  gps: z.array(GpsDraftSchema).max(3).default([]),
  mapVersion: z.number().int().min(0).default(0), // last version sent to the phone app
  printedStickers: z.record(z.string(), z.string()).optional(), // shortId → what its printed sheet showed (print/select.ts)
  extras: z.lazy(() => ProjectExtrasSchema).optional(), // closures, events, tours, exam days, voice language, exits sign-off (extrasOps.ts)
  // AR / Camera guide on or off per campus, building and floor (guidanceOps.ts). Missing = both off. Only owners and
  // publishers may change it: the database refuses a draft that changes it from anyone else.
  guidance: GuidanceSchema.optional(),
  // Looks visitors may pick (viewerThemeOps.ts): allowed list, default, light/dark pair, keep brand. Missing = only
  // the campus look. Only owners and publishers may change it (the database refuses others).
  viewerThemes: ViewerThemeSettingsSchema.optional(),
  // What viewers see (viewerInterfaceOps.ts): layouts, density, optional elements. Missing = the standard interface.
  viewerInterface: ViewerInterfaceSchema.optional(),
  // The campus's own themes (duplicated from a built-in one and edited in the Design tab). Any editor may change them.
  customThemes: z.array(CustomThemeSchema).optional(),
});

/**
 * The visitor extras of a project, exported into campus.json. Drafts may be unfinished (a closure with
 * nothing picked yet, a tour with one stop): the export leaves those out.
 */
export const ProjectExtrasSchema = CampusManifestSchema.pick({ events: true, exam: true, language: true, exitsSignOff: true }).extend({
  closures: z.array(ClosureFieldsSchema).default([]),
  tours: z.array(TourSchema.extend({ stops: z.array(TourSchema.shape.stops.element) })).default([]),
});
export type ProjectExtras = z.infer<typeof ProjectExtrasSchema>;
export type Project = z.infer<typeof ProjectSchema>;

export const StudioDocSchema = z.object({
  version: z.literal(1),
  campusName: z.string().min(1),
  buildingName: z.string().min(1),
  floorLabel: z.string().min(1), // e.g. "Floor 2"
  elevationM: z.number(),
  floor: DraftFloorSchema, // campusId, buildingId, id and all geometry
  counters: CountersSchema,
  calibration: CalibrationSchema.nullable(), // null until the plan is calibrated
  plan: z.object({ opacity: z.number().min(0).max(1), visible: z.boolean() }),
  grid: GridSchema.optional(), // this floor's measuring grid
  arrange: ArrangeSchema.optional(), // this floor's groups, locked and hidden things
  layers: LayersSchema.optional(), // layers hidden or locked in the Studio (all floors)
  // The campus look from the Design tab (missing = default look). A look saved before a setting
  // existed gets that setting's default, so old projects keep opening.
  theme: z.preprocess((t) => (t === undefined ? t : mergeTheme(defaultTheme, t)), ThemeSchema.optional()).optional(),
  project: ProjectSchema.optional(), // other floors, buildings, links, GPS (missing = a one-floor project)
});
export type StudioDoc = z.infer<typeof StudioDocSchema>;

const PREFIX: Record<IdKind, string> = { room: 'R', node: 'N', edge: 'E', wall: 'W', landmark: 'L', decor: 'D', exit: 'X' };

export interface NewDocOptions {
  campusId?: string;
  campusName?: string;
  buildingId?: string;
  buildingName?: string;
  floorId?: string;
  floorLabel?: string;
  elevationM?: number;
}

export function createStudioDoc(o: NewDocOptions = {}): StudioDoc {
  const buildingId = o.buildingId ?? 'B1';
  const floor: Floor = FloorSchema.parse({
    campusId: o.campusId ?? 'my-campus',
    buildingId,
    id: o.floorId ?? `${buildingId}-F1`,
  });
  return {
    version: 1,
    campusName: o.campusName ?? 'My campus',
    buildingName: o.buildingName ?? 'Main building',
    floorLabel: o.floorLabel ?? 'Floor 1',
    elevationM: o.elevationM ?? 0,
    floor,
    counters: { room: 0, node: 0, edge: 0, wall: 0, landmark: 0, decor: 0, exit: 0 },
    calibration: null,
    plan: { opacity: 0.5, visible: true },
  };
}

/** Next stable ID, e.g. "B1-F2-R014". Also counts past IDs already in the floor (imported maps). */
export function nextId(doc: StudioDoc, kind: IdKind): { id: string; doc: StudioDoc } {
  const prefix = `${doc.floor.id}-${PREFIX[kind]}`;
  const existing = [
    ...doc.floor.rooms.map((r) => r.id),
    ...doc.floor.nodes.map((n) => n.id),
    ...doc.floor.edges.map((e) => e.id),
    ...doc.floor.walls.map((w) => w.id),
    ...doc.floor.landmarks.map((l) => l.id),
    ...doc.floor.decor.map((d) => d.id),
    ...doc.floor.exits.map((x) => x.id),
  ]
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length)))
    .filter(Number.isFinite);
  const n = Math.max(doc.counters[kind], ...existing, 0) + 1;
  return { id: `${prefix}${String(n).padStart(3, '0')}`, doc: { ...doc, counters: { ...doc.counters, [kind]: n } } };
}

/** Hands out many new IDs in one go (pasting hundreds of things): the same IDs nextId would give, counted once. */
export function idMaker(doc: StudioDoc): { next: (kind: IdKind) => string; apply: (d: StudioDoc) => StudioDoc } {
  const counters = { ...doc.counters };
  const started = new Set<IdKind>();
  return {
    next(kind) {
      if (!started.has(kind)) {
        counters[kind] = nextId(doc, kind).doc.counters[kind] - 1;
        started.add(kind);
      }
      counters[kind]++;
      return `${doc.floor.id}-${PREFIX[kind]}${String(counters[kind]).padStart(3, '0')}`;
    },
    apply: (d) => ({ ...d, counters }),
  };
}

export { IdSchema };

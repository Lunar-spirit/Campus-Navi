// doc.ts — the Studio's working document: one floor being traced, plus how the plan image maps to
// meters and the counters that hand out stable IDs (numbers are never reused after a delete).
import { z } from 'zod';
import { FloorSchema, IdSchema, type Floor } from '../schema';
import { ThemeSchema } from '../theme';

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
});
export type Counters = z.infer<typeof CountersSchema>;
export type IdKind = keyof Counters;

export const StudioDocSchema = z.object({
  version: z.literal(1),
  campusName: z.string().min(1),
  buildingName: z.string().min(1),
  floorLabel: z.string().min(1), // e.g. "Floor 2"
  elevationM: z.number(),
  floor: FloorSchema, // campusId, buildingId, id and all geometry
  counters: CountersSchema,
  calibration: CalibrationSchema.nullable(), // null until the plan is calibrated
  plan: z.object({ opacity: z.number().min(0).max(1), visible: z.boolean() }),
  theme: ThemeSchema.optional(), // the campus look from the Design tab (missing = default look)
});
export type StudioDoc = z.infer<typeof StudioDocSchema>;

const PREFIX: Record<IdKind, string> = { room: 'R', node: 'N', edge: 'E', wall: 'W', landmark: 'L' };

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
    counters: { room: 0, node: 0, edge: 0, wall: 0, landmark: 0 },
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
  ]
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length)))
    .filter(Number.isFinite);
  const n = Math.max(doc.counters[kind], ...existing, 0) + 1;
  return { id: `${prefix}${String(n).padStart(3, '0')}`, doc: { ...doc, counters: { ...doc.counters, [kind]: n } } };
}

export { IdSchema };

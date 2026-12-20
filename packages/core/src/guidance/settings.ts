// settings.ts — which camera guidance modes (AR, Camera guide) phones offer where. The campus sets a
// default for each, a building can override it, and a floor can override its building. Missing
// means "follow the level above"; a map without any guidance settings offers neither.
//
// Also the Studio's readiness check: switching a mode on is never blocked, but stickers without an
// exact place, height, facing or printed size, floors without walls and floors without stickers make
// the guidance worse, so they are listed (each with a spot to show).
import { GuidanceSchema, type CampusManifest, type Floor, type Guidance, type GuidanceOverride, type Point, type QrRecord } from '../schema';
import { OUTDOOR_ID } from '../campus';
import { closestPointOnSegment } from '../geometry';
import { angleDiffDeg, bearingDeg } from '../track';
import { wallPieces } from '../stickers';

export type GuidanceMode = 'ar' | 'camera';
export const GUIDANCE_MODES: GuidanceMode[] = ['ar', 'camera'];
export const GUIDANCE_LABELS: Record<GuidanceMode, string> = { ar: 'AR (supported phones)', camera: 'Camera guide (all phones)' };

export interface EffectiveGuidance {
  ar: boolean;
  camera: boolean;
}

/** Where a value came from: the floor, its building, the campus, or nothing set (= off). */
export type GuidanceSource = 'floor' | 'building' | 'campus' | 'none';

export const OFF: EffectiveGuidance = { ar: false, camera: false };

/** The modes on for one floor: floor override, else building override, else the campus default. */
export function effectiveGuidance(g: Guidance | undefined, buildingId: string | undefined, floorId: string): EffectiveGuidance {
  return { ar: resolve(g, buildingId, floorId, 'ar').on, camera: resolve(g, buildingId, floorId, 'camera').on };
}

/** One mode for one floor, and which level decided it. */
export function resolve(g: Guidance | undefined, buildingId: string | undefined, floorId: string, mode: GuidanceMode): { on: boolean; source: GuidanceSource } {
  if (!g) return { on: false, source: 'none' };
  const f = g.floors[floorId]?.[mode];
  if (f !== undefined) return { on: f, source: 'floor' };
  const b = buildingId !== undefined ? g.buildings[buildingId]?.[mode] : undefined;
  if (b !== undefined) return { on: b, source: 'building' };
  return { on: g[mode], source: 'campus' };
}

/** The building a floor belongs to in a manifest (the outdoor layer is its own "building"). */
export function buildingOfFloor(manifest: Pick<CampusManifest, 'buildings'>, floorId: string): string | undefined {
  if (floorId === OUTDOOR_ID) return OUTDOOR_ID;
  return manifest.buildings.find((b) => b.floors.some((f) => f.id === floorId))?.id;
}

/** The modes on for a floor of a published map (older maps without settings: both off). */
export function guidanceForFloor(manifest: Pick<CampusManifest, 'buildings' | 'guidance'>, floorId: string): EffectiveGuidance {
  return effectiveGuidance(manifest.guidance, buildingOfFloor(manifest, floorId), floorId);
}

export interface GuidanceRow {
  floorId: string;
  buildingId: string | undefined;
  ar: { on: boolean; source: GuidanceSource };
  camera: { on: boolean; source: GuidanceSource };
}

/** Every floor of a map with its effective settings (for /dev/info). */
export function guidanceTable(manifest: Pick<CampusManifest, 'buildings' | 'guidance' | 'outdoor'>): GuidanceRow[] {
  const floors = [...manifest.buildings.flatMap((b) => b.floors.map((f) => ({ floorId: f.id, buildingId: b.id }))), ...(manifest.outdoor ? [{ floorId: OUTDOOR_ID, buildingId: OUTDOOR_ID }] : [])];
  return floors.map(({ floorId, buildingId }) => ({
    floorId,
    buildingId,
    ar: resolve(manifest.guidance, buildingId, floorId, 'ar'),
    camera: resolve(manifest.guidance, buildingId, floorId, 'camera'),
  }));
}

// ─────────────────────────────────────────────────────────────
// Studio edits
// ─────────────────────────────────────────────────────────────

export type GuidanceScope = { kind: 'campus' } | { kind: 'building'; id: string } | { kind: 'floor'; id: string };
/** An override switch: follow the level above, or on / off here. */
export type OverrideChoice = 'inherit' | 'on' | 'off';

export const emptyGuidance = (): Guidance => GuidanceSchema.parse({});

/** The choice shown for a building or floor switch. */
export function overrideChoice(g: Guidance | undefined, scope: Exclude<GuidanceScope, { kind: 'campus' }>, mode: GuidanceMode): OverrideChoice {
  const v = (scope.kind === 'building' ? g?.buildings[scope.id] : g?.floors[scope.id])?.[mode];
  return v === undefined ? 'inherit' : v ? 'on' : 'off';
}

/** Sets one switch. Campus: on / off; building or floor: inherit / on / off. Empty overrides are removed. */
export function setGuidance(g: Guidance | undefined, scope: GuidanceScope, mode: GuidanceMode, choice: OverrideChoice): Guidance {
  const base = g ?? emptyGuidance();
  if (scope.kind === 'campus') return { ...base, [mode]: choice === 'on' };
  const key = scope.kind === 'building' ? 'buildings' : 'floors';
  const table = { ...base[key] };
  const next: GuidanceOverride = { ...table[scope.id] };
  if (choice === 'inherit') delete next[mode];
  else next[mode] = choice === 'on';
  if (next.ar === undefined && next.camera === undefined) delete table[scope.id];
  else table[scope.id] = next;
  return { ...base, [key]: table };
}

/** Overrides for buildings / floors that no longer exist are dropped (on export and in the Studio list). */
export function pruneGuidance(g: Guidance, buildingIds: Set<string>, floorIds: Set<string>): Guidance {
  const keep = (t: Record<string, GuidanceOverride>, ids: Set<string>) => Object.fromEntries(Object.entries(t).filter(([id]) => ids.has(id)));
  return { ...g, buildings: keep(g.buildings, buildingIds), floors: keep(g.floors, floorIds) };
}

// ─────────────────────────────────────────────────────────────
// Readiness check
// ─────────────────────────────────────────────────────────────

export type ReadinessKind = 'sticker-position' | 'sticker-height' | 'sticker-bearing' | 'sticker-size' | 'no-walls' | 'no-stickers';

export interface ReadinessIssue {
  id: string;
  kind: ReadinessKind;
  floorId: string;
  message: string;
  /** "Show me": the sticker, or the floor as a whole. */
  target: { kind: 'sticker'; id: string } | { kind: 'floor' };
  at: Point | null; // where to look (floor meters), when there is a spot
}

export const READY_LIMITS = {
  onWallM: 0.25, // a sticker further than this from every wall isn't placed exactly
  facingDeg: 15, // ...and one turned more than this from its wall's straight-out direction faces wrong
  heightM: { min: 0.5, max: 2.5 },
  sizeMm: { min: 40, max: 400 },
};

/** The floors to check: the ones where `mode` is on with the given settings. */
export interface ReadinessFloor {
  floor: Pick<Floor, 'id' | 'buildingId' | 'walls' | 'rooms' | 'qrRecords'>;
  label: string; // "Main Block · Floor 2"
}

/**
 * What makes `mode` work badly on the floors where it is on: stickers missing an exact position (on a
 * wall), a sensible height, a facing straight out of its wall, or a printed size; floors whose walls
 * were never generated; floors with no stickers at all. Warnings only.
 */
export function guidanceReadiness(g: Guidance | undefined, floors: ReadinessFloor[], mode: GuidanceMode): ReadinessIssue[] {
  const out: ReadinessIssue[] = [];
  for (const { floor, label } of floors) {
    if (!resolve(g, floor.buildingId, floor.id, mode).on) continue;
    if (floor.id === OUTDOOR_ID) {
      if (!floor.qrRecords.length) out.push({ id: `${floor.id}:no-stickers`, kind: 'no-stickers', floorId: floor.id, message: `${label}: no stickers. Put one at each entrance so guidance can lock on.`, target: { kind: 'floor' }, at: null });
      continue;
    }
    const pieces = floor.walls.length ? wallPieces(floor as Floor) : [];
    if (!floor.walls.length) out.push({ id: `${floor.id}:no-walls`, kind: 'no-walls', floorId: floor.id, message: `${label}: walls not generated. ${mode === 'ar' ? 'AR can’t hide arrows behind walls.' : 'Stickers can’t be checked against walls.'}`, target: { kind: 'floor' }, at: null });
    if (!floor.qrRecords.length) out.push({ id: `${floor.id}:no-stickers`, kind: 'no-stickers', floorId: floor.id, message: `${label}: no stickers, so ${mode === 'ar' ? 'AR has nothing to line up with' : 'the Camera guide can’t correct its position'}.`, target: { kind: 'floor' }, at: null });
    for (const q of floor.qrRecords) out.push(...stickerIssues(q, pieces, floor.id, label));
  }
  return out;
}

function stickerIssues(q: QrRecord, pieces: Array<[Point, Point]>, floorId: string, floorLabel: string): ReadinessIssue[] {
  const out: ReadinessIssue[] = [];
  const name = `Sticker ${q.shortId}${q.label ? ` (${q.label})` : ''} on ${floorLabel}`;
  const add = (kind: ReadinessKind, message: string) => out.push({ id: `${q.shortId}:${kind}`, kind, floorId, message: `${name}: ${message}`, target: { kind: 'sticker', id: q.shortId }, at: { x: q.x, y: q.y } });
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!num(q.x) || !num(q.y)) add('sticker-position', 'no position.');
  else if (pieces.length) {
    let best: { d: number; a: Point; b: Point } | null = null;
    for (const [a, b] of pieces) {
      const c = closestPointOnSegment(q, a, b);
      if (!best || c.distance < best.d) best = { d: c.distance, a, b };
    }
    if (best && best.d > READY_LIMITS.onWallM) add('sticker-position', `not on a wall (${best.d.toFixed(1)} m away). Drag it onto the wall where it hangs.`);
    else if (best && num(q.bearing)) {
      const along = bearingDeg(best.a, best.b);
      const off = Math.min(Math.abs(angleDiffDeg(along + 90, q.bearing)), Math.abs(angleDiffDeg(along - 90, q.bearing)));
      if (off > READY_LIMITS.facingDeg) add('sticker-bearing', `faces ${Math.round(off)}° away from straight out of its wall. Place it again on the wall.`);
    }
  }
  if (!num(q.bearing)) add('sticker-bearing', 'no facing direction.');
  if (!num(q.heightM) || q.heightM < READY_LIMITS.heightM.min || q.heightM > READY_LIMITS.heightM.max) add('sticker-height', `height ${num(q.heightM) ? `${q.heightM} m` : 'missing'} — measure the centre of the code above the floor.`);
  if (!num(q.sizeMm) || q.sizeMm < READY_LIMITS.sizeMm.min || q.sizeMm > READY_LIMITS.sizeMm.max) add('sticker-size', `printed size ${num(q.sizeMm) ? `${q.sizeMm} mm` : 'missing'} — the camera measures distance from it.`);
  return out;
}

// ─────────────────────────────────────────────────────────────
// Change history in words
// ─────────────────────────────────────────────────────────────

type LooseGuidance = { ar?: boolean; camera?: boolean; buildings?: Record<string, GuidanceOverride>; floors?: Record<string, GuidanceOverride> } | null | undefined;

/** "turned the Camera guide on for the whole campus, AR off on B1-F2" (ids, as the database stores them). */
export function guidanceChangeText(before: LooseGuidance, after: LooseGuidance): string {
  const parts: string[] = [];
  for (const mode of ['camera', 'ar'] as const) {
    const name = mode === 'ar' ? 'AR' : 'the Camera guide';
    const was = before?.[mode] ?? false;
    const now = after?.[mode] ?? false;
    if (was !== now) parts.push(`turned ${name} ${now ? 'on' : 'off'} for the whole campus`);
    for (const [key, above] of [['buildings', 'the campus'], ['floors', 'its building']] as const) {
      const ids = new Set([...Object.keys(before?.[key] ?? {}), ...Object.keys(after?.[key] ?? {})]);
      for (const id of [...ids].sort()) {
        const b = before?.[key]?.[id]?.[mode];
        const a = after?.[key]?.[id]?.[mode];
        if (a === b) continue;
        parts.push(a === undefined ? `set ${name} on ${id} to follow ${above}` : `turned ${name} ${a ? 'on' : 'off'} on ${id}`);
      }
    }
  }
  return parts.length ? parts.join(', ') : 'saved the guidance modes';
}

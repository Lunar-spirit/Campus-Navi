// extras.ts — the visitor extras from campus.json, as pure functions of the map and the time (passed in,
// so tests control the clock): corridor closures, event layers, tours, exam days and exits.
//
// Closures always end. While one lasts, routing leaves out its path lines (and every path line crossing
// its area) and its stairs / lifts; once its `until` has passed it is ignored, with no republish needed.

import type { CampusManifest, Closure, CampusEvent, Exit, Floor, Point, Room, Tour } from './schema';
import { OUTDOOR_ID, nodeKey, placePoint, type Campus } from './campus';
import { segmentInsidePolygon } from './geometry';

// ─────────────────────────────────────────────────────────────
// Time helpers
// ─────────────────────────────────────────────────────────────

/** "2026-12-21": the phone's own calendar day for a moment (ms since 1970). */
export function localDay(now: number): string {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** A moment string as ms (NaN if unreadable). */
const ms = (s: string | undefined): number => (s === undefined ? NaN : Date.parse(s));

// ─────────────────────────────────────────────────────────────
// Closures
// ─────────────────────────────────────────────────────────────

/** Has this closure started and not yet ended? (`until` itself is already open again.) */
export function closureActive(c: Closure, now: number): boolean {
  const from = ms(c.from);
  return (Number.isNaN(from) || now >= from) && now < ms(c.until);
}

/** The closures in force at `now`. */
export function activeClosures(manifest: Pick<CampusManifest, 'closures'>, now: number): Closure[] {
  return (manifest.closures ?? []).filter((c) => closureActive(c, now));
}

/** When the set of closures in force next changes (one starts or ends), or null. Phones re-plan then. */
export function nextClosureChange(manifest: Pick<CampusManifest, 'closures'>, now: number): number | null {
  const times = (manifest.closures ?? []).flatMap((c) => [ms(c.from), ms(c.until)]).filter((t) => !Number.isNaN(t) && t > now);
  return times.length ? Math.min(...times) : null;
}

/** What routing must leave out: path lines as "floorId|edgeId" and connection ids. */
export interface Blocked {
  edges: Set<string>;
  connections: Set<string>;
}

/** A closure's area in campus meters (areas are drawn in their floor's own meters). */
export function closureArea(campus: Campus, c: Closure): Point[] | null {
  if (!c.area) return null;
  const info = campus.info.get(c.floorId);
  const building = campus.manifest.buildings.find((b) => b.id === info?.buildingId);
  return info?.outdoor || c.floorId === OUTDOOR_ID || !building ? c.area : c.area.map((p) => placePoint(p, building.placement));
}

/** Path lines (ids) on a floor (in campus meters) that a closure blocks: its own list plus those crossing its area. */
export function closureEdgeIds(floor: Floor, c: Closure, areaCampusM: Point[] | null): string[] {
  const ids = new Set(c.edgeIds);
  if (areaCampusM) {
    const nodes = new Map(floor.nodes.map((n) => [n.id, n]));
    for (const e of floor.edges) {
      const a = nodes.get(e.from);
      const b = nodes.get(e.to);
      if (a && b && segmentInsidePolygon(a, b, areaCampusM)) ids.add(e.id);
    }
  }
  return [...ids];
}

/** Everything the given closures block on this campus. */
export function blockedBy(campus: Campus, closures: Closure[]): Blocked {
  const edges = new Set<string>();
  const connections = new Set<string>();
  for (const c of closures) {
    for (const id of c.connectionIds) connections.add(id);
    const floor = campus.floors.get(c.floorId);
    if (!floor) continue;
    for (const id of closureEdgeIds(floor, c, closureArea(campus, c))) edges.add(nodeKey(c.floorId, id));
  }
  return { edges, connections };
}

/** "until 21 Dec, 6:00 pm" in the phone's own time. */
export function untilText(c: Closure, now: number): string {
  const end = new Date(ms(c.until));
  const time = end.toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true }).replace(' ', '\u00a0');
  return localDay(end.getTime()) === localDay(now) ? `until ${time} today` : `until ${end.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

// ─────────────────────────────────────────────────────────────
// Events and exam days
// ─────────────────────────────────────────────────────────────

/** Events running today (by the phone's date; first and last day included). */
export function activeEvents(manifest: Pick<CampusManifest, 'events'>, now: number): CampusEvent[] {
  const today = localDay(now);
  return (manifest.events ?? []).filter((e) => e.from <= today && today <= e.until);
}

/** Is today an exam day? */
export function isExamDay(manifest: Pick<CampusManifest, 'exam'>, now: number): boolean {
  return !!manifest.exam?.days.includes(localDay(now));
}

// ─────────────────────────────────────────────────────────────
// Tours
// ─────────────────────────────────────────────────────────────

/** A tour's stops with their rooms; stops whose room is gone (or hidden) are skipped. */
export function tourStops(tour: Tour, rooms: Pick<Room, 'id'>[]): Array<{ roomId: string; note?: string }> {
  const known = new Set(rooms.map((r) => r.id));
  return tour.stops.filter((s) => known.has(s.roomId));
}

/** The tours visitors may see today: every tour that belongs to no event, plus the tours of today's events. */
export function availableTours(manifest: Pick<CampusManifest, 'tours' | 'events'>, now: number): Tour[] {
  const inEvents = new Set((manifest.events ?? []).flatMap((e) => e.tourIds));
  const today = new Set(activeEvents(manifest, now).flatMap((e) => e.tourIds));
  return (manifest.tours ?? []).filter((t) => !inEvents.has(t.id) || today.has(t.id));
}

/** Where a tour stands after arriving at stop `index` (0-based): the next stop, or finished. */
export function tourProgress(stops: Array<{ roomId: string }>, index: number): { stop: number; of: number; next: number | null; finished: boolean } {
  const next = index + 1 < stops.length ? index + 1 : null;
  return { stop: index + 1, of: stops.length, next, finished: next === null };
}

// ─────────────────────────────────────────────────────────────
// Exits (shown, never routed to)
// ─────────────────────────────────────────────────────────────

/** Shown only with a safety officer's sign-off on record. */
export function exitsShown(manifest: Pick<CampusManifest, 'exitsSignOff'>): boolean {
  return !!manifest.exitsSignOff;
}

export const EXIT_NAMES: Record<Exit['kind'], string> = {
  exit: 'Emergency exit',
  assembly: 'Assembly point',
  extinguisher: 'Fire extinguisher',
  'first-aid': 'First-aid kit',
  alarm: 'Fire alarm',
};

/** "Emergency exit — East stairs". */
export function exitTitle(x: Exit): string {
  return x.label ? `${EXIT_NAMES[x.kind]} — ${x.label}` : EXIT_NAMES[x.kind];
}

/** The fixed disclaimer phones show with exits (no routing in emergencies, on purpose). */
export const EXITS_DISCLAIMER =
  'For information only. In an emergency, follow the exit signs and the instructions of staff and wardens. This map can be out of date and never routes you to an exit.';

// ─────────────────────────────────────────────────────────────
// Checks for the Studio
// ─────────────────────────────────────────────────────────────

export interface ExtrasIssue {
  severity: 'error' | 'warning';
  message: string;
}

/** Problems with the extras: unknown rooms, floors, paths or stairs; closures that already ended; exits without sign-off. */
export function extrasIssues(manifest: CampusManifest, floors: Floor[], now: number): ExtrasIssue[] {
  const out: ExtrasIssue[] = [];
  const floorById = new Map(floors.map((f) => [f.id, f]));
  const roomIds = new Set(floors.flatMap((f) => f.rooms.map((r) => r.id)));
  const connIds = new Set(manifest.connections.map((c) => c.id));
  for (const c of manifest.closures ?? []) {
    const f = floorById.get(c.floorId);
    if (!f) out.push({ severity: 'error', message: `Closure “${c.reason}” is on a floor that isn't in the map.` });
    else {
      const edges = new Set(f.edges.map((e) => e.id));
      const missing = c.edgeIds.filter((id) => !edges.has(id)).length;
      if (missing) out.push({ severity: 'warning', message: `Closure “${c.reason}”: ${missing} path line(s) no longer exist.` });
    }
    if (c.connectionIds.some((id) => !connIds.has(id))) out.push({ severity: 'warning', message: `Closure “${c.reason}”: some stairs/lifts no longer exist.` });
    if (ms(c.until) <= now) out.push({ severity: 'warning', message: `Closure “${c.reason}” has ended; phones ignore it. Delete it.` });
    else if (c.from && ms(c.from) >= ms(c.until)) out.push({ severity: 'error', message: `Closure “${c.reason}” ends before it starts.` });
  }
  for (const t of manifest.tours ?? []) {
    const gone = t.stops.filter((s) => !roomIds.has(s.roomId)).length;
    if (gone) out.push({ severity: 'warning', message: `Tour “${t.name}”: ${gone} stop(s) point at rooms that are gone.` });
  }
  const tourIds = new Set((manifest.tours ?? []).map((t) => t.id));
  for (const e of manifest.events ?? []) {
    if (e.until < e.from) out.push({ severity: 'error', message: `Event “${e.name}” ends before it starts.` });
    if (e.places.some((p) => !roomIds.has(p.roomId))) out.push({ severity: 'warning', message: `Event “${e.name}”: some places point at rooms that are gone.` });
    if (e.tourIds.some((id) => !tourIds.has(id))) out.push({ severity: 'warning', message: `Event “${e.name}”: a tour it offers was deleted.` });
  }
  if (manifest.exam?.hallIds.some((id) => !roomIds.has(id))) out.push({ severity: 'warning', message: 'Exam mode: some exam halls are gone.' });
  const exits = floors.reduce((n, f) => n + f.exits.length, 0);
  if (exits && !manifest.exitsSignOff) out.push({ severity: 'warning', message: `${exits} exit(s) drawn, but phones show none until a safety officer signs them off (Visitors tab).` });
  return out;
}

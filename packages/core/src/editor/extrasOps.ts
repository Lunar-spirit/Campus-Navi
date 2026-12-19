// extrasOps.ts — Studio edits for the visitor extras: closures (path lines or an area on a floor, with an
// end time), exits (shown on phones, never routed to), tours, events, exam days, voice language and the
// exits sign-off. Like every edit: a document in, a new one out (undo and autosave cover them).
import type { CampusEvent, CampusManifest, ExamMode, Exit, ExitKind, Point } from '../schema';
import { closureEdgeIds, extrasIssues, type ExtrasIssue } from '../extras';
import { nextId, ProjectExtrasSchema, type ProjectExtras, type StudioDoc } from './doc';
import { projectFloors, projectOf } from './project';

export type DraftClosure = ProjectExtras['closures'][number];
export type DraftTour = ProjectExtras['tours'][number];

/** The project's extras (empty lists when none yet). */
export function extrasOf(doc: StudioDoc): ProjectExtras {
  return projectOf(doc).extras ?? ProjectExtrasSchema.parse({});
}

/** Changes some of the extras. */
export function setExtras(doc: StudioDoc, patch: Partial<ProjectExtras>): StudioDoc {
  const p = projectOf(doc);
  const next = Object.fromEntries(Object.entries({ ...extrasOf(doc), ...patch }).filter(([, v]) => v !== undefined)) as ProjectExtras;
  return { ...doc, project: { ...p, extras: next } };
}

/** A new id like "CL3" not used by any item in the list. */
function freshId(prefix: string, used: Array<{ id: string }>): string {
  const ids = new Set(used.map((x) => x.id));
  let n = used.length + 1;
  while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

// ─── Closures ───

/** A new closure on the floor being edited, ending at `until` (ISO). Path lines are picked afterwards. */
export function addClosure(doc: StudioDoc, o: { reason?: string; until: string; from?: string }): { doc: StudioDoc; closureId: string } {
  const x = extrasOf(doc);
  const id = `${doc.floor.id}-${freshId('CL', x.closures)}`;
  const c: DraftClosure = { id, floorId: doc.floor.id, edgeIds: [], connectionIds: [], reason: o.reason ?? 'Closed', until: o.until, ...(o.from ? { from: o.from } : {}) };
  return { doc: setExtras(doc, { closures: [...x.closures, c] }), closureId: id };
}

export function updateClosure(doc: StudioDoc, id: string, patch: Partial<Omit<DraftClosure, 'id' | 'floorId'>>): StudioDoc {
  const apply = (c: DraftClosure) => Object.fromEntries(Object.entries({ ...c, ...patch }).filter(([, v]) => v !== undefined)) as DraftClosure;
  return setExtras(doc, { closures: extrasOf(doc).closures.map((c) => (c.id === id ? apply(c) : c)) });
}

export function removeClosure(doc: StudioDoc, id: string): StudioDoc {
  return setExtras(doc, { closures: extrasOf(doc).closures.filter((c) => c.id !== id) });
}

/** Adds a path line to a closure, or takes it out again. */
export function toggleClosureEdge(doc: StudioDoc, id: string, edgeId: string): StudioDoc {
  const c = extrasOf(doc).closures.find((x) => x.id === id);
  if (!c) return doc;
  return updateClosure(doc, id, { edgeIds: c.edgeIds.includes(edgeId) ? c.edgeIds.filter((e) => e !== edgeId) : [...c.edgeIds, edgeId] });
}

/** Adds stairs / a lift to a closure, or takes it out again. */
export function toggleClosureConnection(doc: StudioDoc, id: string, connectionId: string): StudioDoc {
  const c = extrasOf(doc).closures.find((x) => x.id === id);
  if (!c) return doc;
  return updateClosure(doc, id, { connectionIds: c.connectionIds.includes(connectionId) ? c.connectionIds.filter((e) => e !== connectionId) : [...c.connectionIds, connectionId] });
}

/** Every path line a closure blocks on the floor being edited (its own plus those crossing its area). */
export function closedEdgesHere(doc: StudioDoc, c: DraftClosure): string[] {
  if (c.floorId !== doc.floor.id) return [];
  return closureEdgeIds(doc.floor, { ...c, edgeIds: c.edgeIds.filter((id) => doc.floor.edges.some((e) => e.id === id)) }, c.area ?? null);
}

/** A moment the Studio's date-time box shows ("2026-12-21T18:00", the computer's own time) as ISO. */
export function localInputToIso(value: string): string {
  const t = new Date(value).getTime();
  return Number.isNaN(t) ? '' : new Date(t).toISOString();
}

/** ISO → the date-time box's value, in the computer's own time. */
export function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ─── Exits (on the floor being edited) ───

const withExits = (doc: StudioDoc, exits: Exit[]): StudioDoc => ({ ...doc, floor: { ...doc.floor, exits } });

export function addExit(doc: StudioDoc, at: Point, kind: ExitKind = 'exit'): { doc: StudioDoc; exitId: string } {
  const { id, doc: d } = nextId(doc, 'exit');
  return { doc: withExits(d, [...d.floor.exits, { id, kind, x: at.x, y: at.y }]), exitId: id };
}

export function updateExit(doc: StudioDoc, id: string, patch: Partial<Pick<Exit, 'kind' | 'label' | 'x' | 'y'>>): StudioDoc {
  const apply = (x: Exit) => Object.fromEntries(Object.entries({ ...x, ...patch }).filter(([, v]) => v !== undefined && v !== '')) as Exit;
  return withExits(doc, doc.floor.exits.map((x) => (x.id === id ? apply(x) : x)));
}

export function deleteExit(doc: StudioDoc, id: string): StudioDoc {
  return withExits(doc, doc.floor.exits.filter((x) => x.id !== id));
}

// ─── Tours ───

export function addTour(doc: StudioDoc, name: string): { doc: StudioDoc; tourId: string } {
  const x = extrasOf(doc);
  const id = freshId('tour-', x.tours);
  return { doc: setExtras(doc, { tours: [...x.tours, { id, name, stops: [] }] }), tourId: id };
}

export function updateTour(doc: StudioDoc, id: string, patch: Partial<Omit<DraftTour, 'id'>>): StudioDoc {
  return setExtras(doc, { tours: extrasOf(doc).tours.map((t) => (t.id === id ? { ...t, ...patch } : t)) });
}

/** Deletes a tour (and takes it out of every event). */
export function removeTour(doc: StudioDoc, id: string): StudioDoc {
  const x = extrasOf(doc);
  return setExtras(doc, { tours: x.tours.filter((t) => t.id !== id), events: x.events.map((e) => ({ ...e, tourIds: e.tourIds.filter((t) => t !== id) })) });
}

export function addTourStop(doc: StudioDoc, tourId: string, roomId: string, note?: string): StudioDoc {
  const t = extrasOf(doc).tours.find((x) => x.id === tourId);
  return t ? updateTour(doc, tourId, { stops: [...t.stops, { roomId, ...(note ? { note } : {}) }] }) : doc;
}

/** Moves a stop one place earlier (-1) or later (+1). */
export function moveTourStop(doc: StudioDoc, tourId: string, index: number, by: -1 | 1): StudioDoc {
  const t = extrasOf(doc).tours.find((x) => x.id === tourId);
  const to = index + by;
  if (!t || to < 0 || to >= t.stops.length) return doc;
  const stops = [...t.stops];
  [stops[index], stops[to]] = [stops[to], stops[index]];
  return updateTour(doc, tourId, { stops });
}

export function updateTourStop(doc: StudioDoc, tourId: string, index: number, patch: { roomId?: string; note?: string }): StudioDoc {
  const t = extrasOf(doc).tours.find((x) => x.id === tourId);
  if (!t) return doc;
  const stops = t.stops.map((s, i) => {
    if (i !== index) return s;
    const next = { ...s, ...patch };
    if (!next.note) delete next.note;
    return next;
  });
  return updateTour(doc, tourId, { stops });
}

export function removeTourStop(doc: StudioDoc, tourId: string, index: number): StudioDoc {
  const t = extrasOf(doc).tours.find((x) => x.id === tourId);
  return t ? updateTour(doc, tourId, { stops: t.stops.filter((_, i) => i !== index) }) : doc;
}

// ─── Events ───

export function addEvent(doc: StudioDoc, o: { name: string; from: string; until: string }): { doc: StudioDoc; eventId: string } {
  const x = extrasOf(doc);
  const id = freshId('event-', x.events);
  return { doc: setExtras(doc, { events: [...x.events, { id, name: o.name, from: o.from, until: o.until, places: [], tourIds: [] }] }), eventId: id };
}

export function updateEvent(doc: StudioDoc, id: string, patch: Partial<Omit<CampusEvent, 'id'>>): StudioDoc {
  return setExtras(doc, { events: extrasOf(doc).events.map((e) => (e.id === id ? { ...e, ...patch } : e)) });
}

export function removeEvent(doc: StudioDoc, id: string): StudioDoc {
  return setExtras(doc, { events: extrasOf(doc).events.filter((e) => e.id !== id) });
}

// ─── Exam days ───

export function setExam(doc: StudioDoc, patch: Partial<ExamMode>): StudioDoc {
  const cur = extrasOf(doc).exam ?? { days: [], hallIds: [] };
  const next = { ...cur, ...patch };
  next.days = [...new Set(next.days)].sort();
  if (!next.message) delete next.message;
  return setExtras(doc, { exam: next });
}

// ─── Check ───

/** What the Check tab says about the extras of the project being drawn (things phones would ignore or get wrong). */
export function draftExtrasIssues(doc: StudioDoc, now: number): ExtrasIssue[] {
  const x = extrasOf(doc);
  const floors = projectFloors(doc).map((f) => f.floor);
  const manifest = { connections: projectOf(doc).connections, closures: x.closures, tours: x.tours, events: x.events, exam: x.exam, exitsSignOff: x.exitsSignOff } as unknown as CampusManifest;
  const out: ExtrasIssue[] = [];
  for (const c of x.closures) {
    if (!c.edgeIds.length && !c.area && !c.connectionIds.length) out.push({ severity: 'warning', message: `Closure “${c.reason}” closes nothing yet: pick path lines, draw an area or tick stairs (Visitors tab). It isn't published until then.` });
  }
  for (const t of x.tours) if (t.stops.length < 2) out.push({ severity: 'warning', message: `Tour “${t.name}” needs at least 2 stops; phones don't show it yet.` });
  return [...out, ...extrasIssues(manifest, floors, now)];
}

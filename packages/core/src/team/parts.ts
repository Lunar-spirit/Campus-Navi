// parts.ts — a campus project is made of parts: each floor, and what belongs to the whole campus (names,
// buildings, links, GPS points, look). People lock and save floor by floor, so this knows which floors
// an edit touched, and puts two people's work together: floors only one of them changed are taken from
// that person; a floor both changed needs a decision (the floor locks make that rare).
import type { Connection } from '../schema';
import { newShortId } from '../stickers';
import type { ParkedFloor, Project, ProjectBuilding, ProjectExtras, StudioDoc } from '../editor/doc';
import { allShortIds, projectFloorName, projectFloors, projectOf, type ProjectFloor } from '../editor/project';
import { syncShafts } from '../editor/shafts';

/** JSON with sorted keys and without undefined, so the same content always gives the same text. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, x]) => `${JSON.stringify(k)}:${stableJson(x)}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

type FloorContent = Pick<ParkedFloor, 'floor' | 'floorLabel' | 'elevationM' | 'calibration'>;

/**
 * Same drawing, name, height and scale? (How the plan or grid is shown, and the campus id, don't count.)
 * The database compares the same things in draft_floors().
 */
export function sameFloor(a: FloorContent | null | undefined, b: FloorContent | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  if (a.floorLabel !== b.floorLabel || a.elevationM !== b.elevationM) return false;
  if (a.floor !== b.floor && stableJson({ ...a.floor, campusId: '' }) !== stableJson({ ...b.floor, campusId: '' })) return false;
  return a.calibration === b.calibration || stableJson(a.calibration) === stableJson(b.calibration);
}

const floorMap = (doc: StudioDoc) => new Map(projectFloors(doc).map((f) => [f.floor.id, f]));

/** Ids of the floors that were added, removed or changed between two versions of a project. */
export function changedFloors(before: StudioDoc, after: StudioDoc): string[] {
  if (before === after) return [];
  const a = floorMap(before);
  const b = floorMap(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((id) => !sameFloor(a.get(id), b.get(id)));
}

const campusPart = (doc: StudioDoc) => {
  const p = projectOf(doc);
  return { name: doc.campusName, theme: doc.theme, buildings: p.buildings, connections: p.connections, gps: p.gps, extras: p.extras, guidance: p.guidance, viewerThemes: p.viewerThemes, viewerInterface: p.viewerInterface, customThemes: p.customThemes };
};
/** Did anything that belongs to the whole campus change (names, buildings, links, GPS, look)? */
export const campusChanged = (before: StudioDoc, after: StudioDoc): boolean => stableJson(campusPart(before)) !== stableJson(campusPart(after));

/** Nothing to save: neither a floor nor the campus differs. */
export const sameProject = (a: StudioDoc, b: StudioDoc): boolean => a === b || (!changedFloors(a, b).length && !campusChanged(a, b));

/** Builds a project out of floors, keeping `shell`'s campus settings. `open` = the floor to show. */
function assemble(shell: StudioDoc, floors: ParkedFloor[], buildings: ProjectBuilding[], connections: Connection[], open: string): StudioDoc {
  const active = floors.find((f) => f.floor.id === open) ?? floors[0];
  const { grid: _grid, arrange: _arrange, ...rest } = shell;
  return {
    ...rest,
    floor: active.floor,
    counters: active.counters,
    calibration: active.calibration,
    plan: active.plan,
    ...(active.grid ? { grid: active.grid } : {}),
    ...(active.arrange ? { arrange: active.arrange } : {}),
    floorLabel: active.floorLabel,
    elevationM: active.elevationM,
    buildingName: buildings.find((b) => b.id === active.floor.buildingId)?.name ?? active.floorLabel,
    project: { ...projectOf(shell), buildings, connections, floors: floors.filter((f) => f !== active) },
  };
}

const parked = (f: ProjectFloor): ParkedFloor => {
  const { active: _a, buildingId: _b, buildingName: _n, ...rest } = f;
  return rest;
};

/** Puts one floor back as it was in another version (not there then = it is removed). */
export function restoreFloor(doc: StudioDoc, floorId: string, from: StudioDoc): StudioDoc {
  const old = floorMap(from).get(floorId);
  const rest = projectFloors(doc)
    .filter((f) => f.floor.id !== floorId)
    .map(parked);
  if (!old && !rest.length) return doc; // never leave a project without a floor
  const p = projectOf(doc);
  const buildings = old && !p.buildings.some((b) => b.id === old.buildingId) ? [...p.buildings, ...projectOf(from).buildings.filter((b) => b.id === old.buildingId)] : p.buildings;
  return syncShafts(assemble(doc, old ? [...rest, parked(old)] : rest, buildings, p.connections, doc.floor.id));
}

// ─── Two people's work together ───────────────────────────────

export interface MergeConflict {
  part: string; // a floor id, or "look"
  label: string; // "Main Block, Floor 2" / "The look (Design tab)"
}
export interface MergeResult {
  doc: StudioDoc; // conflicts are kept as "mine" until chosen otherwise
  conflicts: MergeConflict[]; // both changed these, differently, and `choices` doesn't say which to keep
  fromThem: Array<{ id: string; label: string }>; // the floors taken from the other person
}

/** Three-way choice: the side that changed wins; both changed to different things = null. */
function pick<T>(base: T, mine: T, theirs: T, same: (a: T, b: T) => boolean): { value: T } | null {
  if (same(mine, theirs) || same(theirs, base)) return { value: mine };
  if (same(mine, base)) return { value: theirs };
  return null;
}

const sameJson = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);

/** Lists of things with ids (buildings, links): merged one by one; changed by both = mine. */
function mergeById<T extends { id: string }>(base: T[], mine: T[], theirs: T[]): T[] {
  const at = (list: T[], id: string) => list.find((x) => x.id === id);
  const ids = [...new Set([...mine, ...theirs].map((x) => x.id))];
  return ids.flatMap((id) => {
    const m = at(mine, id);
    const r = pick(at(base, id), m, at(theirs, id), sameJson);
    const v = r ? r.value : (m ?? at(theirs, id)); // removed by one, changed by the other: keep it
    return v ? [v] : [];
  });
}

/** Closures, events and tours merged one by one; exam days, language and sign-off: the side that changed (else mine). */
function mergeExtras(base: ProjectExtras | undefined, mine: ProjectExtras | undefined, theirs: ProjectExtras | undefined): ProjectExtras | undefined {
  if (!mine && !theirs) return undefined;
  const [b, m, t] = [base ?? EMPTY_EXTRAS, mine ?? EMPTY_EXTRAS, theirs ?? EMPTY_EXTRAS];
  const one = <K extends 'exam' | 'language' | 'exitsSignOff'>(k: K) => (pick(b[k], m[k], t[k], sameJson) ?? { value: m[k] }).value;
  const exam = one('exam');
  const language = one('language');
  const exitsSignOff = one('exitsSignOff');
  return {
    closures: mergeById(b.closures, m.closures, t.closures),
    events: mergeById(b.events, m.events, t.events),
    tours: mergeById(b.tours, m.tours, t.tours),
    ...(exam ? { exam } : {}),
    ...(language ? { language } : {}),
    ...(exitsSignOff ? { exitsSignOff } : {}),
  };
}
const withoutGuidance = ({ guidance: _g, viewerThemes: _v, viewerInterface: _i, customThemes: _c, ...rest }: Project): Omit<Project, 'guidance' | 'viewerThemes' | 'viewerInterface' | 'customThemes'> => rest;
const EMPTY_EXTRAS: ProjectExtras = { closures: [], events: [], tours: [] };

/**
 * base = the version my copy started from, mine = my copy, theirs = the newest saved one.
 * choices: which side to keep for a part both changed ("B1-F2": "theirs").
 */
export function mergeProjects(base: StudioDoc, mine: StudioDoc, theirs: StudioDoc, choices: Record<string, 'mine' | 'theirs'> = {}): MergeResult {
  const [b, m, t] = [floorMap(base), floorMap(mine), floorMap(theirs)];
  const conflicts: MergeConflict[] = [];
  const fromThem: MergeResult['fromThem'] = [];
  const floors: ParkedFloor[] = [];
  for (const id of new Set([...m.keys(), ...t.keys()])) {
    const [mf, tf] = [m.get(id), t.get(id)];
    const r = pick<ProjectFloor | undefined>(b.get(id), mf, tf, (x, y) => sameFloor(x, y));
    let chosen = r?.value;
    if (r) {
      if (r.value !== mf) fromThem.push({ id, label: projectFloorName(tf ? theirs : mine, id) });
    } else {
      if (!choices[id]) conflicts.push({ part: id, label: projectFloorName(mf ? mine : theirs, id) });
      chosen = choices[id] === 'theirs' ? tf : mf;
    }
    if (!chosen) continue;
    floors.push(parked(mf && chosen !== mf ? { ...chosen, plan: mf.plan, grid: mf.grid } : chosen)); // how I show the plan and grid stays mine
  }
  if (!floors.length) floors.push(...projectFloors(mine).map(parked));

  const [pb, pm, pt] = [projectOf(base), projectOf(mine), projectOf(theirs)];
  const ids = new Set(floors.map((f) => f.floor.id));
  const buildings = mergeById(pb.buildings, pm.buildings, pt.buildings);
  const connections = mergeById(pb.connections, pm.connections, pt.connections).filter((c) => ids.has(c.from.floorId) && ids.has(c.to.floorId));
  const look = pick(base.theme, mine.theme, theirs.theme, sameJson);
  if (!look && !choices.look) conflicts.push({ part: 'look', label: 'The look (Design tab)' });
  const theme = look ? look.value : choices.look === 'theirs' ? theirs.theme : mine.theme;
  const name = pick(base.campusName, mine.campusName, theirs.campusName, sameJson);
  const gps = pick(pb.gps, pm.gps, pt.gps, sameJson);
  const extras = mergeExtras(pb.extras, pm.extras, pt.extras);
  // Guidance settings: the side that changed them; both → the saved one (only publishers may change them).
  const guidance = pick(pb.guidance, pm.guidance, pt.guidance, sameJson) ?? { value: pt.guidance };
  // Looks for visitors: like guidance (publishers only); custom looks merged one by one.
  const viewerThemes = pick(pb.viewerThemes, pm.viewerThemes, pt.viewerThemes, sameJson) ?? { value: pt.viewerThemes };
  const viewerInterface = pick(pb.viewerInterface, pm.viewerInterface, pt.viewerInterface, sameJson) ?? { value: pt.viewerInterface };
  const customThemes = pb.customThemes || pm.customThemes || pt.customThemes ? mergeById(pb.customThemes ?? [], pm.customThemes ?? [], pt.customThemes ?? []) : undefined;

  const { theme: _theme, ...shell } = mine;
  const doc = assemble(
    {
      ...shell,
      ...(theme ? { theme } : {}),
      campusName: name ? name.value : mine.campusName,
      project: { ...withoutGuidance(pm), ...(extras ? { extras } : {}), ...(guidance.value ? { guidance: guidance.value } : {}), ...(viewerThemes.value ? { viewerThemes: viewerThemes.value } : {}), ...(viewerInterface.value ? { viewerInterface: viewerInterface.value } : {}), ...(customThemes ? { customThemes } : {}), gps: gps ? gps.value : pm.gps, mapVersion: Math.max(pm.mapVersion, pt.mapVersion), printedStickers: { ...pt.printedStickers, ...pm.printedStickers } },
    },
    floors,
    buildings,
    connections,
    mine.floor.id,
  );
  return { doc: syncShafts(doc), conflicts, fromThem };
}

/**
 * The project as it is sent to the server: floors that are the same as the saved ones go back exactly as
 * the server stored them (an old draft may miss fields this Studio fills in, and that must not look
 * like a change to a floor someone else is editing).
 */
export function withSavedFloors(doc: StudioDoc, saved: StudioDoc, savedRaw: unknown): unknown {
  type Raw = { floor?: { id?: string }; project?: { floors?: Raw[] } } & Record<string, unknown>;
  const raw = savedRaw as Raw | null;
  if (!raw || typeof raw !== 'object') return doc;
  const stored = new Map([raw, ...(raw.project?.floors ?? [])].map((f) => [f.floor?.id, f]));
  const changed = new Set(changedFloors(saved, doc));
  const put = <T extends FloorContent>(f: T): T => {
    const r = stored.get(f.floor.id);
    if (!r || changed.has(f.floor.id)) return f;
    return { ...f, floor: r.floor, floorLabel: r.floorLabel, elevationM: r.elevationM, calibration: r.calibration ?? null } as unknown as T;
  };
  const top = put(doc);
  return top.project ? { ...top, project: { ...top.project, floors: top.project.floors.map(put) } } : top;
}

/** New codes for stickers whose id belongs to another campus (e.g. a copied map). All others stay. */
export function renewStickers(doc: StudioDoc, taken: string[], random?: () => number): StudioDoc {
  const bad = new Set(taken);
  const used = new Set([...allShortIds(doc), ...taken]);
  const fix = <T extends { floor: StudioDoc['floor'] }>(f: T): T => {
    if (!f.floor.qrRecords.some((q) => bad.has(q.shortId))) return f;
    const qrRecords = f.floor.qrRecords.map((q) => {
      if (!bad.has(q.shortId)) return q;
      const shortId = newShortId(used, random);
      used.add(shortId);
      return { ...q, shortId };
    });
    return { ...f, floor: { ...f.floor, qrRecords } };
  };
  const d = fix(doc);
  return d.project ? { ...d, project: { ...d.project, floors: d.project.floors.map(fix) } } : d;
}

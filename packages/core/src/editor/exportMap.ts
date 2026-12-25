// exportMap.ts — turn the Studio document (a whole campus: buildings, floors, outdoor layer, links,
// GPS) into the files the viewer loads, and read them back.
import { CampusManifestSchema, FloorSchema, type CampusManifest, type Floor } from '../schema';
import { lintFloor, type LintIssue } from './lint';
import { createStudioDoc, StudioDocSchema, type ParkedFloor, type Project, type ProjectExtras, type StudioDoc } from './doc';
import { resolveTheme, themeOverride } from '../theme';
import { OUTDOOR_ID, buildCampus, type Campus } from '../campus';
import { brokenConnections, gpsControlPoints, projectFloorName, projectFloors, projectOf, type ProjectFloor } from './project';
import { lintShafts } from './shafts';
import { lintLinks } from './links';
import { pruneGuidance } from '../guidance/settings';
import { exportViewerInterface } from './viewerInterfaceOps';
import { exportViewerThemes, importViewerThemes } from './viewerThemeOps';

export interface ExportedMap {
  campus: CampusManifest; // campus.json
  floor: Floor; // the floor being edited
  floorFile: string; // its file name, e.g. "B1-F2.json"
  floors: Array<{ file: string; floor: Floor }>; // every floor file (the one being edited included)
}

export type ExportResult = { ok: true; files: ExportedMap; warnings: LintIssue[] } | { ok: false; errors: string[]; issues: LintIssue[] };

/** A floor is exported once something is drawn on it (an empty new floor is left out). */
function hasContent(f: Floor): boolean {
  return f.nodes.length > 0 || f.rooms.length > 0 || f.decor.length > 0;
}

/**
 * Builds campus.json + every floor file. Refused while the linter finds errors on any floor, the plan
 * of the open floor isn't calibrated, or the schema rejects it. Warnings on other floors are named.
 */
export function exportMap(doc: StudioDoc, mapVersion = 1): ExportResult {
  const all = projectFloors(doc);
  const included = all.filter((f) => hasContent(f.floor) || f.active);
  const blocking: string[] = [];
  const issues = lintFloor(doc.floor, doc.theme);
  const otherIssues: LintIssue[] = [];
  for (const f of included) {
    if (f.active) continue;
    for (const i of lintFloor(f.floor, doc.theme)) {
      if (f.floor.id === OUTDOOR_ID && i.id.startsWith('nodoor-')) continue;
      otherIssues.push({ ...i, message: `${projectFloorName(doc, f.floor.id)}: ${i.message}` });
    }
  }
  blocking.push(...issues.filter((i) => i.severity === 'error').map((i) => i.message));
  blocking.push(...otherIssues.filter((i) => i.severity === 'error').map((i) => i.message));
  const rooms = included.reduce((n, f) => n + f.floor.rooms.length, 0);
  if (rooms === 0) blocking.unshift('There are no rooms yet. Draw at least one room (with a door on a path) before sending the map to phones.');
  if (doc.calibration && !doc.calibration.calibrated) blocking.unshift('The plan isn’t calibrated yet, so distances would be wrong. Use Calibrate on a wall you have measured.');
  for (const f of included) {
    if (!f.active && f.calibration && !f.calibration.calibrated) blocking.push(`${projectFloorName(doc, f.floor.id)}: the plan isn’t calibrated yet. Open that floor and use Calibrate.`);
  }
  if (blocking.length) return { ok: false, errors: blocking, issues };

  const { manifest, broken } = manifestOf(doc, included, mapVersion);
  const campus = CampusManifestSchema.safeParse(manifest);
  const fileOf = (id: string) => `${id}.json`;
  const floors = included.map((f) => ({ file: fileOf(f.floor.id), parsed: FloorSchema.safeParse(f.floor), name: projectFloorName(doc, f.floor.id) }));
  const schemaErrors = [
    ...floors.flatMap((f) => (f.parsed.success ? [] : f.parsed.error.issues.map((i) => `${f.name}: ${i.path.join('.')} — ${i.message}`))),
    ...(campus.success ? [] : campus.error.issues.map((i) => `Campus: ${i.path.join('.')} — ${i.message}`)),
  ];
  if (schemaErrors.length) return { ok: false, errors: schemaErrors, issues };
  const out = floors.map((f) => ({ file: f.file, floor: f.parsed.data! }));
  const active = out.find((f) => f.floor.id === doc.floor.id)!;
  const warnings = [...issues, ...otherIssues.filter((i) => i.severity !== 'error'), ...lintShafts(doc), ...lintLinks(doc).filter((i) => !i.id.startsWith('link-broken-'))];
  if (broken) warnings.push({ id: 'broken-links', severity: 'warning', message: `${broken} stairs/elevator/entrance link(s) point at a deleted point and were left out. Link them again.`, target: { kind: 'node', id: '' }, at: { x: 0, y: 0 } });
  return { ok: true, files: { campus: campus.data!, floor: active.floor, floorFile: active.file, floors: out }, warnings };
}

/** The extras for campus.json: closures only on included floors (and links), the rest as entered. */
function extrasFor(x: ProjectExtras | undefined, floorIds: Set<string>, connectionIds: Set<string>): Partial<CampusManifest> {
  if (!x) return {};
  const closures = (x.closures ?? [])
    .filter((c) => floorIds.has(c.floorId))
    .map((c) => ({ ...c, connectionIds: c.connectionIds.filter((id) => connectionIds.has(id)) }))
    .filter((c) => c.edgeIds.length || c.area || c.connectionIds.length);
  const tours = (x.tours ?? []).filter((t) => t.stops.length >= 2);
  const tourIds = new Set(tours.map((t) => t.id));
  const events = (x.events ?? []).map((e) => ({ ...e, tourIds: e.tourIds.filter((id) => tourIds.has(id)) }));
  return {
    ...(closures.length ? { closures } : {}),
    ...(events.length ? { events } : {}),
    ...(tours.length ? { tours } : {}),
    ...(x.exam && (x.exam.days.length || x.exam.hallIds.length) ? { exam: x.exam } : {}),
    ...(x.language ? { language: x.language } : {}),
    ...(x.exitsSignOff ? { exitsSignOff: x.exitsSignOff } : {}),
  };
}

/** campus.json for the given floors (links to floors left out, or to deleted points, are dropped). */
function manifestOf(doc: StudioDoc, included: ProjectFloor[], mapVersion: number): { manifest: CampusManifest; broken: number } {
  const p = projectOf(doc);
  const fileOf = (id: string) => `${id}.json`;
  const ids = new Set(included.map((f) => f.floor.id));
  const buildings = p.buildings
    .map((b) => ({
      id: b.id,
      name: b.name,
      placement: b.placement,
      floors: included
        .filter((f) => f.buildingId === b.id)
        .map((f) => ({ id: f.floor.id, label: f.floorLabel, file: fileOf(f.floor.id), elevationM: f.elevationM })),
    }))
    .filter((b) => b.floors.length > 0);
  const broken = new Set(brokenConnections(doc).map((c) => c.id));
  const connections = p.connections.filter((c) => !broken.has(c.id) && ids.has(c.from.floorId) && ids.has(c.to.floorId));
  const gps = gpsControlPoints(doc);
  const theme = doc.theme ? themeOverride(doc.theme) : {};
  const viewerThemes = exportViewerThemes(p);
  const viewerInterface = exportViewerInterface(p);
  const manifest: CampusManifest = {
    schemaVersion: 1,
    mapVersion,
    campusId: doc.floor.campusId,
    name: doc.campusName,
    buildings,
    ...(ids.has(OUTDOOR_ID) ? { outdoor: { file: fileOf(OUTDOOR_ID) } } : {}),
    connections,
    closures: [],
    events: [],
    tours: [],
    ...(gps ? { gps: { controlPoints: gps } } : {}),
    ...(Object.keys(theme).length ? { theme } : {}),
    ...extrasFor(p.extras, ids, new Set(connections.map((c) => c.id))),
    ...(p.guidance ? { guidance: pruneGuidance(p.guidance, new Set([...buildings.map((b) => b.id), OUTDOOR_ID]), ids) } : {}),
    ...(viewerThemes ? { viewerThemes } : {}),
    ...(viewerInterface ? { viewerInterface } : {}),
  };
  return { manifest, broken: broken.size };
}

/**
 * The whole campus as the phone app would load it, straight from the Studio document (no checks, so
 * the route tester works while some floors are unfinished). Rooms without doors just can't be reached.
 */
export function studioCampus(doc: StudioDoc): Campus {
  const included = projectFloors(doc).filter((f) => hasContent(f.floor));
  const { manifest } = manifestOf(doc, included, Math.max(1, projectOf(doc).mapVersion));
  return buildCampus(manifest, new Map(included.map((f) => [f.floor.id, f.floor])));
}

/** File names with the map version in them (published files never change; campus.json points at them). */
export function versionedFiles(files: ExportedMap, mapVersion: number): { campus: CampusManifest; files: Array<{ name: string; json: unknown }> } {
  const rename = (file: string) => file.replace(/(\.v\d+)?\.json$/, `.v${mapVersion}.json`);
  const campus: CampusManifest = {
    ...files.campus,
    mapVersion,
    buildings: files.campus.buildings.map((b) => ({ ...b, floors: b.floors.map((f) => ({ ...f, file: rename(f.file) })) })),
    ...(files.campus.outdoor ? { outdoor: { file: rename(files.campus.outdoor.file) } } : {}),
  };
  return { campus, files: [...files.floors.map((f) => ({ name: rename(f.file), json: f.floor })), { name: 'campus.json', json: campus }] };
}

export type ImportResult = { ok: true; doc: StudioDoc } | { ok: false; errors: string[] };

/**
 * Reads files into a Studio document: a saved Studio project, or exported floor file(s) with their
 * campus.json (buildings, heights, links, GPS, look). Plan images and calibration are not part of them.
 */
export function importMap(json: unknown | unknown[], campusJson?: unknown): ImportResult {
  const list = Array.isArray(json) ? json : [json];
  if (list.length === 1) {
    const asDoc = StudioDocSchema.safeParse(list[0]);
    if (asDoc.success) return { ok: true, doc: asDoc.data };
  }
  const floors: Floor[] = [];
  for (const item of list) {
    const floor = FloorSchema.safeParse(item);
    if (!floor.success) return { ok: false, errors: floor.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'file'}: ${i.message}`) };
    floors.push(floor.data);
  }
  if (!floors.length) return { ok: false, errors: ['No floor files.'] };
  const campus = campusJson === undefined ? null : CampusManifestSchema.safeParse(campusJson);
  if (campus && !campus.success) return { ok: false, errors: campus.error.issues.slice(0, 8).map((i) => `campus.json ${i.path.join('.')}: ${i.message}`) };
  const m = campus?.data;
  const entryOf = (f: Floor) => m?.buildings.flatMap((b) => b.floors).find((e) => e.id === f.id);
  // Open the lowest building floor first.
  const sorted = [...floors].sort((a, b) => (a.id === OUTDOOR_ID ? 1 : 0) - (b.id === OUTDOOR_ID ? 1 : 0) || (entryOf(a)?.elevationM ?? 0) - (entryOf(b)?.elevationM ?? 0));
  const first = sorted[0];
  const building = m?.buildings.find((b) => b.id === first.buildingId);
  const base = createStudioDoc({
    campusId: first.campusId,
    campusName: m?.name,
    buildingId: first.buildingId,
    buildingName: first.id === OUTDOOR_ID ? 'Outside' : building?.name,
    floorId: first.id,
    floorLabel: first.id === OUTDOOR_ID ? 'Outside' : entryOf(first)?.label,
    elevationM: entryOf(first)?.elevationM,
  });
  let theme;
  try {
    theme = m?.theme ? resolveTheme(m.theme) : undefined;
  } catch {
    theme = undefined; // a broken theme in an old campus.json: start from the default look
  }
  const parked: ParkedFloor[] = sorted.slice(1).map((f) => ({
    floor: f,
    counters: { room: 0, node: 0, edge: 0, wall: 0, landmark: 0, decor: 0, exit: 0 }, // nextId also counts the ids already used
    calibration: null,
    plan: { opacity: 0.5, visible: true },
    floorLabel: f.id === OUTDOOR_ID ? 'Outside' : (entryOf(f)?.label ?? f.id),
    elevationM: entryOf(f)?.elevationM ?? 0,
  }));
  const loaded = new Set(floors.map((f) => f.id));
  const project: Project = {
    buildings: (m?.buildings ?? []).filter((b) => floors.some((f) => f.buildingId === b.id)).map((b) => ({ id: b.id, name: b.name, placement: b.placement })),
    floors: parked,
    connections: (m?.connections ?? []).filter((c) => loaded.has(c.from.floorId) && loaded.has(c.to.floorId)),
    gps: m?.gps?.controlPoints.map((c) => ({ map: c.map, lat: c.lat, lng: c.lng })) ?? [],
    mapVersion: m?.mapVersion ?? 0,
    ...(m ? { extras: { closures: m.closures, events: m.events, tours: m.tours, ...(m.exam ? { exam: m.exam } : {}), ...(m.language ? { language: m.language } : {}), ...(m.exitsSignOff ? { exitsSignOff: m.exitsSignOff } : {}) } } : {}),
    ...(m?.guidance ? { guidance: m.guidance } : {}),
    ...importViewerThemes(m?.viewerThemes),
    ...(m?.viewerInterface ? { viewerInterface: m.viewerInterface } : {}),
  };
  return { ok: true, doc: { ...base, floor: first, ...(theme ? { theme } : {}), project } };
}

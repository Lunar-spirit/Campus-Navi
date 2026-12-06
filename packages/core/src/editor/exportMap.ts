// exportMap.ts — turn the Studio document into the files the viewer loads, and read them back.
import { CampusManifestSchema, FloorSchema, type CampusManifest, type Floor } from '../schema';
import { lintFloor, type LintIssue } from './lint';
import { createStudioDoc, StudioDocSchema, type StudioDoc } from './doc';
import { resolveTheme, themeOverride } from '../theme';

export interface ExportedMap {
  campus: CampusManifest; // campus.json
  floor: Floor; // the floor file
  floorFile: string; // its file name, e.g. "B1-F2.json"
}

export type ExportResult = { ok: true; files: ExportedMap; warnings: LintIssue[] } | { ok: false; errors: string[]; issues: LintIssue[] };

/** Builds campus.json + the floor file. Refused while the linter finds errors or the schema rejects it. */
export function exportMap(doc: StudioDoc, mapVersion = 1): ExportResult {
  const issues = lintFloor(doc.floor, doc.theme);
  const blocking = issues.filter((i) => i.severity === 'error').map((i) => i.message);
  if (doc.floor.rooms.length === 0) blocking.unshift('There are no rooms yet. Draw at least one room (with a door on a path) before sending the map to phones.');
  if (doc.calibration && !doc.calibration.calibrated) blocking.unshift('The plan isn’t calibrated yet, so distances would be wrong. Use Calibrate on a wall you have measured.');
  if (blocking.length) return { ok: false, errors: blocking, issues };

  const floorFile = `${doc.floor.id}.json`;
  const theme = doc.theme ? themeOverride(doc.theme) : {};
  const floor = FloorSchema.safeParse(doc.floor);
  const campus = CampusManifestSchema.safeParse({
    schemaVersion: 1,
    mapVersion,
    campusId: doc.floor.campusId,
    name: doc.campusName,
    buildings: [
      {
        id: doc.floor.buildingId,
        name: doc.buildingName,
        placement: { offset: { x: 0, y: 0 }, rotationDeg: 0 },
        floors: [{ id: doc.floor.id, label: doc.floorLabel, file: floorFile, elevationM: doc.elevationM }],
      },
    ],
    ...(Object.keys(theme).length ? { theme } : {}),
  });
  const schemaErrors = [
    ...(floor.success ? [] : floor.error.issues.map((i) => `Floor: ${i.path.join('.')} — ${i.message}`)),
    ...(campus.success ? [] : campus.error.issues.map((i) => `Campus: ${i.path.join('.')} — ${i.message}`)),
  ];
  if (schemaErrors.length) return { ok: false, errors: schemaErrors, issues };
  return { ok: true, files: { campus: campus.data!, floor: floor.data!, floorFile }, warnings: issues };
}

export type ImportResult = { ok: true; doc: StudioDoc } | { ok: false; errors: string[] };

/**
 * Reads a file into a Studio document: a saved Studio project, or an exported floor
 * (optionally with its campus.json for names). The plan image calibration is not part of a floor file.
 */
export function importMap(json: unknown, campusJson?: unknown): ImportResult {
  const asDoc = StudioDocSchema.safeParse(json);
  if (asDoc.success) return { ok: true, doc: asDoc.data };
  const floor = FloorSchema.safeParse(json);
  if (!floor.success) {
    return { ok: false, errors: floor.error.issues.slice(0, 8).map((i) => `${i.path.join('.') || 'file'}: ${i.message}`) };
  }
  const campus = campusJson === undefined ? null : CampusManifestSchema.safeParse(campusJson);
  if (campus && !campus.success) return { ok: false, errors: campus.error.issues.slice(0, 8).map((i) => `campus.json ${i.path.join('.')}: ${i.message}`) };
  const building = campus?.data?.buildings.find((b) => b.id === floor.data.buildingId);
  const entry = building?.floors.find((f) => f.id === floor.data.id);
  const doc = createStudioDoc({
    campusId: floor.data.campusId,
    campusName: campus?.data?.name,
    buildingId: floor.data.buildingId,
    buildingName: building?.name,
    floorId: floor.data.id,
    floorLabel: entry?.label,
    elevationM: entry?.elevationM,
  });
  let theme;
  try {
    theme = campus?.data?.theme ? resolveTheme(campus.data.theme) : undefined;
  } catch {
    theme = undefined; // a broken theme in an old campus.json: start from the default look
  }
  return { ok: true, doc: { ...doc, floor: floor.data, ...(theme ? { theme } : {}) } };
}

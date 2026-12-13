// publish.ts — the set of files one publish uploads: every floor, the look and the timetables, each
// with the version in its name (they never change once uploaded), and campus.json — the manifest
// phones read first — which points at them and is uploaded last. Rollback re-uploads an older
// version's campus.json; its files are all still there.
import { CampusManifestSchema, type CampusManifest } from '../schema';
import type { ExportedMap } from '../editor/exportMap';
import { versionedFiles } from '../editor/exportMap';
import { TimetableSchema, type Timetable } from './timetable';

export interface PublishFile {
  name: string; // "B1-F2.v7.json" / "campus.json"
  json: unknown;
  immutable: boolean; // false only for campus.json (always re-checked by phones)
}

export interface PublishInput {
  exported: ExportedMap; // exportMap(doc).files (the linter has passed)
  version: number; // the next version number for this campus
  campusId: string; // the campus being published to (overrides the document's own id)
  timetable?: Timetable | null;
  features?: { examLookup?: boolean; reports?: boolean };
}

export function buildPublication(input: PublishInput): { manifest: CampusManifest; files: PublishFile[] } {
  const { version, campusId } = input;
  if (!Number.isInteger(version) || version < 1) throw new Error('The version must be 1 or more');
  const exported: ExportedMap = {
    ...input.exported,
    campus: { ...input.exported.campus, campusId },
    floors: input.exported.floors.map((f) => ({ ...f, floor: { ...f.floor, campusId, qrRecords: f.floor.qrRecords.map((q) => ({ ...q, campusId })) } })),
  };
  const { campus, files } = versionedFiles(exported, version);
  const { theme, ...rest } = campus;
  const extra: PublishFile[] = [];
  const manifest: CampusManifest = { ...rest };
  if (theme && Object.keys(theme).length) {
    manifest.themeFile = `theme.v${version}.json`;
    extra.push({ name: manifest.themeFile, json: theme, immutable: true });
  }
  if (input.timetable && input.timetable.sections.length) {
    manifest.timetableFile = `timetable.v${version}.json`;
    extra.push({ name: manifest.timetableFile, json: TimetableSchema.parse({ ...input.timetable, campusId }), immutable: true });
  }
  manifest.features = { examLookup: !!input.features?.examLookup, reports: !!input.features?.reports };
  const checked = CampusManifestSchema.parse(manifest);
  const floorFiles = files.filter((f) => f.name !== 'campus.json').map((f) => ({ ...f, immutable: true }));
  return { manifest: checked, files: [...floorFiles, ...extra, { name: 'campus.json', json: checked, immutable: false }] };
}

/** Every file a published manifest needs (floor, outdoor, theme and timetable files). */
export function manifestFiles(m: CampusManifest): string[] {
  return [
    ...m.buildings.flatMap((b) => b.floors.map((f) => f.file)),
    ...(m.outdoor ? [m.outdoor.file] : []),
    ...(m.themeFile ? [m.themeFile] : []),
    ...(m.timetableFile ? [m.timetableFile] : []),
  ];
}

/** Where a campus's published files are in the public storage bucket. */
export const publishedPath = (campusId: string, file: string) => `${campusId}/${file}`;
/** Public URL of the folder phones read (VITE_MAPS_URL can name it directly). */
export const publishedBaseUrl = (supabaseUrl: string, campusId: string) => `${supabaseUrl.replace(/\/+$/, '')}/storage/v1/object/public/published/${campusId}/`;

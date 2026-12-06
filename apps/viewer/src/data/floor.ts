// floor.ts — the map the viewer shows. At startup it loads the published map (public/maps/campus.json
// and its floor file, e.g. exported from the Studio); if there is none, the built-in sample is used.
// Everything is checked with the Zod schemas first.
import {
  CampusManifestSchema,
  FloorSchema,
  buildGraph,
  resolveTheme,
  type CampusManifest,
  type Floor,
  type Graph,
  type Room,
  type Theme,
} from '@campus-nav/core';
import sampleCampusJson from '@campus-nav/core/samples/sample-campus.json';
import sampleFloorJson from '@campus-nav/core/samples/sample-floor.json';

export let campus: CampusManifest;
export let floor: Floor;
export let theme: Theme; // default theme + this campus's override
export let graph: Graph;
/** Rooms people can pick (hidden rooms are left out). */
export let pickableRooms: Room[];
export let mapSource: 'published' | 'sample' = 'sample';

const themeListeners = new Set<() => void>();

function use(c: CampusManifest, f: Floor): void {
  campus = c;
  floor = f;
  theme = resolveTheme(c.theme);
  themeListeners.forEach((l) => l());
  graph = buildGraph(f);
  pickableRooms = f.rooms.filter((r) => !r.hidden);
}

use(CampusManifestSchema.parse(sampleCampusJson), FloorSchema.parse(sampleFloorJson));

/** Restyles the viewer while it runs (the Design Studio preview). */
export function setTheme(next: Theme): void {
  if (next === theme) return;
  theme = next;
  themeListeners.forEach((l) => l());
}

export function subscribeTheme(listener: () => void): () => void {
  themeListeners.add(listener);
  return () => themeListeners.delete(listener);
}

/** Shows a map handed over by the Design Studio preview (checked with the schemas first). */
export function showMap(campusJson: unknown, floorJson: unknown): void {
  use(CampusManifestSchema.parse(campusJson), FloorSchema.parse(floorJson));
}

const USE_SAMPLE_KEY = 'campus-nav:use-sample'; // set by tests to ignore published maps

/** Loads public/maps/campus.json + its first floor. Keeps the sample if missing or invalid. */
export async function loadPublishedMap(): Promise<'published' | 'sample'> {
  try {
    if (localStorage.getItem(USE_SAMPLE_KEY) === '1') return 'sample';
  } catch {
    /* storage blocked */
  }
  const base = import.meta.env.BASE_URL;
  try {
    const res = await fetch(`${base}maps/campus.json`, { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) {
      await loadPublishedTheme(base);
      return 'sample';
    }
    const c = CampusManifestSchema.parse(await res.json());
    const entry = c.buildings[0]?.floors[0];
    if (!entry) return 'sample';
    const floorRes = await fetch(`${base}maps/${encodeURIComponent(entry.file)}`, { cache: 'no-cache' });
    if (!floorRes.ok) return 'sample';
    const f = FloorSchema.parse(await floorRes.json());
    use(c, f);
    mapSource = 'published';
    return 'published';
  } catch (e) {
    console.warn('Published map could not be loaded; using the sample map.', e);
    return 'sample';
  }
}

/** How a room is shown in lists: "214 · Physics Lab", or just "201". */
export function roomTitle(room: Room): string {
  return room.name ? `${room.label} · ${room.name}` : room.label;
}

/**
 * No published map yet, but a look sent from the Design Studio (maps/theme.json): show the sample
 * floor in that look.
 */
async function loadPublishedTheme(base: string): Promise<void> {
  try {
    const res = await fetch(`${base}maps/theme.json`, { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return;
    setTheme(resolveTheme(await res.json()));
  } catch (e) {
    console.warn('Published theme could not be loaded; using the sample look.', e);
  }
}

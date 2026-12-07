// floor.ts — the campus the viewer shows: every building's floors and the outdoor layer, placed in
// campus meters (see core campus.ts). At startup it loads the published map (public/maps/campus.json
// and the floor files it lists, e.g. exported from the Studio); if there is none, the built-in sample.
// Everything is checked with the Zod schemas first.
//
// Offline: map files are kept in the browser's Cache Storage. A visit opens the copy saved last time
// straight away (fast QR links on weak signal, works in airplane mode) and checks for a newer map in
// the background; a newer one is downloaded completely before "New map available" is offered.
import { mapsBase } from './mapsBase';
import {
  CampusManifestSchema,
  FloorSchema,
  TimetableSchema,
  manifestFiles,
  type Timetable,
  buildCampus,
  floorName,
  resolveTheme,
  type Campus,
  type CampusManifest,
  type Floor,
  type Room,
  type Theme,
} from '@campus-nav/core';
import { sampleFloors, sampleManifest } from '@campus-nav/core/sample';
import sampleTimetableJson from '@campus-nav/core/samples/sample-timetable.json';

export let campus: Campus;
export let theme: Theme; // default theme + this campus's override
/** Rooms people can pick on every floor (hidden rooms are left out). */
export let pickableRooms: Room[];
/** Room id → the floor it's on. */
export let roomFloor: Map<string, string>;
export let mapSource: 'published' | 'sample' = 'sample';
/** Section timetables published with this map (the sample campus has a demo one). */
export let timetable: Timetable | null = null;
/** Student features the campus turned on (published with the map). */
export let features = { examLookup: false, reports: false };

const themeListeners = new Set<() => void>();

/** Published extras that are not floors: the look and the timetables (their own versioned files). */
interface Extras {
  theme?: unknown;
  timetable?: Timetable | null;
}

function use(manifest: CampusManifest, floors: Map<string, Floor>, extras: Extras = {}): void {
  campus = buildCampus(manifest, floors);
  theme = resolveTheme(extras.theme ?? manifest.theme);
  timetable = extras.timetable ?? null;
  features = { examLookup: !!manifest.features?.examLookup, reports: !!manifest.features?.reports };
  themeListeners.forEach((l) => l());
  pickableRooms = [];
  roomFloor = new Map();
  for (const id of campus.order) {
    for (const r of campus.floors.get(id)!.rooms) {
      roomFloor.set(r.id, id);
      if (!r.hidden) pickableRooms.push(r);
    }
  }
}

const sampleExtras: Extras = { timetable: TimetableSchema.parse(sampleTimetableJson) };
use(sampleManifest, sampleFloors, sampleExtras);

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
export function showMap(campusJson: unknown, floorJson: unknown | unknown[]): void {
  const floors = (Array.isArray(floorJson) ? floorJson : [floorJson]).map((f) => FloorSchema.parse(f));
  use(CampusManifestSchema.parse(campusJson), new Map(floors.map((f) => [f.id, f])));
}

/** How a room is shown in lists: "214 · Physics Lab", or just "201". */
export function roomTitle(room: Room): string {
  return room.name ? `${room.label} · ${room.name}` : room.label;
}

// ─────────────────────────────────────────────────────────────
// Loading, caching and updating published maps
// ─────────────────────────────────────────────────────────────

const USE_SAMPLE_KEY = 'campus-nav:use-sample'; // set by tests to ignore published maps
export const MAP_CACHE = 'campus-nav-maps';
const base = import.meta.env.BASE_URL;
export const MAPS_BASE = mapsBase(import.meta.env.VITE_MAPS_URL, base, { url: import.meta.env.VITE_SUPABASE_URL, campusId: import.meta.env.VITE_CAMPUS_ID }); // see mapsBase.ts
const mapUrl = (file: string) => new URL(`${MAPS_BASE}${encodeURIComponent(file)}`, location.href).href;
/** Development reads the newest files first (the Studio publishes into public/maps while you work). */
const CACHE_FIRST = !import.meta.env.DEV;

interface Loaded {
  manifest: CampusManifest;
  floors: Map<string, Floor>;
  extras: Extras;
  responses: Map<string, Response>; // file → a copy to keep in the cache
}

/** Reads a manifest and all its floors with `get` (network or cache). Throws if anything is missing or invalid. */
async function loadAll(get: (file: string) => Promise<Response | undefined>): Promise<Loaded> {
  const res = await get('campus.json');
  if (!res?.ok || !(res.headers.get('content-type') ?? '').includes('json')) throw new Error('no campus.json');
  const responses = new Map<string, Response>([['campus.json', res.clone()]]);
  const manifest = CampusManifestSchema.parse(await res.json());
  const floors = new Map<string, Floor>();
  const extras: Extras = {};
  await Promise.all(
    manifestFiles(manifest).map(async (file) => {
      const r = await get(file);
      if (!r?.ok) throw new Error(`missing ${file}`);
      responses.set(file, r.clone());
      const json: unknown = await r.json();
      if (file === manifest.themeFile) extras.theme = json;
      else if (file === manifest.timetableFile) extras.timetable = TimetableSchema.parse(json);
      else {
        const f = FloorSchema.parse(json);
        floors.set(f.id, f);
      }
    }),
  );
  if (!floors.size) throw new Error('no floors');
  return { manifest, floors, extras, responses };
}

/**
 * campus.json must never come from a cache between here and the map files (a CDN in front of the
 * storage bucket may keep it a while): it gets a throwaway query. Versioned files never change.
 */
const fromNetwork = (file: string) => fetch(file === 'campus.json' ? `${mapUrl(file)}?t=${Date.now()}` : mapUrl(file), { cache: 'no-cache' });

async function openCache(): Promise<Cache | null> {
  try {
    return 'caches' in window ? await caches.open(MAP_CACHE) : null;
  } catch {
    return null; // private mode / storage blocked
  }
}

/** Saves a complete map in the cache (campus.json last, so a half-saved map is never used) and drops old files. */
async function saveToCache(loaded: Loaded): Promise<void> {
  const cache = await openCache();
  if (!cache) return;
  const keep = new Set<string>();
  for (const [file, res] of loaded.responses) {
    if (file === 'campus.json') continue;
    await cache.put(mapUrl(file), res.clone());
    keep.add(mapUrl(file));
  }
  await cache.put(mapUrl('campus.json'), loaded.responses.get('campus.json')!.clone());
  keep.add(mapUrl('campus.json'));
  for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
}

async function fromCache(): Promise<Loaded | null> {
  const cache = await openCache();
  if (!cache) return null;
  try {
    return await loadAll(async (file) => (await cache.match(mapUrl(file))) ?? undefined);
  } catch {
    return null;
  }
}

// --- Status for the badge and the banner ---
export interface MapStatus {
  offlineReady: boolean; // the app and this map open without a connection
  updateVersion: number | null; // a newer map is downloaded and ready
}
let status: MapStatus = { offlineReady: false, updateVersion: null };
let appCached = false; // the service worker has the app itself
let mapCached = false; // the map files are in the cache (or the map is built in)
const statusListeners = new Set<() => void>();
function setStatus(patch: Partial<MapStatus>): void {
  status = { ...status, ...patch };
  statusListeners.forEach((l) => l());
}
export const getMapStatus = (): MapStatus => status;
export function subscribeMapStatus(l: () => void): () => void {
  statusListeners.add(l);
  return () => statusListeners.delete(l);
}
const refreshOffline = () => setStatus({ offlineReady: appCached && mapCached });
/** The service worker has saved the app (called from main.tsx). */
export function markAppCached(): void {
  appCached = true;
  refreshOffline();
}

/** Loads the map: the saved copy first (fast, offline), else the network, else theme.json + the sample. */
export async function loadPublishedMap(): Promise<'published' | 'sample'> {
  try {
    if (localStorage.getItem(USE_SAMPLE_KEY) === '1') {
      mapCached = true; // the sample is part of the app
      refreshOffline();
      return 'sample';
    }
  } catch {
    /* storage blocked */
  }
  const cached = CACHE_FIRST ? await fromCache() : null;
  if (cached) {
    use(cached.manifest, cached.floors, cached.extras);
    mapSource = 'published';
    mapCached = true;
    refreshOffline();
    void checkForUpdate(cached.manifest.mapVersion);
    return 'published';
  }
  try {
    const loaded = await loadAll(fromNetwork);
    use(loaded.manifest, loaded.floors, loaded.extras);
    mapSource = 'published';
    void saveToCache(loaded).then(() => {
      mapCached = true;
      refreshOffline();
    });
    return 'published';
  } catch (e) {
    const offlineCopy = await fromCache(); // network down in development: the saved copy still works
    if (offlineCopy) {
      use(offlineCopy.manifest, offlineCopy.floors, offlineCopy.extras);
      mapSource = 'published';
      mapCached = true;
      refreshOffline();
      return 'published';
    }
    if (!(e instanceof Error && e.message === 'no campus.json')) console.warn('Published map could not be loaded; using the sample map.', e);
    await loadPublishedTheme();
    mapCached = true; // the sample is part of the app
    refreshOffline();
    return 'sample';
  }
}

/** Looks for a newer map; downloads all of it, then offers it ("New map available"). */
export async function checkForUpdate(currentVersion = campus.manifest.mapVersion): Promise<void> {
  try {
    const head = await fromNetwork('campus.json');
    if (!head.ok) return;
    const m = CampusManifestSchema.parse(await head.clone().json());
    if (m.mapVersion === currentVersion) return;
    const loaded = await loadAll(async (file) => (file === 'campus.json' ? head : fromNetwork(file)));
    await saveToCache(loaded);
    setStatus({ updateVersion: m.mapVersion });
  } catch {
    /* offline or a half-published map: try again next visit */
  }
}

/**
 * No published map yet, but a look sent from the Design Studio (maps/theme.json): show the sample
 * campus in that look.
 */
async function loadPublishedTheme(): Promise<void> {
  try {
    const res = await fetch(mapUrl('theme.json'), { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return;
    setTheme(resolveTheme(await res.json()));
  } catch (e) {
    console.warn('Published theme could not be loaded; using the sample look.', e);
  }
}

/** Where a room is ("Science Block, Floor 2"), or '' on a one-floor campus. */
export function roomPlace(room: Room): string {
  if (campus.order.length < 2) return '';
  const floorId = roomFloor.get(room.id);
  return floorId ? floorName(campus, floorId) : '';
}

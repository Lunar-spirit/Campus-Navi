// floor.ts — the campus the viewer shows: every building's floors and the outdoor layer, placed in
// campus meters (see core campus.ts). At startup it loads the published map (public/maps/campus.json
// and the floor files it lists, e.g. published from the Studio); with no campus configured, the sample.
// Everything is checked with the Zod schemas first.
//
// Offline: map files are kept in the browser's Cache Storage. A visit asks the network for campus.json
// first (a new publish shows at once); offline or on a very weak signal the copy saved last time opens
// instead, and a newer map is downloaded completely before "New map available" is offered. With a
// campus configured (VITE_CAMPUS_ID / VITE_MAPS_URL) the sample is never shown in its place.
import { LINK_CAMPUS } from './campusLink';
import { mapsBase, mapsConfigured } from './mapsBase';
import {
  CampusManifestSchema,
  FloorSchema,
  TimetableSchema,
  manifestFiles,
  type Timetable,
  buildCampus,
  decorPlaces,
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
/** Section timetables published with this map (the sample campus has a demo one). */
export let timetable: Timetable | null = null;
/** Student features the campus turned on (published with the map). */
export let features = { examLookup: false, reports: false };

let placeIds = new Set<string>(); // searchable decoration blocks (not rooms)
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
  placeIds = new Set();
  for (const id of campus.order) {
    for (const r of campus.floors.get(id)!.rooms) {
      roomFloor.set(r.id, id);
      if (!r.hidden) pickableRooms.push(r);
    }
    // Decoration with "Show in search": a place to walk to, without being a room on the map.
    for (const p of decorPlaces(campus.floors.get(id)!, theme)) {
      placeIds.add(p.id);
      roomFloor.set(p.id, id);
      pickableRooms.push(p);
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

/** What to call a room in a short sentence: its number, or the name of a searchable landmark. */
export function shortTitle(room: Room): string {
  return placeIds.has(room.id) ? room.name! : room.label;
}

/** How a room is shown in lists: "214 · Physics Lab", or just "201". Landmarks have no number: "Main Lawn". */
export function roomTitle(room: Room): string {
  if (placeIds.has(room.id)) return room.name!;
  return room.name ? `${room.label} · ${room.name}` : room.label;
}

// ─────────────────────────────────────────────────────────────
// Loading, caching and updating published maps
// ─────────────────────────────────────────────────────────────

const USE_SAMPLE_KEY = 'campus-nav:use-sample'; // set by tests to ignore published maps
export const MAP_CACHE = 'campus-nav-maps';
const base = import.meta.env.BASE_URL;
const env = import.meta.env;
export const MAPS_BASE = mapsBase(env.VITE_MAPS_URL, base, { url: env.VITE_SUPABASE_URL, campusId: env.VITE_CAMPUS_ID }, LINK_CAMPUS); // see mapsBase.ts
/** A campus is named in the link, or was set at build time (VITE_MAPS_URL, or VITE_SUPABASE_URL + VITE_CAMPUS_ID). */
export const MAP_CONFIGURED = !!LINK_CAMPUS || mapsConfigured(env.VITE_MAPS_URL, { url: env.VITE_SUPABASE_URL, campusId: env.VITE_CAMPUS_ID });
const mapUrl = (file: string) => new URL(`${MAPS_BASE}${encodeURIComponent(file)}`, location.href).href;
/** The manifest phones read first. */
export const MANIFEST_URL = mapUrl('campus.json');
/**
 * campus.json is network first: a visit shows the newest published map. Only when the network is
 * off or this slow does the copy saved last time open instead; the newer map is then offered as
 * "New map available" once all of it has arrived.
 */
const MANIFEST_WAIT_MS = 1500;

/**
 * Where the map on screen came from: the published files (fresh from the network), the copy saved
 * on this phone (offline / very slow network), the sample built into the app (no campus configured),
 * or nothing: a campus is configured but its map can't be loaded and was never saved here.
 */
export type MapSource = 'published' | 'cache' | 'sample' | 'missing';
export let mapSource: MapSource = 'sample';
/** Why the published map didn't come from the network (shown on /dev/info), or null. */
export let mapProblem: string | null = null;

interface Loaded {
  manifest: CampusManifest;
  floors: Map<string, Floor>;
  extras: Extras;
  responses: Map<string, Response>; // file → a copy to keep in the cache
}

/** Reads a manifest and all its floors with `get` (network or cache). Throws if anything is missing or invalid. */
async function loadAll(get: (file: string) => Promise<Response | undefined>): Promise<Loaded> {
  const res = await get('campus.json');
  if (!res) throw new Error('campus.json is not saved');
  if (!res.ok) throw new Error(`campus.json: HTTP ${res.status}${res.status === 400 || res.status === 404 ? ' (nothing is published at this address)' : ''}`);
  if (!(res.headers.get('content-type') ?? '').includes('json')) throw new Error('campus.json is not JSON (nothing is published at this address)');
  const responses = new Map<string, Response>([['campus.json', res.clone()]]);
  const manifest = CampusManifestSchema.parse(await res.json());
  if (LINK_CAMPUS && manifest.campusId !== LINK_CAMPUS) throw new Error(`the map here is for “${manifest.campusId}”, not “${LINK_CAMPUS}”`);
  const floors = new Map<string, Floor>();
  const extras: Extras = {};
  await Promise.all(
    manifestFiles(manifest).map(async (file) => {
      const r = await get(file);
      if (!r?.ok) throw new Error(`missing ${file}`);
      responses.set(file, r.clone());
      const json: unknown = await r.json();
      if (file === manifest.themeFile) extras.theme = json;
      else if (file === manifest.timetableFile) {
        // Only files with this name are checked against the student-data switch on the server.
        if (/^timetable\./.test(file)) extras.timetable = TimetableSchema.parse(json);
      }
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
 * campus.json must never come from a cache between here and the storage bucket (the browser's or a
 * CDN's): no-store plus a throwaway query. Versioned files never change, so any copy will do.
 */
const fromNetwork = (file: string) =>
  file === 'campus.json' ? fetch(`${mapUrl(file)}?t=${Date.now()}`, { cache: 'no-store' }) : fetch(mapUrl(file), { cache: 'no-cache' });

async function openCache(): Promise<Cache | null> {
  try {
    return 'caches' in window ? await caches.open(MAP_CACHE) : null;
  } catch {
    return null; // private mode / storage blocked
  }
}

/** The newest map: campus.json from the network; versioned files from the saved copy when they are there. */
async function fromNetworkFresh(): Promise<Loaded> {
  const cache = await openCache();
  return loadAll(async (file) => (file !== 'campus.json' && (await cache?.match(mapUrl(file)))) || fromNetwork(file));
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
  // Only this campus's old files: the maps of other colleges stay saved.
  const folder = new URL(MAPS_BASE, location.href).href;
  for (const req of await cache.keys()) if (req.url.startsWith(folder) && !keep.has(req.url)) await cache.delete(req);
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

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const late = (ms: number) => new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), ms));

function showLoaded(loaded: Loaded, source: 'published' | 'cache'): void {
  use(loaded.manifest, loaded.floors, loaded.extras);
  mapSource = source;
  mapCached = source === 'cache';
  refreshOffline();
  if (source === 'published')
    void saveToCache(loaded).then(() => {
      mapCached = true;
      refreshOffline();
    });
}

/**
 * Loads the map: campus.json from the network first (the newest published map), the copy saved on
 * this phone when the network is off or very slow, and the built-in sample only when no campus is
 * configured. With a campus configured and nothing to show, the source is 'missing' (the app says so).
 */
export async function loadPublishedMap(): Promise<MapSource> {
  try {
    if (localStorage.getItem(USE_SAMPLE_KEY) === '1') {
      mapCached = true; // the sample is part of the app
      refreshOffline();
      return (mapSource = 'sample');
    }
  } catch {
    /* storage blocked */
  }
  const network = fromNetworkFresh();
  const settled = network.then(
    (loaded) => ({ loaded }),
    (error: unknown) => ({ error }),
  );
  const cachedCopy = fromCache();
  const first = await Promise.race([settled, late(MANIFEST_WAIT_MS)]);
  if (first !== 'late' && 'loaded' in first) {
    showLoaded(first.loaded, 'published');
    return mapSource;
  }
  const cached = await cachedCopy;
  if (cached) {
    // Offline, or a very weak signal: the saved copy now; a newer map is offered once it has arrived.
    showLoaded(cached, 'cache');
    void settled.then(async (r) => {
      if ('loaded' in r) await offerUpdate(r.loaded, cached.manifest.mapVersion);
      else mapProblem = errorText(r.error);
    });
    return mapSource;
  }
  const result = await settled;
  if ('loaded' in result) {
    showLoaded(result.loaded, 'published');
    return mapSource;
  }
  mapProblem = errorText(result.error);
  console.warn(`The published map could not be loaded from ${MANIFEST_URL}: ${mapProblem}`);
  // A configured campus never shows the sample as if it were its map (development keeps it, for the checks).
  if (LINK_CAMPUS || (MAP_CONFIGURED && !import.meta.env.DEV)) return (mapSource = 'missing');
  await loadPublishedTheme();
  mapCached = true; // the sample is part of the app
  refreshOffline();
  return (mapSource = 'sample');
}

/** A complete newer map has arrived: saved, then offered ("New map available"). */
async function offerUpdate(loaded: Loaded, currentVersion: number): Promise<void> {
  if (loaded.manifest.mapVersion === currentVersion) return;
  await saveToCache(loaded);
  setStatus({ updateVersion: loaded.manifest.mapVersion });
}

/** Looks for a newer map; downloads all of it, then offers it ("New map available"). */
export async function checkForUpdate(currentVersion = campus.manifest.mapVersion): Promise<void> {
  try {
    await offerUpdate(await fromNetworkFresh(), currentVersion);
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

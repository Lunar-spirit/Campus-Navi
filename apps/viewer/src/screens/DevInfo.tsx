// DevInfo.tsx — /dev/info: what this build of the app loads and from where, for "why does my phone
// still show the old map?". Build-time settings, the exact manifest URL and what is there right now,
// the map on screen and its source, the copy saved on the phone, the app build the service worker
// serves, and "Clear cache and reload".
import { useEffect, useState } from 'react';
import { CampusManifestSchema } from '@campus-nav/core';
import { LINK_CAMPUS } from '../data/campusLink';
import { MANIFEST_URL, MAPS_BASE, MAP_CACHE, MAP_CONFIGURED, campus, mapProblem, mapSource, type MapSource } from '../data/floor';
import { navigate } from '../router';
import { primaryButton, secondaryButton } from '../components/Sheet';

const env = import.meta.env;
const SOURCE: Record<MapSource, string> = {
  published: MAPS_BASE.includes('/storage/v1/object/public/published/') ? 'Supabase published bucket (fresh from the network)' : 'published map files (fresh from the network)',
  cache: 'offline cache (the copy saved on this phone)',
  sample: 'bundled sample (no campus configured)',
  missing: 'nothing: the campus map could not be loaded',
};
const USE_SAMPLE_KEY = 'campus-nav:use-sample';
const NOTHING = ' — nothing is published for this campus id. Publish from the Studio (Online tab) to this exact campus id, or fix VITE_CAMPUS_ID and redeploy.';

interface Live {
  text: string;
  ok: boolean;
}

/** What is at the manifest URL right now (bypassing every cache). */
async function checkManifest(): Promise<Live> {
  try {
    const res = await fetch(`${MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
    const isJson = (res.headers.get('content-type') ?? '').includes('json');
    if (!res.ok || !isJson) {
      const nothing = res.status === 400 || res.status === 404 || !isJson;
      return { ok: false, text: `HTTP ${res.status}${isJson || !res.ok ? '' : ' (not JSON)'}${nothing ? NOTHING : ''}` };
    }
    const m = CampusManifestSchema.safeParse(await res.json());
    return m.success
      ? { ok: true, text: `HTTP 200 · map version ${m.data.mapVersion} · campus “${m.data.name}” (${m.data.campusId})` }
      : { ok: false, text: 'HTTP 200 but not a valid campus.json' };
  } catch (e) {
    return { ok: false, text: `Could not reach it: ${e instanceof Error ? e.message : String(e)}` };
  }
}

async function savedVersion(): Promise<string> {
  try {
    if (!('caches' in window)) return 'no cache storage in this browser';
    const res = await (await caches.open(MAP_CACHE)).match(MANIFEST_URL);
    if (!res) return 'nothing saved';
    return `map version ${(await res.json()).mapVersion}`;
  } catch {
    return 'unreadable';
  }
}

async function workerState(): Promise<string> {
  if (!('serviceWorker' in navigator)) return 'not supported in this browser';
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) return import.meta.env.DEV ? 'none (development server)' : 'none registered';
  const parts = [
    reg.active ? `active (${new URL(reg.active.scriptURL).pathname})` : 'not active yet',
    navigator.serviceWorker.controller ? 'controls this page' : 'not controlling this page',
    reg.waiting ? 'a newer app version is waiting' : '',
    reg.installing ? 'a newer app version is installing' : '',
  ];
  const names = 'caches' in window ? (await caches.keys()).filter((k) => k !== MAP_CACHE) : [];
  if (names.length) parts.push(`app caches: ${names.join(', ')}`);
  return parts.filter(Boolean).join(' · ');
}

/** Deletes every cache (app + maps), unregisters the service worker and reloads from the network. */
async function clearAndReload(): Promise<void> {
  try {
    localStorage.removeItem(USE_SAMPLE_KEY);
  } catch {
    /* storage blocked */
  }
  if ('caches' in window) for (const k of await caches.keys()) await caches.delete(k);
  if ('serviceWorker' in navigator) for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  location.reload();
}

function Row({ label, value, testId, bad }: { label: string; value: string; testId?: string; bad?: boolean }) {
  return (
    <div className="border-b border-[var(--ui-border)] py-2">
      <dt className="text-sm text-[var(--ui-muted)]">{label}</dt>
      <dd data-testid={testId} className={`select-all break-all font-medium ${bad ? 'text-[var(--ui-warning-text)] bg-[var(--ui-warning)] px-1 rounded' : ''}`}>
        {value}
      </dd>
    </div>
  );
}

export default function DevInfo() {
  const [live, setLive] = useState<Live | null>(null);
  const [saved, setSaved] = useState('…');
  const [worker, setWorker] = useState('…');
  const [clearing, setClearing] = useState(false);
  let sampleFlag = false;
  try {
    sampleFlag = localStorage.getItem(USE_SAMPLE_KEY) === '1';
  } catch {
    /* storage blocked */
  }

  useEffect(() => {
    void checkManifest().then(setLive);
    void savedVersion().then(setSaved);
    void workerState().then(setWorker);
  }, []);

  const shown = mapSource === 'missing' ? 'none' : `version ${campus.manifest.mapVersion} · “${campus.manifest.name}” (${campus.manifest.campusId})`;
  return (
    <main className="min-h-dvh overflow-y-auto bg-[var(--ui-sheet)] px-4 pb-8 pt-4 text-[var(--ui-text)]">
      <h1 className="text-xl font-bold">App info</h1>
      <p className="mt-1 text-sm text-[var(--ui-muted)]">What this app loads and from where.</p>
      <dl className="mt-3">
        <Row label="VITE_SUPABASE_URL set at build time" value={env.VITE_SUPABASE_URL?.trim() ? `yes (${new URL(env.VITE_SUPABASE_URL).host})` : 'no'} testId="info-supabase" bad={!env.VITE_SUPABASE_URL?.trim()} />
        <Row label="VITE_CAMPUS_ID set at build time" value={env.VITE_CAMPUS_ID?.trim() ? `yes: ${env.VITE_CAMPUS_ID.trim()}` : 'no'} testId="info-campus" bad={!env.VITE_CAMPUS_ID?.trim()} />
        <Row label="Campus named in the link" value={LINK_CAMPUS ?? 'none (the campus set at build time)'} testId="info-link-campus" />
        {env.VITE_MAPS_URL?.trim() && <Row label="VITE_MAPS_URL (used instead of Supabase)" value={env.VITE_MAPS_URL.trim()} />}
        <Row label="Manifest URL it loads" value={MANIFEST_URL} testId="info-manifest-url" />
        <Row label="At that URL right now" value={live?.text ?? 'checking…'} testId="info-live" bad={!!live && !live.ok} />
        <Row label="Map on screen" value={shown} testId="info-version" bad={mapSource === 'missing'} />
        <Row label="Came from" value={SOURCE[mapSource]} testId="info-source" bad={mapSource === 'missing' || (MAP_CONFIGURED && mapSource === 'sample')} />
        {mapProblem && <Row label="Why the network copy wasn’t used" value={mapProblem} testId="info-problem" bad />}
        <Row label="Saved on this phone (offline copy)" value={saved} testId="info-saved" />
        <Row label="App build (served by the service worker)" value={__APP_BUILD__} testId="info-build" />
        <Row label="Service worker" value={worker} testId="info-worker" />
        {sampleFlag && <Row label="Test setting" value="campus-nav:use-sample is on: this phone always shows the sample (cleared below)" bad />}
      </dl>
      <div className="mt-4 grid gap-2">
        <button
          type="button"
          className={primaryButton}
          disabled={clearing}
          onClick={() => {
            setClearing(true);
            void clearAndReload();
          }}
        >
          {clearing ? 'Clearing…' : 'Clear cache and reload'}
        </button>
        <button type="button" className={secondaryButton} onClick={() => navigate({ name: 'home', from: null })}>
          Back to the map
        </button>
      </div>
    </main>
  );
}

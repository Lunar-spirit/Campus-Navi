// DevInfo.tsx — /dev/info: what this build of the app loads and from where, for "why does my phone
// still show the old map?". Build-time settings, the exact manifest URL and what is there right now,
// the map on screen and its source, the copy saved on the phone, the app build the service worker
// serves, the guidance modes (AR / Camera guide) in effect on each floor, and "Clear cache and reload".
import { useEffect, useState, useSyncExternalStore } from 'react';
import { CampusManifestSchema, followPhonePair, guidanceTable, DENSITIES, EFFECTS, INTERFACE_ELEMENTS, LAYOUTS, offeredThemeIds, viewerThemeName } from '@campus-nav/core';
import { getDisplayRules, getPickedTheme, getShownDisplay, phoneDark, phoneMoreContrast, phoneReducesMotion, savedThemeChoice, subscribeViewerTheme } from '../data/viewerTheme';
import { getDisplay, subscribeDisplay } from '../data/display';
import { campusInterface, useInterface } from '../data/viewerInterface';
import { useTheme } from '../theme/useTheme';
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
      <dd data-testid={testId} className={`select-all [overflow-wrap:anywhere] font-medium ${bad ? 'text-[var(--ui-warning-text)] bg-[var(--ui-warning)] px-1 rounded' : ''}`}>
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
      <Guidance />
      <DisplayInEffect />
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

const FROM = { floor: 'set on the floor', building: 'from the building', campus: 'from the campus', none: 'not in this map (off)' } as const;

/** AR and Camera guide in effect on each floor of the map on screen, and which level decided it. */
function Guidance() {
  if (mapSource === 'missing') return null;
  const rows = guidanceTable(campus.manifest);
  const name = (floorId: string) => {
    for (const b of campus.manifest.buildings) for (const f of b.floors) if (f.id === floorId) return `${b.name} · ${f.label}`;
    return 'Outdoors';
  };
  const cell = (r: { on: boolean; source: keyof typeof FROM }) => (
    <td className="py-1 pr-2 align-top">
      <span className={r.on ? 'font-semibold text-[var(--ui-primary)]' : 'text-[var(--ui-muted)]'}>{r.on ? 'On' : 'Off'}</span>
      <span className="block text-xs text-[var(--ui-muted)]">{FROM[r.source]}</span>
    </td>
  );
  return (
    <section className="mt-4" data-testid="info-guidance">
      <h2 className="font-bold">Guidance modes in effect</h2>
      <p className="text-sm text-[var(--ui-muted)]">{campus.manifest.guidance ? 'Set in the Studio (Campus tab), sent with Publish.' : 'This map has no guidance settings: AR and the Camera guide are off everywhere.'}</p>
      <table className="mt-2 w-full text-left text-sm">
        <thead>
          <tr className="text-[var(--ui-muted)]">
            <th className="py-1 pr-2 font-semibold">Floor</th>
            <th className="py-1 pr-2 font-semibold">AR</th>
            <th className="py-1 pr-2 font-semibold">Camera guide</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.floorId} className="border-t border-[var(--ui-border)]" data-testid={`info-guidance-${r.floorId}`} data-ar={r.ar.on} data-camera={r.camera.on}>
              <td className="py-1 pr-2 align-top">{name(r.floorId)}</td>
              {cell(r.ar)}
              {cell(r.camera)}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

const WHY = {
  'old-map': 'this map has no display options (published before they existed): only the campus look',
  saved: 'picked on this phone',
  default: 'the campus default',
  'phone-contrast': 'the phone asks for more contrast',
  'phone-scheme': 'the phone’s light/dark setting (the campus’s pair)',
} as const;

/** The viewer display options in effect: what the campus published, what this phone chose and what applies. */
function DisplayInEffect() {
  useSyncExternalStore(subscribeViewerTheme, getShownDisplay);
  const saved = useSyncExternalStore(subscribeDisplay, getDisplay);
  const look = useTheme();
  const face = useInterface();
  if (mapSource === 'missing') return null;
  const settings = campus.manifest.viewerThemes;
  const rules = getDisplayRules();
  const picked = getPickedTheme();
  const shown = getShownDisplay();
  const name = (id: string) => viewerThemeName(id, settings?.custom);
  const onOff = (on: boolean) => (on ? 'shown' : 'hidden');
  const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const pair = followPhonePair(settings);
  const phone = [phoneDark() === null ? 'light/dark not said' : phoneDark() ? 'dark mode' : 'light mode', phoneMoreContrast() ? 'more contrast' : null, phoneReducesMotion() ? 'reduce motion' : null].filter(Boolean).join(', ');
  return (
    <section className="mt-4" data-testid="info-display">
      <h2 className="font-bold">Display settings in effect</h2>
      <p className="text-sm text-[var(--ui-muted)]">{settings ? 'Set in the Studio (Design tab → Viewer display options), sent with Publish.' : 'This map has no display options: the campus look, with every option shown.'}</p>
      <dl>
        <Row label="Display & accessibility" value={onOff(rules.section)} testId="info-display-section" />
        <Row label="Theme picker" value={rules.themePicker ? `shown: ${offeredThemeIds(settings).map(name).join(', ')}` : 'hidden'} testId="info-display-picker" />
        <Row label="Default look" value={settings ? name(settings.default) : 'Campus default'} testId="info-display-default" />
        {pair && <Row label="Follow phone’s light/dark" value={`${name(pair.light)} / ${name(pair.dark)}`} testId="info-display-pair" />}
        <Row label="Keep campus brand" value={settings?.keepBrand ? 'on' : 'off'} />
        <Row label="Options shown" value={`text size ${onOff(rules.options.largeText)}, reduce motion ${onOff(rules.options.reduceMotion)}, high contrast ${onOff(rules.options.highContrast)}`} testId="info-display-options" />
        <Row label="Look showing" value={`${look.name} (${picked.auto ? 'Automatic: ' : ''}${WHY[picked.reason]})`} testId="info-display-look" />
        <Row label="Saved on this phone for this campus" value={savedThemeChoice() ? name(savedThemeChoice()!) : 'nothing (follows the campus)'} />
        <Row label="Text" value={`${shown.text}${saved.text !== shown.text ? ` (${saved.text} chosen, option hidden)` : ''}; root ${rootPx}px (the phone's own text size × the app's)`} testId="info-display-text" />
        <Row label="High contrast switch" value={`${shown.contrast ? 'on' : 'off'}${saved.contrast !== shown.contrast ? ' (on chosen, option hidden)' : ''}`} testId="info-display-contrast" />
        <Row label="Reduce motion" value={phoneReducesMotion() ? 'on (the phone asks)' : shown.motion === 'reduce' ? 'on (chosen)' : `off${saved.motion !== shown.motion ? ' (on chosen, option hidden)' : ''}`} testId="info-display-motion" />
        <Row label="Layout" value={`${LAYOUTS[face.layout].name}, ${DENSITIES[face.density]}${face.layoutPicker ? ' (visitors may choose)' : ''}`} testId="info-interface-layout" />
        <Row label="Interface" value={`${campusInterface() ? 'set in the Studio' : 'standard'}; hidden: ${INTERFACE_ELEMENTS.filter((e) => !face.show[e.id]).map((e) => e.label).join(', ') || 'nothing'}; buttons ${face.buttons}`} testId="info-interface" />
        <Row label="Effects" value={EFFECTS.filter((e) => face.effects[e.id]).map((e) => e.label).join(', ') || 'none'} testId="info-effects" />
        <Row label="Phone settings" value={phone} testId="info-display-phone" />
      </dl>
    </section>
  );
}

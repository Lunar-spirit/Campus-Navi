// PhonePreview.tsx — the real phone app in a phone-sized frame, walking a demo route. The Studio
// sends it the map and theme with postMessage; every theme change restyles it instantly.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { exportMap, FloorSchema, LAYOUTS, pickDemoRoute, type StudioDoc, type Theme } from '@campus-nav/core';
import sampleFloorJson from '@campus-nav/core/samples/sample-floor.json';
import { connectPreview, disconnectPreview, sendInterfaceToPreview, sendThemeToPreview, setPreviewLayout, usePreviewLayout } from './previewChannel';

/**
 * Where the phone app runs (the Studio dev server starts it on this port when it isn't running).
 * 127.0.0.1 is a different site from the Studio's localhost, so the browser runs the preview in its
 * own process: Studio work never makes the preview stutter, and vice versa.
 */
export const VIEWER_URL = ((import.meta.env.VITE_VIEWER_URL as string | undefined) ?? 'http://127.0.0.1:5180').replace(/\/$/, '');
const VIEWER_ORIGIN = new URL(VIEWER_URL).origin;
const PHONE = { width: 375, height: 812 }; // CSS pixels of a common phone
const TABLET = { width: 1280, height: 800 }; // the Kiosk is for lobby screens
const BEZEL = 12;
const NOT_RUNNING_MS = 8000;

const sampleFloor = FloorSchema.parse(sampleFloorJson);

type Screen = 'nav' | 'home';

export default function PhonePreview({ doc, theme }: { doc: StudioDoc; theme: Theme }) {
  const layout = usePreviewLayout();
  const size = layout === 'kiosk' ? TABLET : PHONE;
  const [screen, setScreen] = useState<Screen>('nav');
  const [threeD, setThreeD] = useState(false);
  const [connected, setConnected] = useState(false);
  const [late, setLate] = useState(false);
  const [scale, setScale] = useState(1);
  const boxRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  // The interface settings go to the phone on their own, so changing them never reloads the preview.
  const face = doc.project?.viewerInterface ?? null;
  const projectParts = JSON.stringify({ ...doc.project, viewerInterface: undefined, viewerThemes: undefined, customThemes: undefined });
  // The campus being drawn (the demo route is on the open floor), when it is complete enough to export; otherwise the sample floor.
  const map = useMemo(() => {
    if (doc.floor.rooms.length < 2) return null;
    const out = exportMap({ ...doc, theme: undefined });
    if (!out.ok || !pickDemoRoute(out.files.floor)) return null;
    return { campus: out.files.campus, floor: out.files.floor, floors: out.files.floors.map((x) => x.floor) };
  }, [doc.floor, doc.calibration, doc.campusName, doc.buildingName, doc.floorLabel, projectParts]); // eslint-disable-line react-hooks/exhaustive-deps
  const demo = useMemo(() => pickDemoRoute(map?.floor ?? sampleFloor), [map]);

  const path = screen === 'nav' && demo ? `/nav?from=${encodeURIComponent(demo.from)}&to=${encodeURIComponent(demo.to)}&` : '/?';
  const src = `${VIEWER_URL}${path}preview=1${threeD ? '&3d=1' : ''}`;
  const latest = useRef({ theme, map, face, layout });
  latest.current = { theme, map, face, layout };

  // Fit the phone into the available height.
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const fit = () => setScale(Math.min(1, (el.clientHeight - 16) / (size.height + 2 * BEZEL), (el.clientWidth - 16) / (size.width + 2 * BEZEL)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [size]);

  // Handshake: the phone app says it's ready → send it the map and theme.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frameRef.current?.contentWindow || e.origin !== VIEWER_ORIGIN) return;
      if ((e.data as { type?: string })?.type !== 'campus-nav:preview-ready') return;
      setConnected(true);
      const { map: m, theme: t, face: settings, layout } = latest.current;
      const win = frameRef.current?.contentWindow;
      if (!win) return;
      win.postMessage({ type: 'campus-nav:preview-init', theme: t, settings, layout, ...(m ? { campus: m.campus, floor: m.floors } : {}) }, VIEWER_ORIGIN); // every floor, so links to other floors work
      connectPreview(win, VIEWER_ORIGIN);
      sendThemeToPreview(t);
    };
    window.addEventListener('message', onMessage);
    const frame = frameRef.current;
    return () => {
      window.removeEventListener('message', onMessage);
      disconnectPreview(frame?.contentWindow);
    };
  }, []);

  // Theme changes from controls are sent before the Studio re-renders (previewChannel); this
  // catches the rest (undo, redo, opening a project).
  useEffect(() => {
    if (connected) sendThemeToPreview(theme);
  }, [theme, connected]);

  useEffect(() => {
    if (connected) sendInterfaceToPreview(face);
  }, [face, connected, layout]);

  // A new page (screen, 2D/3D, map) reconnects.
  useEffect(() => {
    setConnected(false);
    setLate(false);
    const t = window.setTimeout(() => setLate(true), NOT_RUNNING_MS);
    return () => window.clearTimeout(t);
  }, [src, map]);

  const toggle = 'rounded-full px-3 py-1 text-sm';
  return (
    <div className="grid h-full min-h-0 grid-rows-[auto_minmax(0,1fr)] bg-slate-200">
      <div className="flex flex-wrap items-center justify-center gap-2 border-b border-slate-300 bg-slate-100 px-3 py-2 text-sm">
        <span className="text-slate-600">Phone preview:</span>
        <div className="flex rounded-full bg-white p-0.5 shadow-sm" role="group" aria-label="Preview screen">
          <button className={`${toggle} ${screen === 'nav' ? 'bg-slate-800 text-white' : ''}`} aria-pressed={screen === 'nav'} onClick={() => setScreen('nav')}>
            Walking a route
          </button>
          <button className={`${toggle} ${screen === 'home' ? 'bg-slate-800 text-white' : ''}`} aria-pressed={screen === 'home'} onClick={() => setScreen('home')}>
            Choosing a room
          </button>
        </div>
        <div className="flex rounded-full bg-white p-0.5 shadow-sm" role="group" aria-label="Preview view">
          <button className={`${toggle} ${!threeD ? 'bg-slate-800 text-white' : ''}`} aria-pressed={!threeD} onClick={() => setThreeD(false)}>
            2D
          </button>
          <button className={`${toggle} ${threeD ? 'bg-slate-800 text-white' : ''}`} aria-pressed={threeD} onClick={() => setThreeD(true)}>
            3D
          </button>
        </div>
        {layout && (
          <button className="rounded-full bg-indigo-600 px-3 py-1 text-sm text-white" onClick={() => setPreviewLayout(null)} data-testid="preview-layout">
            {LAYOUTS[layout].name} layout ✕
          </button>
        )}
        <span className="text-xs text-slate-500">{map ? 'Your floor' : 'Sample floor (yours appears once it passes Check)'}</span>
      </div>
      <div ref={boxRef} className="relative min-h-0 overflow-hidden">
        <div
          className="absolute left-1/2 top-1/2 rounded-[48px] bg-slate-900 shadow-2xl"
          style={{ width: size.width + 2 * BEZEL, height: size.height + 2 * BEZEL, padding: BEZEL, transform: `translate(-50%, -50%) scale(${scale})` }}
          data-testid="phone-frame"
        >
          <iframe
            key={`${src}|${map ? map.floor.id : 'sample'}`}
            ref={frameRef}
            title="Phone preview"
            src={src}
            width={size.width}
            height={size.height}
            className="block rounded-[36px] bg-white"
            style={{ width: size.width, height: size.height }}
          />
          {!connected && late && (
            <div className="absolute inset-3 grid place-items-center rounded-[36px] bg-white/95 p-6 text-center text-sm text-slate-700">
              <div>
                <p className="font-semibold">The phone preview isn’t running.</p>
                <p className="mt-2">Restart the Studio with <code className="rounded bg-slate-100 px-1">npm run dev:studio</code>; it starts the phone app preview by itself.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

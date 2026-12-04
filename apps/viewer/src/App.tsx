// App.tsx — the viewer's main screen: picks the route, owns the navigation engine, and wires
// the (lazy-loaded) map, the controls and the bottom sheet together.
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { buildTrack, distanceToStepEnd, findRoute, makeSteps, pointAtDistance, stepAtDistance, type Room } from '@campus-nav/core';
import type { CameraMode, MapViewHandle } from './map/MapView';
import DevPanel from './components/DevPanel';
import MapControls from './components/MapControls';
import NavSheet, { type NavUi } from './components/NavSheet';
import { floor, graph, pickableRooms, roomTitle, theme } from './data/floor';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { useNavEngine } from './nav/useNavEngine';
import { useDeviceHeading } from './nav/useDeviceHeading';
import { isArSupported, loadNavMode, saveNavMode, type NavMode } from './nav/modes';

const MapView = lazy(() => import('./map/MapView')); // MapLibre is only downloaded when the map shows

const DEV_PANEL_SPACE = 64; // pixels at the top covered by the (closed) dev panel
const CAMERA_KEY = 'campus-nav:camera';

/** Rooms whose name appears in a sentence, e.g. "Room 214" or "Restroom". */
function roomsNamedIn(text: string | undefined, rooms: Room[]): string[] {
  if (!text) return [];
  return rooms
    .filter((r) => new RegExp(`\\bRoom ${r.label}\\b`).test(text) || (r.name !== undefined && text.includes(r.name)))
    .map((r) => r.id);
}

function loadCamera(): { mode: CameraMode; threeD: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(CAMERA_KEY) ?? '{}');
    const modes: CameraMode[] = ['facing', 'north', 'heading', 'free'];
    // Facing is the default; it falls back to Route-up by itself when the phone has no sensors.
    return { mode: modes.includes(v.mode) ? v.mode : 'facing', threeD: v.threeD === true };
  } catch {
    return { mode: 'facing', threeD: false };
  }
}

export default function App() {
  const [startId, setStartId] = useState('B1-F2-R201');
  const [destId, setDestId] = useState('B1-F2-R214');
  const [mode, setMode] = useState<NavMode>(loadNavMode);
  const [arSupported, setArSupported] = useState(false);
  const [camera, setCamera] = useState(loadCamera);
  const [bearing, setBearing] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [following, setFollowing] = useState(true);
  const [sheetHeight, setSheetHeight] = useState(300);
  const [ui, setUi] = useState<NavUi>({ stepIndex: 0, toStepEnd: 0, remaining: 0, arrived: false, atStart: true });
  const reducedMotion = usePrefersReducedMotion();

  const mapRef = useRef<MapViewHandle>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const scrubberRef = useRef<HTMLInputElement>(null);
  const scrubbing = useRef(false);

  // Route → steps → track (recomputed only when the rooms change).
  // The start is a room, or a scanned sticker ("qr:<shortId>").
  const startSticker = startId.startsWith('qr:') ? floor.qrRecords.find((q) => `qr:${q.shortId}` === startId) ?? null : null;
  const nav = useMemo(() => {
    const startNode = startSticker ? startSticker.nodeId : floor.rooms.find((r) => r.id === startId)!.doorNodes[0];
    const dest = floor.rooms.find((r) => r.id === destId)!;
    const route = findRoute(graph, startNode, dest.doorNodes[0]);
    if (!route) return null;
    const steps = makeSteps(route, floor);
    return { route, steps, track: buildTrack(route, floor, steps) };
  }, [startId, destId]); // eslint-disable-line react-hooks/exhaustive-deps
  const track = nav?.track ?? null;
  const engine = useNavEngine(track, reducedMotion);

  // Facing mode: phone sensors (only running while Facing is chosen).
  const sensors = useDeviceHeading(camera.mode === 'facing');
  const facingAvailable = sensors.status !== 'unsupported' && sensors.status !== 'denied' && sensors.status !== 'no-data';
  const effectiveCamera: CameraMode = camera.mode === 'facing' && sensors.status !== 'active' ? 'heading' : camera.mode; // fallback: Route-up

  /** A sticker scan: you're facing its wall, so the facing direction is known exactly. */
  const scanSticker = useCallback(
    (shortId: string) => {
      const qr = floor.qrRecords.find((q) => q.shortId === shortId);
      if (qr) sensors.filter.anchorToSticker(qr.bearing);
    },
    [sensors.filter],
  );

  // No sticker yet: assume the phone faces along the route until a scan says otherwise.
  useEffect(() => {
    if (track) sensors.filter.assumeRouteDirection(pointAtDistance(track, 0).headingDeg);
  }, [track, sensors.filter]);

  // Walking along a known corridor straightens out gyro drift.
  useEffect(() => {
    return engine.subscribe(({ distance, dt }) => {
      const t = engine.state.track;
      if (!t || camera.mode !== 'facing' || sensors.status !== 'active' || !sensors.isWalking()) return;
      sensors.filter.alignToCorridor(pointAtDistance(t, distance).headingDeg, dt);
    });
  }, [engine, camera.mode, sensors]);

  useEffect(() => {
    engine.state.speedFactor = speed;
  }, [engine, speed]);

  useEffect(() => {
    let alive = true;
    isArSupported().then((ok) => alive && setArSupported(ok));
    return () => {
      alive = false;
    };
  }, []);

  // AR remembered from a phone that supports it, opened on one that doesn't → Walk.
  const activeMode: NavMode = mode === 'ar' && !arSupported ? 'walk' : mode;

  const changeMode = (m: NavMode) => {
    engine.state.stopHold();
    setMode(m);
    saveNavMode(m);
  };

  const changeCamera = (next: { mode: CameraMode; threeD: boolean }) => {
    setCamera(next);
    try {
      localStorage.setItem(CAMERA_KEY, JSON.stringify(next));
    } catch {
      /* not remembered */
    }
  };

  // Keep the map's "covered area" in sync with the sheet's real height.
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSheetHeight(el.getBoundingClientRect().height));
    observer.observe(el);
    return () => observer.disconnect();
  }, [nav !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  // Instruction card: update React only when a shown value changes; progress bar every frame.
  useEffect(() => {
    let prevStep = 0;
    let prevDistance = 0;
    return engine.subscribe(({ distance }) => {
      const t = engine.state.track;
      if (!t) return;
      const stepIndex = stepAtDistance(t, distance);
      const next: NavUi = {
        stepIndex,
        toStepEnd: Math.round(distanceToStepEnd(t, distance)),
        remaining: Math.round(t.length - distance),
        arrived: distance >= t.length - 0.01,
        atStart: distance <= 0.01,
      };
      setUi((u) =>
        u.stepIndex === next.stepIndex && u.toStepEnd === next.toStepEnd && u.remaining === next.remaining && u.arrived === next.arrived && u.atStart === next.atStart ? u : next,
      );

      // Short buzz when passing a turn (moving forward only).
      if (stepIndex > prevStep && distance > prevDistance) {
        const passedTurn = t.steps.slice(prevStep, stepIndex).some((s) => s.endAction === 'left' || s.endAction === 'right' || s.endAction === 'uturn');
        if (passedTurn) navigator.vibrate?.(40);
      }
      prevStep = stepIndex;
      prevDistance = distance;

      const scrubber = scrubberRef.current;
      if (scrubber) {
        scrubber.style.setProperty('--progress', `${t.length > 0 ? (distance / t.length) * 100 : 100}%`);
        if (!scrubbing.current) scrubber.value = String(distance);
      }
    });
  }, [engine]);

  // Moving again after Overview / panning away brings the camera back to the marker.
  const resumeFollow = useCallback(() => {
    if (!following) mapRef.current?.recenter();
  }, [following]);

  const manual = activeMode === 'walk' || activeMode === 'steps';
  const holdStart = useCallback(
    (direction: -1 | 1) => {
      resumeFollow();
      engine.state.startHold(direction);
    },
    [engine, resumeFollow],
  );
  const holdEnd = useCallback(() => engine.state.stopHold(), [engine]);
  const next = useCallback(() => {
    resumeFollow();
    engine.state.next(performance.now());
  }, [engine, resumeFollow]);
  const back = useCallback(() => {
    resumeFollow();
    engine.state.back(performance.now());
  }, [engine, resumeFollow]);

  // Keyboard: hold Up/Down to walk; Left/Right for steps (manual modes only).
  useEffect(() => {
    if (!manual) return;
    const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement;
    const down = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        if (!e.repeat) holdStart(e.key === 'ArrowUp' ? 1 : -1);
      } else if (e.key === 'ArrowRight' && !e.repeat) next();
      else if (e.key === 'ArrowLeft' && !e.repeat) back();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') holdEnd();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', holdEnd);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', holdEnd);
    };
  }, [manual, holdStart, holdEnd, next, back]);

  // Rooms that stay fully visible: destination + rooms named in the current or next instruction.
  const keepRoomsForStep = useCallback(
    (i: number) => new Set([destId, ...roomsNamedIn(nav?.steps[i]?.text, floor.rooms), ...roomsNamedIn(nav?.steps[i + 1]?.text, floor.rooms)]),
    [destId, nav],
  );

  const dest = floor.rooms.find((r) => r.id === destId);
  const pill = 'min-h-11 rounded-full px-4 text-sm font-semibold shadow-[var(--ui-shadow)]';

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[var(--map-background)] font-[family-name:var(--ui-font)]">
      <Suspense fallback={<div className="absolute inset-0 grid place-items-center text-sm text-[var(--ui-muted)]">Loading map…</div>}>
        <MapView
          ref={mapRef}
          floor={floor}
          theme={theme}
          track={track}
          engine={engine}
          destRoomId={destId}
          keepRoomsForStep={keepRoomsForStep}
          reducedMotion={reducedMotion}
          padTop={DEV_PANEL_SPACE}
          padBottom={sheetHeight}
          cameraMode={effectiveCamera}
          threeD={camera.threeD}
          onFollowChange={setFollowing}
          onBearingChange={setBearing}
          facingHeading={() => sensors.filter.heading}
          isWalking={sensors.isWalking}
        />
      </Suspense>
      <DevPanel
        rooms={pickableRooms}
        stickers={floor.qrRecords}
        startId={startId}
        destId={destId}
        onChange={(s, d) => {
          if (s !== startId && s.startsWith('qr:')) scanSticker(s.slice(3)); // picking a sticker = scanning it
          setStartId(s);
          setDestId(d);
        }}
        onRescan={startSticker ? () => scanSticker(startSticker.shortId) : undefined}
      />
      <MapControls
        top={DEV_PANEL_SPACE + 8}
        cameraMode={camera.mode}
        facingAvailable={facingAvailable}
        onCameraMode={(m) => changeCamera({ ...camera, mode: m })}
        threeD={camera.threeD}
        onThreeD={(on) => changeCamera({ ...camera, threeD: on })}
        bearing={bearing}
        onResetNorth={() => mapRef.current?.resetNorth()}
      />

      {camera.mode === 'facing' && sensors.status === 'needs-permission' && (
        <button
          type="button"
          onClick={sensors.requestPermission}
          className="absolute left-3 z-[1000] max-w-[70%] rounded-full bg-[var(--ui-primary)] px-4 py-2 text-left text-sm font-semibold text-[var(--ui-primary-text)] shadow-[var(--ui-shadow)]"
          style={{ top: DEV_PANEL_SPACE + 8 }}
        >
          Tap to let the map turn with your phone
        </button>
      )}
      {camera.mode === 'facing' && (sensors.status === 'denied' || sensors.status === 'no-data') && (
        <p
          role="status"
          className="absolute left-3 z-[1000] max-w-[70%] rounded-full bg-[var(--ui-sheet)] px-3 py-1.5 text-xs text-[var(--ui-muted)] shadow-[var(--ui-shadow)]"
          style={{ top: DEV_PANEL_SPACE + 8 }}
        >
          {sensors.status === 'denied' ? 'Motion access off' : 'No motion sensors'}: using Route-up
        </p>
      )}

      {nav && (
        <div className="absolute right-3 z-[1000] flex flex-col items-end gap-2" style={{ bottom: sheetHeight + 12 }}>
          {!following && (
            <button type="button" onClick={() => mapRef.current?.recenter()} className={`${pill} bg-[var(--ui-primary)] text-[var(--ui-primary-text)]`}>
              ◎ Recenter
            </button>
          )}
          <button type="button" onClick={() => mapRef.current?.overview()} className={`${pill} bg-[var(--ui-sheet)] text-[var(--ui-primary)]`}>
            Overview
          </button>
        </div>
      )}

      {nav ? (
        <NavSheet
          ref={sheetRef}
          steps={nav.steps}
          ui={ui}
          mode={activeMode}
          arSupported={arSupported}
          onModeChange={changeMode}
          speed={speed}
          onSpeedChange={setSpeed}
          onHoldStart={holdStart}
          onHoldEnd={holdEnd}
          onNext={next}
          onBack={back}
          trackLength={nav.track.length}
          scrubberRef={scrubberRef}
          onScrub={(m) => engine.state.setDistance(m)}
          onScrubbing={(active) => {
            scrubbing.current = active;
            if (active) resumeFollow();
          }}
          destinationName={dest ? roomTitle(dest) : ''}
        />
      ) : (
        <section className="absolute inset-x-0 bottom-0 z-[1000] rounded-t-[var(--ui-radius)] bg-[var(--ui-sheet)] p-6 text-center text-lg text-[var(--ui-text)] shadow-[var(--ui-shadow)]">
          No route between these rooms.
        </section>
      )}
    </main>
  );
}

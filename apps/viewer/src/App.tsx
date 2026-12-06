// App.tsx — the viewer: reads the URL (scanned sticker, shared link, navigation), keeps the
// (lazy-loaded) map underneath, and shows the right sheet on top of it.
import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  buildTrack,
  defaultPresets,
  distanceToStepEnd,
  findRoute,
  headingFacingSticker,
  makeSteps,
  nearestRoom,
  pointAtDistance,
  presetRooms,
  stepAtDistance,
  type Preset,
  type Room,
} from '@campus-nav/core';
import type { CameraMode, MapViewHandle } from './map/MapView';
import DevPanel from './components/DevPanel';
import MapControls from './components/MapControls';
import NavSheet, { type NavUi } from './components/NavSheet';
import PickDestination from './screens/PickDestination';
import PickStart from './screens/PickStart';
import Message from './screens/Message';
import { ScanIcon } from './screens/icons';
import { campus, floor, graph, pickableRooms, roomTitle } from './data/floor';
import { useTheme } from './theme/useTheme';
import { PREVIEW, PREVIEW_3D } from './preview';
import { addRecent, loadFavourites, loadRecents, toggleFavourite } from './data/saved';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { useNavEngine } from './nav/useNavEngine';
import { useDeviceHeading } from './nav/useDeviceHeading';
import { isArSupported, loadNavMode, saveNavMode, type NavMode } from './nav/modes';
import { navigate, pathFor, useScreen } from './router';

const MapView = lazy(() => import('./map/MapView')); // MapLibre is only downloaded when the map shows
const Scanner = lazy(() => import('./screens/Scanner')); // the QR library is only downloaded when scanning
const DevStickers = lazy(() => import('./screens/DevStickers'));

const CAMERA_KEY = 'campus-nav:camera';
const DEMO_SPEED = 2; // the Design Studio preview walks the demo route at 2×
const DEMO_PAUSE_MS = 2500; // ...and waits this long at the destination before starting again

/** Rooms whose name appears in a sentence, e.g. "Room 214" or "Restroom". */
function roomsNamedIn(text: string | undefined, rooms: Room[]): string[] {
  if (!text) return [];
  return rooms
    .filter((r) => new RegExp(`\\bRoom ${r.label}\\b`).test(text) || (r.name !== undefined && text.includes(r.name)))
    .map((r) => r.id);
}

function loadCamera(): { mode: CameraMode; threeD: boolean } {
  if (PREVIEW) return { mode: 'heading', threeD: PREVIEW_3D }; // no phone sensors in the Studio
  try {
    const v = JSON.parse(localStorage.getItem(CAMERA_KEY) ?? '{}');
    const modes: CameraMode[] = ['facing', 'north', 'heading', 'free'];
    // Facing is the default; it falls back to Route-up by itself when the phone has no sensors.
    return { mode: modes.includes(v.mode) ? v.mode : 'facing', threeD: v.threeD === true };
  } catch {
    return { mode: 'facing', threeD: false };
  }
}

/** A start: "qr:<shortId>" (a sticker) or a room id. Null when unknown. */
function resolveStart(ref: string | null) {
  if (!ref) return null;
  if (ref.startsWith('qr:')) {
    const qr = floor.qrRecords.find((q) => q.shortId === ref.slice(3).toLowerCase());
    return qr ? { kind: 'qr' as const, qr, nodeId: qr.nodeId, facing: headingFacingSticker(qr.bearing) } : null;
  }
  const room = floor.rooms.find((r) => r.id === ref && !r.hidden);
  return room ? { kind: 'room' as const, room, nodeId: room.doorNodes[0], facing: null } : null;
}

export default function App() {
  const screen = useScreen();
  if (screen.name === 'dev-qr') {
    return (
      <Suspense fallback={null}>
        <DevStickers />
      </Suspense>
    );
  }
  return <Viewer />;
}

function Viewer() {
  const screen = useScreen();
  const [mode, setMode] = useState<NavMode>(loadNavMode);
  const [arSupported, setArSupported] = useState(false);
  const [camera, setCamera] = useState(loadCamera);
  const [bearing, setBearing] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [following, setFollowing] = useState(true);
  const [sheetHeight, setSheetHeight] = useState(300);
  const [ui, setUi] = useState<NavUi>({ stepIndex: 0, toStepEnd: 0, remaining: 0, arrived: false, atStart: true });
  const [favourites, setFavourites] = useState(() => loadFavourites());
  const [recents, setRecents] = useState(() => loadRecents());
  const [scanFor, setScanFor] = useState<null | 'start' | 'lost'>(null);
  const [toast, setToast] = useState<string | null>(null);
  const reducedMotion = usePrefersReducedMotion();
  const theme = useTheme();

  const mapRef = useRef<MapViewHandle>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const scrubberRef = useRef<HTMLInputElement>(null);
  const scrubbing = useRef(false);

  // What the URL says: where you are (start) and where you're going (to).
  const fromRef = screen.name === 'nav' ? screen.from : screen.name === 'sticker' ? `qr:${screen.shortId}` : screen.name === 'home' ? screen.from : null;
  const toId = screen.name === 'nav' ? screen.to : screen.name === 'to' ? screen.roomId : null;
  const start = resolveStart(fromRef);
  const dest = toId ? (floor.rooms.find((r) => r.id === toId && !r.hidden) ?? null) : null;
  const stickerUnknown = !!fromRef?.startsWith('qr:') && !start;
  const roomUnknown = !!toId && !dest;

  // Route → steps (first step relative to the sticker you face) → track.
  const nav = useMemo(() => {
    if (screen.name !== 'nav' || !start || !dest) return null;
    const route = findRoute(graph, start.nodeId, dest.doorNodes[0]);
    if (!route) return null;
    const steps = makeSteps(route, floor, start.facing !== null ? { startFacingDeg: start.facing } : {});
    return { route, steps, track: buildTrack(route, floor, steps) };
  }, [screen.name, fromRef, toId]); // eslint-disable-line react-hooks/exhaustive-deps
  const track = nav?.track ?? null;
  const engine = useNavEngine(track, reducedMotion);

  // "You are here" before a route exists (after a scan, or a room you said you're at).
  const here = useMemo(() => {
    if (track || !start) return null;
    const node = floor.nodes.find((n) => n.id === start.nodeId)!;
    return { point: { x: node.x, y: node.y }, headingDeg: start.facing ?? 0 };
  }, [track, fromRef]); // eslint-disable-line react-hooks/exhaustive-deps

  // Facing mode: phone sensors (only running while Facing is chosen).
  const sensors = useDeviceHeading(camera.mode === 'facing');
  const facingAvailable = sensors.status !== 'unsupported' && sensors.status !== 'denied' && sensors.status !== 'no-data';
  const effectiveCamera: CameraMode = camera.mode === 'facing' && sensors.status !== 'active' ? 'heading' : camera.mode; // fallback: Route-up

  /** A sticker scan: you're facing its wall, so the facing direction is known exactly. */
  const anchorToSticker = useCallback(
    (shortId: string) => {
      const qr = floor.qrRecords.find((q) => q.shortId === shortId);
      if (qr) sensors.filter.anchorToSticker(qr.bearing);
    },
    [sensors.filter],
  );
  // Opening a sticker link (camera app or in-app scan) anchors the facing direction once.
  const stickerId = start?.kind === 'qr' ? start.qr.shortId : null;
  useEffect(() => {
    if (stickerId) anchorToSticker(stickerId);
  }, [stickerId, anchorToSticker]);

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
    engine.state.speedFactor = PREVIEW ? DEMO_SPEED : speed;
  }, [engine, speed]);

  // Design Studio preview: walk the demo route on a loop.
  useEffect(() => {
    if (!PREVIEW || !track) return;
    let arrivedAt: number | null = null;
    engine.state.startHold(1);
    const stop = engine.subscribe(({ distance, now }) => {
      if (distance < track.length - 0.01) return;
      arrivedAt ??= now;
      if (now - arrivedAt < DEMO_PAUSE_MS) return;
      arrivedAt = null;
      engine.state.setDistance(0);
      engine.state.startHold(1);
    });
    return () => {
      stop();
      engine.state.stopHold();
    };
  }, [engine, track]);

  useEffect(() => {
    let alive = true;
    isArSupported().then((ok) => alive && setArSupported(ok));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2500);
    return () => window.clearTimeout(t);
  }, [toast]);

  // AR remembered from a phone that supports it, opened on one that doesn't → Walk.
  const activeMode: NavMode = mode === 'ar' && !arSupported ? 'walk' : mode;

  const changeMode = (m: NavMode) => {
    engine.state.stopHold();
    setMode(m);
    saveNavMode(m);
  };

  const changeCamera = (next: { mode: CameraMode; threeD: boolean }) => {
    setCamera(next);
    if (PREVIEW) return;
    try {
      localStorage.setItem(CAMERA_KEY, JSON.stringify(next));
    } catch {
      /* not remembered */
    }
  };

  // Keep the map's "covered area" in sync with whichever sheet is showing.
  const sheetKey = `${screen.name}:${nav ? 1 : 0}:${stickerUnknown || roomUnknown ? 1 : 0}`;
  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSheetHeight(el.getBoundingClientRect().height));
    observer.observe(el);
    return () => observer.disconnect();
  }, [sheetKey]);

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
        if (passedTurn && !PREVIEW) navigator.vibrate?.(40);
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

  // Keyboard: hold Up/Down to walk; Left/Right for steps (manual modes, navigation only).
  useEffect(() => {
    if (!manual || !nav) return;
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
  }, [manual, nav, holdStart, holdEnd, next, back]);

  // Rooms that stay fully visible: destination + rooms named in the current or next instruction.
  const keepRoomsForStep = useCallback(
    (i: number) => new Set([toId ?? '', ...roomsNamedIn(nav?.steps[i]?.text, floor.rooms), ...roomsNamedIn(nav?.steps[i + 1]?.text, floor.rooms)]),
    [toId, nav],
  );

  // --- Actions ---
  const goTo = (room: Room) => {
    if (start && fromRef) {
      setRecents(addRecent(room.id));
      navigate({ name: 'nav', from: fromRef, to: room.id });
    } else navigate({ name: 'to', roomId: room.id }); // destination first, then "where are you?"
  };
  const goToPreset = (preset: Preset) => {
    const room = nearestRoom(presetRooms(preset, floor.rooms), graph, start?.nodeId);
    if (room) goTo(room);
    else setToast(`No ${preset.label.toLowerCase()} on this map yet`);
  };
  const flipFavourite = (room: Room) => setFavourites(toggleFavourite(room.id));
  const share = async (room: Room) => {
    const url = new URL(pathFor({ name: 'to', roomId: room.id }), location.href).href;
    const title = `${roomTitle(room)} — directions`;
    try {
      if (navigator.share) await navigator.share({ title, url });
      else {
        await navigator.clipboard.writeText(url);
        setToast('Link copied');
      }
    } catch (e) {
      if ((e as { name?: string })?.name !== 'AbortError') setToast(url); // show it so it can be copied by hand
    }
  };
  const onScanned = (shortId: string) => {
    const purpose = scanFor;
    setScanFor(null);
    anchorToSticker(shortId);
    const known = floor.qrRecords.some((q) => q.shortId === shortId);
    if (known && toId && dest) {
      // "I'm lost" mid-route, or scanning from a shared link: keep the destination.
      navigate({ name: 'nav', from: `qr:${shortId}`, to: toId }, purpose === 'lost');
    } else navigate({ name: 'sticker', shortId });
  };

  const devPanel = import.meta.env.DEV && screen.name === 'nav' && !PREVIEW;
  const padTop = devPanel ? 64 : 12;
  const pill = 'min-h-11 rounded-full px-4 text-sm font-semibold shadow-[var(--ui-shadow)]';

  // --- The sheet for this screen ---
  let sheet: React.ReactNode;
  if (stickerUnknown) {
    sheet = (
      <Message
        ref={sheetRef}
        title="Sticker not recognised"
        text="This sticker isn’t on the map. It may be old or from another building. Scan another sticker nearby, or search for where you want to go."
        primary={{ label: 'Scan another sticker', onClick: () => setScanFor('start') }}
        secondary={{ label: 'Search instead', onClick: () => navigate({ name: 'home', from: null }, true) }}
      />
    );
  } else if (roomUnknown) {
    sheet = (
      <Message
        ref={sheetRef}
        title="Room not found"
        text="That link points to a room that isn’t on the map any more. Search for the room instead."
        primary={{ label: 'Search rooms', onClick: () => navigate({ name: 'home', from: fromRef }, true) }}
      />
    );
  } else if (screen.name === 'nav' && nav && dest) {
    sheet = (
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
        destinationName={roomTitle(dest)}
        favourite={favourites.includes(dest.id)}
        onToggleFavourite={() => flipFavourite(dest)}
        onShare={() => void share(dest)}
        onSomewhereElse={() => navigate({ name: 'home', from: dest.id })}
      />
    );
  } else if (screen.name === 'nav') {
    sheet = (
      <Message
        ref={sheetRef}
        title="No route found"
        text="There’s no way between these two places on the map (a corridor may be closed)."
        primary={{ label: 'Choose another destination', onClick: () => navigate({ name: 'home', from: fromRef }, true) }}
      />
    );
  } else if (screen.name === 'to' && dest) {
    sheet = (
      <PickStart
        ref={sheetRef}
        destination={dest}
        rooms={pickableRooms}
        favourite={favourites.includes(dest.id)}
        onToggleFavourite={() => flipFavourite(dest)}
        onShare={() => void share(dest)}
        onScan={() => setScanFor('start')}
        onPickStart={(room) => {
          setRecents(addRecent(dest.id));
          navigate({ name: 'nav', from: room.id, to: dest.id });
        }}
      />
    );
  } else {
    const hereLabel = start ? (start.kind === 'qr' ? start.qr.label : `Next to ${roomTitle(start.room)}`) : null;
    sheet = (
      <PickDestination
        ref={sheetRef}
        rooms={pickableRooms.filter((r) => r.id !== (start?.kind === 'room' ? start.room.id : ''))}
        presets={campus.presets ?? defaultPresets}
        hereLabel={hereLabel}
        favourites={favourites}
        recents={recents}
        onPick={goTo}
        onPreset={goToPreset}
        onToggleFavourite={flipFavourite}
        onScan={() => setScanFor('start')}
      />
    );
  }

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-[var(--map-background)] font-[family-name:var(--ui-font)]">
      <Suspense fallback={<div className="absolute inset-0 grid place-items-center text-sm text-[var(--ui-muted)]">Loading map…</div>}>
        <MapView
          ref={mapRef}
          floor={floor}
          theme={theme}
          track={track}
          here={here}
          engine={engine}
          destRoomId={toId}
          keepRoomsForStep={keepRoomsForStep}
          reducedMotion={reducedMotion}
          padTop={padTop}
          padBottom={sheetHeight}
          cameraMode={effectiveCamera}
          threeD={camera.threeD}
          onFollowChange={setFollowing}
          onBearingChange={setBearing}
          facingHeading={() => sensors.filter.heading}
          isWalking={sensors.isWalking}
        />
      </Suspense>

      {devPanel && fromRef && toId && (
        <DevPanel
          rooms={pickableRooms}
          stickers={floor.qrRecords}
          startId={fromRef}
          destId={toId}
          onChange={(s, d) => navigate({ name: 'nav', from: s, to: d }, true)}
          onRescan={stickerId ? () => anchorToSticker(stickerId) : undefined}
        />
      )}
      <MapControls
        top={padTop + 8}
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
          style={{ top: padTop + 8 }}
        >
          Tap to let the map turn with your phone
        </button>
      )}
      {camera.mode === 'facing' && (sensors.status === 'denied' || sensors.status === 'no-data') && (
        <p
          role="status"
          className="absolute left-3 z-[1000] max-w-[70%] rounded-full bg-[var(--ui-sheet)] px-3 py-1.5 text-xs text-[var(--ui-muted)] shadow-[var(--ui-shadow)]"
          style={{ top: padTop + 8 }}
        >
          {sensors.status === 'denied' ? 'Motion access off' : 'No motion sensors'}: using Route-up
        </p>
      )}

      {nav && (
        <>
          <button
            type="button"
            onClick={() => setScanFor('lost')}
            className={`${pill} absolute left-3 z-[1000] flex items-center gap-2 bg-[var(--ui-sheet)] text-[var(--ui-text)]`}
            style={{ bottom: sheetHeight + 12 }}
          >
            <ScanIcon /> I’m lost
          </button>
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
        </>
      )}

      {sheet}

      {toast && (
        <p role="status" aria-live="polite" className="absolute inset-x-6 z-[1500] break-all rounded-[var(--ui-button-radius)] bg-[var(--ui-text)] px-4 py-3 text-center text-sm text-[var(--ui-sheet)] shadow-[var(--ui-shadow)]" style={{ bottom: sheetHeight + 70 }}>
          {toast}
        </p>
      )}

      {scanFor && (
        <Suspense fallback={<div className="fixed inset-0 z-[2000] bg-black" />}>
          <Scanner
            title={scanFor === 'lost' ? 'Scan the nearest sticker' : 'Scan a sticker'}
            onScanned={onScanned}
            onClose={() => setScanFor(null)}
            onSearchInstead={() => {
              setScanFor(null);
              if (scanFor === 'lost' && toId) navigate({ name: 'to', roomId: toId }); // keep the destination
              else navigate({ name: 'home', from: null });
            }}
          />
        </Suspense>
      )}
    </main>
  );
}

// App.tsx — the viewer's main screen: picks the route, owns the navigation engine, and wires
// the map, the dev panel and the bottom sheet together.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  buildTrack,
  distanceToStepEnd,
  findRoute,
  makeSteps,
  stepAtDistance,
  type Room,
} from '@campus-nav/core';
import FloorMap, { type FloorMapHandle } from './map/FloorMap';
import DevPanel from './components/DevPanel';
import NavSheet, { type NavMode, type NavUi } from './components/NavSheet';
import { floor, graph, pickableRooms, roomTitle } from './data/floor';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { useNavEngine } from './nav/useNavEngine';

const DEV_PANEL_SPACE = 64; // pixels at the top covered by the (closed) dev panel
const MODE_KEY = 'campus-nav:nav-mode';

/** Rooms whose name appears in a sentence, e.g. "Room 214" or "Restroom". */
function roomsNamedIn(text: string | undefined, rooms: Room[]): string[] {
  if (!text) return [];
  return rooms
    .filter((r) => new RegExp(`\\bRoom ${r.label}\\b`).test(text) || (r.name !== undefined && text.includes(r.name)))
    .map((r) => r.id);
}

function loadMode(): NavMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'steps' ? 'steps' : 'walk';
  } catch {
    return 'walk'; // storage blocked (private mode etc.)
  }
}

export default function App() {
  const [startId, setStartId] = useState('B1-F2-R201');
  const [destId, setDestId] = useState('B1-F2-R214');
  const [mode, setMode] = useState<NavMode>(loadMode);
  const [speed, setSpeed] = useState(1);
  const [following, setFollowing] = useState(true);
  const [sheetHeight, setSheetHeight] = useState(300);
  const [ui, setUi] = useState<NavUi>({ stepIndex: 0, toStepEnd: 0, remaining: 0, arrived: false, atStart: true });
  const reducedMotion = usePrefersReducedMotion();

  const mapRef = useRef<FloorMapHandle>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const scrubberRef = useRef<HTMLInputElement>(null);
  const scrubbing = useRef(false);

  // Route → steps → track (recomputed only when the rooms change).
  const nav = useMemo(() => {
    const start = floor.rooms.find((r) => r.id === startId)!;
    const dest = floor.rooms.find((r) => r.id === destId)!;
    const route = findRoute(graph, start.doorNodes[0], dest.doorNodes[0]);
    if (!route) return null;
    const steps = makeSteps(route, floor);
    return { route, steps, track: buildTrack(route, floor, steps) };
  }, [startId, destId]);
  const track = nav?.track ?? null;
  const engine = useNavEngine(track, reducedMotion);

  useEffect(() => {
    engine.state.speedFactor = speed;
  }, [engine, speed]);

  useEffect(() => {
    try {
      localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* storage blocked: the choice just isn't remembered */
    }
  }, [mode]);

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

  // Keyboard: hold Up/Down to walk; Left/Right for steps.
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) => e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement;
    const down = (e: KeyboardEvent) => {
      if (isTyping(e)) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); // don't scroll the page
        if (!e.repeat) holdStart(e.key === 'ArrowUp' ? 1 : -1);
      } else if (e.key === 'ArrowRight' && !e.repeat) next();
      else if (e.key === 'ArrowLeft' && !e.repeat) back();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') holdEnd();
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', holdEnd); // switching apps never leaves the marker walking
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', holdEnd);
    };
  }, [holdStart, holdEnd, next, back]);

  // Rooms that stay fully visible: destination + rooms named in the current or next instruction.
  const keepRoomsForStep = useCallback(
    (i: number) => new Set([destId, ...roomsNamedIn(nav?.steps[i]?.text, floor.rooms), ...roomsNamedIn(nav?.steps[i + 1]?.text, floor.rooms)]),
    [destId, nav],
  );

  const changeRooms = (newStart: string, newDest: string) => {
    setStartId(newStart);
    setDestId(newDest);
  };

  const dest = floor.rooms.find((r) => r.id === destId);
  const floatingBottom = sheetHeight + 12;

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-slate-50">
      <FloorMap
        ref={mapRef}
        floor={floor}
        track={track}
        engine={engine}
        destRoomId={destId}
        keepRoomsForStep={keepRoomsForStep}
        reducedMotion={reducedMotion}
        padTop={DEV_PANEL_SPACE}
        padBottom={sheetHeight}
        onFollowChange={setFollowing}
      />
      <DevPanel rooms={pickableRooms} startId={startId} destId={destId} onChange={changeRooms} />

      {nav && (
        <div className="absolute right-3 z-[1000] flex flex-col items-end gap-2" style={{ bottom: floatingBottom }}>
          {!following && (
            <button type="button" onClick={() => mapRef.current?.recenter()} className="min-h-11 rounded-full bg-indigo-600 px-4 text-sm font-semibold text-white shadow-lg active:bg-indigo-700">
              ◎ Recenter
            </button>
          )}
          <button type="button" onClick={() => mapRef.current?.overview()} className="min-h-11 rounded-full bg-white px-4 text-sm font-semibold text-indigo-700 shadow-lg active:bg-indigo-50">
            Overview
          </button>
        </div>
      )}

      {nav ? (
        <NavSheet
          ref={sheetRef}
          steps={nav.steps}
          ui={ui}
          mode={mode}
          onModeChange={setMode}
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
        <section className="absolute inset-x-0 bottom-0 z-[1000] rounded-t-3xl bg-white p-6 text-center text-lg text-slate-700 shadow-lg">
          No route between these rooms.
        </section>
      )}
    </main>
  );
}

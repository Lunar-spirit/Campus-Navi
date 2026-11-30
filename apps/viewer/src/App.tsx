// App.tsx — the viewer's main screen. It holds the state (which rooms, which step, Overview on/off)
// and passes it to the map, the dev panel and the bottom sheet.
import { useMemo, useState } from 'react';
import { findRoute, makeSteps, type Room } from '@campus-nav/core';
import FloorMap from './map/FloorMap';
import DevPanel from './components/DevPanel';
import StepSheet from './components/StepSheet';
import { floor, graph, pickableRooms } from './data/floor';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';

const DEV_PANEL_SPACE = 72; // pixels at the top covered by the (closed) dev panel
const SHEET_SPACE = 230; // pixels at the bottom covered by the step sheet

/** Rooms whose name appears in a sentence, e.g. "Room 214" or "Restroom". */
function roomsNamedIn(text: string, rooms: Room[]): string[] {
  return rooms
    .filter((r) => new RegExp(`\\bRoom ${r.label}\\b`).test(text) || (r.name !== undefined && text.includes(r.name)))
    .map((r) => r.id);
}

export default function App() {
  const [startId, setStartId] = useState('B1-F2-R201'); // start room (dev default)
  const [destId, setDestId] = useState('B1-F2-R214'); // destination room (dev default)
  const [stepIndex, setStepIndex] = useState(0); // which step is on screen
  const [overview, setOverview] = useState(false); // whole-route view on/off
  const reducedMotion = usePrefersReducedMotion();

  // Work out the route and its steps whenever the rooms change.
  const result = useMemo(() => {
    const start = floor.rooms.find((r) => r.id === startId)!;
    const dest = floor.rooms.find((r) => r.id === destId)!;
    const route = findRoute(graph, start.doorNodes[0], dest.doorNodes[0]); // door to door
    return route ? { route, steps: makeSteps(route, floor) } : null; // null = no route
  }, [startId, destId]);

  const step = result?.steps[stepIndex] ?? null;

  // Rooms that must stay fully visible: the destination, plus any room the instruction names.
  const keepRoomIds = useMemo(
    () => new Set([destId, ...(step ? roomsNamedIn(step.text, floor.rooms) : [])]),
    [destId, step],
  );

  const changeRooms = (newStart: string, newDest: string) => {
    setStartId(newStart);
    setDestId(newDest);
    setStepIndex(0); // a new route starts at step 1
    setOverview(false);
  };
  const back = () => {
    setOverview(false); // Back/Next always return to step view
    setStepIndex((i) => Math.max(0, i - 1));
  };
  const next = () => {
    setOverview(false);
    setStepIndex((i) => Math.min((result?.steps.length ?? 1) - 1, i + 1));
  };

  return (
    <main className="relative h-dvh w-full overflow-hidden bg-slate-50">
      <FloorMap
        floor={floor}
        routeNodeIds={result?.route.nodeIds ?? null}
        step={step}
        keepRoomIds={keepRoomIds}
        overview={overview}
        reducedMotion={reducedMotion}
        padTop={DEV_PANEL_SPACE}
        padBottom={SHEET_SPACE}
      />
      <DevPanel rooms={pickableRooms} startId={startId} destId={destId} onChange={changeRooms} />
      {result ? (
        <StepSheet
          steps={result.steps}
          index={stepIndex}
          overview={overview}
          onBack={back}
          onNext={next}
          onToggleOverview={() => setOverview((o) => !o)}
        />
      ) : (
        <section className="absolute inset-x-0 bottom-0 z-[1000] rounded-t-3xl bg-white p-6 text-center text-lg text-slate-700 shadow-lg">
          No route between these rooms.
        </section>
      )}
    </main>
  );
}

// kiosk.tsx — the Kiosk layout: a lobby tablet or TV anybody walks up to. Large text (main.tsx grows every size),
// no phone-only things (scanning, favourites, modes), the route as a list with a code that carries it on to the
// visitor's own phone. Left alone it asks "Still there?", starts over, and then shows the campus turning.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { greeting, kioskIdle } from '@campus-nav/core';
import { DestinationSearch } from '../components/DestinationSearch';
import { Detour, LiveStep, StepList } from '../components/navParts';
import Notices from '../components/Notices';
import Sheet, { primaryButton, secondaryButton } from '../components/Sheet';
import { useInterface } from '../data/viewerInterface';
import { useSearchSheet } from '../hooks/useSearchSheet';
import { StepFreeIcon } from '../screens/icons';
import { currentLook } from '../theme/useTheme';
import type { DirectionsProps, HomeProps, KioskProps, LayoutModule, MapPieces as Pieces } from './types';

const PhoneCode = lazy(() => import('../components/PhoneCode')); // the QR library only once there is a route

function Home(p: HomeProps) {
  const search = useSearchSheet();
  const { show } = useInterface();
  return (
    <Sheet ref={p.sheetRef} label="Choose a destination" tall search={search.expanded ? 'expanded' : 'collapsed'}>
      {!search.expanded && (
        <div className="mb-[var(--pad)] shrink-0">
          <p className="text-sm font-semibold text-[var(--ui-primary)]">{p.campusName}</p>
          <h1 className="text-xl font-bold">Where do you want to go?</h1>
          {p.hereLabel && <p className="text-sm text-[var(--ui-muted)]">You are here: {p.hereLabel}</p>}
        </div>
      )}
      <DestinationSearch {...p} favourites={[]} recents={[]} search={search}>
        <div className="mt-[var(--pad)] grid gap-[var(--gap)]">
          {show.quickChips && (
            <div className="springs grid grid-cols-2 gap-[var(--gap)]" role="group" aria-label="Quick destinations">
              {p.presets.map((x) => (
                <button key={x.id} type="button" onClick={() => p.onPreset(x)} className={`${secondaryButton} bg-[var(--ui-surface)] py-2`}>
                  {x.label}
                </button>
              ))}
            </div>
          )}
          <Notices {...p} />
        </div>
      </DestinationSearch>
    </Sheet>
  );
}

function Directions({ sheetRef, ...p }: DirectionsProps) {
  const { show } = useInterface();
  const minutes = Math.max(1, Math.round(p.routeTimeS / 60));
  return (
    <Sheet ref={sheetRef} label="Directions" tall>
      <LiveStep {...p} />
      <div className="grid gap-[var(--gap)]">
        <div className="flex items-start gap-[var(--gap)]">
         <div className="min-w-0 flex-1">
          <p className="text-sm text-[var(--ui-muted)]">To</p>
          <h1 className="text-xl font-bold">
            <span data-destination>{p.destinationName}</span>
          </h1>
          {show.distance && (
            <p className="text-base text-[var(--ui-muted)]" data-testid="distance-left">
              {Math.round(p.trackLength)} m, about {minutes} min
            </p>
          )}
         </div>
          <button type="button" className={`${primaryButton} shrink-0`} onClick={p.onSomewhereElse} data-testid="kiosk-start-over">
            Start over
          </button>
        </div>
        {p.phoneLink && (
          <Suspense fallback={null}>
            <PhoneCode link={p.phoneLink} />
          </Suspense>
        )}
        <Detour {...p} />
        <StepList {...p} tall />
        <div className="grid grid-cols-2 gap-[var(--gap)]">
          <button type="button" className={secondaryButton} disabled={p.ui.atStart} onClick={p.onBack}>
            Previous step
          </button>
          <button type="button" className={secondaryButton} disabled={p.ui.arrived} onClick={p.onNext}>
            Next step
          </button>
        </div>
        {p.stepFree && (
          <button type="button" role="switch" aria-checked={p.stepFree.on} onClick={() => p.stepFree!.onChange(!p.stepFree!.on)} className={`${secondaryButton} flex items-center justify-center gap-2 ${p.stepFree.on ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : ''}`}>
            <StepFreeIcon /> Avoid stairs{p.stepFree.on ? ': on' : ''}
          </button>
        )}
      </div>
    </Sheet>
  );
}

function MapPieces(p: Pieces) {
  return (
    <>
      <div className="absolute right-3 z-[1000]" style={{ top: p.top }}>
        <div className="map-chrome">{p.floorChip}</div>
      </div>
      <div className="pointer-events-none absolute right-3 z-[999]" style={{ bottom: p.bottom }}>
        {!p.following && p.view}
      </div>
    </>
  );
}

/** "Still there?", starting over, and the idle picture (turning campus, floor after floor, "Touch to start"). */
function Kiosk({ atHome, resetS, campusName, floors, calm, onStartOver, onAttract, attracting }: KioskProps) {
  const [leftS, setLeftS] = useState<number | null>(null); // the countdown while asking
  const touchedAt = useRef(performance.now());
  const live = useRef({ atHome, attracting });
  live.current = { atHome, attracting };
  const [turn, setTurn] = useState(0);

  const awake = useCallback(() => {
    touchedAt.current = performance.now();
    setLeftS(null);
  }, []);
  useEffect(() => {
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;
    events.forEach((e) => window.addEventListener(e, awake, { capture: true, passive: true }));
    const timer = window.setInterval(() => {
      if (live.current.attracting) return;
      const idle = kioskIdle((performance.now() - touchedAt.current) / 1000, resetS, live.current.atHome);
      setLeftS(idle.state === 'warning' ? idle.leftS : null);
      if (idle.state !== 'reset') return;
      onStartOver();
      setTurn(0);
      onAttract(floors[0]);
    }, 500);
    return () => {
      events.forEach((e) => window.removeEventListener(e, awake, { capture: true }));
      window.clearInterval(timer);
    };
  }, [awake, resetS, onStartOver, onAttract]); // eslint-disable-line react-hooks/exhaustive-deps

  // The idle picture moves on to the next floor (not with reduced motion).
  useEffect(() => {
    if (!attracting || calm || floors.length < 2) return;
    const t = window.setTimeout(() => {
      setTurn(turn + 1);
      onAttract(floors[(turn + 1) % floors.length]);
    }, currentLook().effects.kioskAttractS * 1000);
    return () => window.clearTimeout(t);
  }, [attracting, turn, calm]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only the turning campus and the invitation are on the idle picture.
  useEffect(() => {
    document.documentElement.toggleAttribute('data-attract', attracting);
    return () => document.documentElement.removeAttribute('data-attract');
  }, [attracting]);

  // Keeps the screen on, where the browser can.
  useEffect(() => {
    const hold = () => void (document.visibilityState === 'visible' && navigator.wakeLock?.request('screen').catch(() => undefined));
    hold();
    document.addEventListener('visibilitychange', hold);
    return () => document.removeEventListener('visibilitychange', hold);
  }, []);

  if (attracting)
    return (
      <button type="button" onClick={() => onAttract(null)} className="fade-in absolute inset-0 z-[3000] grid content-end justify-items-center gap-[var(--gap)] p-[var(--pad)] pb-[12dvh] text-center text-[var(--ui-text)]" data-testid="kiosk-attract">
        <span className="hud grid gap-1 rounded-[var(--ui-radius)] px-8 py-6 shadow-[var(--ui-shadow)]">
          <span className="text-base text-[var(--ui-muted)]">{greeting(new Date())}. Welcome to</span>
          <span className="text-xl font-bold">{campusName}</span>
          <span className="mt-2 rounded-full bg-[var(--ui-primary)] px-8 py-3 text-xl font-bold text-[var(--ui-primary-text)]">Touch to start</span>
        </span>
      </button>
    );
  if (leftS === null) return null;
  return (
    <div className="fade-in absolute inset-0 z-[3000] grid place-items-center bg-[color-mix(in_srgb,var(--ui-text)_40%,transparent)]">
      <div role="alertdialog" aria-modal="true" aria-labelledby="still-there" className="grid justify-items-center gap-[var(--gap)] rounded-[var(--ui-radius)] bg-[var(--ui-sheet)] p-[var(--pad)] text-center text-[var(--ui-text)] shadow-[var(--ui-shadow)]" data-testid="kiosk-warning">
        <h2 id="still-there" className="text-xl font-bold">
          Still there?
        </h2>
        <p className="text-base">Starting over in {leftS} s</p>
        <button type="button" autoFocus className={primaryButton} onClick={awake}>
          Yes, keep this open
        </button>
      </div>
    </div>
  );
}

const kiosk: LayoutModule = { more: new Set(), Home, Directions, MapPieces, Kiosk };
export default kiosk;

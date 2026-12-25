// navParts.tsx — the pieces of the directions, shared by every layout: instruction, distance line, progress,
// step list, mode switch and the controls of the chosen mode. A layout decides which of them its sheet shows
// (the rest is offered under More). Values and actions come in as one NavProps.
import { useRef, type ReactNode, type Ref, type RefObject } from 'react';
import { upcomingText, type AutoWarning, type Step } from '@campus-nav/core';
import { useInterface } from '../data/viewerInterface';
import { NAV_MODES, type NavMode } from '../nav/modes';
import { arrivalClock, arrivedAtText, spokenStep, tapWhenText, type NavUi } from '../nav/stepText';
import type { AutoStatus } from '../nav/useAutoTracking';
import { CheckIcon, MODE_ICONS } from '../screens/icons';
import HoldButton from './HoldButton';
import { ProgressRing, TurnArrow } from './TurnArrow';
import { primaryButton, secondaryButton } from './Sheet';

export interface NavProps {
  steps: Step[];
  ui: NavUi;
  mode: NavMode;
  arSupported: boolean; // AR works on this phone and is on for this floor
  cameraSupported: boolean; // the Camera guide works on this phone and is on for this floor
  onModeChange: (mode: NavMode) => void;
  speed: number;
  onSpeedChange: (speed: number) => void;
  onHoldStart: (direction: -1 | 1) => void;
  onHoldEnd: () => void;
  onNext: () => void;
  onBack: () => void;
  trackLength: number;
  routeTimeS: number; // walking time of the whole route
  ringRef?: Ref<HTMLSpanElement>; // the progress ring: the app moves it every frame
  stepFree?: { on: boolean; onChange: (on: boolean) => void }; // where the campus has stairs
  phoneLink?: string; // kiosk: this route on the visitor's own phone
  scrubberRef: RefObject<HTMLInputElement | null>;
  onScrub: (meters: number) => void;
  onScrubbing: (active: boolean) => void;
  destinationName: string;
  onSomewhereElse: () => void; // after arriving: pick a new destination from here
  auto?: {
    status: AutoStatus;
    warning: AutoWarning;
    steps: number;
    uncertaintyM: number;
    onAllow: () => void; // iPhone: ask for motion access from a tap
    onScan: () => void; // "Scan a sticker" to find your place again
  };
  ar?: {
    stickerLabel: string | null; // the sticker you're standing at (AR lines up there), or null: scan one first
    starting: boolean;
    onStart: () => void; // from the tap: AR sessions can only start from one
  };
  cameraGuide?: {
    onShow: () => void;
  };
  detours?: Array<{ id: string; reason: string; until: string }>; // closures this route goes round ("until 6 pm today")
  tour?: {
    name: string;
    stop: number; // 1-based stop just reached / being walked to
    of: number;
    note?: string; // shown on arrival
    nextName?: string; // the next stop's room
    onNext?: () => void; // walk on to the next stop
  };
}

const SWIPE_MIN_PX = 50;
const SPEEDS = [1, 2, 4];

/** Closures this route goes round. */
export function Detour({ detours, ui }: Pick<NavProps, 'detours' | 'ui'>) {
  if (!detours?.length || ui.arrived) return null;
  return (
    <p className="rounded-[var(--ui-button-radius)] bg-[var(--ui-warning)] px-3 py-2 text-sm text-[var(--ui-warning-text)]" data-testid="detour">
      <span className="font-semibold">Detour: </span>
      {detours.map((d) => `${d.reason} (closed ${d.until})`).join('; ')}
    </p>
  );
}

/** What screen readers hear (the text on the screen says the same, so it is hidden from them): only when the step changes. */
export const LiveStep = (p: Pick<NavProps, 'steps' | 'ui' | 'destinationName'>) => (
  <p className="sr-only" aria-live="polite" aria-atomic="true" data-testid="live-step">
    {spokenStep(p.steps, p.ui, p.destinationName)}
  </p>
);

/** What to do now, then how far; on arrival the "You have arrived" card. Swipe sideways in Steps mode. */
export function Instruction(p: NavProps) {
  const { show, effects } = useInterface();
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const step = p.steps[p.ui.stepIndex];
  const changing = !!step.change;
  const clock = arrivalClock(Date.now(), p.routeTimeS, p.ui.remaining, p.trackLength);
  return (
    <>
      <LiveStep {...p} />
      <div
        className="touch-pan-y select-none"
        data-testid="instruction"
        onPointerDown={(e) => (swipeStart.current = { x: e.clientX, y: e.clientY })}
        onPointerUp={(e) => {
          const s = swipeStart.current;
          swipeStart.current = null;
          if (!s || p.mode !== 'steps') return;
          const dx = e.clientX - s.x;
          if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(e.clientY - s.y) * 1.5) return;
          if (dx < 0) p.onNext();
          else p.onBack();
        }}
        onPointerCancel={() => (swipeStart.current = null)}
      >
        {p.ui.arrived ? (
          <Arrived {...p} />
        ) : (
          <div className="flex items-center gap-3">
            {effects.turnArrow && <TurnArrow step={step} id={p.ui.stepIndex} />}
            <div className="min-w-0 flex-1">
            <p className="text-[length:var(--ui-instruction-size)] font-semibold leading-snug" aria-hidden>
              {step.text}
            </p>
            {(show.nextTurn || show.distance || changing) && (
              <p className="mt-1 flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                {(show.nextTurn || changing) && (
                  <span className="font-semibold text-[var(--ui-primary)]" data-testid="next-turn">
                    {changing ? tapWhenText(step) : upcomingText(step, p.ui.toStepEnd)}
                  </span>
                )}
                {show.distance && (
                  <span className="text-[var(--ui-muted)]" data-testid="distance-left">
                    <span className="sr-only">. </span>
                    {p.ui.remaining} m to go
                    {!effects.progressRing && (
                      <>
                        {' '}
                        <span aria-hidden>·</span> <span className="sr-only">arriving at </span>
                        {clock}
                      </>
                    )}
                  </span>
                )}
              </p>
            )}
            </div>
            {effects.progressRing && p.ringRef && <ProgressRing ringRef={p.ringRef} clock={show.distance ? clock : null} />}
          </div>
        )}
      </div>
    </>
  );
}

function Arrived({ destinationName, tour, onSomewhereElse }: NavProps) {
  const green = 'bg-[var(--ui-success)] text-[var(--ui-primary-text)]';
  const button = 'min-h-[var(--action)] w-full rounded-[var(--ui-button-radius)] px-4 font-semibold active:brightness-90';
  return (
    <div className="grid gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-success-soft)] p-3 text-[var(--ui-success-text)]">
      <div className="flex items-center gap-3">
        <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${green}`} aria-hidden>
          <CheckIcon />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xl font-bold">You have arrived</p>
          <p className="truncate text-sm">{destinationName}</p>
        </div>
      </div>
      {tour && (
        <div className="text-sm" data-testid="tour-arrived">
          <p className="font-semibold">
            {tour.name} · stop {tour.stop} of {tour.of}
          </p>
          {tour.note && <p>{tour.note}</p>}
        </div>
      )}
      {tour?.onNext ? (
        <button type="button" onClick={tour.onNext} className={`${button} ${green}`} data-testid="tour-next">
          Next stop: {tour.nextName}
        </button>
      ) : tour ? (
        <p className="text-center text-sm font-semibold" data-testid="tour-finished">
          That was the last stop. Tour finished!
        </p>
      ) : null}
      <button type="button" onClick={onSomewhereElse} className={`${button} ${tour?.onNext ? 'border border-[var(--ui-success-text)]' : green}`}>
        {tour ? 'Leave the tour' : 'Go somewhere else'}
      </button>
    </div>
  );
}

/** Every step, for reading ahead (and for screen readers: a plain numbered list). */
export function StepList({ steps, ui, destinationName, tall }: Pick<NavProps, 'steps' | 'ui' | 'destinationName'> & { tall?: boolean }) {
  return (
    <ol className={`${tall ? '' : 'max-h-[30dvh]'} list-none overflow-y-auto rounded-[var(--ui-button-radius)] border border-[var(--ui-border)]`} aria-label="All steps" tabIndex={0} data-testid="step-list">
      {steps.map((s, i) => {
        const now = i === ui.stepIndex && !ui.arrived;
        return (
          <li key={i} aria-current={now ? 'step' : undefined} className={`flex gap-2 border-b border-[var(--ui-border)] px-3 py-2 text-sm ${now ? 'bg-[var(--ui-primary-soft)] font-semibold' : ''}`}>
            <span className="shrink-0 text-[var(--ui-muted)]" aria-hidden>
              {i + 1}.
            </span>
            <span>
              <span className="sr-only">Step {i + 1}: </span>
              {s.text}
            </span>
          </li>
        );
      })}
      <li className="px-3 py-2 text-sm">
        <span className="sr-only">Then: </span>Arrive at {destinationName}
      </li>
    </ol>
  );
}

/** Progress bar you can drag. */
export function Progress(p: Pick<NavProps, 'scrubberRef' | 'trackLength' | 'onScrub' | 'onScrubbing'>) {
  return (
    <input
      ref={p.scrubberRef}
      type="range"
      className="nav-scrubber w-full"
      min={0}
      max={p.trackLength}
      step={0.1}
      defaultValue={0}
      aria-label="Position along the route, in metres"
      onInput={(e) => p.onScrub(Number(e.currentTarget.value))}
      onPointerDown={() => p.onScrubbing(true)}
      onPointerUp={() => p.onScrubbing(false)}
      onPointerCancel={() => p.onScrubbing(false)}
      onBlur={() => p.onScrubbing(false)}
    />
  );
}

/** How the directions follow you: Steps, Walk, Auto, AR, Camera; and the walking speed in Walk. */
export function ModeSwitch(p: NavProps & { onPicked?: () => void }) {
  const icons = useInterface().buttons === 'icons';
  const modes = NAV_MODES.filter((m) => (m.id !== 'ar' || p.arSupported) && (m.id !== 'camera' || p.cameraSupported));
  return (
    <div className="grid gap-[var(--gap)]" data-testid="mode-switch">
      <div role="radiogroup" aria-label="Navigation mode" className="flex rounded-full bg-[var(--ui-surface)] p-1">
        {modes.map((m) => {
          const active = p.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={icons ? m.label : undefined}
              title={m.label}
              className={`grid min-h-11 flex-1 place-items-center rounded-full px-1 text-sm font-semibold transition-colors ${active ? 'bg-[var(--ui-sheet)] text-[var(--ui-text)] shadow' : 'text-[var(--ui-muted)]'}`}
              onClick={() => {
                p.onModeChange(m.id);
                p.onPicked?.();
              }}
            >
              {icons ? MODE_ICONS[m.id] : m.label}
            </button>
          );
        })}
      </div>
      {p.mode === 'walk' && (
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Walking speed">
          <span className="flex-1 text-sm text-[var(--ui-muted)]" aria-hidden>
            Walking speed
          </span>
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={p.speed === s}
              onClick={() => p.onSpeedChange(s)}
              className={`min-h-11 min-w-14 rounded-full border px-3 text-sm font-semibold ${p.speed === s ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)] text-[var(--ui-muted)]'}`}
            >
              {s}×
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** One main button, with a quieter Back beside it. */
const Pair = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-[1fr_2fr] gap-3">{children}</div>;
const note = 'text-center text-sm text-[var(--ui-muted)]';

/** The buttons of the chosen mode (a floor change always waits for a tap, in every mode). Gone after arriving. */
export function Controls(p: NavProps) {
  const step = p.steps[p.ui.stepIndex];
  if (p.ui.arrived) return null;
  const back = (label?: string) => (
    <button type="button" onClick={p.onBack} disabled={p.ui.atStart} className={secondaryButton} aria-label={label}>
      Back
    </button>
  );
  if (step.change)
    return (
      <Pair>
        <button type="button" onClick={p.onBack} className={secondaryButton}>
          Back
        </button>
        <button type="button" onClick={p.onNext} className={primaryButton} data-testid="floor-change-done">
          {arrivedAtText(step)}
        </button>
      </Pair>
    );
  const correct = (
    <div className="grid grid-cols-2 gap-3">
      {back('Back (correct the position)')}
      <button type="button" onClick={p.onNext} className={secondaryButton} aria-label="Next (correct the position)">
        Next
      </button>
    </div>
  );
  if (p.mode === 'ar' && p.ar)
    return (
      <div className="grid gap-[var(--gap)]" data-testid="ar-controls">
        <p className={note}>{p.ar.stickerLabel ? `Stand at the sticker “${p.ar.stickerLabel}”, then start AR.` : 'AR lines up at a sticker: scan the one next to you.'}</p>
        <button type="button" onClick={p.ar.onStart} disabled={p.ar.starting} className={primaryButton} data-testid="ar-start">
          {p.ar.starting ? 'Starting AR…' : p.ar.stickerLabel ? 'Start AR' : 'Scan sticker to start AR'}
        </button>
        {correct}
      </div>
    );
  if (p.mode === 'camera' && p.cameraGuide)
    return (
      <div className="grid gap-[var(--gap)]" data-testid="camera-controls">
        <button type="button" onClick={p.cameraGuide.onShow} className={primaryButton} data-testid="camera-show">
          Show camera
        </button>
        <p className={note}>Point the phone at the floor there for a mini map.</p>
        {p.auto && <AutoNotes auto={p.auto} quiet />}
        {correct}
      </div>
    );
  if (p.mode === 'auto' && p.auto)
    return (
      <div className="grid gap-[var(--gap)]" data-testid="auto-controls">
        <AutoNotes auto={p.auto} />
        {correct}
      </div>
    );
  if (p.mode === 'walk')
    return (
      <Pair>
        <HoldButton label="Walk back (hold)" onStart={() => p.onHoldStart(-1)} onEnd={p.onHoldEnd} className={secondaryButton}>
          Back
        </HoldButton>
        <HoldButton label="Walk forward (hold)" onStart={() => p.onHoldStart(1)} onEnd={p.onHoldEnd} className={primaryButton}>
          Hold to walk
        </HoldButton>
      </Pair>
    );
  return (
    <Pair>
      {back()}
      <button type="button" onClick={p.onNext} className={primaryButton}>
        Next
      </button>
    </Pair>
  );
}

/** Auto: what the sensors are doing (quiet: only what needs you) and a possible off-route warning. */
function AutoNotes({ auto, quiet }: { auto: NonNullable<NavProps['auto']>; quiet?: boolean }) {
  const text =
    auto.status !== 'active'
      ? 'Starting the motion sensors…'
      : auto.steps === 0
        ? 'Start walking — the map follows your steps.'
        : `Following your steps · ${auto.steps} steps · about ±${Math.max(1, Math.round(auto.uncertaintyM))} m`;
  return (
    <>
      {auto.status === 'needs-permission' ? (
        <button type="button" onClick={auto.onAllow} className={quiet ? secondaryButton : primaryButton}>
          Allow motion sensors
        </button>
      ) : (
        !quiet && (
          <p className={note} role="status">
            {text}
          </p>
        )
      )}
      {auto.warning && (
        <div role="alert" className="flex items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary-soft)] px-3 py-2 text-sm">
          <span className="flex-1">{auto.warning === 'missed-turn' ? 'You may have missed the turn.' : 'That turn isn’t on the route.'} Scan a sticker to find your place.</span>
          <button type="button" onClick={auto.onScan} className="min-h-11 shrink-0 rounded-full bg-[var(--ui-primary)] px-4 font-semibold text-[var(--ui-primary-text)]">
            Scan
          </button>
        </div>
      )}
    </>
  );
}

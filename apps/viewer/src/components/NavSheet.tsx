// NavSheet.tsx — the bottom sheet: navigation mode switch, live instruction, countdown to the next
// turn, distance left, progress scrubber, and the controls for the chosen mode.
import { forwardRef, useRef, type RefObject } from 'react';
import { upcomingText, type Step } from '@campus-nav/core';
import HoldButton from './HoldButton';
import { StarIcon } from './RoomList';
import { iconButton } from './Sheet';
import { ShareIcon } from '../screens/icons';
import { NAV_MODES, type NavMode } from '../nav/modes';
import type { AutoStatus } from '../nav/useAutoTracking';
import type { AutoWarning } from '@campus-nav/core';

export interface NavUi {
  stepIndex: number;
  toStepEnd: number; // meters to the end of the current step (rounded)
  remaining: number; // meters left to the destination (rounded)
  arrived: boolean;
  atStart: boolean;
}

interface Props {
  steps: Step[];
  ui: NavUi;
  mode: NavMode;
  arSupported: boolean;
  onModeChange: (mode: NavMode) => void;
  speed: number;
  onSpeedChange: (speed: number) => void;
  onHoldStart: (direction: -1 | 1) => void;
  onHoldEnd: () => void;
  onNext: () => void;
  onBack: () => void;
  trackLength: number;
  scrubberRef: RefObject<HTMLInputElement | null>;
  onScrub: (meters: number) => void;
  onScrubbing: (active: boolean) => void;
  destinationName: string;
  favourite: boolean;
  onToggleFavourite: () => void;
  onShare: () => void;
  onSomewhereElse: () => void; // after arriving: pick a new destination from here
  stepFree: boolean; // route avoids stairs and steps
  onStepFree?: (on: boolean) => void; // missing on a campus with no steps to avoid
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
}

/** The button text for confirming a floor change: "I'm on Floor 2", "I'm outside", "I'm in Science Block". */
export function arrivedAtText(step: Step): string {
  const c = step.change!;
  if (c.kind === 'entrance') return c.toName === 'Outside' ? 'I’m outside' : `I’m in ${c.toName}`;
  return `I’m on ${c.toName}`;
}

/** "Tap when you reach Floor 2". */
function tapWhenText(step: Step): string {
  const c = step.change!;
  if (c.kind === 'entrance') return c.toName === 'Outside' ? 'Tap when you’re outside' : `Tap when you’re inside ${c.toName}`;
  return `Tap when you reach ${c.toName}`;
}

const SWIPE_MIN_PX = 50;

const primaryBtn =
  'h-16 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary)] text-lg font-semibold text-[var(--ui-primary-text)] active:brightness-90 disabled:opacity-40';
const secondaryBtn =
  'h-16 rounded-[var(--ui-button-radius)] border border-[var(--ui-border)] text-lg font-semibold text-[var(--ui-text)] active:bg-[var(--ui-surface)] disabled:opacity-40';

const NavSheet = forwardRef<HTMLElement, Props>(function NavSheet(p, ref) {
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const step = p.steps[p.ui.stepIndex];
  const changing = !!step.change && !p.ui.arrived; // at stairs / an elevator / an entrance
  const modes = NAV_MODES.filter((m) => m.id !== 'ar' || p.arSupported);
  const comingSoon = NAV_MODES.find((m) => m.id === p.mode)?.comingSoon;
  const pill = (active: boolean) =>
    `min-h-9 flex-1 rounded-full px-2 text-sm font-semibold transition-colors ${active ? 'bg-[var(--ui-sheet)] text-[var(--ui-text)] shadow' : 'text-[var(--ui-muted)]'}`;

  return (
    <section
      ref={ref}
      className="nav-sheet absolute inset-x-0 bottom-0 z-[1000] rounded-t-[var(--ui-radius)] bg-[var(--ui-sheet)] px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 text-[var(--ui-text)] shadow-[var(--ui-shadow)]"
      aria-label="Directions"
    >
      <div className="mx-auto mb-1 h-1 w-10 rounded-full bg-[var(--ui-border)]" aria-hidden />

      {/* Destination, with favourite and share */}
      <div className="mb-1 flex items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-sm">
          <span className="text-[var(--ui-muted)]">To </span>
          <span className="font-semibold">{p.destinationName}</span>
        </p>
        {p.onStepFree && (
          <button
            type="button"
            aria-pressed={p.stepFree}
            onClick={() => p.onStepFree?.(!p.stepFree)}
            className={`min-h-9 shrink-0 rounded-full border px-2.5 text-xs font-semibold ${p.stepFree ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)] text-[var(--ui-muted)]'}`}
            title="Avoid stairs and steps (elevators and ramps only)"
          >
            ♿ Step-free
          </button>
        )}
        <button type="button" className={iconButton} aria-label={p.favourite ? 'Remove from favourites' : 'Add to favourites'} aria-pressed={p.favourite} onClick={p.onToggleFavourite}>
          <StarIcon filled={p.favourite} />
        </button>
        <button type="button" className={iconButton} aria-label="Share this destination" onClick={p.onShare}>
          <ShareIcon />
        </button>
      </div>

      {/* Navigation mode + step counter */}
      <div className="flex items-center gap-3">
        <div role="radiogroup" aria-label="Navigation mode" className="flex flex-1 rounded-full bg-[var(--ui-surface)] p-1">
          {modes.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={p.mode === m.id} className={pill(p.mode === m.id)} onClick={() => p.onModeChange(m.id)}>
              {m.label}
            </button>
          ))}
        </div>
        <p className="shrink-0 text-sm font-medium text-[var(--ui-muted)]">
          {p.ui.stepIndex + 1}/{p.steps.length}
        </p>
      </div>

      {/* Live instruction (swipe here in Steps mode) */}
      <div
        className="mt-2 touch-pan-y select-none"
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
        aria-live="polite"
      >
        {p.ui.arrived ? (
          <div className="flex flex-wrap items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-success-soft)] p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[var(--ui-success)] text-xl text-white" aria-hidden>
              ✓
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-lg font-bold text-[var(--ui-success-text)]">You have arrived</p>
              <p className="truncate text-sm text-[var(--ui-success-text)]">{p.destinationName}</p>
            </div>
            <button type="button" onClick={p.onSomewhereElse} className="min-h-11 w-full rounded-full bg-[var(--ui-success)] px-3 text-sm font-semibold text-white active:brightness-90">
              Go somewhere else
            </button>
          </div>
        ) : (
          <>
            <p className="text-[length:var(--ui-instruction-size)] font-semibold leading-snug">{step.text}</p>
            <p className="mt-1 flex items-baseline justify-between text-sm">
              <span className="font-semibold text-[var(--ui-primary)]">{changing ? tapWhenText(step) : upcomingText(step, p.ui.toStepEnd)}</span>
              <span className="text-[var(--ui-muted)]">{p.ui.remaining} m left</span>
            </p>
          </>
        )}
      </div>

      {/* Progress bar you can drag */}
      <input
        ref={p.scrubberRef}
        type="range"
        className="nav-scrubber mt-2 w-full"
        min={0}
        max={p.trackLength}
        step={0.1}
        defaultValue={0}
        aria-label="Position along the route"
        onInput={(e) => p.onScrub(Number(e.currentTarget.value))}
        onPointerDown={() => p.onScrubbing(true)}
        onPointerUp={() => p.onScrubbing(false)}
        onPointerCancel={() => p.onScrubbing(false)}
        onBlur={() => p.onScrubbing(false)}
      />

      {/* Controls for the chosen mode (a floor change always waits for a tap, in every mode) */}
      {changing ? (
        <div className="mt-2 grid grid-cols-[1fr_2fr] gap-3">
          <button type="button" onClick={p.onBack} className={secondaryBtn}>
            Back
          </button>
          <button type="button" onClick={p.onNext} className={primaryBtn} data-testid="floor-change-done">
            {arrivedAtText(step)}
          </button>
        </div>
      ) : comingSoon ? (
        <div className="mt-2 flex min-h-16 items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary-soft)] px-4 py-3 text-sm text-[var(--ui-text)]">
          <span className="rounded-full bg-[var(--ui-primary)] px-2 py-0.5 text-xs font-bold text-[var(--ui-primary-text)]">Soon</span>
          {comingSoon}
        </div>
      ) : p.mode === 'ar' && p.ar ? (
        <div className="mt-2 grid gap-2" data-testid="ar-controls">
          <p className="text-center text-sm text-[var(--ui-muted)]">
            {p.ar.stickerLabel ? `Stand at the sticker “${p.ar.stickerLabel}”, then start AR.` : 'AR lines up at a sticker: scan the one next to you.'}
          </p>
          <button type="button" onClick={p.ar.onStart} disabled={p.ar.starting} className={primaryBtn} data-testid="ar-start">
            {p.ar.starting ? 'Starting AR…' : p.ar.stickerLabel ? 'Start AR' : 'Scan sticker to start AR'}
          </button>
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={p.onBack} disabled={p.ui.atStart} className={secondaryBtn}>
              Back
            </button>
            <button type="button" onClick={p.onNext} disabled={p.ui.arrived} className={secondaryBtn}>
              Next
            </button>
          </div>
        </div>
      ) : p.mode === 'auto' && p.auto ? (
        <AutoControls auto={p.auto} ui={p.ui} onNext={p.onNext} onBack={p.onBack} />
      ) : p.mode === 'walk' ? (
        <>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <HoldButton label="Walk back (hold)" onStart={() => p.onHoldStart(-1)} onEnd={p.onHoldEnd} className={secondaryBtn}>
              ← Back
            </HoldButton>
            <HoldButton label="Walk forward (hold)" onStart={() => p.onHoldStart(1)} onEnd={p.onHoldEnd} className={primaryBtn}>
              Forward →
            </HoldButton>
          </div>
          <div className="mt-2 flex items-center justify-center gap-2" role="radiogroup" aria-label="Walking speed">
            {[1, 2, 4].map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={p.speed === s}
                onClick={() => p.onSpeedChange(s)}
                className={`min-h-9 min-w-12 rounded-full border px-3 text-sm font-semibold ${p.speed === s ? 'border-[var(--ui-primary)] bg-[var(--ui-primary-soft)] text-[var(--ui-primary)]' : 'border-[var(--ui-border)] text-[var(--ui-muted)]'}`}
              >
                {s}×
              </button>
            ))}
            <span className="ml-1 text-xs text-[var(--ui-muted)]">hold to walk</span>
          </div>
        </>
      ) : (
        <div className="mt-2 grid grid-cols-2 gap-3">
          <button type="button" onClick={p.onBack} disabled={p.ui.atStart} className={secondaryBtn}>
            Back
          </button>
          <button type="button" onClick={p.onNext} disabled={p.ui.arrived} className={primaryBtn}>
            Next
          </button>
        </div>
      )}
    </section>
  );
});

/** Auto mode: what the sensors are doing, a possible off-route warning, and Back/Next to correct by hand. */
function AutoControls({ auto, ui, onNext, onBack }: { auto: NonNullable<Props['auto']>; ui: NavUi; onNext: () => void; onBack: () => void }) {
  const note =
    auto.status === 'needs-permission'
      ? null
      : auto.status === 'active'
        ? auto.steps === 0
          ? 'Start walking — the map follows your steps.'
          : `Following your steps · ${auto.steps} steps · about ±${Math.max(1, Math.round(auto.uncertaintyM))} m`
        : 'Starting the motion sensors…';
  return (
    <div className="mt-2 grid gap-2" data-testid="auto-controls">
      {auto.status === 'needs-permission' ? (
        <button type="button" onClick={auto.onAllow} className={primaryBtn}>
          Allow motion sensors
        </button>
      ) : (
        <p className="text-center text-sm text-[var(--ui-muted)]" role="status">
          {note}
        </p>
      )}
      {auto.warning && (
        <div role="alert" className="flex items-center gap-3 rounded-[var(--ui-button-radius)] bg-[var(--ui-primary-soft)] px-3 py-2 text-sm">
          <span className="flex-1">{auto.warning === 'missed-turn' ? 'You may have missed the turn.' : 'That turn isn’t on the route.'} Scan a sticker to find your place.</span>
          <button type="button" onClick={auto.onScan} className="min-h-11 shrink-0 rounded-full bg-[var(--ui-primary)] px-4 font-semibold text-[var(--ui-primary-text)]">
            Scan
          </button>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onBack} disabled={ui.atStart} className={secondaryBtn} aria-label="Back (correct the position)">
          Back
        </button>
        <button type="button" onClick={onNext} disabled={ui.arrived} className={secondaryBtn} aria-label="Next (correct the position)">
          Next
        </button>
      </div>
    </div>
  );
}

export default NavSheet;

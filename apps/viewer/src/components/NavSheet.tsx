// NavSheet.tsx — the bottom sheet: Walk/Steps toggle, live instruction, countdown to the next
// turn, distance left, progress scrubber, and the controls for the chosen mode.
import { forwardRef, useRef, type RefObject } from 'react';
import { upcomingText, type Step } from '@campus-nav/core';
import HoldButton from './HoldButton';

export type NavMode = 'walk' | 'steps';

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
}

const SWIPE_MIN_PX = 50;

const NavSheet = forwardRef<HTMLElement, Props>(function NavSheet(p, ref) {
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const step = p.steps[p.ui.stepIndex];
  const pill = (active: boolean) =>
    `min-h-9 flex-1 rounded-full px-3 text-sm font-semibold transition-colors ${active ? 'bg-white text-slate-900 shadow' : 'text-slate-500'}`;

  return (
    <section
      ref={ref}
      className="nav-sheet absolute inset-x-0 bottom-0 z-[1000] rounded-t-3xl bg-white px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2 shadow-[0_-4px_24px_rgba(15,23,42,0.12)]"
      aria-label="Directions"
    >
      <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-300" aria-hidden />

      {/* Mode toggle + step counter */}
      <div className="flex items-center gap-3">
        <div role="radiogroup" aria-label="Navigation mode" className="flex w-44 rounded-full bg-slate-100 p-1">
          {(['walk', 'steps'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={p.mode === m} className={pill(p.mode === m)} onClick={() => p.onModeChange(m)}>
              {m === 'walk' ? 'Walk' : 'Steps'}
            </button>
          ))}
        </div>
        <p className="ml-auto text-sm font-medium text-slate-500">
          Step {p.ui.stepIndex + 1} of {p.steps.length}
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
          <div className="flex items-center gap-3 rounded-2xl bg-emerald-50 p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-500 text-xl text-white" aria-hidden>
              ✓
            </span>
            <div>
              <p className="text-lg font-bold text-emerald-900">You have arrived</p>
              <p className="text-sm text-emerald-800">{p.destinationName}</p>
            </div>
          </div>
        ) : (
          <>
            <p className="text-[1.2rem] font-semibold leading-snug text-slate-900">{step.text}</p>
            <p className="mt-1 flex items-baseline justify-between text-sm">
              <span className="font-semibold text-indigo-700">{upcomingText(step, p.ui.toStepEnd)}</span>
              <span className="text-slate-500">{p.ui.remaining} m left</span>
            </p>
          </>
        )}
      </div>

      {/* Progress bar you can drag */}
      <input
        ref={p.scrubberRef}
        type="range"
        className="nav-scrubber mt-3 w-full"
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

      {/* Controls */}
      {p.mode === 'walk' ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <HoldButton label="Walk back (hold)" onStart={() => p.onHoldStart(-1)} onEnd={p.onHoldEnd} className="h-16 rounded-2xl border border-slate-300 text-lg font-semibold text-slate-700 active:bg-slate-100">
              ← Back
            </HoldButton>
            <HoldButton label="Walk forward (hold)" onStart={() => p.onHoldStart(1)} onEnd={p.onHoldEnd} className="h-16 rounded-2xl bg-indigo-600 text-lg font-semibold text-white active:bg-indigo-700">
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
                className={`min-h-9 min-w-12 rounded-full border px-3 text-sm font-semibold ${p.speed === s ? 'border-indigo-600 bg-indigo-50 text-indigo-700' : 'border-slate-200 text-slate-500'}`}
              >
                {s}×
              </button>
            ))}
            <span className="ml-1 text-xs text-slate-400">hold to walk</span>
          </div>
        </>
      ) : (
        <div className="mt-3 grid grid-cols-2 gap-3">
          <button type="button" onClick={p.onBack} disabled={p.ui.atStart} className="h-16 rounded-2xl border border-slate-300 text-lg font-semibold text-slate-700 active:bg-slate-100 disabled:opacity-40">
            Back
          </button>
          <button type="button" onClick={p.onNext} disabled={p.ui.arrived} className="h-16 rounded-2xl bg-indigo-600 text-lg font-semibold text-white active:bg-indigo-700 disabled:opacity-40">
            Next
          </button>
        </div>
      )}
    </section>
  );
});

export default NavSheet;

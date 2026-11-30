// StepSheet.tsx — the panel at the bottom of the screen: the current instruction,
// "Step N of M", Back / Next buttons (big, within thumb reach), an Overview toggle,
// and swipe left / right on the panel to change step.
import { useRef } from 'react';
import type { Step } from '@campus-nav/core';

interface Props {
  steps: Step[];
  index: number; // which step is shown (0 = first)
  overview: boolean;
  onBack: () => void;
  onNext: () => void;
  onToggleOverview: () => void;
}

const SWIPE_MIN_PX = 50; // a finger has to move at least this far sideways to count as a swipe

export default function StepSheet({ steps, index, overview, onBack, onNext, onToggleOverview }: Props) {
  const swipeStart = useRef<{ x: number; y: number } | null>(null); // where the finger went down
  const step = steps[index];
  const isFirst = index === 0;
  const isLast = index === steps.length - 1;

  // Swipe handling. Only on this panel, so it never fights the map's own dragging.
  const onPointerDown = (e: React.PointerEvent) => {
    swipeStart.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    if (!start) return;
    const dx = e.clientX - start.x; // sideways movement (negative = to the left)
    const dy = e.clientY - start.y; // up/down movement
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return; // not a clear sideways swipe
    if (dx < 0 && !isLast) onNext(); // swipe left → next step
    if (dx > 0 && !isFirst) onBack(); // swipe right → previous step
  };

  return (
    <section
      className="absolute inset-x-0 bottom-0 z-[1000] touch-none select-none rounded-t-3xl bg-white px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-4px_24px_rgba(15,23,42,0.12)]"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (swipeStart.current = null)}
      aria-label="Directions"
    >
      <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-300" aria-hidden />
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium text-slate-500">
          Step {index + 1} of {steps.length}
          <span className="ml-2 text-slate-400">· {Math.round(step.distanceM)} m</span>
        </p>
        <button
          type="button"
          onClick={onToggleOverview}
          className="min-h-11 rounded-full px-3 text-sm font-medium text-indigo-600 active:bg-indigo-50"
        >
          {overview ? 'Step view' : 'Overview'}
        </button>
      </div>

      {/* aria-live: screen readers read the new instruction aloud when it changes. */}
      <p className="mt-1 min-h-14 text-xl font-semibold leading-snug text-slate-900" aria-live="polite">
        {step.text}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onBack}
          disabled={isFirst}
          className="h-14 rounded-2xl border border-slate-300 text-lg font-semibold text-slate-700 active:bg-slate-100 disabled:opacity-40"
        >
          Back
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={isLast}
          className="h-14 rounded-2xl bg-indigo-600 text-lg font-semibold text-white active:bg-indigo-700 disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </section>
  );
}

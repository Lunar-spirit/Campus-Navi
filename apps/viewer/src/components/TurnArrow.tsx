// TurnArrow.tsx — the large turn arrow and the progress ring beside the instruction (Interface → Effects).
import type { Ref } from 'react';
import type { PillIcon, Step } from '@campus-nav/core';
import { TURN_PATHS } from '../screens/icons';

/** What waits at the end of a step. */
export function stepIcon(step: Step): PillIcon {
  return step.change ? (step.change.kind === 'entrance' ? 'door' : 'stairs') : step.endAction;
}
const NUDGE: Record<PillIcon, [number, number]> = { left: [-5, 0], right: [5, 0], uturn: [0, 5], straight: [0, -5], stairs: [4, -4], door: [0, 0], arrive: [0, -4] };

/** Decorative: the instruction beside it says the same. */
export function TurnArrow({ step, id }: { step: Step; id: number }) {
  const icon = stepIcon(step);
  const [x, y] = NUDGE[icon];
  return (
    <span className="turn-arrow grid h-[var(--fx-arrow)] w-[var(--fx-arrow)] shrink-0 place-items-center rounded-[var(--ui-button-radius)] bg-[var(--ui-primary)] text-[var(--ui-primary-text)]" style={{ '--nudge-x': `${x}px`, '--nudge-y': `${y}px` } as React.CSSProperties} aria-hidden data-testid="turn-arrow" data-icon={icon}>
      <svg key={`${id}-${icon}`} viewBox="0 0 24 24" className="h-[68%] w-[68%]" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d={TURN_PATHS[icon]} pathLength={1} />
      </svg>
    </span>
  );
}

/** The app sets --p (0–1) on it every frame. `clock`: the arrival time, when the campus shows it. */
export function ProgressRing({ ringRef, clock }: { ringRef: Ref<HTMLSpanElement>; clock: string | null }) {
  return (
    <span ref={ringRef} className="relative grid h-[var(--fx-ring)] w-[var(--fx-ring)] shrink-0 place-items-center" data-testid="progress-ring">
      <svg viewBox="0 0 48 48" className="absolute inset-0 -rotate-90" fill="none" strokeWidth="4" aria-hidden>
        <circle cx="24" cy="24" r="21" stroke="var(--ui-border)" />
        <circle cx="24" cy="24" r="21" stroke="var(--ui-primary)" strokeLinecap="round" pathLength={1} className="progress-ring__value" />
      </svg>
      {clock && (
        <span className="text-center text-xs font-bold leading-tight tabular-nums">
          <span className="sr-only">Arriving at </span>
          {clock.replace(/\s?[ap]\.?m\.?$/i, '')}
        </span>
      )}
    </span>
  );
}

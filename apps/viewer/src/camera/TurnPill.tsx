// TurnPill.tsx — on the camera picture (Camera guide and AR): the small "Turn right in 6 m" pill at the top and
// the soft arrow at the screen's edge (turn to the path, or where the destination lies). Both sink and fade with
// the path when the tilt-down map comes up: the parent sets --path (1 = there) and --sink on a shared element.
import { tiltMapLook, type EdgePointer, type PillIcon, type Theme } from '@campus-nav/core';
import { TURN_PATHS } from '../screens/icons';

/** Styles for things that leave with the path while the map unfolds. */
export const withPath = { opacity: 'var(--path, 1)', transform: 'translateY(calc(var(--sink, 0) * 48px))' } as const;

export function TurnPill({ icon, text, theme }: { icon: PillIcon; text: string; theme: Theme }) {
  const look = tiltMapLook(theme);
  if (!text) return null;
  return (
    <div className="mx-auto flex max-w-full items-center gap-2.5 rounded-full py-1.5 pl-1.5 pr-5 shadow-[var(--ui-shadow)]" style={{ ...withPath, background: look.pillBackground, color: look.pillText }} aria-hidden data-testid="turn-pill" data-icon={icon}>
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full" style={{ background: look.pillIconBackground, color: look.pillIcon }}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
          <path d={TURN_PATHS[icon]} />
        </svg>
      </span>
      <span className="font-bold leading-tight" style={{ fontSize: 'var(--ui-instruction-size)' }}>
        {text}
      </span>
    </div>
  );
}

const PLACE = {
  left: 'left-2 top-1/2 -translate-y-1/2',
  right: 'right-2 top-1/2 -translate-y-1/2',
  behind: 'bottom-36 left-1/2 -translate-x-1/2',
} as const;
const TURN = { left: 180, right: 0, behind: 90 } as const;

/** The arrow at the edge: strong for "the path is over there", faint with a pin for "the destination lies there". */
export function EdgeArrow({ pointer, theme }: { pointer: EdgePointer | null; theme: Theme }) {
  if (!pointer) return null;
  const route = pointer.kind === 'route';
  const color = route ? theme.cameraGuide.turnColor : theme.cameraGuide.destinationColor;
  return (
    <div className="pointer-events-none absolute inset-0" style={withPath} aria-hidden>
      <div className={`absolute ${PLACE[pointer.side]} flex flex-col items-center gap-1`} style={{ opacity: route ? 0.95 : 0.7 }} data-testid="edge-arrow" data-side={pointer.side} data-kind={pointer.kind}>
        <svg viewBox="0 0 24 24" width={route ? 56 : 38} height={route ? 56 : 38} fill="none" strokeLinecap="round" strokeLinejoin="round" style={{ transform: `rotate(${TURN[pointer.side]}deg)` }}>
          <path d="M8 4l8 8-8 8" stroke={theme.cameraGuide.edgeColor} strokeWidth="5.5" opacity="0.7" />
          <path d="M8 4l8 8-8 8" stroke={color} strokeWidth="3.4" />
        </svg>
        {(!route || pointer.side === 'behind') && (
          <span className="rounded-full bg-[var(--ui-sheet)] px-2 py-0.5 text-xs font-semibold text-[var(--ui-text)]">{!route ? '📍' : 'Turn around'}</span>
        )}
      </div>
    </div>
  );
}

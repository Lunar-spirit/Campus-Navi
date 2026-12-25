// MapButtons.tsx — the floating buttons on the map, all in one style: More, compass, 3D, GPS, "I'm lost",
// Overview / Recenter, and the scale bar. Where they go is up to the layout (src/layouts/).
import { forwardRef, type ReactNode } from 'react';
import { scaleBar } from '@campus-nav/core';
import { useInterface } from '../data/viewerInterface';
import type { CameraMode } from '../map/MapView';
import { GpsIcon, MoreIcon, OverviewIcon, RecenterIcon, ScanIcon } from '../screens/icons';

const base = 'pointer-events-auto grid h-[var(--control)] min-w-[var(--control)] place-items-center rounded-full shadow-[var(--ui-shadow)] transition-colors';
const on = 'bg-[var(--ui-primary)] text-[var(--ui-primary-text)]';
const off = 'bg-[var(--ui-sheet)] text-[var(--ui-text)] active:bg-[var(--ui-surface)]';
export const roundButton = (active = false) => `${base} ${active ? on : off}`;

export function MoreButton({ onClick, dot }: { onClick: () => void; dot?: boolean }) {
  return (
    <button type="button" aria-label="More options" aria-haspopup="dialog" title="More options" className={`relative ${roundButton()}`} onClick={onClick} data-testid="more-button">
      <MoreIcon />
      {dot && <span className="absolute right-0 top-0 h-3 w-3 rounded-full border-2 border-[var(--ui-sheet)] bg-[var(--ui-primary)]" data-testid="more-dot" />}
    </button>
  );
}

/** Shows where north is; a tap turns the map north up, the next tap back to how it was. The map sets --bearing on it. */
export const CompassButton = forwardRef<HTMLButtonElement, { mode: CameraMode; onClick: () => void }>(function CompassButton({ mode, onClick }, ref) {
  const label = mode === 'free' ? 'Reset to north' : mode === 'north' ? 'Turn the map with the way' : 'Turn the map north up';
  return (
    <button ref={ref} type="button" aria-label={label} title={label} className={roundButton()} onClick={onClick} data-testid="compass-button">
      <svg viewBox="0 0 24 24" width="24" height="24" style={{ transform: 'rotate(var(--bearing, 0deg))' }} aria-hidden>
        <path d="M12 3l3.5 9h-7z" fill="var(--ui-primary)" />
        <path d="M12 21l-3.5-9h7z" fill="var(--ui-muted)" />
      </svg>
    </button>
  );
});

export function ThreeDButton({ on: threeD, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" aria-pressed={threeD} aria-label="3D view" className={`${roundButton(threeD)} text-sm font-bold`} onClick={() => onChange(!threeD)}>
      3D
    </button>
  );
}

export function GpsButton({ on: gps, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const label = gps ? 'Hide my GPS position' : 'Show my GPS position';
  return (
    <button type="button" aria-pressed={gps} aria-label={label} title="GPS position (outdoors only)" className={roundButton(gps)} onClick={() => onChange(!gps)}>
      <GpsIcon />
    </button>
  );
}

/** A pill with an icon; the text shows with "icons with labels" and is always there for screen readers. */
function Pill({ icon, label, onClick, primary }: { icon: ReactNode; label: string; onClick: () => void; primary?: boolean }) {
  const icons = useInterface().buttons === 'icons';
  return (
    <button type="button" onClick={onClick} title={label} aria-label={icons ? label : undefined} className={`${roundButton(primary)} grid-flow-col gap-2 text-sm font-semibold ${icons ? '' : 'px-4'}`}>
      {icon}
      {!icons && label}
    </button>
  );
}
export const LostButton = ({ onClick }: { onClick: () => void }) => <Pill icon={<ScanIcon />} label="I’m lost" onClick={onClick} />;
/** One place, one meaning: how much of the way the map shows. Following you → Overview; panned away → Recenter. */
export const ViewButton = ({ following, onOverview, onRecenter }: { following: boolean; onOverview: () => void; onRecenter: () => void }) =>
  following ? <Pill icon={<OverviewIcon />} label="Overview" onClick={onOverview} /> : <Pill icon={<RecenterIcon />} label="Recenter" onClick={onRecenter} primary />;

const SCALE_MAX_PX = 96;
export function ScaleBar({ pxPerMeter }: { pxPerMeter: number }) {
  const bar = scaleBar(pxPerMeter, SCALE_MAX_PX);
  if (!bar) return null;
  return (
    <div className="pointer-events-none grid justify-items-center text-xs font-semibold text-[var(--label-color)] [text-shadow:0_0_2px_var(--label-halo),0_0_2px_var(--label-halo)]" style={{ width: bar.px }} data-testid="scale-bar" role="img" aria-label={`Scale: this bar is ${bar.meters} metres`}>
      <span aria-hidden>{bar.meters} m</span>
      <span className="h-1.5 w-full border-x-2 border-b-2 border-current" aria-hidden />
    </div>
  );
}
